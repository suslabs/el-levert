import { once } from "node:events";
import fs from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";

import { vi } from "vitest";

import Util from "../../src/util/Util.js";

const repoRoot = path.resolve(import.meta.dirname, "../..");

function buildDefaultConfig(tempDir, overrides = {}) {
    const { vmInspector, vmHttp, ai, perm, ...rest } = overrides;

    return {
        botName: "Test Bot",
        dbPath: tempDir,
        commandsPath: path.join(repoRoot, "src/commands"),
        cliCommandsPath: path.join(repoRoot, "src/commands/cli"),
        websocketCommandsPath: path.join(repoRoot, "src/commands/websocket"),
        eventsPath: path.join(repoRoot, "src/events"),
        cmdPrefix: "%",
        wrapEvents: false,
        enablePermissions: true,
        enableReminders: true,
        enableAuditLog: true,
        enableEval: true,
        enableOtherLangs: false,
        enableVM2: false,
        enablePreviews: true,
        enableSed: true,
        sedMode: "parallel",
        enableCliCommands: false,
        enableWebsocket: false,
        serverHost: "127.0.0.1",
        websocketPort: 0,
        apiRateLimit: 120,
        apiRateLimitWindow: 60 * Util.durationMillis.second,
        enableGlobalHandler: false,
        logToDiscord: false,
        logFile: path.join(tempDir, "test.log"),
        logLevel: "error",
        discordLogLevel: "error",
        logChannelId: "",
        logWebhook: "",
        bridgeBotIds: [],
        pingReply: true,
        mentionUsers: false,
        setActivity: false,
        activity: {
            type: "PLAYING",
            text: "tests"
        },
        perm: {
            maxGroupNameLength: 16,
            tagModeratorLevel: 5,
            permissionAdminLevel: 8,
            allowSameLevelManage: false,
            allowSelfManage: false,
            ...perm
        },
        maxQuota: 10000,
        maxTagCount: 1000,
        maxTagSize: {
            text: 8,
            script: 8,
            binary: 8
        },
        maxTagNameLength: 32,
        tagNameRegex: "^[A-Za-z0-9\\-_]+$",
        reminderSendInterval: 10,
        reminderMsgLimit: 512,
        reminderRestoreLimit: 10,
        memLimit: 16,
        timeLimit: 50,
        otherMemLimit: 16,
        otherTimeLimit: 2,
        commandWaitTime: 3000,
        interactionTimeout: 300000,
        vmInspector: {
            enable: false,
            enableUser: false,
            connectTimeout: 60000,
            userConnectTimeout: 30000,
            userActionTimeout: 300000,
            port: overrides.inspectorPort ?? 0,
            ...vmInspector
        },
        enableAI: false,
        ai: {
            name: "Test Rabbit",
            icon: "https://example.test/icon.png",
            promptsPath: path.join(repoRoot, "src/ai/prompts"),
            endpoints: { gemini: "http://127.0.0.1:1/v1beta", openrouter: "http://127.0.0.1:1/api/v1" },
            models: ["test-model"],
            thinkingLevel: "minimal",
            toolThinkingLevel: "low",
            maxSteps: 6,
            quickMaxSteps: 2,
            timeLimit: 10 * Util.durationMillis.second,
            unlimitedTimeForAdmins: true,
            requestTimeout: 2 * Util.durationMillis.second,
            modelCooldown: 0,
            maxModelCooldown: 0,
            maxDownloadSize: 10 * Util.dataBytes.megabyte,
            maxToolOutput: 12000,
            maxRequests: 100,
            rateLimitWindow: Util.durationMillis.minute,
            followUpsAnyone: true,
            followUpsEditAnswer: false,
            allowLocalhostRequests: true,
            ...ai
        },
        vmHttp: {
            maxUploadSize: 50 * Util.dataBytes.megabyte,
            maxDownloadSize: 50 * Util.dataBytes.megabyte,
            maxRequests: 20,
            rateLimitWindow: 1000,
            allowLocalhostRequests: true,
            allowFilesystemRequests: false,
            signingEnabled: false,
            ...vmHttp
        },
        outCharLimit: 1900,
        outLineLimit: 30,
        embedCharLimit: 5900,
        embedLineLimit: 30,
        errorCharLimit: 1000,
        maxFileSize: 10 * Util.dataBytes.megabyte,
        commandRateLimit: 60,
        commandRateLimitWindow: 60000,
        minResponseTime: 100,
        emoji: {
            info: ":information_source:",
            warn: ":warning:",
            error: ":no_entry_sign:",
            ok: ":white_check_mark:",
            invalid: ":police_car:",
            waiting: ":hourglass_flowing_sand:",
            clock: ":clock3:"
        },
        ...rest
    };
}

function buildDefaultReactions(overrides = {}) {
    return {
        enableReacts: false,
        reactions: [],
        ...overrides
    };
}

function buildDefaultAuth(overrides = {}) {
    return {
        owner: "owner-id",
        token: "test-token",
        ...overrides
    };
}

function silenceLogger(logger) {
    if (logger == null) {
        return;
    }

    for (const transport of logger.transports ?? []) {
        transport.silent = true;
    }
}

function buildDefaultDiscordFns(tempDir) {
    return {
        botId: "900000000000000001",
        fetchMessage: async () => null,
        fetchMessages: async () => [],
        findUserById: async id => ({
            id,
            username: `name-${id}`,
            user: {
                id,
                username: `name-${id}`
            },
            send: async () => undefined
        }),
        findUsers: async query => {
            const id = query.endsWith("-id") ? query : `${query}-id`,
                username = query.endsWith("-id") ? query.slice(0, -3) : query;

            return [
                {
                    id,
                    user: {
                        id,
                        username
                    },
                    nickname: null,
                    displayName: username
                }
            ];
        },
        _attachmentRoot: tempDir
    };
}

function buildDefaultManagers() {
    return {
        permManager: {
            enabled: false,
            getLevels: () => ({ default: 0, mod: 5, admin: 8, owner: 2 ** 31 - 1 }),
            isOwner: () => false,
            allowed() {
                return !this.enabled;
            },
            maxLevel: async () => 0,
            async hasLevel(id, level) {
                const required = typeof level === "string" ? this.getLevels()[level] : level;
                return this.isOwner(id) || (this.enabled && (await this.maxLevel(id)) >= required);
            },
            async isMod(id) {
                return await this.hasLevel(id, "mod");
            },
            async isAdmin(id) {
                return await this.hasLevel(id, "admin");
            }
        }
    };
}

async function loadRuntimeManagers(client, Managers, config, auth) {
    const ModuleUtil = (await import("../../src/util/misc/ModuleUtil.js")).default;
    await ModuleUtil.resolveBarrel(Managers);

    await client.loadComponents(
        "managers",
        Managers,
        {
            tagManager: [],
            permManager: [config.enablePermissions],
            commandManager: [],
            reminderManager: config.enableReminders,
            cliCommandManager: config.enableCliCommands,
            websocketCommandManager: config.enableWebsocket,
            serverManager: config.enableWebsocket || (config.enableEval && config.vmInspector.enable),
            gatewayManager: {
                enabled: config.enableWebsocket,
                args: [true, config.serverHost, config.websocketPort]
            },
            inputManager: {
                enabled: config.enableCliCommands,
                args: [
                    true,
                    ">",
                    {
                        exitCmd: null
                    }
                ]
            },
            knowledgeManager: {
                enabled: config.enableAI,
                args: [true, { definitions: {} }]
            },
            modpackManager: {
                enabled: !Util.empty(Object.keys(client.modpacks)),
                args: [true, client.modpacks]
            },
            aiManager: {
                enabled: config.enableAI,
                args: [true, Managers.aiManager.getKeys(auth)]
            }
        },
        {
            showLogMessages: false,
            showLoadingMessages: false
        }
    );
}

async function getInspectorPort() {
    const server = net.createServer();
    server.listen(0, "127.0.0.1");
    await once(server, "listening");

    const port = server.address().port;
    const closed = once(server, "close");
    server.close();
    await closed;

    return port;
}

async function createRuntime(options = {}) {
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "el-levert-test-"));

    vi.resetModules();
    await import("../../setupGlobals.js");

    const LevertClient = (await import("../../src/LevertClient.js")).LevertClient,
        Managers = (await import("../../src/managers/index.js")).default,
        VMs = (await import("../../src/vm/index.js")).default,
        ModuleUtil = (await import("../../src/util/misc/ModuleUtil.js")).default;

    const config = buildDefaultConfig(tempDir, options.config),
        reactions = buildDefaultReactions(options.reactions),
        modpacks = options.modpacks ?? {},
        auth = buildDefaultAuth(options.auth);

    if (config.vmInspector.enable && config.vmInspector.port === 0) {
        config.vmInspector.port = await getInspectorPort();
    }

    const client = new LevertClient(auth, {
        config,
        reactions,
        modpacks
    });

    silenceLogger(client.logger);
    Object.assign(client, buildDefaultManagers(), buildDefaultDiscordFns(tempDir), options.discordOverrides);

    if (options.clientOverrides != null) {
        Object.assign(client, options.clientOverrides);
    }

    if (options.loadManagers ?? true) {
        await loadRuntimeManagers(client, Managers, config, auth);
    }

    if (options.loadVMs ?? (config.enableEval || config.enableVM2 || config.enableOtherLangs)) {
        await ModuleUtil.resolveBarrel(VMs);
        client._loadVMs();
    }

    if (options.loadHandlers) {
        client._loadHandlers();
    }

    if (options.loadEvents) {
        await client._loadEvents();
    }

    return {
        tempDir,
        repoRoot,
        client
    };
}

async function cleanupRuntime(runtime) {
    if (runtime == null) {
        return;
    }

    const { client, tempDir } = runtime;

    try {
        if (client.components.get("handler")?.loaded) {
            client._unloadHandlers();
        }

        if (client.components.get("VM")?.loaded) {
            client._unloadVMs();
        }

        if (client.components.get("manager")?.loaded) {
            await client._unloadManagers();
        }

        if (client._eventLoader?.loaded) {
            client._unloadEvents();
        }

        await client.client?.destroy();
    } finally {
        client.logger.end();
        vi.restoreAllMocks();
        await fs.rm(tempDir, { recursive: true, force: true });
    }
}

async function writeConfigFiles(runtime, configs = {}) {
    const configDir = path.join(runtime.tempDir, "config");
    await fs.mkdir(configDir, { recursive: true });

    const files = {
        "config.json": configs.config ?? runtime.client.config,
        "reactions.json": configs.reactions ?? runtime.client.reactions,
        "modpacks.json": configs.modpacks ?? runtime.client.modpacks,
        "auth.json": configs.auth ?? {
            owner: runtime.client.owner,
            token: "test-token"
        }
    };

    for (const [name, data] of Object.entries(files)) {
        const fullPath = path.join(configDir, name);
        await fs.writeFile(fullPath, JSON.stringify(data, null, 4));
    }

    return configDir;
}

export { buildDefaultConfig, cleanupRuntime, createRuntime, repoRoot, writeConfigFiles };
