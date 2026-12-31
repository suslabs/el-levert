import { createHash, createPrivateKey, createPublicKey, randomBytes } from "node:crypto";

import { AxiosHeaders } from "axios";
import { createSigner } from "fast-jwt";

import VMRequestHeaders from "./VMRequestHeaders.js";

import Util from "../../util/Util.js";
import ObjectUtil from "../../util/ObjectUtil.js";

import VMError from "../../errors/VMError.js";

class VMRequestAuth {
    static algorithm = "EdDSA";
    static tokenType = "levert-request+jwt";
    static lifetime = 5 * Util.durationMillis.minute;

    static stripHeaders(headers) {
        headers = AxiosHeaders.from(headers);
        headers.delete(VMRequestHeaders.values);

        return headers;
    }

    constructor(botName, httpPrivateKey, httpPublicKey) {
        const privateKey = VMRequestAuth._getKey(httpPrivateKey, "private"),
            publicKey = VMRequestAuth._getKey(httpPublicKey, "public");

        if (!createPublicKey(privateKey).equals(publicKey)) {
            throw new VMError("VM HTTP public key does not match the private key");
        }

        this.publicKey = publicKey.export({ type: "spki", format: "pem" });

        this._botName = botName;

        this._sign = createSigner({
            key: httpPrivateKey,
            algorithm: VMRequestAuth.algorithm,
            header: { typ: VMRequestAuth.tokenType },
            expiresIn: VMRequestAuth.lifetime,
            noTimestamp: true
        });
    }

    writeHeaders(headers, method, uri, bodyDigest, identity) {
        const url = new URL(uri),
            target = `${url.origin}${url.pathname}${url.search}`;

        const r = createHash("sha256").update(`${method.toUpperCase()}\n${target}\n${bodyDigest}`).digest("base64url");

        const source = identity.source ?? "eval",
            { sub, tag, tagOwner } = identity;

        const timestamp = new Date();
        const jti = randomBytes(16).toString("base64url");

        const token = this._sign({
            iss: this._botName,
            r,
            s: source === "tag" ? "t" : "e",
            sub,
            t: tag,
            o: tagOwner,
            iat: Math.floor(timestamp.getTime() / Util.durationMillis.second),
            jti
        });

        const authHeaders = ObjectUtil.removeUndefinedValues({
            [VMRequestHeaders.auth]: token,
            [VMRequestHeaders.botName]: encodeURIComponent(this._botName),
            [VMRequestHeaders.timestamp]: timestamp.toISOString(),
            [VMRequestHeaders.requestId]: jti,
            [VMRequestHeaders.discordUser]: sub,
            [VMRequestHeaders.source]: source,
            [VMRequestHeaders.tag]: typeof tag === "undefined" ? undefined : encodeURIComponent(tag),
            [VMRequestHeaders.tagOwner]: tagOwner
        });

        if (headers instanceof AxiosHeaders) {
            headers.set(authHeaders);
        } else {
            for (const key of Object.keys(headers)) {
                if (VMRequestAuth._headerNamesLower.has(key.toLowerCase())) {
                    delete headers[key];
                }
            }

            Object.assign(headers, authHeaders);
        }
    }

    static _headerNamesLower = new Set(VMRequestHeaders.values.map(name => name.toLowerCase()));

    static _getKey(key, type) {
        if (!Util.nonemptyString(key)) {
            throw new VMError(`Missing VM HTTP ${type} key`);
        }

        try {
            switch (type) {
                case "private":
                    key = createPrivateKey(key);
                    break;
                case "public":
                    key = createPublicKey(key);
                    break;
            }
        } catch {
            throw new VMError(`Invalid VM HTTP ${type} key`);
        }

        if (key.asymmetricKeyType !== "ed25519") {
            throw new VMError(`VM HTTP signing requires an Ed25519 ${type} key`);
        }

        return key;
    }
}

export default VMRequestAuth;
