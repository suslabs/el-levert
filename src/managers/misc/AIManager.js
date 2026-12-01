import Manager from "../Manager.js";
import ModelRouter from "../../ai/ModelRouter.js";
import Providers from "../../ai/providers/index.js";
import AISession from "../../ai/AISession.js";
import AIToolRegistry from "../../ai/AIToolRegistry.js";
import AIPrompt from "../../ai/AIPrompt.js";
import AIPromptGuard from "../../ai/AIPromptGuard.js";
import AITriage from "../../ai/AITriage.js";
import WebSearcher from "../../ai/search/WebSearcher.js";
import PageReader from "../../ai/search/PageReader.js";
import { loadStealthBrowser } from "../../ai/browser/index.js";
import AISourceRegistry from "../../ai/sources/AISourceRegistry.js";
import Sources from "../../sources/Sources.js";
import PromptLoader from "../../loaders/ai/PromptLoader.js";

import { getConfig, getLogger } from "../../LevertClient.js";

import Util from "../../util/Util.js";
import ArrayUtil from "../../util/ArrayUtil.js";
import LoggerUtil from "../../util/LoggerUtil.js";
import ObjectUtil from "../../util/ObjectUtil.js";
import RateLimiter from "../../util/misc/RateLimiter.js";
import TimedStore from "../../util/misc/TimedStore.js";
import HTTPUtil from "../../util/vm/HTTPUtil.js";
import AIUtil from "../../util/ai/AIUtil.js";

import AIError from "../../errors/AIError.js";

class AIManager extends Manager {
    static $name = "aiManager";
    static loadPriority = 4;

    static promptNames = ["system", "triage", "inspectImage"];

    static defaultProvider = "gemini";
    static conversationSweepInterval = 30 * Util.durationMillis.second;

    static getKeys(auth) {
        auth = ObjectUtil.guaranteeObject(auth);
        const suffix = "Key";

        return Object.fromEntries(
            Object.entries(auth)
                .filter(([name]) => name.endsWith(suffix))
                .map(([name, value]) => [
                    name.slice(0, -suffix.length),
                    ArrayUtil.unique(ArrayUtil.guaranteeArray(value, null, true).filter(Util.nonemptyString))
                ])
        );
    }

    constructor(enabled, keys, sources = Sources) {
        super(enabled);

        this.sourceDefinitions = sources;
        this.keys = ObjectUtil.guaranteeObject(keys);
    }

    async load() {
        const aiConfig = getConfig().ai;

        this.maxSteps = Util.normalizeLimit(aiConfig.maxSteps);
        this.quickMaxSteps = aiConfig.quickMaxSteps;
        this.timeLimit = Util.normalizeLimit(aiConfig.timeLimit);
        this.unlimitedTimeForAdmins = aiConfig.unlimitedTimeForAdmins;

        this.requestTimeout = Util.normalizeLimit(aiConfig.requestTimeout);
        this.maxToolOutput = aiConfig.maxToolOutput;

        const http = HTTPUtil.createAxiosClient(
            {
                allowLocalhostRequests: aiConfig.allowLocalhostRequests,
                maxDownloadSize: aiConfig.maxDownloadSize
            },
            AIError
        );

        const parsedModels = AIManager._parseModels(aiConfig.models),
            providers = this._createProviders(aiConfig, http, parsedModels);

        if (Util.empty(providers)) {
            getLogger().error("AI is unavailable because no AI backend could be loaded.");
            this.enabled = false;
            return;
        }

        const usable = AIManager._getUsableModels(parsedModels, providers);

        if (Util.empty(usable)) {
            getLogger().error("AI is unavailable because none of the configured AI models have an API key.");
            this.enabled = false;
            return;
        }

        const prompts = await this._loadPrompts(aiConfig.promptsPath);

        if (prompts === null) {
            this.enabled = false;
            return;
        }

        this.prompts = prompts;
        this.http = http;
        this.rateLimiter = new RateLimiter(aiConfig.maxRequests, aiConfig.rateLimitWindow);
        this.conversations = new TimedStore({
            ttl: getConfig().interactionTimeout,
            sweepInterval: AIManager.conversationSweepInterval
        });

        this.promptGuard = new AIPromptGuard(Object.values(this.prompts));
        const secrets = Object.values(this.keys).flat();
        this.redactLogText = text =>
            this.promptGuard.contains(text) ? "[redacted private prompt]" : LoggerUtil.redactText(text, secrets);

        this.router = new ModelRouter(this.http, providers, usable, {
            ...aiConfig,
            redactLogText: this.redactLogText
        });
        this.prompt = new AIPrompt(`${AIPromptGuard.instruction}\n\n${this.prompts.system}`);
        this.triage = new AITriage(this.prompts.triage);
        this.browser = await AIManager._loadBrowser(aiConfig.allowLocalhostRequests);
        this.pageReader = new PageReader(this.http, this.browser);
        this.webSearcher = new WebSearcher(this.http, this.browser, this.pageReader, this.keys);

        this.sources = new AISourceRegistry(this.http, aiConfig.requestTimeout);
        await this.sources.load(this.sourceDefinitions);

        this.tools = new AIToolRegistry();
        await this.tools.load(this);
    }

    async unload() {
        this.rateLimiter?.destroy();
        this.conversations?.destroy();
        this.router?.destroy();
        this.webSearcher?.destroy();
        await this.browser?.close();
    }

    getConversation(msgId) {
        if (!this.enabled || !Util.nonemptyString(msgId)) {
            return null;
        }

        return this.conversations.get(msgId) ?? null;
    }

    saveConversation(msgId, conversation) {
        if (!this.enabled || !Util.nonemptyString(msgId) || conversation == null) {
            return false;
        }

        this.conversations.set(msgId, conversation);
        return true;
    }

    async ask(question, request, options) {
        const session = new AISession(request, options);
        return await session.run(question);
    }

    formatLog(value) {
        if (this.promptGuard.contains(value)) {
            value = "[redacted private prompt]";
        }

        return LoggerUtil.formatLog(value, undefined, undefined, this.redactLogText);
    }

    static _parseModels(models) {
        const providerNames = Object.keys(Providers);
        return models.map(id => ModelRouter.parseModel(id, providerNames, AIManager.defaultProvider));
    }

    static _getUsableModels(models, providers) {
        const [usable, skipped] = ArrayUtil.split(models, spec => !providers.has(spec.provider));

        if (!Util.empty(skipped)) {
            getLogger().warn(`Skipping AI models without an API key: ${skipped.map(spec => spec.id).join(", ")}`);
        }

        return usable;
    }

    static async _loadBrowser(allowLocalhostRequests) {
        const StealthBrowser = await loadStealthBrowser();

        if (StealthBrowser === null) {
            getLogger().error(
                'Cannot initialize "browser" search backend: optional browser dependencies could not be loaded.'
            );
            return null;
        }

        return new StealthBrowser(allowLocalhostRequests);
    }

    _createProviders(config, http, parsedModels) {
        const providers = new Map(),
            configuredProviders = new Set(parsedModels.map(spec => spec.provider));

        const thinking = {
            gemini: { thinkingLevel: config.thinkingLevel, toolThinkingLevel: config.toolThinkingLevel },
            openrouter: { thinkingLevel: config.openrouterThinkingLevel }
        };

        for (const [name, providerClass] of Object.entries(Providers)) {
            const keys = this.keys[name] ?? [];

            if (!Util.empty(keys)) {
                const options = { endpoint: config.endpoints[name], ...thinking[name] };
                providers.set(name, new providerClass(http, keys, options));
            } else if (
                configuredProviders.has(name) ||
                (Util.empty(configuredProviders) && name === AIManager.defaultProvider)
            ) {
                getLogger().error(AIUtil.formatMissingKey(`"${name}" AI provider`, `${name}Key`));
            }
        }

        return providers;
    }

    async _loadPrompts(promptsPath) {
        const [prompts] = await new PromptLoader(promptsPath, getLogger()).load();

        const missing = AIManager.promptNames.filter(name => !Util.nonemptyString(prompts[name]));

        if (!Util.empty(missing)) {
            getLogger().error(`AI is unavailable because prompt files are missing: ${missing.join(", ")}.`);
            return null;
        }

        return prompts;
    }
}

export default AIManager;
