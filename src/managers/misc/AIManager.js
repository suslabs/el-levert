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
import AuthLoader from "../../loaders/config/AuthLoader.js";
import PromptLoader from "../../loaders/ai/PromptLoader.js";

import { getConfig, getLogger } from "../../LevertClient.js";

import Util from "../../util/Util.js";
import ArrayUtil from "../../util/ArrayUtil.js";
import LoggerUtil from "../../util/LoggerUtil.js";
import ObjectUtil from "../../util/ObjectUtil.js";
import AbortContext from "../../util/misc/AbortContext.js";
import FunctionUtil from "../../util/misc/FunctionUtil.js";
import RateLimiter from "../../util/misc/RateLimiter.js";
import TimedStore from "../../util/misc/TimedStore.js";
import HTTPUtil from "../../util/vm/HTTPUtil.js";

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
                    ArrayUtil.unique(ArrayUtil.compactStrings(value))
                ])
        );
    }

    constructor(enabled, keys) {
        super(enabled);

        this.keys = ObjectUtil.guaranteeObject(keys);

        this.http = null;
        this.rateLimiter = null;
        this.conversations = null;
        this.router = null;
        this.webSearcher = null;
        this.browser = null;

        this.prompts = null;
        this.promptGuard = null;
        this.redactLogText = null;
        this.prompt = null;
        this.triage = null;
        this.pageReader = null;
        this.tools = null;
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

        http.interceptors.request.use(reqConfig => HTTPUtil.applyRequestDefaults(reqConfig, AbortContext.get()));

        const parsedModels = AIManager._parseModels(aiConfig.models),
            providers = this._createProviders(aiConfig, http, parsedModels);

        if (Util.empty(providers)) {
            HTTPUtil.destroyAxiosClient(http);

            getLogger().error("AI is unavailable because no AI backend could be loaded.");
            this.enabled = false;

            return;
        }

        const usable = AIManager._getUsableModels(parsedModels, providers);

        if (Util.empty(usable)) {
            HTTPUtil.destroyAxiosClient(http);

            getLogger().error("AI is unavailable because none of the configured AI models have an API key.");
            this.enabled = false;

            return;
        }

        const prompts = await this._loadPrompts(aiConfig.promptsPath);

        if (prompts === null) {
            HTTPUtil.destroyAxiosClient(http);

            this.enabled = false;
            return;
        }

        try {
            this.prompts = prompts;
            this.http = http;
            this.rateLimiter = new RateLimiter(aiConfig.maxRequests, aiConfig.rateLimitWindow);

            this.conversations = new TimedStore({
                ttl: getConfig().commands.interactionTimeout,
                sweepInterval: AIManager.conversationSweepInterval
            });

            this.promptGuard = new AIPromptGuard(Object.values(this.prompts), getConfig().botName);

            const secrets = Object.values(this.keys).flat();
            this.redactLogText = text =>
                this.promptGuard.contains(text) ? "[redacted private prompt]" : LoggerUtil.redactText(text, secrets);

            this.router = new ModelRouter(this.http, providers, usable, {
                ...aiConfig,
                redactLogText: this.redactLogText
            });

            this.prompt = new AIPrompt(`${AIPromptGuard.instruction}\n\n${this.prompts.system}`);
            this.triage = new AITriage(this.prompts.triage);
            this.browser = await this._loadBrowser(aiConfig.allowLocalhostRequests);
            this.pageReader = new PageReader(this.http, this.browser);
            this.webSearcher = new WebSearcher(this.http, this.browser, this.pageReader, this.keys);

            this.tools = new AIToolRegistry();
            await this.tools.load(this);
        } catch (err) {
            await this.unload();
            throw err;
        }
    }

    async unload() {
        this.rateLimiter?.destroy();
        this.rateLimiter = null;

        this.conversations?.destroy();
        this.conversations = null;

        this.router?.destroy();
        this.router = null;

        this.webSearcher?.destroy();
        this.webSearcher = null;

        HTTPUtil.destroyAxiosClient(this.http);
        this.http = null;

        this.prompts = null;
        this.promptGuard = null;
        this.redactLogText = null;
        this.prompt = null;
        this.triage = null;
        this.pageReader = null;
        this.tools = null;

        try {
            await this.browser?.close();
        } finally {
            this.browser = null;
        }
    }

    getConversation(msgId) {
        if (!this.enabled || this.conversations === null) {
            return null;
        }

        if (!Util.nonemptyString(msgId)) {
            return null;
        }

        return this.conversations.get(msgId) ?? null;
    }

    saveConversation(msgId, conversation) {
        if (!this.enabled || this.conversations === null) {
            return false;
        }

        if (!Util.nonemptyString(msgId) || conversation == null) {
            return false;
        }

        this.conversations.set(msgId, conversation);
        return true;
    }

    async ask(question, request, options) {
        options = ObjectUtil.guaranteeObject(options);

        const session = new AISession(request, options);
        FunctionUtil.call(options.onSession, session);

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
        return models.map(id => ModelRouter.parseModel(id, providerNames, this.defaultProvider));
    }

    static _getUsableModels(models, providers) {
        const [usable, skipped] = ArrayUtil.split(models, spec => !providers.has(spec.provider));

        if (!Util.empty(skipped)) {
            getLogger().warn(`Skipping AI models without an API key: ${skipped.map(spec => spec.id).join(", ")}`);
        }

        return usable;
    }

    _createProviders(config, http, parsedModels) {
        const providers = new Map(),
            configuredProviders = new Set(parsedModels.map(spec => spec.provider));

        for (const [name, providerClass] of Object.entries(Providers)) {
            const keys = this.keys[name] ?? [];

            if (!Util.empty(keys)) {
                const options = providerClass.getOptions(config);
                providers.set(name, new providerClass(http, keys, options));
            } else if (
                configuredProviders.has(name) ||
                (Util.empty(configuredProviders) && name === AIManager.defaultProvider)
            ) {
                getLogger().error(AuthLoader.formatMissingKey(`"${name}" AI provider`, `${name}Key`));
            }
        }

        return providers;
    }

    async _loadPrompts(promptsPath) {
        const [prompts] = await new PromptLoader(promptsPath, getLogger()).load(),
            missing = AIManager.promptNames.filter(name => !Util.nonemptyString(prompts[name]));

        if (!Util.empty(missing)) {
            getLogger().error(`AI is unavailable because prompt files are missing: ${missing.join(", ")}.`);
            return null;
        }

        return prompts;
    }

    async _loadBrowser(allowLocalhostRequests) {
        const StealthBrowser = await loadStealthBrowser();

        if (StealthBrowser === null) {
            getLogger().error(
                'Cannot initialize "browser" search backend: optional browser dependencies could not be loaded.'
            );

            return null;
        }

        return new StealthBrowser(allowLocalhostRequests);
    }
}

export default AIManager;
