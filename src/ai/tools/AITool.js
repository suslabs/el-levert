import AIPhases from "../../structures/ai/AIPhases.js";
import AIEfforts from "../../structures/ai/AIEfforts.js";

import { getClient, getLogger } from "../../LevertClient.js";

import Util from "../../util/Util.js";
import ArrayUtil from "../../util/ArrayUtil.js";
import LoggerUtil from "../../util/LoggerUtil.js";
import TypeTester from "../../util/TypeTester.js";
import AIUtil from "../../util/ai/AIUtil.js";

import AIError from "../../errors/AIError.js";

class AITool {
    static info = null;

    static expectedErrors = new Set([
        "AIError",
        "UtilError",
        "TagError",
        "VMError",
        "KnowledgeSourceError",
        "ModpackError",
        "OCError",
        "AxiosError"
    ]);
    static maxStatusArgLength = 60;
    static maxCalls = Infinity;

    static quick = false;
    static resultFields = null;
    static sourceField = "source";

    static hasBaseFindings(res) {
        return TypeTester.isObject(res) && typeof res.error === "undefined" && res.found !== false;
    }

    constructor() {
        const info = this.constructor.info;

        if (!TypeTester.isObject(info)) {
            throw new AIError("Tool must have info");
        } else if (!Util.nonemptyString(info.name)) {
            throw new AIError("Tool must have a name");
        } else if (!Util.nonemptyString(info.description)) {
            throw new AIError("Tool must have a description");
        } else if (!Util.nonemptyString(info.emoji)) {
            throw new AIError("Tool must have an emoji");
        } else if (!AIPhases.has(info.phase)) {
            throw new AIError("Tool must have a valid phase");
        } else if (typeof this.execute !== "function") {
            throw new AIError("Child class must have an execute function");
        } else if (typeof this.getStatus !== "function") {
            throw new AIError("Child class must have a getStatus function");
        }

        this.enabled = true;

        this._childLoad = this.load;
        this.load = this._load.bind(this);

        this._childIsAvailable = this.isAvailable;
        this.isAvailable = this._isAvailable.bind(this);

        this._childExecute = this.execute;
        this.execute = this._execute.bind(this);
    }

    get name() {
        return this.constructor.info.name;
    }

    get phase() {
        return this.constructor.info.phase;
    }

    get declaration() {
        const { name, description, parameters } = this.constructor.info;
        return typeof parameters === "undefined" ? { name, description } : { name, description, parameters };
    }

    requireString(args, name) {
        const value = String(args[name] ?? "").trim();

        if (Util.empty(value)) {
            throw new AIError(`${name} is required`);
        }

        return value;
    }

    getLimit(args, maxLimit = this.constructor.maxLimit) {
        const raw = args.limit == null ? this.constructor.defaultLimit : Math.trunc(Number(args.limit)),
            limit = Number.isFinite(raw) ? raw : this.constructor.defaultLimit;

        return Util.clamp(limit, 1, maxLimit);
    }

    formatArg(value) {
        return Util.trimString(String(value ?? "").replaceAll("\n", " "), AITool.maxStatusArgLength);
    }

    createStep(args) {
        return {
            phase: this.phase,
            emoji: this.constructor.info.emoji,
            status: this.getStatus(args)
        };
    }

    hasFindings(res) {
        if (!AITool.hasBaseFindings(res)) {
            return false;
        } else if (res.truncated === true && typeof res.found === "boolean") {
            return res.found;
        }

        const fields = this.constructor.resultFields;
        return Util.empty(fields) || fields.some(key => Array.isArray(res[key]) && !Util.empty(res[key]));
    }

    getSources(res) {
        if (!this.hasFindings(res)) {
            return [];
        } else if (res.truncated === true && Array.isArray(res.sources)) {
            return res.sources;
        }

        const field = this.constructor.sourceField;

        if (!Util.nonemptyString(field)) {
            return [];
        }

        const listFields = this.constructor.resultFields;

        if (!Util.empty(listFields)) {
            const entries = listFields.flatMap(key => ArrayUtil.guaranteeArray(res[key], null, true));
            return ArrayUtil.unique(
                entries.map(entry => (TypeTester.isObject(entry) ? entry[field] : null)).filter(Util.nonemptyString)
            );
        }

        return Util.nonemptyString(res[field]) ? [res[field]] : [];
    }

    _limitOutput(out) {
        const text = JSON.stringify(out ?? null),
            maxOutput = getClient().aiManager.maxToolOutput;

        if (text.length <= maxOutput) {
            return out;
        }

        const sources = this.getSources(out),
            limited = {
                truncated: true,
                found: this.hasFindings(out),
                partial: text.slice(0, maxOutput)
            };

        if (!Util.empty(sources)) {
            limited.sources = sources;
        }

        return limited;
    }

    async _load(...args) {
        if (!this.enabled) {
            return false;
        }

        if (typeof this._childLoad === "function" && (await this._childLoad(...args)) === false) {
            this.enabled = false;
        }

        return this.enabled;
    }

    _isAvailable(session) {
        if (!this.enabled || (session.effort === AIEfforts.quick && !this.constructor.quick)) {
            return false;
        } else if (typeof this._childIsAvailable !== "function") {
            return true;
        }

        return this._childIsAvailable(session);
    }

    async _execute(args, session) {
        const aiManager = getClient().aiManager;

        if (getLogger().isDebugEnabled()) {
            getLogger().debug(`AI tool "${this.name}" called with args:${aiManager.formatLog(args)}`);
        }

        const startTime = Date.now();

        let out;

        try {
            out = await this._childExecute(args, session);
        } catch (err) {
            if (!AITool.expectedErrors.has(err.name)) {
                getLogger().error(
                    `AI tool "${this.name}" failed (${LoggerUtil.formatErrorSummary(err, aiManager.redactLogText)}).`
                );
            }

            out = { error: err.message };
        }

        getLogger().debug(`AI tool "${this.name}" took ${AIUtil.formatElapsed(startTime)}.`);

        if (getLogger().isDebugEnabled()) {
            getLogger().debug(`AI tool "${this.name}" returned:${aiManager.formatLog(out)}`);
        }

        return this._limitOutput(out);
    }
}

export default AITool;
