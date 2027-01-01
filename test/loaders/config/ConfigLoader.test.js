import Ajv from "ajv";
import { afterEach, describe, expect, test, vi } from "vitest";

import "../../../setupGlobals.js";

import Util from "../../../src/util/Util.js";
import ConfigLoader from "../../../src/loaders/config/ConfigLoader.js";
import config from "../../../config/config.json" assert { type: "json" };
import configSchema from "../../../src/config/schemas/config.schema.json" assert { type: "json" };
import { createSilentLogger } from "../../helpers/runtimeHarness.js";

let logger = null;

afterEach(() => {
    logger?.end();
    logger = null;
});

describe("ConfigLoader", () => {
    test("enables the shipped shared bridge format when a bot is configured", async () => {
        const loader = new ConfigLoader(null);
        const data = structuredClone(config);
        data.bridge.botIds = ["bridge"];
        loader.data = data;
        await loader.modify();

        expect(data.bridge.enabled).toBe(true);
        expect(data.bridge.exp.source).toContain("content1");
    });

    test("clamps message limits and normalizes millisecond durations", async () => {
        const loader = new ConfigLoader(null);

        const data = {
            limits: {
                outCharLimit: 999999,
                outLineLimit: -5,
                embedCharLimit: 999999,
                embedLineLimit: -1,
                maxFileSize: 15
            },
            commands: {
                rateLimit: 45,
                rateLimitWindow: 30,
                minResponseTime: 5500,
                globalTimeLimit: 2200
            },
            server: {
                rateLimit: 120,
                rateLimitWindow: 60
            },
            reminders: {
                sendInterval: 3000
            },
            vm: {
                timeLimit: 800,
                otherTimeLimit: 1200,
                inspector: {
                    connectTimeout: 2000,
                    userConnectTimeout: 3000,
                    userActionTimeout: 4000
                },
                http: {
                    maxUploadSize: 10,
                    maxDownloadSize: 20,
                    maxRequests: 30,
                    rateLimitWindow: 2,
                    allowLocalhostRequests: false,
                    allowFilesystemRequests: false
                }
            }
        };

        loader.data = data;
        await loader.modify();

        expect(data.limits.outCharLimit).toBeGreaterThan(0);
        expect(data.limits.outLineLimit).toBe(0);
        expect(data.limits.embedCharLimit).toBeGreaterThan(0);
        expect(data.limits.embedLineLimit).toBe(0);
        expect(data.commands.rateLimit).toBe(45);
        expect(data.commands.rateLimitWindow).toBe(30000);
        expect(data.server.rateLimit).toBe(120);
        expect(data.server.rateLimitWindow).toBe(60000);
        expect(data.commands.minResponseTime).toBe(10000);
        expect(data.commands.globalTimeLimit).toBe(2200000);
        expect(data.vm.inspector.connectTimeout).toBe(2000000);
        expect(data.vm.inspector.userConnectTimeout).toBe(3000000);
        expect(data.vm.inspector.userActionTimeout).toBe(4000000);
        expect(data.vm.http.maxUploadSize).toBe(10 * Util.dataBytes.megabyte);
        expect(data.vm.http.maxDownloadSize).toBe(20 * Util.dataBytes.megabyte);
        expect(data.vm.http.maxRequests).toBe(30);
        expect(data.vm.http.rateLimitWindow).toBe(2000);
        expect(data.vm.timeLimit).toBe(800000);
        expect(data.vm.otherTimeLimit).toBe(1200000);
        expect(data.reminders.sendInterval).toBe(3000000);
        expect(data.limits.maxFileSize).toBe(15 * Util.dataBytes.megabyte);
    });

    test("converts the configured interaction timeout while preserving zero", async () => {
        const loader = new ConfigLoader(null);
        const second = Util.durationMillis.second;

        loader.data = { commands: { interactionTimeout: config.commands.interactionTimeout } };
        await loader.modify();
        expect(loader.data.commands.interactionTimeout).toBe(config.commands.interactionTimeout * second);

        loader.data = { commands: { interactionTimeout: 0 } };
        await loader.modify();
        expect(loader.data.commands.interactionTimeout).toBe(0);
    });

    test("clamps tag size, quota, and count limits while preserving -1 as unlimited", async () => {
        const loader = new ConfigLoader(null);

        const data = {
            tags: {
                maxSize: {
                    text: -1,
                    script: -50,
                    binary: 200
                },
                maxQuota: -1,
                maxCount: 100.4
            }
        };

        loader.data = data;
        await loader.modify();

        expect(data.tags.maxSize.text).toBe(-1);
        expect(data.tags.maxSize.script).toBe(-1);
        expect(data.tags.maxSize.binary).toBe(200);
        expect(data.tags.maxQuota).toBe(-1);
        expect(data.tags.maxCount).toBe(100);

        const data2 = {
            tags: {
                maxQuota: -50,
                maxCount: -10
            }
        };
        loader.data = data2;
        await loader.modify();

        expect(data2.tags.maxQuota).toBe(-1);
        expect(data2.tags.maxCount).toBe(-1);

        const disabled = {
            limits: {
                maxFileSize: 0
            },
            commands: {
                rateLimit: -1,
                rateLimitWindow: 0,
                minResponseTime: 0,
                globalTimeLimit: -1,
                waitTime: 0
            },
            server: {
                rateLimit: -1,
                rateLimitWindow: 0
            },
            reminders: {
                sendInterval: 0
            },
            vm: {
                timeLimit: -5,
                otherTimeLimit: 0,
                inspector: {
                    connectTimeout: 0,
                    userConnectTimeout: -2,
                    userActionTimeout: 0
                },
                http: {
                    maxUploadSize: 0,
                    maxDownloadSize: -1,
                    maxRequests: 0,
                    rateLimitWindow: 0
                }
            },
            ai: {
                timeLimit: 0,
                requestTimeout: -1,
                modelCooldown: 0,
                maxModelCooldown: -1,
                maxDownloadSize: 0,
                rateLimitWindow: -1
            }
        };
        loader.data = disabled;
        await loader.modify();

        expect(disabled.limits.maxFileSize).toBe(-1);
        expect(disabled.commands.rateLimit).toBe(-1);
        expect(disabled.commands.rateLimitWindow).toBe(-1);
        expect(disabled.server.rateLimit).toBe(-1);
        expect(disabled.server.rateLimitWindow).toBe(1000);
        expect(disabled.commands.minResponseTime).toBe(-1);
        expect(disabled.commands.globalTimeLimit).toBe(-1);
        expect(disabled.commands.waitTime).toBe(-1);
        expect(disabled.vm.inspector.connectTimeout).toBe(-1);
        expect(disabled.vm.inspector.userConnectTimeout).toBe(-1);
        expect(disabled.vm.inspector.userActionTimeout).toBe(-1);
        expect(disabled.vm.http.maxUploadSize).toBe(-1);
        expect(disabled.vm.http.maxDownloadSize).toBe(-1);
        expect(disabled.vm.http.maxRequests).toBe(-1);
        expect(disabled.vm.http.rateLimitWindow).toBe(-1);
        expect(disabled.vm.timeLimit).toBe(-1);
        expect(disabled.vm.otherTimeLimit).toBe(-1);
        expect(disabled.reminders.sendInterval).toBe(-1);
        expect(disabled.ai.timeLimit).toBe(-1);
        expect(disabled.ai.requestTimeout).toBe(-1);
        expect(disabled.ai.modelCooldown).toBe(0);
        expect(disabled.ai.maxModelCooldown).toBe(-1);
        expect(disabled.ai.maxDownloadSize).toBe(-1);
        expect(disabled.ai.rateLimitWindow).toBe(-1);
    });

    test("normalizes bridge bot formats into runtime regex config", async () => {
        logger = createSilentLogger();
        vi.spyOn(logger, "warn");
        const loader = new ConfigLoader(logger);

        const data = {
            limits: {
                outCharLimit: 10,
                outLineLimit: 10,
                embedCharLimit: 10,
                embedLineLimit: 10
            },
            commands: {
                minResponseTime: 10000,
                globalTimeLimit: 1000
            },
            reminders: {
                sendInterval: 1000
            },
            vm: {
                timeLimit: 1000,
                otherTimeLimit: 1000,
                inspector: {
                    connectTimeout: 1000,
                    userConnectTimeout: 1000,
                    userActionTimeout: 1000
                },
                http: {
                    maxUploadSize: 50,
                    maxDownloadSize: 50,
                    maxRequests: 20,
                    rateLimitWindow: 1,
                    allowLocalhostRequests: false,
                    allowFilesystemRequests: false
                }
            },
            bridge: {
                botIds: ["good", "bad"],
                messageFormats: {
                    good: ["bridge (?<content>)", "relay (?<content>)"],
                    bad: "bridge content"
                }
            }
        };

        loader.data = data;
        await loader.modify();

        expect(data.bridge.enabled).toBe(true);
        expect(data.bridge.individualFormats).toBe(true);
        expect(data.bridge.botIds).toEqual(["good"]);
        expect(data.bridge.exps).toBeInstanceOf(Map);
        expect(data.bridge.exps.get("good")).toBeInstanceOf(RegExp);
        expect(data.bridge.exps.get("good").source).toContain("content1");
        expect(data.bridge.exps.get("good").source).toContain("content2");
        expect(logger.warn).toHaveBeenCalledWith('No/invalid regex for bot "bad".');
    });

    test("ships ten recoverable reminders and leaves old configurations opted out", async () => {
        const validate = new Ajv().compile(configSchema);
        expect(config.reminders.restoreLimit).toBe(10);

        for (const limit of [0, 1, 10, 100, -1, 1.5, 101, null, "10"]) {
            const candidate = {
                ...config,
                reminders: { ...config.reminders, restoreLimit: limit }
            };
            expect(validate(candidate)).toBe([0, 1, 10, 100].includes(limit));
        }

        const loader = new ConfigLoader(null);
        loader.data = structuredClone(config);
        delete loader.data.reminders.restoreLimit;
        expect(validate(loader.data)).toBe(true);
        await loader.modify();
        expect(loader.data.reminders.restoreLimit).toBe(0);
    });

    test("validates -1 or >= 1 constraints in config schema", () => {
        const ajv = new Ajv(),
            validate = ajv.compile(configSchema);

        expect(validate(structuredClone(config))).toBe(true);

        const cases = [
            data => (data.logger.debugRetentionDays = 0),
            data => delete data.server.rateLimit,
            data => delete data.server.rateLimitWindow,
            data => (data.server.rateLimit = 0),
            data => (data.server.rateLimit = -2),
            data => (data.server.rateLimit = 1.5),
            data => (data.server.rateLimitWindow = 0),
            data => (data.server.rateLimitWindow = -1),
            data => (data.server.rateLimitWindow = 1.5),
            data => {
                data.server.rateLimit = -1;
                data.server.rateLimitWindow = 0;
            },
            data => {
                data.features.vmInspector = true;
                data.features.userVmInspector = true;
                data.vm.inspector.userConnectTimeout = 0;
            },
            data => {
                data.features.vmInspector = true;
                data.features.userVmInspector = true;
                data.vm.inspector.userConnectTimeout = -1;
            },
            data => {
                data.features.vmInspector = true;
                data.features.userVmInspector = true;
                data.vm.inspector.userConnectTimeout = 1.5;
            },
            data => (data.tags.maxSize.text = 0),
            data => (data.tags.maxSize.script = -2),
            data => (data.tags.maxSize.binary = 0),
            data => (data.tags.maxQuota = 0),
            data => (data.tags.maxCount = 0),
            data => (data.reminders.msgLimit = 0),
            data => (data.reminders.msgLimit = 3.5),
            data => (data.vm.memLimit = 0),
            data => (data.ai.maxSteps = 0),
            data => {
                data.features.ai = true;
                data.ai.models = [];
            },
            data => {
                data.features.ai = true;
                delete data.ai;
            },
            data => delete data.perm,
            data => delete data.perm.tagModeratorLevel,
            data => (data.perm.allowSameLevelManage = "true"),
            data => (data.perm.allowSelfManage = 1),
            data => (data.sed.mode = "invalid")
        ];

        for (const mutate of cases) {
            const invalid = structuredClone(config);
            mutate(invalid);
            expect(validate(invalid)).toBe(false);
        }

        const omitted = structuredClone(config);
        delete omitted.perm.allowSameLevelManage;
        delete omitted.perm.allowSelfManage;
        delete omitted.sed;
        expect(validate(omitted)).toBe(true);
        expect(omitted.perm.allowSameLevelManage).toBeUndefined();
        expect(omitted.sed).toBeUndefined();

        const sequentialSed = structuredClone(config);
        sequentialSed.sed = { mode: "sequential" };
        expect(validate(sequentialSed)).toBe(true);

        const enabled = structuredClone(config);
        enabled.perm.allowSameLevelManage = true;
        enabled.perm.allowSelfManage = true;
        expect(validate(enabled)).toBe(true);

        const unlimited = structuredClone(config);
        unlimited.logger.debugRetentionDays = -1;
        unlimited.tags.maxSize = { text: -1, script: -1, binary: -1 };
        unlimited.tags.maxQuota = -1;
        unlimited.tags.maxCount = -1;
        unlimited.vm.memLimit = -1;
        unlimited.ai.maxSteps = -1;
        unlimited.ai.modelCooldown = -1;
        unlimited.ai.maxModelCooldown = -1;
        unlimited.ai.maxRequests = -1;
        unlimited.ai.rateLimitWindow = -1;
        unlimited.server.rateLimit = -1;
        unlimited.features.vmInspector = true;
        unlimited.features.userVmInspector = false;
        unlimited.vm.inspector.userConnectTimeout = 0;

        expect(validate(unlimited)).toBe(true);

        const userInspector = structuredClone(config);
        userInspector.features.vmInspector = true;
        userInspector.features.userVmInspector = true;
        userInspector.vm.inspector.userConnectTimeout = 1;
        expect(validate(userInspector)).toBe(true);

        const aiDisabledEmptyModels = structuredClone(config);
        aiDisabledEmptyModels.features.ai = false;
        aiDisabledEmptyModels.ai.models = [];
        expect(validate(aiDisabledEmptyModels)).toBe(true);

        const aiDisabledOmitted = structuredClone(config);
        aiDisabledOmitted.features.ai = false;
        delete aiDisabledOmitted.ai;
        expect(validate(aiDisabledOmitted)).toBe(true);
    });
});
