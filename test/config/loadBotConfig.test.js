import { execFile } from "node:child_process";
import { createPublicKey, generateKeyPairSync } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { loadBotConfig } from "../../src/config/loadConfig.js";
import config from "../../config/config.json" assert { type: "json" };

import { repoRoot } from "../helpers/runtimeHarness.js";

const auth = { token: "test-token", owner: "test-owner" };
const { privateKey, publicKey } = generateKeyPairSync("ed25519");
const httpPrivateKey = privateKey.export({ type: "pkcs8", format: "pem" });
const httpPublicKey = publicKey.export({ type: "spki", format: "pem" });
const exec = promisify(execFile);
const generateKeysScript = path.join(repoRoot, "scripts/setup/generate-http-keys.js");

let tempRoot;
let configDir;
let logger;

async function writeConfig(requestAuth) {
    const data = {
        ...config,
        features: { ...config.features, eval: true },
        vm: {
            ...config.vm,
            http: { ...config.vm.http, requestAuth }
        }
    };
    await fs.writeFile(path.join(configDir, "config.json"), JSON.stringify(data));
}

function generateKeys() {
    return exec(process.execPath, ["--no-warnings=ExperimentalWarning", generateKeysScript], { cwd: tempRoot });
}

beforeEach(async () => {
    tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "bot-config-"));
    configDir = path.join(tempRoot, "config");
    logger = { debug: vi.fn(), log: vi.fn(), warn: vi.fn() };

    await fs.mkdir(configDir);
    await fs.cp(path.join(repoRoot, "src/config/schemas"), path.join(tempRoot, "src/config/schemas"), {
        recursive: true
    });
    await fs.copyFile(path.join(repoRoot, "config/reactions.json"), path.join(configDir, "reactions.json"));
    await fs.copyFile(path.join(repoRoot, "config/modpacks.json"), path.join(configDir, "modpacks.json"));
    await fs.writeFile(path.join(configDir, "auth.json"), JSON.stringify(auth));

    vi.stubGlobal("projRoot", tempRoot);
});

afterEach(async () => {
    vi.unstubAllGlobals();
    await fs.rm(tempRoot, { recursive: true, force: true });
});

describe("loadBotConfig", () => {
    test.each([
        [undefined, "http-sign-key.pem"],
        ["./script-key.pem", "script-key.pem"]
    ])("loads the configured key alongside credentials for requestAuth %s", async (requestAuth, filename) => {
        await writeConfig(requestAuth);
        await fs.writeFile(path.join(configDir, filename), httpPrivateKey);
        await fs.writeFile(path.join(configDir, `${path.parse(filename).name}.pub`), httpPublicKey);

        const out = await loadBotConfig(logger);

        expect(out.auth).toEqual({ ...auth, httpPrivateKey: httpPrivateKey.trim() });
        expect(out.configs).toMatchObject({
            config: { botName: config.botName },
            reactions: expect.any(Object),
            modpacks: expect.any(Object)
        });
        expect(out.configs.config.vm.http.requestAuth).toBe(requestAuth);
        expect(out.configs.config.vm.http.signingEnabled).toBe(true);
        expect(out.configs.config.vm.http.httpPublicKey).toBe(httpPublicKey);
        expect(out.configs.config.vm.http).not.toHaveProperty("httpPrivateKey");
        expect(logger.warn).not.toHaveBeenCalled();
    });

    test("warns and continues when the private key is missing", async () => {
        await writeConfig("./missing.pem");
        await fs.writeFile(path.join(configDir, "missing.pub"), "invalid public key");

        const out = await loadBotConfig(logger);

        expect(out.auth).toEqual(auth);
        expect(out.configs.config.vm.http.signingEnabled).toBe(false);
        expect(logger.warn).toHaveBeenCalledWith(
            `VM HTTP signing disabled. Key file not found: ${path.join(configDir, "missing.pem")}`
        );
    });

    test("disables signing when the public key is missing", async () => {
        await writeConfig("./script-key.pem");
        await fs.writeFile(path.join(configDir, "script-key.pem"), "invalid private key");

        const out = await loadBotConfig(logger);

        expect(out.auth).toEqual(auth);
        expect(out.configs.config.vm.http.signingEnabled).toBe(false);
        expect(out.configs.config.vm.http).not.toHaveProperty("httpPublicKey");
        expect(logger.warn).toHaveBeenCalledWith(
            `VM HTTP signing disabled. Key file not found: ${path.join(configDir, "script-key.pub")}`
        );
    });

    test.each([
        ["private", httpPublicKey, httpPublicKey],
        ["public", httpPrivateKey, httpPrivateKey]
    ])("rejects a PEM of the wrong type in the %s key file", async (type, privatePem, publicPem) => {
        await writeConfig("./script-key.pem");
        await fs.writeFile(path.join(configDir, "script-key.pem"), privatePem);
        await fs.writeFile(path.join(configDir, "script-key.pub"), publicPem);

        await expect(loadBotConfig(logger)).rejects.toThrow(`VM HTTP ${type} key must be a ${type} PEM`);
    });

    test.each([null, false])("does not load the default key if requestAuth is %s", async requestAuth => {
        await writeConfig(requestAuth);
        await fs.writeFile(path.join(configDir, "http-sign-key.pem"), httpPrivateKey);
        await fs.writeFile(path.join(configDir, "http-sign-key.pub"), httpPublicKey);

        const out = await loadBotConfig(logger);

        expect(out.auth).toEqual(auth);
        expect(out.configs.config.vm.http.signingEnabled).toBe(false);
        expect(logger.warn).not.toHaveBeenCalled();
    });
});

describe("generate-http-keys", () => {
    test.each([
        [undefined, "http-sign-key.pem", "http-sign-key.pub"],
        ["./keys/script.pem", "keys/script.pem", "keys/script.pub"]
    ])(
        "generates both keys for requestAuth %s and preserves them on rerun",
        async (requestAuth, privateName, publicName) => {
            await writeConfig(requestAuth);

            const out = await generateKeys();

            const privatePath = path.join(configDir, privateName);
            const publicPath = path.join(configDir, publicName);
            const privatePem = await fs.readFile(privatePath, "utf8");
            const publicPem = await fs.readFile(publicPath, "utf8");

            expect(out.stdout).toContain(publicPath);
            expect(out.stdout).not.toContain("PRIVATE KEY");
            expect(createPublicKey(privatePem).equals(createPublicKey(publicPem))).toBe(true);

            const loaded = await loadBotConfig(logger);
            expect(loaded.auth.httpPrivateKey).toBe(privatePem.trim());
            expect(loaded.configs.config.vm.http.httpPublicKey).toBe(publicPem);

            await expect(generateKeys()).resolves.toMatchObject({ stdout: expect.stringContaining("already exist") });
            await expect(fs.readFile(privatePath, "utf8")).resolves.toBe(privatePem);
            await expect(fs.readFile(publicPath, "utf8")).resolves.toBe(publicPem);
        }
    );

    test("recreates the public key from the existing private key", async () => {
        await writeConfig("./script.pem");
        const privatePath = path.join(configDir, "script.pem");
        const publicPath = path.join(configDir, "script.pub");
        await fs.writeFile(privatePath, httpPrivateKey);

        await generateKeys();

        await expect(fs.readFile(privatePath, "utf8")).resolves.toBe(httpPrivateKey);
        await expect(fs.readFile(publicPath, "utf8")).resolves.toBe(httpPublicKey);
    });

    test("preserves an existing public key when the private key is missing", async () => {
        await writeConfig("./script.pem");
        const publicPath = path.join(configDir, "script.pub");
        await fs.writeFile(publicPath, httpPublicKey);

        await expect(generateKeys()).rejects.toThrow("Restore the private key");
        await expect(fs.readFile(publicPath, "utf8")).resolves.toBe(httpPublicKey);
        await expect(fs.access(path.join(configDir, "script.pem"))).rejects.toMatchObject({ code: "ENOENT" });
    });
});
