import { Buffer } from "node:buffer";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

import ModelRouter from "../../src/ai/ModelRouter.js";
import Providers from "../../src/ai/providers/index.js";
import AIManager from "../../src/managers/misc/AIManager.js";
import BaseConfigLoader from "../../src/loaders/config/BaseConfigLoader.js";
import DotenvParser from "../../src/parsers/dotenv/DotenvParser.js";

import DefaultAuthConfig from "../../src/config/DefaultAuthConfig.js";
import DefaultConfig from "../../src/config/DefaultConfig.js";

import { repoRoot } from "./runtimeHarness.js";

import Util from "../../src/util/Util.js";
import ObjectUtil from "../../src/util/ObjectUtil.js";

function readJsonFile(filePath, fallback = null) {
    if (!fs.existsSync(filePath)) {
        return fallback;
    }

    return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

function hasAuthValue(value) {
    return Util.nonemptyString(value) || (Array.isArray(value) && !Util.empty(value));
}

function readAuthData(configDir, configPaths) {
    const jsonData = ObjectUtil.guaranteeObject(readJsonFile(path.join(configDir, configPaths.auth), {}));

    const envPath = path.join(configDir, configPaths.authEnv),
        fileEnv = fs.existsSync(envPath) ? DotenvParser.parse(fs.readFileSync(envPath, "utf8")) : {};

    const envData = DotenvParser.populate({ ...process.env }, fileEnv);

    const auth = Object.fromEntries(
        Object.entries(DefaultAuthConfig.envKeys).map(([key, envKey]) => [
            key,
            hasAuthValue(jsonData[key]) ? jsonData[key] : envData[envKey]
        ])
    );

    return {
        ...auth,
        owner: hasAuthValue(auth.owner) ? auth.owner : "owner-id",
        token: hasAuthValue(auth.token) ? auth.token : "test-token"
    };
}

function groupModelsByProvider(models) {
    const providerNames = Object.keys(Providers),
        grouped = Object.fromEntries(providerNames.map(name => [name, []]));

    for (const id of models) {
        const spec = ModelRouter.parseModel(id, providerNames, AIManager.defaultProvider);
        grouped[spec.provider]?.push(id);
    }

    return grouped;
}

function loadLiveEnvironment() {
    const configPaths = readJsonFile(path.join(repoRoot, "src/config/configPaths.json")),
        configDir = path.resolve(repoRoot, configPaths.dir);

    const rawConfig = readJsonFile(path.join(configDir, configPaths.config), {}),
        config = BaseConfigLoader.applyDefaults(structuredClone(rawConfig), DefaultConfig);

    const auth = readAuthData(configDir, configPaths),
        keys = AIManager.getKeys(auth);

    const modelsByProvider = groupModelsByProvider(config.ai.models ?? []);

    const hasGemini = !Util.empty(keys.gemini) && !Util.empty(modelsByProvider.gemini),
        hasOpenRouter = !Util.empty(keys.openrouter) && !Util.empty(modelsByProvider.openrouter),
        hasKeenable = !Util.empty(keys.keenable),
        hasTavily = !Util.empty(keys.tavily);

    return {
        config,
        aiConfig: config.ai,
        auth,
        keys,
        modelsByProvider,
        hasKeys: {
            gemini: hasGemini,
            openrouter: hasOpenRouter,
            keenable: hasKeenable,
            tavily: hasTavily,
            llm: hasGemini || hasOpenRouter
        }
    };
}

function crc32(buf) {
    let crc = 0xffffffff;

    for (const byte of buf) {
        crc ^= byte;

        for (let i = 0; i < 8; i++) {
            crc = (crc & 1) === 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
        }
    }

    return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
    const header = Buffer.alloc(8);
    header.writeUInt32BE(data.length, 0);
    header.write(type, 4, 4, "ascii");

    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32(Buffer.concat([header.subarray(4), data])), 0);

    return Buffer.concat([header, data, crcBuf]);
}

function createSolidPng(r, g, b, size = 32) {
    const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(size, 0);
    ihdr.writeUInt32BE(size, 4);
    ihdr[8] = 8;
    ihdr[9] = 2;

    const stride = 1 + size * 3,
        raw = Buffer.alloc(stride * size);

    for (let y = 0; y < size; y++) {
        const rowStart = y * stride;
        raw[rowStart] = 0;

        for (let x = 0; x < size; x++) {
            const px = rowStart + 1 + x * 3;
            raw[px] = r;
            raw[px + 1] = g;
            raw[px + 2] = b;
        }
    }

    const compressed = zlib.deflateSync(raw);

    return Buffer.concat([
        signature,
        pngChunk("IHDR", ihdr),
        pngChunk("IDAT", compressed),
        pngChunk("IEND", Buffer.alloc(0))
    ]);
}

export { createSolidPng, loadLiveEnvironment };
