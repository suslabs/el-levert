import { createPrivateKey, createPublicKey, generateKeyPairSync } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

import ConfigLoader from "../../src/loaders/config/ConfigLoader.js";
import JsonLoader from "../../src/loaders/JsonLoader.js";
import TextLoader from "../../src/loaders/TextLoader.js";

import configPaths from "../../src/config/configPaths.json" assert { type: "json" };

import FileUtil from "../../src/util/misc/FileUtil.js";

import LoaderError from "../../src/errors/LoaderError.js";

class HttpKeyGenerator {
    async run() {
        const loader = new JsonLoader("config", FileUtil.resolve(configPaths.dir, configPaths.config), null, {
            schemaDir: configPaths.schemaDir,
            validateWithSchema: true
        });

        const [config] = await loader.load();

        const paths = ConfigLoader.getHttpKeyPaths(config.vm.http.requestAuth);

        if (paths === null) {
            console.log("VM HTTP signing is disabled in config/config.json.");
            return;
        }

        await this._ensureKeys(paths);
    }

    async _readKey(type, filePath) {
        const loader = new TextLoader(`VM HTTP ${type} key`, filePath, null, { encoding: configPaths.encoding }),
            [pem] = await loader.load();

        ConfigLoader.validateHttpKeyPem(type, pem, filePath);

        try {
            return type === "public" ? createPublicKey(pem) : createPrivateKey(pem);
        } catch {
            throw new LoaderError(`Invalid VM HTTP ${type} key`, filePath);
        }
    }

    async _ensureKeys(paths) {
        const { private: privatePath, public: publicPath } = paths,
            [hasPrivateKey, hasPublicKey] = await Promise.all([privatePath, publicPath].map(FileUtil.isFile));

        if (!hasPrivateKey && hasPublicKey) {
            throw new LoaderError("Restore the private key for the existing VM HTTP public key", privatePath);
        }

        const privateKey = hasPrivateKey
            ? await this._readKey("private", privatePath)
            : generateKeyPairSync("ed25519").privateKey;

        if (privateKey.asymmetricKeyType !== "ed25519") {
            throw new LoaderError("VM HTTP signing requires an Ed25519 private key", privatePath);
        }

        const publicKey = createPublicKey(privateKey);

        if (hasPublicKey) {
            const existing = await this._readKey("public", publicPath);

            if (!publicKey.equals(existing)) {
                throw new LoaderError("VM HTTP public key does not match the private key", publicPath);
            }

            console.log("VM HTTP signing keys already exist.");
            return;
        }

        if (!hasPrivateKey) {
            await mkdir(path.dirname(privatePath), { recursive: true });

            const pem = privateKey.export({ type: "pkcs8", format: "pem" });
            await writeFile(privatePath, pem, { flag: "wx", mode: 0o600 });
        }

        const pem = publicKey.export({ type: "spki", format: "pem" });
        await writeFile(publicPath, pem, { flag: "wx" });

        console.log(`VM HTTP public key ready at ${publicPath}.`);
    }
}

try {
    await new HttpKeyGenerator().run();
} catch (err) {
    console.error(err.message);
    process.exitCode = 1;
}
