import { once } from "node:events";
import fs from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";

import { vi } from "vitest";

import createLogger from "../../src/logger/createLogger.js";
import Util from "../../src/util/Util.js";

const repoRoot = path.resolve(import.meta.dirname, "../..");

function buildDefaultConfig(tempDir, overrides = {}) {
    const {
        features,
        activity,
        emoji,
        logger,
        server,
        commands,
        limits,
        sed,
        bridge,
        reminders,
        tags,
        perm,
        vm,
        ai,
        paths,
        ...rest
    } = overrides;

    return {
        botName: "Test Bot",
        cmdPrefix: "%",
        cliCmdPrefix: ".",
        mentionUsers: false,
        pingReply: true,
        features: {
            cliCommands: false,
            websocket: false,
            previews: true,
            sed: true,
            eval: true,
            ai: false,
            aiTrace: false,
            otherLangs: false,
            vm2: false,
            vmInspector: false,
            userVmInspector: false,
            permissions: true,
            reminders: true,
            auditLog: true,
            activity: false,
            discordLog: false,
            ...features
        },
        activity: {
            type: "PLAYING",
            text: "tests",
            ...activity
        },
        emoji: {
            info: ":information_source:",
            warn: ":warning:",
            error: ":no_entry_sign:",
            ok: ":white_check_mark:",
            invalid: ":police_car:",
            waiting: ":hourglass_flowing_sand:",
            clock: ":clock3:",
            ...emoji
        },
        logger: {
            file: path.join(tempDir, "test.log"),
            importFile: path.join(tempDir, "import.log"),
            level: "error",
            discordLevel: "error",
            channelId: "",
            webhook: "",
            ...logger
        },
        server: {
            host: "127.0.0.1",
            websocketPort: 0,
            rateLimit: 120,
            rateLimitWindow: 60 * Util.durationMillis.second,
            ...server
        },
        commands: {
            rateLimit: 60,
            rateLimitWindow: 60000,
            minResponseTime: 100,
            globalTimeLimit: 60000,
            waitTime: 3000,
            interactionTimeout: 300000,
            ...commands
        },
        limits: {
            outCharLimit: 1900,
            outLineLimit: 30,
            embedCharLimit: 5900,
            embedLineLimit: 30,
            errorCharLimit: 1000,
            maxFileSize: 10 * Util.dataBytes.megabyte,
            ...limits
        },
        sed: {
            mode: "parallel",
            ...sed
        },
        bridge: {
            botIds: [],
            messageFormat: "",
            ...bridge
        },
        reminders: {
            msgLimit: 512,
            restoreLimit: 10,
            sendInterval: 10,
            ...reminders
        },
        tags: {
            maxNameLength: 32,
            nameRegex: "^[A-Za-z0-9\\-_]+$",
            maxQuota: 10000,
            maxCount: 1000,
            ...tags,
            maxSize: {
                text: 8,
                script: 8,
                binary: 8,
                ...tags?.maxSize
            }
        },
        perm: {
            maxGroupNameLength: 16,
            tagModeratorLevel: 5,
            permissionAdminLevel: 8,
            allowSameLevelManage: false,
            allowSelfManage: false,
            ...perm
        },
        vm: {
            memLimit: 16,
            timeLimit: 50,
            otherMemLimit: 16,
            otherTimeLimit: 2,
            ...vm,
            inspector: {
                connectTimeout: 60000,
                userConnectTimeout: 30000,
                userActionTimeout: 300000,
                port: overrides.inspectorPort ?? 0,
                ...vm?.inspector
            },
            http: {
                maxUploadSize: 50 * Util.dataBytes.megabyte,
                maxDownloadSize: 50 * Util.dataBytes.megabyte,
                maxRequests: 20,
                rateLimitWindow: 1000,
                allowLocalhostRequests: true,
                allowFilesystemRequests: false,
                signingEnabled: false,
                ...vm?.http
            }
        },
        ai: {
            name: "Test Rabbit",
            icon: "https://example.test/icon.png",
            promptsPath: path.join(repoRoot, "src/ai/prompts"),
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
            ...ai,
            endpoints: {
                gemini: "http://127.0.0.1:1/v1beta",
                openrouter: "http://127.0.0.1:1/api/v1",
                ...ai?.endpoints
            }
        },
        globalHandler: false,
        wrapEvents: false,
        paths: {
            events: path.join(repoRoot, "src/events"),
            commands: path.join(repoRoot, "src/commands"),
            cliCommands: path.join(repoRoot, "src/commands/cli"),
            websocketCommands: path.join(repoRoot, "src/commands/websocket"),
            db: tempDir,
            ...paths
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

function createSilentLogger(level = "debug") {
    const logger = createLogger({
        consoleOutput: true,
        consoleFormat: "simple",
        level
    });

    silenceLogger(logger);
    return logger;
}

function buildDefaultDiscordFns(tempDir) {
    return {
        botId: "900000000000000001",
        fetchMessage: async () => null,
        fetchMessages: async () => [],
        fetchUser: async () => null,
        fetchMember: async () => null,
        searchGuildMembers: async () => [],
        _attachmentRoot: tempDir
    };
}

async function loadRuntimeManagers(client, Managers, config, auth) {
    const ModuleUtil = (await import("../../src/util/misc/ModuleUtil.js")).default;
    await ModuleUtil.resolveBarrel(Managers);

    const features = config.features;

    await client.loadComponents(
        "managers",
        Managers,
        {
            userManager: [],
            tagManager: [],
            permManager: [features.permissions],
            commandManager: [],
            reminderManager: features.reminders,
            cliCommandManager: features.cliCommands,
            websocketCommandManager: features.websocket,
            serverManager: features.websocket || (features.eval && features.vmInspector),
            gatewayManager: {
                enabled: features.websocket,
                args: [true, config.server.host, config.server.websocketPort]
            },
            inputManager: {
                enabled: features.cliCommands,
                args: [
                    true,
                    ">",
                    {
                        exitCmd: null
                    }
                ]
            },
            knowledgeManager: {
                enabled: features.ai,
                args: [true, { definitions: {} }]
            },
            modpackManager: {
                enabled: !Util.empty(Object.keys(client.modpacks)),
                args: [true, client.modpacks]
            },
            aiManager: {
                enabled: features.ai,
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

    if (config.features.vmInspector && config.vm.inspector.port === 0) {
        config.vm.inspector.port = await getInspectorPort();
    }

    const client = new LevertClient(auth, {
        config,
        reactions,
        modpacks
    });

    const loadManagers = options.loadManagers ?? true,
        loadVMs = options.loadVMs ?? (config.features.eval || config.features.vm2 || config.features.otherLangs);

    silenceLogger(client.logger);
    Object.assign(client, buildDefaultDiscordFns(tempDir), options.discordOverrides);

    if (!loadManagers) {
        client.permManager = new Managers.permManager(false);

        if (options.loadUsers) {
            await client.loadComponents("managers", { userManager: Managers.userManager }, { userManager: [] });
        }
    }

    if (!loadVMs) {
        client.tagVM = new VMs.tagVM(false);
    }

    if (options.clientOverrides != null) {
        Object.assign(client, options.clientOverrides);
    }

    if (loadManagers) {
        await loadRuntimeManagers(client, Managers, config, auth);
    }

    if (loadVMs) {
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
        if (client._eventLoader?.loaded) {
            client._unloadEvents();
        }

        if (client.components.get("handler")?.loaded) {
            client._unloadHandlers();
        }

        if (client.components.get("VM")?.loaded) {
            client._unloadVMs();
        }

        if (client.components.get("manager")?.loaded) {
            await client._unloadManagers();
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

export { buildDefaultConfig, cleanupRuntime, createRuntime, createSilentLogger, repoRoot, writeConfigFiles };
