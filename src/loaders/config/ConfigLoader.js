import { createPublicKey } from "node:crypto";
import path from "node:path";

import BaseConfigLoader from "./BaseConfigLoader.js";
import TextLoader from "../TextLoader.js";

import configPaths from "../../config/configPaths.json" assert { type: "json" };
import DefaultConfig from "../../config/DefaultConfig.js";

import Util from "../../util/Util.js";
import TypeTester from "../../util/TypeTester.js";
import FileUtil from "../../util/misc/FileUtil.js";

import LoaderError from "../../errors/LoaderError.js";

const disabledValues = [null, false];

class ConfigLoader extends BaseConfigLoader {
    static formatContentGroup = "(?<content>)";
    static defaults = DefaultConfig;

    static getHttpKeyPaths(keyPath) {
        if (disabledValues.includes(keyPath)) {
            return null;
        }

        const privatePath = FileUtil.resolve(configPaths.dir, keyPath ?? configPaths.httpPrivateKey),
            { dir, name, ext } = path.parse(privatePath);

        const publicExt = ".pub";

        if (ext.toLowerCase() === publicExt) {
            throw new LoaderError("The VM HTTP private key needs a different path from the public key", privatePath);
        }

        return {
            private: privatePath,
            public: path.join(dir, name + publicExt)
        };
    }

    static validateHttpKeyPem(type, pem, filePath) {
        if (!pem.startsWith(`-----BEGIN ${type.toUpperCase()} KEY-----`)) {
            throw new LoaderError(`VM HTTP ${type} key must be a ${type} PEM`, filePath);
        }
    }

    constructor(logger, options) {
        super("config", logger, options);
    }

    async modify(config) {
        this._setBridgeBotConfig(config);
        this._setTagLimits(config);
        await this._setRequestAuth(config);
    }

    _parseBridgeBotFormat(format) {
        if (typeof format === "string") {
            format = [format];
        } else if (!Array.isArray(format)) {
            return [null, false];
        }

        format = format.filter(exp => !Util.empty(exp) && exp.includes(ConfigLoader.formatContentGroup));

        if (Util.empty(format)) {
            return [null, false];
        }

        let expText = `(${format.join(")|(")})`;

        let i = 1;
        expText = expText.replaceAll(ConfigLoader.formatContentGroup, _ => `(?<content${i++}>)`);

        try {
            const exp = new RegExp(expText);
            return [exp, true];
        } catch (err) {
            return [null, false];
        }
    }

    _setBridgeBotConfig(config = this.data) {
        const bridge = (config.bridge ??= {});

        delete bridge.exp;
        delete bridge.exps;

        const botIds = bridge.botIds ?? [],
            messageFormats = bridge.messageFormats ?? bridge.messageFormat;

        let enabled = !Util.empty(botIds);

        if (!enabled) {
            bridge.enabled = false;
            bridge.individualFormats = false;
            return config;
        }

        const individual = TypeTester.isObject(messageFormats) && !Array.isArray(messageFormats);
        bridge.individualFormats = individual;

        if (individual) {
            bridge.exps = new Map();

            for (let i = botIds.length - 1; i >= 0; i--) {
                const id = botIds[i],
                    format = messageFormats[id];

                const [exp, valid] = this._parseBridgeBotFormat(format);

                if (valid) {
                    bridge.exps.set(id, exp);
                } else {
                    this.logger?.warn(`No/invalid regex for bot "${id}".`);
                    botIds.splice(i, 1);
                }
            }

            enabled = !Util.empty(botIds);
        } else {
            const [exp, valid] = this._parseBridgeBotFormat(messageFormats);

            if (valid) {
                bridge.exp = exp;
            } else {
                this.logger?.warn("No/invalid bridge bot regex provided.");
                enabled = false;
            }
        }

        if (!enabled) {
            this.logger?.warn("Bridge bot support was disabled.");
        }

        bridge.enabled = enabled;
        return config;
    }

    _setTagLimits(config = this.data) {
        const tags = config.tags;

        if (!TypeTester.isObject(tags)) {
            return config;
        }

        if (TypeTester.isObject(tags.maxSize)) {
            for (const [type, limit] of Object.entries(tags.maxSize)) {
                tags.maxSize[type] = Util.normalizeLimit(limit, { allowZero: true, round: false });
            }
        }

        if (typeof tags.maxQuota !== "undefined") {
            tags.maxQuota = Util.normalizeLimit(tags.maxQuota, { allowZero: true, round: false });
        }

        if (typeof tags.maxCount !== "undefined") {
            tags.maxCount = Util.normalizeLimit(tags.maxCount, { allowZero: true, round: true });
        }

        return config;
    }

    async _loadHttpKey(type, filePath) {
        const loader = new TextLoader(`VM HTTP ${type} key`, filePath, this.logger, {
                encoding: configPaths.encoding
            }),
            [key] = await loader.load();

        ConfigLoader.validateHttpKeyPem(type, key, filePath);

        if (type === "private") {
            return key;
        }

        try {
            const publicKey = createPublicKey(key);
            return publicKey.export({ type: "spki", format: "pem" });
        } catch {
            throw new LoaderError("Invalid VM HTTP public key", filePath);
        }
    }

    async _setRequestAuth(config) {
        const vmHttp = config.vm.http;

        vmHttp.signingEnabled = false;

        delete vmHttp.httpPrivateKey;
        delete vmHttp.httpPublicKey;

        const paths = config.features?.eval ? ConfigLoader.getHttpKeyPaths(vmHttp.requestAuth) : null;

        if (paths === null) {
            return;
        }

        const missingPaths = await Promise.all(
            Object.values(paths).map(async filePath => ((await FileUtil.isFile(filePath)) ? null : filePath))
        );

        const missingPath = missingPaths.find(filePath => filePath !== null);

        if (typeof missingPath !== "undefined") {
            this.logger?.warn(`VM HTTP signing disabled. Key file not found: ${missingPath}`);
            return;
        }

        const pending = [];

        for (const type of ["public", "private"]) {
            pending.push(this._loadHttpKey(type, paths[type]));
        }

        const [httpPublicKey, httpPrivateKey] = await Promise.all(pending);

        vmHttp.httpPrivateKey = httpPrivateKey;
        vmHttp.httpPublicKey = httpPublicKey;
        vmHttp.signingEnabled = true;
    }
}

export default ConfigLoader;
