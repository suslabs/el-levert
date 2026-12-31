import DiscordClient from "./client/DiscordClient.js";
import DiscordReplySender from "./client/reply/DiscordReplySender.js";

import version from "../version.js";

import createLogger from "./logger/createLogger.js";
import getDefaultLoggerConfig from "./logger/DefaultLoggerConfig.js";
import ChannelTransport from "./logger/discord/ChannelTransport.js";
import WebhookTransport from "./logger/discord/WebhookTransport.js";
import getDefaultDiscordConfig from "./logger/discord/DefaultDiscordConfig.js";

import Managers from "./managers/index.js";
import Handlers from "./handlers/index.js";
import MessageHandler from "./handlers/discord/MessageHandler.js";
import VMs from "./vm/index.js";

import wrapEvent from "./client/wrapEvent.js";
import { registerGlobalErrorHandler, removeGlobalErrorHandler } from "./client/GlobalErrorHandler.js";

import MessageDispatcher from "./client/MessageDispatcher.js";
import InteractionDispatcher from "./client/InteractionDispatcher.js";

import { setClient } from "./client/clientInstance.js";

import Util from "./util/Util.js";
import TypeTester from "./util/TypeTester.js";
import ArrayUtil from "./util/ArrayUtil.js";
import ObjectUtil from "./util/ObjectUtil.js";
import ModuleUtil from "./util/misc/ModuleUtil.js";
import FunctionUtil from "./util/misc/FunctionUtil.js";
import Benchmark from "./util/misc/Benchmark.js";

import ClientError from "./errors/ClientError.js";

let token = null,
    aiKeys = null,
    vmHttpPrivateKey;

class LevertClient extends DiscordClient {
    static minPriority = -999;
    static maxPriority = 999;

    constructor(auth, configs) {
        super();

        setClient(this);

        this.version = version;
        this.setAuth(auth);
        this.setConfigs(configs);

        this._lifecycle = {
            startLock: false,
            stopLock: false,
            restartLock: false
        };

        this._setStopped();

        this.components = new Map();
        this.logger = null;

        this._setupLogger();
    }

    get started() {
        return this._started;
    }

    get startedAt() {
        return this._startedAt;
    }

    get uptime() {
        return this.started ? Util.timeDelta(this.startedAt, Date.now()) : 0;
    }

    isBridgeBot(id) {
        if (TypeTester.isObject(id)) {
            ({ id } = id);
        }

        if (!this.useBridgeBot || id == null) {
            return false;
        } else {
            return this.config.bridgeBotIds.includes(id);
        }
    }

    setConfigs(configs) {
        if (configs == null) {
            throw new ClientError("Config cannot be undefined");
        }

        const config = configs.config ?? {},
            reactions = configs.reactions ?? {},
            modpacks = configs.modpacks ?? {};

        this.config = config;
        this.reactions = reactions;
        this.modpacks = modpacks;
        this.replyDelivery = new DiscordReplySender(config);

        this.setOptions({
            wrapEvents: this.config.wrapEvents,
            eventsDir: config.eventsPath,
            pingReply: config.pingReply,
            mentionUsers: config.mentionUsers
        });
    }

    setAuth(auth) {
        if (auth == null) {
            throw new ClientError("Auth config cannot be undefined");
        }

        token = auth.token;
        this.owner = auth.owner;

        aiKeys = Managers.aiManager.getKeys(auth);
        vmHttpPrivateKey = auth.httpPrivateKey;
    }

    loadComponents(groupName, barrel, ctorArgs, options) {
        ctorArgs = ObjectUtil.guaranteeObject(ctorArgs);
        options = ObjectUtil.guaranteeObject(options);

        const showLogMessages = options.showLogMessages ?? true,
            showLoadingMessages = options.showLoadingMessages ?? true;

        let collectionName, orderedName;
        ({ groupName, collectionName, orderedName } = this._getCompsName(groupName, options));

        const groupInfo = this.components.get(groupName) ?? {};

        if (groupInfo.loaded) {
            throw new ClientError(`"${groupName}" component group is already loaded`, { groupName });
        }

        if (showLogMessages) {
            this.logger.info(`Initializing "${groupName}" components...`);
        }

        const components = Object.entries(barrel);

        for (const [compName, compClass] of components) {
            const compLoadPriority = compClass.loadPriority;

            if (TypeTester.outOfRange(LevertClient.minPriority, LevertClient.maxPriority, compLoadPriority)) {
                throw new ClientError(`Invalid load priority ${compLoadPriority} for component "${compName}"`, {
                    compName,
                    compLoadPriority
                });
            } else {
                compClass.loadPriority ??= LevertClient.maxPriority;
            }
        }

        components.sort(([, a], [, b]) => a.loadPriority - b.loadPriority);

        for (const [compName, args] of Object.entries(ctorArgs)) {
            const finalArgs = {
                enabled: true,
                args: []
            };

            if (typeof args === "boolean") {
                finalArgs.enabled = args;
            } else if (Array.isArray(args)) {
                finalArgs.args = args;
            } else if (TypeTester.isObject(args)) {
                Object.assign(finalArgs, args);
            } else {
                throw new ClientError("Invalid constructor args", args);
            }

            ctorArgs[compName] = finalArgs;
        }

        const enabledComps = components.filter(([compName]) => {
            if (typeof ctorArgs[compName] === "undefined") {
                throw new ClientError(`Constructor arguments are missing for component "${compName}"`, {
                    compName
                });
            }

            return ctorArgs[compName].enabled;
        });

        const compInstances = enabledComps.map(([compName, compClass]) => {
            const compArgs = ctorArgs[compName].args;

            if (!Array.isArray(compArgs)) {
                throw new ClientError(`Invalid constructor args for component "${compName}"`, { compName });
            }

            return [compName, new compClass(...compArgs)];
        });

        for (const [compName, compInst] of compInstances) {
            const compPriority = compInst.priority;

            if (TypeTester.outOfRange(LevertClient.minPriority, LevertClient.maxPriority, compPriority)) {
                throw new ClientError(`Invalid handler priority ${compPriority} for component "${compName}"`, {
                    compName,
                    compPriority
                });
            } else {
                compInst.priority ??= LevertClient.minPriority;
            }
        }

        const compList = compInstances.map(([, compInst]) => compInst).sort((a, b) => b.priority - a.priority);

        for (const compName of Object.keys(ctorArgs)) {
            if (ctorArgs[compName].enabled && typeof barrel[compName] === "undefined") {
                this.logger.warn(
                    `Component "${compName}" specified in constructor args was not found in the available components.`
                );
            }
        }

        Object.assign(groupInfo, {
            collectionName,
            orderedName,
            loaded: false
        });

        this.components.set(groupName, groupInfo);

        this[collectionName] = Object.fromEntries(compInstances);
        this[orderedName] = compList;

        const loadingStarted = () => {
            if (showLoadingMessages) {
                this.logger.info(`Loading ${collectionName}...`);
            }
        };

        const loadingFinished = () => {
            FunctionUtil.call(options.postLoad);

            if (showLogMessages) {
                this.logger.info(`Loaded ${collectionName}.`);
            }

            groupInfo.loaded = true;
            return groupInfo;
        };

        let failedComp = null;

        const loadingFailed = err =>
            this._handleComponentLoadFailure(groupName, groupInfo, compInstances, failedComp, showLogMessages, err);

        const compLoading = compName => {
            if (showLogMessages && showLoadingMessages) {
                this.logger.info(`Loading ${groupName}: ${compName}...`);
            }
        };

        const compLoaded = (compName, compInst) => {
            if (showLogMessages) {
                this.logger.info(`Loaded ${groupName}: ${compName}`);
            }

            this[compName] = compInst;
        };

        const loadComponent = ([compName, compInst]) => {
            compLoading(compName);
            failedComp = [compName, compInst];

            const onLoaded = () => {
                failedComp = null;
                compLoaded(compName, compInst);
            };

            return Util.maybeAsyncThen(() => compInst.load(), onLoaded);
        };

        loadingStarted();

        return Util.maybeAsyncThen(
            () => ArrayUtil.maybeAsyncForEach(compInstances, loadComponent),
            loadingFinished,
            loadingFailed
        );
    }

    unloadComponents(groupName, options) {
        options = ObjectUtil.guaranteeObject(options);

        const showLogMessages = options.showLogMessages ?? true,
            showUnloadingMessages = options.showUnloadingMessages ?? true;

        let groupInfo;
        ({ info: groupInfo, groupName } = this._getCompsInfo(groupName));

        const failures = [];

        const unloadingStarted = () => {
            if (showLogMessages) {
                this.logger.info(`Unloading ${groupInfo.collectionName}...`);
            }
        };

        const unloadingFinished = () => {
            ArrayUtil.wipeArray(this[groupInfo.orderedName]);

            delete this[groupInfo.collectionName];
            delete this[groupInfo.orderedName];

            FunctionUtil.call(options.postUnload);

            if (showLogMessages) {
                this.logger.info(`Unloaded ${groupInfo.collectionName}.`);
            }

            this.components.delete(groupName);

            groupInfo.loaded = false;

            if (!Util.empty(failures)) {
                throw Util.single(failures)
                    ? Util.first(failures)
                    : new AggregateError(failures, "Component unload failed");
            }

            return groupInfo;
        };

        const compUnloading = compName => {
            if (showLogMessages && showUnloadingMessages) {
                this.logger.info(`Unloading ${groupName}: ${compName}`);
            }
        };

        const compUnloaded = compName => {
            if (showLogMessages) {
                this.logger.info(`Unloaded ${groupName}: ${compName}`);
            }

            delete this[compName];
        };

        const unloadComponent = (compName, compInst) => {
            compUnloading(compName);
            return Util.maybeAsyncThen(
                () => compInst.unload(),
                () => compUnloaded(compName),
                err => {
                    failures.push(err);
                    delete this[compName];
                }
            );
        };

        unloadingStarted();

        return Util.maybeAsyncThen(
            () => ObjectUtil.wipeObject(this[groupInfo.collectionName], unloadComponent, { reverse: true }),
            unloadingFinished
        );
    }

    checkComponent(groupName, compName, options) {
        options = ObjectUtil.guaranteeObject(options);

        const throwErrors = options.throwErrors ?? true,
            msgName = options.altName ?? compName;

        let groupInfo, groupLoaded;
        ({ info: groupInfo, loaded: groupLoaded, groupName } = this._getCompsInfo(groupName));

        let component;

        let msg;

        if (!groupLoaded) {
            msg = `"${groupName}" component group isn't loaded`;
        } else {
            const collection = this[groupInfo.collectionName];
            component = collection[compName];

            if (typeof component === "undefined") {
                msg = `${msgName} isn't initialized`;
            } else if (!component.enabled) {
                msg = `${msgName} isn't enabled`;
            }
        }

        if (throwErrors) {
            return typeof msg === "undefined"
                ? component
                : (() => {
                      throw new ClientError(msg);
                  })();
        } else {
            return msg ?? false;
        }
    }

    async start() {
        if (this._isLifecycleLocked() || this.started) {
            return;
        }

        this._setLifecycleLock("start", true);

        try {
            return await this._startBot();
        } finally {
            this._setLifecycleLock("start", false);
        }
    }

    async stop(kill = false) {
        if (this._isLifecycleLocked() || !this.started) {
            return;
        }

        this._setLifecycleLock("stop", true);

        try {
            return await this._stopBot(kill);
        } finally {
            this._setLifecycleLock("stop", false);
        }
    }

    async restart(configs) {
        if (this._isLifecycleLocked() || !this.started) {
            return;
        }

        this._setLifecycleLock("restart", true);

        try {
            return await this._restartBot(configs);
        } finally {
            this._setLifecycleLock("restart", false);
        }
    }

    silenceDiscordTransports(silent = true) {
        const { channelTransport, webhookTransport } = this._getDiscordTransports();

        if (typeof channelTransport !== "undefined") {
            channelTransport.silent = silent;
        }

        if (typeof webhookTransport !== "undefined") {
            webhookTransport.silent = silent;
        }
    }

    onKill() {
        this._logStoppedTime();
        this._deleteLogger();
    }

    _setStarted() {
        this._started = true;
        this._startedAt = Date.now();
    }

    _setStopped() {
        this._started = false;
        this._startedAt = -1;
    }

    _setOtherConfigs() {
        delete this.bridgeBotExp;
        delete this.bridgeBotExps;

        this.useBridgeBot = this.config.useBridgeBot ?? false;
        this.individualBridgeBotFormats = this.config.individualBridgeBotFormats ?? false;

        if (!this.useBridgeBot) {
            return;
        }

        if (this.individualBridgeBotFormats) {
            this.bridgeBotExps = this.config.bridgeBotExps;
        } else {
            this.bridgeBotExp = this.config.bridgeBotExp;
        }
    }

    _setupLogger() {
        this._deleteLogger();

        const logFile = this.config.logFile,
            logLevel = this.config.logLevel;

        const config = getDefaultLoggerConfig(this.config.botName, logFile, true, logLevel);
        config.debugLogRetentionDays = this.config.debugLogRetentionDays;
        this.logger = createLogger(config);
        this._wrapEvent = wrapEvent.bind(undefined, this.logger);
    }

    _deleteLogger() {
        if (this.logger === null) {
            return;
        }

        this.logger.end();
        this.logger = null;

        delete this._wrapEvent;
    }

    _getCompsName(groupName, options) {
        options = ObjectUtil.guaranteeObject(options);
        let collectionName = options.pluralName;

        if (typeof collectionName === "undefined") {
            if (groupName.endsWith("s")) {
                collectionName = groupName;
                groupName = Util.before(groupName, -1);
            } else {
                collectionName = `${groupName}s`;
            }
        }

        return {
            groupName,
            collectionName,
            orderedName: `${groupName}List`
        };
    }

    _getCompsInfo(groupName, errorIfNotFound = true) {
        let info, loaded;

        const checkLoaded = () => {
            info = this.components.get(groupName);
            loaded = info?.loaded ?? false;

            return loaded;
        };

        if (!checkLoaded() && groupName.endsWith("s")) {
            groupName = Util.before(groupName, -1);
            checkLoaded();
        }

        if (loaded) {
            return { info, loaded, groupName };
        } else if (errorIfNotFound) {
            throw new ClientError(`"${groupName}" component group isn't loaded`, { groupName });
        }
    }

    _unloadFailedComponent(groupName, failedComp, err) {
        if (failedComp === null) {
            return;
        }

        const [compName, compInst] = failedComp;
        this.logger.error(`Failed to load ${groupName}: ${compName}.`, err);

        const onCleanupError = cleanupError => {
            this.logger.error(`Could not unload failed ${groupName} "${compName}":`, cleanupError);
        };

        return Util.maybeAsyncThen(() => compInst.unload(), undefined, onCleanupError);
    }

    _unwindLoadedComponents(groupName, groupInfo, compInstances, options) {
        const loaded = compInstances.filter(([name, instance]) => this[name] === instance);

        this[groupInfo.collectionName] = Object.fromEntries(loaded);
        groupInfo.loaded = true;

        const onCleanupError = cleanupError => {
            this.logger.error("Could not unwind component load:", cleanupError);
        };

        return Util.maybeAsyncThen(() => this.unloadComponents(groupName, options), undefined, onCleanupError);
    }

    _handleComponentLoadFailure(groupName, groupInfo, compInstances, failedComp, showLogMessages, err) {
        const res = this._unloadFailedComponent(groupName, failedComp, err);

        const unwind = () => this._unwindLoadedComponents(groupName, groupInfo, compInstances, { showLogMessages }),
            rethrow = () => {
                throw err;
            };

        if (TypeTester.isPromise(res)) {
            return res.then(unwind).then(rethrow);
        }

        return Util.maybeAsyncThen(unwind, rethrow);
    }

    _loadMessageDispatcher() {
        this.messageDispatcher = new MessageDispatcher(this);

        this.logger.info("Loaded MessageDispatcher.");
    }

    _unloadMessageDispatcher() {
        delete this.messageDispatcher;

        this.logger.info("Unloaded MessageDispatcher.");
    }

    _loadInteractionDispatcher() {
        this.interactionDispatcher = new InteractionDispatcher(this);

        this.logger.info("Loaded InteractionDispatcher.");
    }

    _unloadInteractionDispatcher() {
        delete this.interactionDispatcher;

        this.logger.info("Unloaded InteractionDispatcher.");
    }

    _loadHandlers() {
        this.loadComponents(
            "handlers",
            Handlers,

            {
                commandHandler: [],
                previewHandler: [this.config.enablePreviews],
                reactionHandler: this.reactions.enableReacts,
                sedHandler: this.config.enableSed,
                interactionHandler: [],
                cliCommandHandler: this.config.enableCliCommands,
                websocketCommandHandler: this.config.enableWebsocket
            },

            {
                showLoadingMessages: false
            }
        );

        this._loadMessageDispatcher();
        this._loadInteractionDispatcher();
    }

    _unloadHandlers() {
        this.unloadComponents("handlers", {
            showUnloadingMessages: false
        });

        this._unloadMessageDispatcher();
        this._unloadInteractionDispatcher();

        MessageHandler.resetRateLimiter();
    }

    async _loadManagers() {
        let knowledge = false;

        if (this.config.enableAI) {
            const ai = this.config.ai;

            const http = {
                allowLocalhostRequests: ai.allowLocalhostRequests,
                maxDownloadSize: ai.maxDownloadSize
            };

            knowledge = [true, { timeout: ai.requestTimeout, http }];
        }

        await this.loadComponents("managers", Managers, {
            userManager: [],
            tagManager: [],
            permManager: [this.config.enablePermissions],
            commandManager: [],
            reminderManager: this.config.enableReminders,
            cliCommandManager: this.config.enableCliCommands,
            websocketCommandManager: this.config.enableWebsocket,
            serverManager: this.config.enableWebsocket || (this.config.enableEval && this.config.vmInspector.enable),
            gatewayManager: {
                enabled: this.config.enableWebsocket,
                args: [true, this.config.serverHost, this.config.websocketPort]
            },
            inputManager: {
                enabled: this.config.enableCliCommands,
                args: [
                    true,
                    ">",
                    {
                        exitCmd: null
                    }
                ]
            },
            knowledgeManager: knowledge,
            modpackManager: {
                enabled: !Util.empty(Object.keys(this.modpacks)),
                args: [true, this.modpacks]
            },
            aiManager: {
                enabled: this.config.enableAI,
                args: [true, aiKeys]
            }
        });
    }

    async _unloadManagers() {
        await this.unloadComponents("managers");
    }

    _loadVMs() {
        const { signingEnabled, httpPublicKey } = this.config.vmHttp;

        const vmArgs = {
            tagVM: [this.config.enableEval, { signingEnabled, httpPrivateKey: vmHttpPrivateKey, httpPublicKey }],
            tagVM2: [this.config.enableVM2],
            externalVM: this.config.enableOtherLangs ? [] : false
        };

        this.loadComponents("VMs", VMs, vmArgs, {
            showLoadingMessages: false
        });
    }

    _unloadVMs() {
        this.unloadComponents("VMs", {
            showUnloadingMessages: false
        });
    }

    _addDiscordTransports() {
        if (!this.config.logToDiscord) {
            return;
        }

        this.logger.info("Adding Discord transport(s)...");

        const useChannel = !Util.empty(this.config.logChannelId),
            useWebhook = !Util.empty(this.config.logWebhook);

        if (!useChannel && !useWebhook) {
            this.logger.error("Can't add Discord transports. No channel id or a webhook url was provided.");
            return;
        }

        const commonOpts = {
            ...getDefaultDiscordConfig(this.config.discordLogLevel),
            client: this.client
        };

        if (useChannel) {
            try {
                const transport = new ChannelTransport({
                    ...commonOpts,
                    channelId: this.config.logChannelId
                });

                this.logger.info("Added channel transport.");
                this.logger.add(transport);
            } catch (err) {
                this.logger.error("Couldn't add channel transport:", err);
            }
        }

        if (useWebhook) {
            try {
                const transport = new WebhookTransport({
                    ...commonOpts,
                    url: this.config.logWebhook
                });

                this.logger.info("Added webhook transport.");
                this.logger.add(transport);
            } catch (err) {
                this.logger.error("Couldn't add webhook transport:", err);
            }
        }
    }

    _getDiscordTransports() {
        const channelTransport = this.logger.transports.find(x => x.name === ChannelTransport.$name),
            webhookTransport = this.logger.transports.find(x => x.name === WebhookTransport.$name);

        return { channelTransport, webhookTransport };
    }

    _removeDiscordTransports() {
        const { channelTransport, webhookTransport } = this._getDiscordTransports();

        if (typeof channelTransport !== "undefined") {
            this.logger.remove(channelTransport);
        }

        if (typeof webhookTransport !== "undefined") {
            this.logger.remove(webhookTransport);
        }
    }

    async _setActivityFromConfig() {
        if (!this.config.setActivity) {
            return;
        }

        try {
            await this.setActivity(this.config.activity);
        } catch (err) {
            this.logger.error("Error occured while setting activity:", err);
        }
    }

    _setupInputManager() {
        if (!this.config.enableCliCommands) {
            return;
        }

        this.inputManager.handleInput = this.cliCommandHandler.execute;
        this.inputManager.active = true;
    }

    _disableInputManager() {
        if (!this.config.enableCliCommands) {
            return;
        }

        this.inputManager.active = false;
    }

    _setupGatewayManager() {
        if (!this.config.enableWebsocket) {
            return;
        }

        this.gatewayManager.handleMessage = this.websocketCommandHandler.execute;
        this.gatewayManager.active = true;
    }

    _disableGatewayManager() {
        if (!this.config.enableWebsocket) {
            return;
        }

        this.gatewayManager.active = false;
    }

    _logStartedTime() {
        const time = Benchmark.stopTiming("__t1__1");
        this.logger.info(`Startup complete in ${Util.formatNumber(time)} ms.`);

        return time;
    }

    _logStoppedTime() {
        const time = Benchmark.stopTiming("__t1__1");
        this.logger.info(`Bot stopped in ${Util.formatNumber(time)} ms.`);

        return time;
    }

    _logRestartedTime() {
        const time = Benchmark.stopTiming("__t1__2");
        this.logger.info(`Bot restarted in ${Util.formatNumber(time)} ms.`);

        return time;
    }

    _isLifecycleLocked() {
        return Object.values(this._lifecycle).some(Boolean);
    }

    _setLifecycleLock(name, locked) {
        name = String(name ?? "").trim();
        const key = `${name}Lock`;

        if (typeof this._lifecycle[key] === "boolean") {
            this._lifecycle[key] = Boolean(locked);
        }
    }

    async _startBot() {
        Benchmark.startTiming("__t1__1");

        if (this.started) {
            throw new ClientError("The bot can only be started once");
        }

        this.logger.info("Starting bot...");

        this._setOtherConfigs();

        try {
            await ModuleUtil.resolveBarrel(Managers);
            await this._loadManagers();
            this._loadHandlers();

            await this._loadEvents();

            await ModuleUtil.resolveBarrel(VMs);
            this._loadVMs();

            await this.login(token, true);
            await this._setActivityFromConfig();
            this.reminderManager?.startSendLoop();
        } catch (err) {
            await this._unwindStartup();
            throw err;
        }

        if (this.config.enableGlobalHandler) {
            registerGlobalErrorHandler(this.logger);
        }

        this._setStarted();
        this._addDiscordTransports();

        const time = this._logStartedTime();
        this._setupGatewayManager();
        this._setupInputManager();

        return time;
    }

    async _unwindStartup() {
        const cleanup = [];

        if (this._eventLoader?.loaded) {
            cleanup.push(() => this._unloadEvents());
        }

        if (this.components.has("handler")) {
            cleanup.push(() => this._unloadHandlers());
        }

        if (this.components.has("VM")) {
            cleanup.push(() => this._unloadVMs());
        }

        if (this.components.has("manager")) {
            cleanup.push(() => this._unloadManagers());
        }

        cleanup.push(() => this.logout());

        for (const cb of cleanup) {
            try {
                await cb();
            } catch (err) {
                this.logger.error("Could not clean up failed startup:", err);
            }
        }

        this.buildClient();
    }

    async _stopBot(kill = false) {
        Benchmark.startTiming("__t1__1");

        if (!this.started) {
            throw new ClientError("The bot can't be stopped if it hasn't been started once");
        }

        this._disableInputManager();
        this._disableGatewayManager();

        this.logger.info("Stopping bot...");
        this._removeDiscordTransports();

        if (this.config.enableGlobalHandler) {
            removeGlobalErrorHandler();
        }

        this._unloadEvents();

        this._unloadHandlers();
        this._unloadVMs();

        try {
            await this._unloadManagers();
        } finally {
            await this.logout(kill);
            this._setStopped();
        }

        return this._logStoppedTime();
    }

    async _resolveReloadData(configs) {
        if (typeof configs === "undefined") {
            return null;
        }

        if (typeof configs === "function") {
            configs = await configs();
        }

        if (!TypeTester.isObject(configs)) {
            throw new ClientError("Reloaded config cannot be undefined");
        }

        return configs;
    }

    async _restartBot(configs) {
        Benchmark.startTiming("__t1__2");

        if (!this.started) {
            throw new ClientError("The bot can't be restarted if it hasn't been started once");
        }

        this.logger.info("Restarting bot...");
        this.silenceDiscordTransports(true);

        let reloadData;

        try {
            reloadData = await this._resolveReloadData(configs);
        } catch (err) {
            this.silenceDiscordTransports(false);
            throw err;
        }

        await this._stopBot();
        this.buildClient();

        if (reloadData !== null) {
            this.setAuth(reloadData.auth);
            this.setConfigs(reloadData.configs);
        }

        await this._startBot();

        if (this.config.enableCliCommands) {
            return Benchmark.stopTiming("__t1__2");
        } else {
            return this._logRestartedTime();
        }
    }
}

export { LevertClient };
export * from "./client/clientInstance.js";
