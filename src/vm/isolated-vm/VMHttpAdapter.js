import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { Readable, addAbortSignal } from "node:stream";

import axios from "axios";

import WebProtocols from "../../util/misc/WebProtocols.js";

import Util from "../../util/Util.js";
import ArrayUtil from "../../util/ArrayUtil.js";
import StreamUtil from "../../util/misc/StreamUtil.js";

import VMError from "../../errors/VMError.js";

class VMHttpAdapter {
    constructor(client, requestAuth) {
        this._client = client;
        this._adapter = client.defaults.adapter;

        this._requestAuth = requestAuth;
    }

    async request(request) {
        const identity = request.requestIdentity ?? {};
        delete request.requestIdentity;

        const uri = this._client.getUri({ url: request.url, params: null });

        if (!URL.canParse(uri)) {
            return await this._adapter(request);
        }

        const url = new URL(uri);

        if (!WebProtocols.has(url.protocol)) {
            return await this._adapter(request);
        }

        if (Util.empty(url.search)) {
            url.search = "";
        }

        url.hash = "";

        request.url = this._client.getUri({
            url: url.href,
            params: request.params,
            paramsSerializer: request.paramsSerializer
        });
        delete request.params;

        let bodyDigest = await this._prepareBody(request);

        request.signal?.throwIfAborted();
        this._requestAuth.writeHeaders(request.headers, request.method, request.url, bodyDigest, identity);

        request.beforeRedirect = (redirect, _, prev) => {
            if (redirect.method !== prev.method) {
                bodyDigest = VMHttpAdapter._emptyBodyDigest;
            }

            this._requestAuth.writeHeaders(redirect.headers, redirect.method, redirect.href, bodyDigest, identity);
        };

        return await this._adapter(request);
    }

    static _emptyBodyDigest = createHash("sha256").digest("base64url");

    static _checkContentLength(request, size) {
        const length = request.headers.getContentLength();

        if (length == null || length === false) {
            return;
        }

        const rawValues = Array.isArray(length) ? length : [length];

        for (const value of rawValues) {
            const raw = String(value).trim();

            if (Util.empty(raw) || Number(raw) !== size) {
                throw new VMError("VM request Content-Length does not match the body");
            }
        }
    }

    async _prepareForm(request, form) {
        const limit = request.maxBodyLength === -1 ? Infinity : request.maxBodyLength;

        if (form.hasKnownLength() && form.getLengthSync() > limit) {
            throw new VMError(`Request body exceeds maximum upload size of ${limit} bytes`);
        }

        const stream = Readable.wrap(form);

        if (request.signal != null) {
            addAbortSignal(request.signal, stream);
        }

        const body = StreamUtil.readChunks(stream, limit);
        form.resume();

        let chunks, size;

        try {
            ({ chunks, size } = await body);
        } catch (err) {
            if (err.name === "UtilError") {
                throw new VMError(err.message);
            }

            throw err;
        }

        request.data = Buffer.concat(chunks, size);
        request.headers.set(form.getHeaders());
        request.headers.setContentLength(size, false);

        return { chunks, size };
    }

    async _prepareBody(request) {
        let data = request.data;

        if (data instanceof axios.defaults.env.FormData) {
            const { chunks, size } = await this._prepareForm(request, data);
            VMHttpAdapter._checkContentLength(request, size);

            const hash = createHash("sha256");

            for (const chunk of chunks) {
                hash.update(chunk);
            }

            return hash.digest("base64url");
        }

        if (!data) {
            VMHttpAdapter._checkContentLength(request, 0);
            return VMHttpAdapter._emptyBodyDigest;
        }

        if (data instanceof ArrayBuffer || typeof data === "string") {
            data = ArrayUtil.toBuffer(data);
        } else if (!Buffer.isBuffer(data)) {
            throw new VMError("Invalid serialized VM request body");
        }

        VMHttpAdapter._checkContentLength(request, data.length);

        request.data = data;
        return createHash("sha256").update(data).digest("base64url");
    }
}

export default VMHttpAdapter;
