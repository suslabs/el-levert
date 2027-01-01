import { isUtf8 } from "node:buffer";

import AIAnswerParser from "./AIAnswerParser.js";
import AIPromptGuard from "./AIPromptGuard.js";
import AITool from "./tools/AITool.js";
import AIToolPolicy from "./AIToolPolicy.js";
import ModelRouter from "./ModelRouter.js";
import TextAttachment from "../client/reply/TextAttachment.js";
import AISourceLedger from "../structures/ai/AISourceLedger.js";
import AICallLedger from "../structures/ai/AICallLedger.js";

import AIPhases from "../structures/ai/AIPhases.js";
import AIEfforts from "../structures/ai/AIEfforts.js";

import { getClient, getLogger } from "../LevertClient.js";

import Util from "../util/Util.js";
import ArrayUtil from "../util/ArrayUtil.js";
import DiscordUtil from "../util/DiscordUtil.js";
import LoggerUtil from "../util/LoggerUtil.js";
import ObjectUtil from "../util/ObjectUtil.js";
import AIUtil from "../util/ai/AIUtil.js";

import AIError from "../errors/AIError.js";

class AISession {
    static minCallTime = 2 * Util.durationMillis.second;

    static maxImages = 4;
    static maxReminders = 3;

    static toolMode = "AUTO";

    static maxHistoryTurns = 8;
    static maxTurnLength = 2000;

    static lookupNote =
        "Automatic lookup, already done for you (don't repeat these searches). Answer from the results that match what was asked:";

    constructor(request, options) {
        options = ObjectUtil.guaranteeObject(options);

        const aiManager = getClient().aiManager;

        const history = options.history ?? [];

        const onProgress = options.onProgress ?? null,
            signal = options.signal ?? null;

        const timeLimit = Util.normalizeLimit(options.timeLimit ?? aiManager.timeLimit);

        this.request = request;
        this.modpack = getClient().modpackManager?.getForGuild(request.guildId) ?? null;

        this.history = history;

        this.onProgress = onProgress;
        this.signal = signal;

        this.startTime = Date.now();
        this.deadline = Util.createDeadline(timeLimit);

        this.state = aiManager.router.createState();
        this.effort = AIEfforts.research;
        this.toolPolicy = new AIToolPolicy();
        this.expert = this.history.some(turn => turn.expert);

        this.ledger = new AISourceLedger();
        this.calls = new AICallLedger(aiManager.tools);

        this.contents = [];
        this.files = new Map();
        this.images = [];
        this.reminders = [];

        this.steps = [];
        this.finishing = false;

        this.text = "";
        this._streamText = "";

        this._answerNow = false;
        this._stepController = null;
    }

    get answerNowRequested() {
        return this._answerNow;
    }

    get stepSignal() {
        return this._stepController?.signal;
    }

    get canAnswerNow() {
        return !this.finishing && !this._answerNow && !this.signal?.aborted && this._stepController !== null;
    }

    get model() {
        return getClient().aiManager.router.getModel(this.state);
    }

    get timeLeft() {
        return Util.getRemainingTime(this.deadline);
    }

    get phase() {
        return Util.last(this.steps)?.phase ?? AIPhases.thinking;
    }

    get maxSteps() {
        const aiManager = getClient().aiManager;
        return this.effort === AIEfforts.quick ? aiManager.quickMaxSteps : aiManager.maxSteps;
    }

    answerNow() {
        if (!this.canAnswerNow) {
            return false;
        }

        this._answerNow = true;
        this._stepController.abort();

        return true;
    }

    async run(question) {
        const aiManager = getClient().aiManager;

        if (aiManager.promptGuard.isDisclosureRequest(question)) {
            return await this._refuseDisclosure();
        }

        await this._setQuestion(question);
        this._checkCancelled();

        this._stepController = new AbortController();

        const onCancel = () => this._stepController?.abort(this.signal.reason);
        this.signal?.addEventListener("abort", onCancel, { once: true });

        try {
            await this._reportProgress();

            const triage = await this._triage();

            if (triage.privateInstructions) {
                return await this._refuseDisclosure();
            }

            this.toolPolicy = triage.toolPolicy;
            this.effort = this.toolPolicy.isExplicit || triage.requiresResearch ? AIEfforts.research : triage.effort;
            this._checkCancelled();

            if (!this._answerNow) {
                const reply = await this._runPreLookups(triage);

                if (reply !== null) {
                    this._streamText = reply;
                    return await this._finish(null);
                }
            }

            const prompt = aiManager.prompt.build(
                this.request,
                this.modpack,
                aiManager.tools.getNames(this),
                this.effort
            );
            this.systemInstruction = { parts: [{ text: prompt }] };

            return await this._respond();
        } finally {
            this.signal?.removeEventListener("abort", onCancel);
            this._stepController = null;
        }
    }

    async generateText(body, options) {
        options = ObjectUtil.guaranteeObject(options);

        const aiManager = getClient().aiManager;

        const out = await aiManager.router.generate(body, this.state, {
            timeLeft: this.timeLeft,
            signal: this.signal,
            stepSignal: options.stepSignal ?? this.stepSignal,
            thinkingLevel: options.thinkingLevel
        });

        const text = AIUtil.getText(out.parts).trim();

        const structured = typeof body.generationConfig?.responseSchema !== "undefined";

        if (!structured && aiManager.promptGuard.contains(text)) {
            throw new AIError(AIPromptGuard.refusal, { privateInstructions: true });
        }

        return text;
    }

    toolTimeout() {
        const left = this.timeLeft,
            requestTimeout = getClient().aiManager.requestTimeout;

        if (left === -1) {
            return requestTimeout;
        } else if (requestTimeout === -1) {
            return Math.max(AISession.minCallTime, left);
        }

        return Util.clamp(left - requestTimeout, AISession.minCallTime, requestTimeout);
    }

    getPendingTools() {
        const tools = getClient().aiManager.tools;
        return this.toolPolicy.pending(tools.getNames(this), this.calls);
    }

    async runToolCalls(calls) {
        return await this._runTools(calls);
    }

    resolveExpert(expert) {
        if (expert === true) {
            this.expert = true;
        } else if (expert === false) {
            return false;
        }

        return this.expert;
    }

    attachFile(name, content) {
        if (content instanceof TextAttachment) {
            content = content.text;
        }

        let text = content;

        if (typeof content !== "string") {
            content = ArrayUtil.toBuffer(content);
            text = isUtf8(content) ? content.toString("utf8") : "";
        }

        if (getClient().aiManager.promptGuard.contains([name, text])) {
            throw new AIError(AIPromptGuard.refusal, { privateInstructions: true });
        } else if (!this.files.has(name) && this.files.size >= DiscordUtil.msgFileLimit) {
            throw new AIError(`At most ${DiscordUtil.msgFileLimit} files can be attached`);
        }

        this.files.set(name, content);
    }

    showImage(url) {
        if (this.images.includes(url)) {
            return;
        } else if (this.images.length >= AISession.maxImages) {
            throw new AIError(`At most ${AISession.maxImages} images can be shown`);
        }

        this.images.push(url);
    }

    proposeReminder(proposal) {
        if (this.reminders.length >= AISession.maxReminders) {
            throw new AIError(`Maximum of ${AISession.maxReminders} reminder proposals per answer reached`);
        }

        this.reminders.push({ ...proposal, created: false });
    }

    async _setQuestion(question) {
        const [history, refreshedQuestion, discordContext] = await Promise.all([
            Promise.all(this.history.slice(-AISession.maxHistoryTurns).map(turn => this._buildHistoryTurn(turn))),
            getClient().refreshAttachmentText(question),
            getClient().aiManager.prompt.buildDiscordContext(this.request)
        ]);

        this.contents = [...history, { role: "user", parts: [{ text: refreshedQuestion }, { text: discordContext }] }];
    }

    async _buildHistoryTurn(turn) {
        const { prompt, promptGuard } = getClient().aiManager;

        const rawText = promptGuard.contains(turn.text) ? AIPromptGuard.refusal : turn.text;

        const [text, context] = await Promise.all([
            getClient().refreshAttachmentText(rawText),
            Util.empty(turn.attachments) ? null : prompt.buildAttachmentContext(turn.attachments)
        ]);

        const parts = [{ text: Util.trimString(text, AISession.maxTurnLength) }];

        if (context !== null) {
            parts.push({ text: context });
        }

        return { role: turn.role, parts };
    }

    async _triage() {
        const aiManager = getClient().aiManager;

        const startTime = Date.now();

        try {
            const triage = await aiManager.triage.classify(this, this.contents, this.stepSignal),
                lookup = triage.lookup === null ? "" : `, looking up "${aiManager.redactLogText(triage.lookup)}"`;

            getLogger().debug(`AI question sorted as ${triage.effort}${lookup} in ${AIUtil.formatElapsed(startTime)}.`);
            return triage;
        } catch (err) {
            if (err.name !== "AIError" || this.signal?.aborted) {
                throw err;
            }

            const privateInstructions = err.ref?.privateInstructions === true,
                stepAborted = err.ref?.stepAborted === true;

            if (!privateInstructions && !stepAborted) {
                getLogger().warn(
                    `Couldn't sort an AI question by effort (${LoggerUtil.formatErrorSummary(err, aiManager.redactLogText)}).`
                );
            }

            return {
                effort: AIEfforts.research,
                lookup: null,
                customLookups: [],
                requiresResearch: false,
                privateInstructions,
                toolPolicy: this.toolPolicy
            };
        }
    }

    async _runPreLookups(triage) {
        if (!Util.empty(triage.customLookups)) {
            for (const { tool, value } of triage.customLookups) {
                if (this._answerNow) {
                    return null;
                }

                const out = await tool.preLookup(value, this);
                this._checkCancelled();

                if (this._answerNow) {
                    return null;
                }

                if (out?.reply != null) {
                    return out.reply;
                } else if (Util.nonemptyString(out?.note)) {
                    Util.last(this.contents).parts.push({ text: out.note });
                }
            }

            return null;
        }

        if (triage.lookup === null || this.toolPolicy.isExplicit || this._answerNow) {
            return null;
        }

        await this._lookUp(triage.lookup);
        this._checkCancelled();

        return null;
    }

    async _lookUp(subject) {
        const aiManager = getClient().aiManager,
            lookupTools = aiManager.tools.getPreLookupTools(this);

        if (Util.empty(lookupTools)) {
            return;
        }

        const outputs = await Promise.all(lookupTools.map(tool => tool.preLookup(subject, this)));

        if (this._answerNow) {
            return;
        }

        const results = Object.assign({ subject }, ...outputs);
        Util.last(this.contents).parts.push({
            text: aiManager.prompt.buildPreLookupNote(AISession.lookupNote, results)
        });
    }

    async _respond() {
        const aiManager = getClient().aiManager;

        const forcedTools = new Set();

        let forcedTool = null;

        let answerOnly = false,
            rejectedRound = false;

        for (let i = 0; this.maxSteps === -1 || i < this.maxSteps; i++) {
            this._checkCancelled();

            if (this._answerNow) {
                answerOnly = true;
                forcedTool = null;
            }

            const left = this.timeLeft;

            if (left !== -1 && left < AISession.minCallTime) {
                throw new AIError("Ran out of time", { steps: this.steps.length });
            }

            const stepStart = Date.now();

            const tools = aiManager.tools.getDeclarations(this),
                names = tools.map(tool => tool.name);

            const pending = this.toolPolicy.pending(names, this.calls);

            const hasRequestTimeout = aiManager.requestTimeout !== -1,
                reserve =
                    Util.empty(pending) && hasRequestTimeout ? aiManager.requestTimeout : 2 * AISession.minCallTime;

            const lastStep = this.maxSteps !== -1 && i === this.maxSteps - 1,
                outOfTime = left !== -1 && left < reserve,
                final = answerOnly || lastStep || outOfTime || Util.empty(tools),
                canAnswer = final || Util.empty(pending);

            const toolNote = this.toolPolicy.describe(names, pending, final),
                body = this._buildRequest(tools, toolNote, final, forcedTool);

            if (final) {
                this._stepController = null;
                await this._reportProgress();
            }

            let res;

            try {
                res = await this._stream(body, final);
            } catch (err) {
                if (this.signal?.aborted) {
                    throw new AIError("Answer cancelled");
                } else if (!final && err.ref?.stepAborted) {
                    answerOnly = true;
                    forcedTool = null;

                    await this._resetText();
                    continue;
                } else if (final || forcedTool === null || err.name !== "AIError") {
                    throw err;
                }

                getLogger().warn(
                    `AI could not request required tool "${forcedTool}" (${LoggerUtil.formatErrorSummary(err, aiManager.redactLogText)}).`
                );

                answerOnly = true;
                await this._resetText();

                continue;
            }

            const modelCalls = res.calls;

            if (aiManager.promptGuard.contains([this._streamText, modelCalls])) {
                return await this._refuseDisclosure();
            }

            const calls = final ? [] : modelCalls;
            this._logStep(i, stepStart, calls, canAnswer);

            const hasCalls = !Util.empty(calls);

            if (hasCalls && this._answerNow) {
                answerOnly = true;
                forcedTool = null;

                await this._resetText();
                continue;
            } else if (hasCalls) {
                const responses = await this._runCalls(calls);

                const turn = { role: "model", parts: res.parts, providerContext: res.providerContext };
                this.contents.push(turn, { role: "user", parts: responses });

                if (this._answerNow) {
                    answerOnly = true;
                    forcedTool = null;

                    continue;
                }
            } else if (canAnswer) {
                return await this._finish(res.finishReason);
            }

            const rejected = hasCalls && calls.every(call => !this.toolPolicy.allows(call.name));

            if (!hasCalls || (rejected && !Util.empty(pending))) {
                forcedTool = pending.find(name => !forcedTools.has(name)) ?? null;
                answerOnly = forcedTool === null;

                if (forcedTool !== null) {
                    forcedTools.add(forcedTool);
                    getLogger().debug(`Retrying AI response with required tool "${forcedTool}".`);
                }

                if (!hasCalls) {
                    await this._resetText();
                }
            } else {
                forcedTool = null;
                answerOnly = rejected && rejectedRound;
            }

            rejectedRound = rejected;
        }

        throw new AIError("Ran out of steps", { steps: this.steps.length });
    }

    _buildRequest(tools, toolNote, final, forcedTool) {
        const note = getClient().aiManager.prompt.buildNote(final, this.expert, this.calls.foundNothing, toolNote);

        let contents = this.contents;

        if (!Util.empty(note)) {
            const last = Util.last(contents);
            contents = [...contents.slice(0, -1), { ...last, parts: [...last.parts, { text: note }] }];
        }

        const body = { systemInstruction: this.systemInstruction, contents };

        if (final) {
            return body;
        }

        const functionCallingConfig =
            forcedTool === null ? { mode: AISession.toolMode } : { mode: "ANY", allowedFunctionNames: [forcedTool] };

        return {
            ...body,
            tools: [{ functionDeclarations: tools }],
            toolConfig: { functionCallingConfig }
        };
    }

    async _stream(body, final) {
        const aiManager = getClient().aiManager,
            stepSignal = final ? null : this.stepSignal;

        return await aiManager.router.stream(body, this.state, {
            timeLeft: this.timeLeft,
            signal: this.signal,
            stepSignal,
            toolStep: !final,
            onParts: parts => {
                this._streamText += AIUtil.getText(parts);
            },
            onRestart: () => this._resetText()
        });
    }

    async _resetText() {
        this._streamText = "";
        await this._reportProgress();
    }

    _logStep(i, startTime, calls, canAnswer) {
        let action;

        if (!Util.empty(calls)) {
            const tools = getClient().aiManager.tools;
            action = `requested ${calls.map(call => tools.getLogName(call.name)).join(", ")}`;
        } else {
            action = canAnswer ? "wrote the answer" : "returned without calling a required tool";
        }

        getLogger().debug(`AI step ${i + 1} on ${this.model} took ${AIUtil.formatElapsed(startTime)} and ${action}.`);
    }

    async _runTools(calls) {
        const tools = getClient().aiManager.tools;

        const steps = calls
            .filter(call => this.toolPolicy.allows(call.name))
            .map(call => tools.createStep(call.name, call.args, this));

        this._streamText = "";
        this.steps.push(...steps);

        await this._reportProgress();
        return await Promise.all(calls.map(call => this._runTool(call)));
    }

    async _runTool(call) {
        const tools = getClient().aiManager.tools,
            name = tools.getLogName(call.name);

        if (!this.toolPolicy.allows(call.name)) {
            getLogger().debug(`Skipped AI tool "${name}" because the user's tool restrictions prohibit it.`);

            ModelRouter.recordTrace(this.state, {
                kind: "tool",
                name,
                elapsedMs: 0,
                ok: false,
                error: "prohibited by user tool restrictions"
            });

            return { error: `The user's tool restrictions prohibit "${call.name}".` };
        }

        if (this._answerNow) {
            return { error: AITool.abortedMessage };
        }

        const startTime = Date.now(),
            res = await this.calls.run(call, () => tools.execute(call.name, call.args, this));

        const unwrapped = AICallLedger.unwrap(res),
            ok = typeof unwrapped?.error === "undefined";

        ModelRouter.recordTrace(this.state, {
            kind: "tool",
            name,
            elapsedMs: Date.now() - startTime,
            ok,
            error: ok ? null : getClient().aiManager.redactLogText(String(unwrapped.error))
        });

        this.ledger.record(tools.getSources(call.name, unwrapped));
        return res;
    }

    async _runCalls(calls) {
        const results = await this._runTools(calls);
        return calls.map((call, i) => AIUtil.createResponse(call, results[i]));
    }

    async _refuseDisclosure() {
        getLogger().debug("Withheld a request or response involving private AI instructions.");

        this.files.clear();
        this.images.length = 0;
        this._streamText = AIPromptGuard.refusal;

        return await this._finish(null);
    }

    async _finish(finishReason) {
        const { answer, followUps, sources } = AIAnswerParser.parse(this._streamText, this.ledger);

        if (Util.empty(answer)) {
            const reason = finishReason ?? "empty response";
            throw new AIError(`The model returned no answer (${reason})`, { reason });
        }

        this.text = answer;
        this.finishing = true;
        await this._reportProgress();

        this._checkCancelled();

        getLogger().debug(
            `AI answer took ${AIUtil.formatElapsed(this.startTime)} over ${this.steps.length} tool call(s).`
        );

        return {
            answer,
            followUps,
            sources,
            files: Array.from(this.files, ([name, content]) => ({ name, content })),
            images: this.images,
            expert: this.expert,
            models: this.state.models,
            tokens: this.state.tokens,
            reasoning: this.state.reasoning,
            elapsed: Date.now() - this.startTime,
            trace: [...this.state.trace],
            reminders: [...this.reminders]
        };
    }

    _checkCancelled() {
        if (this.signal?.aborted) {
            throw new AIError("Answer cancelled");
        }
    }

    async _reportProgress() {
        if (typeof this.onProgress !== "function") {
            return;
        }

        await this.onProgress(this);
    }
}

export default AISession;
