import { Buffer } from "node:buffer";
import dns from "node:dns";
import fs from "node:fs/promises";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import path from "node:path";
import { Stream } from "node:stream";
import { fileURLToPath } from "node:url";

import axios from "axios";

import Util from "../Util.js";
import TypeTester from "../TypeTester.js";
import ArrayUtil from "../ArrayUtil.js";
import ObjectUtil from "../ObjectUtil.js";

import { getHttpStatusText, httpStatusCodes, isSuccessStatus } from "../misc/HttpStatusCodes.js";

import UtilError from "../../errors/UtilError.js";

const HTTPUtil = Object.freeze({
    _createFileResponseError: (message, status, req) => {
        return {
            message,
            response: {
                status,
                statusText: getHttpStatusText(status)
            },
            config: req
        };
    },
    protocolRegex: /^[^/:]+:\/*$/,
    leadingSlashRegex: /^[/]+/,
    trailingSlashRegex: /[/]+$/,
    paramSlashRegex: /\/(\?|&|#[^!])/g,
    paramSplitRegex: /(?:\?|&)+/,

    joinUrl: (...parts) => {
        let input = [...parts],
            firstPart = Util.first(input);

        const result = [];

        if (typeof firstPart !== "string") {
            throw new UtilError("URL part must be a string");
        }

        if (HTTPUtil.protocolRegex.test(firstPart) && Util.multiple(input)) {
            firstPart = input.shift() + input.shift();
            input.unshift(firstPart);
        }

        input[0] = firstPart;

        for (let i = 0; i < input.length; i++) {
            let part = input[i];

            if (typeof part !== "string") {
                throw new UtilError("URL part must be a string");
            }

            if (Util.empty(part)) {
                continue;
            }

            if (i > 0) {
                part = part.replace(HTTPUtil.leadingSlashRegex, "");
            }

            part = part.replace(HTTPUtil.trailingSlashRegex, i === input.length - 1 ? "/" : "");
            result.push(part);
        }

        let str = result.join("/");
        str = str.replace(HTTPUtil.paramSlashRegex, "$1");

        const [beforeHash, afterHash] = str.split("#"),
            hash = Util.empty(afterHash) ? "" : "#" + afterHash;

        let paramParts = beforeHash.split(HTTPUtil.paramSplitRegex);
        paramParts = paramParts.filter(part => !Util.empty(part));

        const beforeParams = paramParts.shift(),
            params = (Util.empty(paramParts) ? "" : "?") + paramParts.join("&");

        str = beforeParams + params + hash;
        return str;
    },

    webProtocols: new Set(["http:", "https:"]),

    blockedMessage: "Access to local/private IP addresses is blocked",
    jsonRequestRegex: /\.(json|geojson)(?:[?#]|$)/i,

    createBlocklist: () => {
        const blocklist = new net.BlockList();

        blocklist.addSubnet("127.0.0.0", 8, "ipv4");
        blocklist.addSubnet("10.0.0.0", 8, "ipv4");
        blocklist.addSubnet("172.16.0.0", 12, "ipv4");
        blocklist.addSubnet("192.168.0.0", 16, "ipv4");
        blocklist.addSubnet("169.254.0.0", 16, "ipv4");
        blocklist.addSubnet("0.0.0.0", 8, "ipv4");
        blocklist.addAddress("::1", "ipv6");
        blocklist.addSubnet("fc00::", 7, "ipv6");
        blocklist.addSubnet("fe80::", 10, "ipv6");
        blocklist.addAddress("::", "ipv6");
        blocklist.addSubnet("::7f00:0", 104, "ipv6");
        blocklist.addSubnet("::0a00:0", 104, "ipv6");
        blocklist.addSubnet("::ac10:0", 108, "ipv6");
        blocklist.addSubnet("::c0a8:0", 112, "ipv6");
        blocklist.addSubnet("::a9fe:0", 112, "ipv6");
        blocklist.addSubnet("::0000:0", 104, "ipv6");

        return blocklist;
    },

    isBlockedIP: (ip, blocklist) => {
        if (typeof ip !== "string") {
            return false;
        }

        const version = net.isIP(ip);

        return version === 0 ? false : blocklist.check(ip, `ipv${version}`);
    },

    ipv4MappedPrefix: "::ffff:",

    normalizePeerIP: addr => {
        if (!Util.nonemptyString(addr)) {
            return "unknown";
        }

        const lower = addr.toLowerCase();

        if (lower.startsWith(HTTPUtil.ipv4MappedPrefix)) {
            const tail = lower.slice(HTTPUtil.ipv4MappedPrefix.length);

            if (net.isIPv4(tail)) {
                return tail;
            }
        }

        return lower;
    },

    formatAdvertisedHost: (host, port) => {
        const unbracketed = host.startsWith("[") && host.endsWith("]") ? host.slice(1, -1) : host;

        if (unbracketed === "0.0.0.0") {
            host = "127.0.0.1";
        } else if (net.isIPv6(unbracketed)) {
            const isWildcard = !unbracketed.includes("%") && new URL(`http://[${unbracketed}]/`).hostname === "[::]";
            host = isWildcard ? "[::1]" : `[${unbracketed}]`;
        }

        return port == null ? host : `${host}:${port}`;
    },

    createSecureAgent: (_class, blocklist) => {
        const agent = new _class(),
            originalCreateConnection = agent.createConnection;

        agent.createConnection = function (options, cb) {
            const host = options.host ?? options.hostname;

            if (HTTPUtil.isBlockedIP(host, blocklist)) {
                const err = new UtilError(HTTPUtil.blockedMessage);

                if (typeof cb === "function") {
                    cb(err);
                    return;
                } else {
                    throw err;
                }
            }

            options.lookup = (hostname, lookupOpts, lookupCb) => {
                dns.lookup(hostname, lookupOpts, (err, address, family) => {
                    if (err) {
                        lookupCb(err);
                        return;
                    }

                    const addresses = Array.isArray(address) ? address : [{ address, family }];

                    for (const addrInfo of addresses) {
                        if (HTTPUtil.isBlockedIP(addrInfo.address, blocklist)) {
                            lookupCb(new UtilError(HTTPUtil.blockedMessage));
                            return;
                        }
                    }

                    lookupCb(null, address, family);
                });
            };

            return originalCreateConnection.call(this, options, cb);
        };

        return agent;
    },

    createSecureAgents: () => {
        const blocklist = HTTPUtil.createBlocklist();

        return {
            httpAgent: HTTPUtil.createSecureAgent(http.Agent, blocklist),
            httpsAgent: HTTPUtil.createSecureAgent(https.Agent, blocklist)
        };
    },

    createFilesystemAdapter:
        (maxDownloadSize = -1) =>
        async req => {
            let filePath;

            try {
                filePath = fileURLToPath(req.url);
            } catch {
                throw HTTPUtil._createFileResponseError(
                    `Invalid file URL format: ${req.url}`,
                    httpStatusCodes.BAD_REQUEST,
                    req
                );
            }

            try {
                const stat = await fs.stat(filePath),
                    hasLimit = maxDownloadSize !== -1 && Number.isFinite(maxDownloadSize);

                if (!stat.isFile()) {
                    throw HTTPUtil._createFileResponseError(
                        `Path is not a regular file: ${req.url}`,
                        httpStatusCodes.NOT_FOUND,
                        req
                    );
                } else if (hasLimit && stat.size > maxDownloadSize) {
                    throw HTTPUtil._createFileResponseError(
                        `File size exceeds maximum download size of ${maxDownloadSize} bytes`,
                        httpStatusCodes.PAYLOAD_TOO_LARGE,
                        req
                    );
                }

                const data = await fs.readFile(filePath);

                let resData;

                if (req.responseType === "arraybuffer") {
                    resData = ArrayUtil.toUint8Array(data);
                } else {
                    const json = HTTPUtil.jsonRequestRegex.test(req.url) || req.responseType === "json",
                        text = data.toString("utf8");

                    resData = json ? ObjectUtil.parseJson(text, text) : text;
                }

                return {
                    data: resData,
                    status: httpStatusCodes.OK,
                    statusText: getHttpStatusText(httpStatusCodes.OK),
                    headers: {},
                    config: req
                };
            } catch (err) {
                if (
                    err.response?.status === httpStatusCodes.PAYLOAD_TOO_LARGE ||
                    err.response?.status === httpStatusCodes.NOT_FOUND
                ) {
                    throw err;
                }

                throw HTTPUtil._createFileResponseError(
                    `File not found or unreadable at: ${req.url}`,
                    httpStatusCodes.NOT_FOUND,
                    req
                );
            }
        },

    createAxiosClient: (options, errorClass = UtilError) => {
        options = ObjectUtil.guaranteeObject(options);

        const allowLocalhostRequests = options.allowLocalhostRequests ?? false,
            allowFilesystemRequests = options.allowFilesystemRequests ?? false;

        const maxUploadSize = Util.normalizeLimit(options.maxUploadSize, { allowZero: true }),
            maxDownloadSize = Util.normalizeLimit(options.maxDownloadSize, { allowZero: true });

        const config = { maxBodyLength: maxUploadSize, maxContentLength: maxDownloadSize };

        if (!allowLocalhostRequests) {
            Object.assign(config, HTTPUtil.createSecureAgents());
        }

        const originalAdapter = axios.getAdapter("http");

        if (allowFilesystemRequests) {
            const filesystemAdapter = HTTPUtil.createFilesystemAdapter(maxDownloadSize);

            config.adapter = reqConfig => {
                if (reqConfig.url && reqConfig.url.startsWith("file://")) {
                    return filesystemAdapter(reqConfig);
                } else {
                    return originalAdapter(reqConfig);
                }
            };
        } else {
            config.adapter = originalAdapter;
        }

        const client = axios.create(config);

        client.interceptors.request.use(reqConfig => {
            if (reqConfig.timeout != null && reqConfig.timeout <= 0) {
                delete reqConfig.timeout;
            }

            if (maxUploadSize === -1 || reqConfig.signal?.aborted) {
                return reqConfig;
            }

            reqConfig.cancelToken?.throwIfRequested();

            const transforms = ArrayUtil.guaranteeArray(reqConfig.transformRequest, undefined, true),
                data = transforms.reduce(
                    (data, transform) => transform.call(reqConfig, data, reqConfig.headers.normalize()),
                    reqConfig.data
                );

            const isStreamed = data instanceof Stream || data instanceof FormData || data instanceof Blob;

            if (data && !isStreamed && Util.getByteLength(data) > maxUploadSize) {
                throw new errorClass(`Request body exceeds maximum upload size of ${maxUploadSize} bytes`);
            }

            reqConfig.data = data;
            reqConfig.transformRequest = [];

            return reqConfig;
        });

        return client;
    },

    destroyAxiosClient: client => {
        client?.defaults.httpAgent?.destroy();
        client?.defaults.httpsAgent?.destroy();
    },

    getHost: url => {
        let parsed;

        try {
            parsed = new URL(url);
        } catch {
            return null;
        }

        return HTTPUtil.webProtocols.has(parsed.protocol) ? parsed.hostname.toLowerCase() : null;
    },

    getUrlBasename: url => {
        try {
            return decodeURIComponent(path.posix.basename(new URL(url).pathname));
        } catch {
            return "";
        }
    },

    getContentType: headers => String(headers?.["content-type"] ?? "").toLowerCase(),

    getMimeType: headers => {
        const rawContentType = HTTPUtil.getContentType(headers),
            parts = rawContentType.split(";");

        return Util.first(parts).trim();
    },

    sniffableContentTypes: new Set(["", "application/octet-stream", "binary/octet-stream"]),
    headFallbackStatuses: new Set([
        httpStatusCodes.BAD_REQUEST,
        httpStatusCodes.FORBIDDEN,
        httpStatusCodes.METHOD_NOT_ALLOWED,
        httpStatusCodes.NOT_IMPLEMENTED
    ]),

    imageSignatures: [
        { mime: "image/png", offset: 0, bytes: Buffer.from([0x89, 0x50, 0x4e, 0x47]) },
        { mime: "image/jpeg", offset: 0, bytes: Buffer.from([0xff, 0xd8, 0xff]) },
        { mime: "image/gif", offset: 0, bytes: Buffer.from("GIF8") },
        {
            mime: "image/webp",
            minLength: 12,
            offset: 0,
            bytes: Buffer.from("RIFF"),
            extraOffset: 8,
            extraBytes: Buffer.from("WEBP")
        }
    ],

    _matchesSignature: (buf, sig) => {
        if (buf.length < (sig.minLength ?? sig.offset + sig.bytes.length)) {
            return false;
        } else if (!buf.subarray(sig.offset, sig.offset + sig.bytes.length).equals(sig.bytes)) {
            return false;
        } else if (typeof sig.extraOffset === "number") {
            return buf.subarray(sig.extraOffset, sig.extraOffset + sig.extraBytes.length).equals(sig.extraBytes);
        }

        return true;
    },

    isSniffableContentType: contentType => HTTPUtil.sniffableContentTypes.has(contentType),

    detectImageMimeType: data => {
        if (data == null) {
            return null;
        }

        const buf = Buffer.isBuffer(data) ? data : Buffer.from(data);
        return HTTPUtil.imageSignatures.find(sig => HTTPUtil._matchesSignature(buf, sig))?.mime ?? null;
    },

    getImageMimeType: (headers, data = null) => {
        const raw = HTTPUtil.getMimeType(headers);

        if (raw.startsWith("image/") || data === null || !HTTPUtil.isSniffableContentType(raw)) {
            return raw;
        }

        return HTTPUtil.detectImageMimeType(data) ?? raw;
    },

    shouldFallbackToGet: res => {
        if (res === null) {
            return true;
        } else if (!isSuccessStatus(res.status)) {
            return HTTPUtil.headFallbackStatuses.has(res.status);
        }

        const raw = HTTPUtil.getMimeType(res.headers);
        return HTTPUtil.isSniffableContentType(raw);
    },

    buildQuery: params => {
        const search = new URLSearchParams();

        if (!TypeTester.isObject(params)) {
            return search;
        }

        for (const [key, value] of Object.entries(params)) {
            if (value == null) {
                continue;
            }

            if (Array.isArray(value)) {
                for (const item of value) {
                    if (item != null) {
                        search.append(key, String(item));
                    }
                }
            } else {
                search.append(key, String(value));
            }
        }

        return search;
    },

    appendQuery: (url, params) => {
        url = String(url);
        const query = HTTPUtil.buildQuery(params).toString();

        if (Util.empty(query)) {
            return url;
        }

        const sep = url.includes("?") ? "&" : "?";
        return `${url}${sep}${query}`;
    },

    applyRequestDefaults: (reqConfig, defaults) => {
        if (defaults == null) {
            return reqConfig;
        }

        reqConfig.signal ??= defaults.signal ?? undefined;

        if (reqConfig.timeout == null || reqConfig.timeout === 0) {
            reqConfig.timeout = defaults.timeout;
        }

        return reqConfig;
    },

    parseRetryAfter: (value, now = Date.now()) => {
        if (value == null) {
            return null;
        }

        const str = String(value).trim();

        if (Util.empty(str)) {
            return null;
        }

        const seconds = Number(str),
            delay = Number.isFinite(seconds) ? seconds * Util.durationMillis.second : Date.parse(str) - now;

        return delay > 0 ? delay : null;
    }
});

export default HTTPUtil;
