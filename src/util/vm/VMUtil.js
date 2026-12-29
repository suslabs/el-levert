import VMHttpErrorTypes from "./VMHttpErrorTypes.js";

import Util from "../Util.js";
import TypeTester from "../TypeTester.js";
import ObjectUtil from "../ObjectUtil.js";
import FunctionUtil from "../misc/FunctionUtil.js";
import HTTPUtil from "./HTTPUtil.js";

import { vmErrorMessages } from "../../vm/isolated-vm/VMErrors.js";

import UtilError from "../../errors/UtilError.js";

function normalizeRequestNumber(value, min = 0) {
    if (!Number.isFinite(value)) {
        return undefined;
    }

    return Math.max(Math.round(value), min);
}

function normalizeRequestErrorType(value) {
    return VMHttpErrorTypes.has(value) ? value : undefined;
}

let VMUtil = {
    resolveObject(path, propertyMap) {
        if (!Util.nonemptyString(path)) {
            throw new UtilError("Can't resolve object, no path provided");
        } else if (!(propertyMap instanceof Map)) {
            throw new UtilError("Can't resolve object, no property map provided");
        }

        return path.split(".").reduce(({ obj }, key) => {
            const next = obj?.[key] ?? propertyMap.get(key);

            if (typeof next === "undefined") {
                throw new UtilError(`Property not found: ${key}`, key);
            }

            return { parent: obj, obj: next };
        }, {});
    },

    removeCircularReferences: obj => {
        const pathMap = new Map();

        const recRemove = (val, path) => {
            if (!TypeTester.isObject(val)) {
                return val;
            }

            const seenPath = pathMap.get(val);

            if (seenPath) {
                const joinedPath = seenPath.join("."),
                    pathInfo = Util.empty(joinedPath) ? "" : `: ${joinedPath}`;

                return `[Circular reference${pathInfo}]`;
            }

            pathMap.set(val, path);
            const newVal = Array.isArray(val) ? [] : {};

            for (const [key, value] of Object.entries(val)) {
                newVal[key] = recRemove(value, path.concat(key));
            }

            pathMap.delete(val);
            return newVal;
        };

        return recRemove(obj, []);
    },

    formatOutput: out => {
        if (out == null) {
            return out;
        } else if (Array.isArray(out)) {
            return out.join(", ");
        }

        switch (typeof out) {
            case "bigint":
            case "boolean":
            case "number":
                return out.toString(10);
            case "string":
                return out;
            case "function":
            case "symbol":
                return null;
            case "object":
                try {
                    return JSON.stringify(out);
                } catch (err) {
                    return null;
                }
        }
    },

    _allowedEmbedProps: [
        "author",
        "color",
        "description",
        "fields",
        "footer",
        "hexColor",
        "image",
        "thumbnail",
        "timestamp",
        "title",
        "url"
    ],
    formatReply: (text, msg) => {
        const out = {};

        if (TypeTester.isObject(text)) {
            msg = text;
        } else {
            out.content = VMUtil.formatOutput(text) ?? "";
        }

        if (msg == null) {
            return out;
        } else if (typeof msg.content !== "undefined") {
            out.content = VMUtil.formatOutput(msg.content);
        }

        if (TypeTester.isObject(msg.embed)) {
            const embed = ObjectUtil.filterObject(msg.embed, key => VMUtil._allowedEmbedProps.includes(key));
            embed.description ??= "";

            out.embeds = [embed];
        }

        if (TypeTester.isObject(msg.file)) {
            out.file = msg.file;
        }

        return out;
    },

    _reqConfigDefaults: {
        maxRedirects: 5,
        validateStatus: () => true
    },

    _allowedResponseTypes: ["arraybuffer", "json", "text"],

    _normalizeResponseType: value => {
        if (!Util.nonemptyString(value)) {
            return undefined;
        }

        value = value.toLowerCase();
        return VMUtil._allowedResponseTypes.includes(value) ? value : undefined;
    },

    _normalizeRequestConfig: data =>
        ObjectUtil.removeUndefinedValues({
            url: Util.nonemptyString(data.url) ? data.url : undefined,
            method: Util.nonemptyString(data.method) ? data.method.toLowerCase() : undefined,
            headers: TypeTester.isObject(data.headers) ? data.headers : undefined,
            params: TypeTester.isObject(data.params) ? data.params : undefined,
            data: data.data ?? undefined,
            auth: TypeTester.isObject(data.auth) ? data.auth : undefined,
            responseType: VMUtil._normalizeResponseType(data.responseType),
            responseEncoding: Util.nonemptyString(data.responseEncoding) ? data.responseEncoding : undefined,
            proxy: TypeTester.isObject(data.proxy) ? data.proxy : undefined,
            decompress: typeof data.decompress === "boolean" ? data.decompress : undefined,
            maxRedirects: normalizeRequestNumber(data.maxRedirects),
            timeout: normalizeRequestNumber(data.timeout),
            validateStatus: FunctionUtil.guaranteeFunction(data.validateStatus, undefined),
            errorType: normalizeRequestErrorType(data.errorType)
        }),

    makeRequestConfig: (data, context) => {
        const errorType = data?.errorType ?? VMHttpErrorTypes.legacy;

        const reqConfig = {
            signal: context?.abortSignal
        };

        if (TypeTester.isObject(data)) {
            const normalized = VMUtil._normalizeRequestConfig(data);
            Object.assign(reqConfig, VMUtil._reqConfigDefaults, normalized);
        } else if (typeof data === "string") {
            Object.assign(reqConfig, VMUtil._reqConfigDefaults, {
                url: data
            });
        } else {
            throw new UtilError("Invalid request data");
        }

        const remaining = normalizeRequestNumber(context?.timeRemaining);

        if (typeof remaining !== "undefined") {
            reqConfig.timeout = Util.clamp(reqConfig.timeout ?? Infinity, 0, remaining);
        }

        switch (errorType) {
            default:
            case VMHttpErrorTypes.legacy:
                break;
            case VMHttpErrorTypes.value:
                if (!Util.nonemptyString(reqConfig.responseType)) {
                    reqConfig.responseType = HTTPUtil.jsonRequestRegex.test(reqConfig.url) ? "json" : "text";
                }

                break;
        }

        return reqConfig;
    },

    getResponseData: (res, reqError, reqConfig, errorClass = UtilError) => {
        const errorType = reqConfig?.errorType ?? VMHttpErrorTypes.legacy;

        const resStatus = res?.status ?? -1,
            resStatusText = res?.statusText ?? reqError?.message ?? "Network error";

        const resHeaders = ObjectUtil.rewriteObject(
            res?.headers || {},
            key => key.toLowerCase(),
            value => (Array.isArray(value) ? value.join(", ") : String(value))
        );

        const resData = {
            status: resStatus,
            statusText: resStatusText,
            headers: resHeaders,
            data: res?.data ?? null
        };

        switch (errorType) {
            default:
            case VMHttpErrorTypes.legacy:
                if (reqError == null) {
                    return resData;
                } else {
                    throw new errorClass(`Request failed with status code ${resStatus}`);
                }
            case VMHttpErrorTypes.value: {
                const ok = res?.status >= 100 && res?.status < 300,
                    url = res?.request?.res?.responseUrl ?? reqConfig?.url ?? null;

                const out = { ...resData, ok, url };

                if (reqError != null) {
                    const errMsg = reqError?.message ?? String(reqError);
                    out.error = { message: errMsg };
                }

                return out;
            }
        }
    },

    initialBreakpoint: "/* break on script start */ debugger;",
    strictRegex: /^\s*(['"])use strict\1;?/,

    addDebuggerStmt: code => {
        if (VMUtil.strictRegex.test(code)) {
            return code.replace(VMUtil.strictRegex, match => `${match}\n${VMUtil.initialBreakpoint}\n`);
        } else {
            return `${VMUtil.initialBreakpoint}\n\n${code}`;
        }
    },

    indentation: 4,

    rewriteStackTrace: (err, cb) => {
        if (typeof err.stack !== "string") {
            return;
        }

        const lines = err.stack.split("\n");

        let msgLineCount = -1;

        try {
            const errString = String(err);

            if (err.stack.startsWith(errString)) {
                msgLineCount = errString.split("\n").length;
            }
        } catch (e) {}

        if (msgLineCount === -1) {
            const firstFrameIdx = lines.findIndex(line => line.trim().startsWith("at "));
            msgLineCount = firstFrameIdx !== -1 ? firstFrameIdx : 1;
        }

        msgLineCount = Util.clamp(msgLineCount, 1, lines.length);

        let msgLine = lines.slice(0, msgLineCount).join("\n"),
            stackFrames = lines.slice(msgLineCount).map(frame => frame.trim());

        const res = cb(msgLine, stackFrames) ?? true;

        if (Array.isArray(res)) {
            [msgLine, stackFrames] = res;
        } else if (!res) {
            return;
        }

        const formattedFrames = stackFrames.map(frame => VMUtil._spaces + frame),
            newStack = Util.empty(formattedFrames) ? msgLine : msgLine + "\n" + formattedFrames.join("\n");

        try {
            delete err.stack;
            Object.defineProperty(err, "stack", {
                value: newStack,
                configurable: true,
                writable: true,
                enumerable: false
            });
        } catch (err1) {
            try {
                err.stack = newStack;
            } catch (err2) {}
        }
    },

    _ivmBoundary: "(<isolated-vm boundary>)",
    _compileScript: "compileScript",
    _hostFrameRegex: /(?:\(|^at\s+)(?:file:\/\/\/|node:)/,

    _stripHostFrames: stackFrames => {
        const cleaned = stackFrames.filter(frame => !VMUtil._hostFrameRegex.test(frame));

        if (Util.single(cleaned) && Util.first(cleaned).startsWith("at " + VMUtil._ivmBoundary)) {
            return [];
        }

        return cleaned;
    },

    rewriteIVMStackTrace: err => {
        return VMUtil.rewriteStackTrace(err, (msgLine, stackFrames) => {
            const boundaryLine = stackFrames.findIndex(frame => frame.startsWith("at " + VMUtil._ivmBoundary)),
                hostLine = stackFrames.findIndex(frame => frame.includes(VMUtil._compileScript));

            if (boundaryLine >= 0) {
                return [msgLine, VMUtil._stripHostFrames(stackFrames.slice(0, boundaryLine + 1))];
            } else if (hostLine >= 0) {
                return [msgLine, VMUtil._stripHostFrames(stackFrames.slice(0, hostLine))];
            } else if (err?.name === "VMError" || vmErrorMessages.has(err?.message)) {
                return [msgLine, []];
            } else if (stackFrames.some(frame => VMUtil._hostFrameRegex.test(frame))) {
                return [msgLine, VMUtil._stripHostFrames(stackFrames)];
            } else {
                return false;
            }
        });
    },

    _replBoundary: "REPL",
    rewriteReplStackTrace: err => {
        return VMUtil.rewriteStackTrace(err, (msgLine, stackFrames) => {
            const replLine = stackFrames.findIndex(frame => frame.startsWith("at " + VMUtil._replBoundary));
            return replLine >= 0 ? [msgLine, stackFrames.slice(0, replLine + 1)] : false;
        });
    },

    sockWrite: (socket, packetType, obj) => {
        obj.packetType = packetType ?? "unknown";
        socket.write(JSON.stringify(obj) + "\n");
    },

    maxTimeout: 2 ** 31 - 1,

    normalizeDelay: delay => {
        delay = Number(delay);

        if (!Number.isFinite(delay)) {
            return delay > 0 ? VMUtil.maxTimeout : 0;
        }

        return Util.clamp(Math.round(delay), 0, VMUtil.maxTimeout);
    }
};

{
    VMUtil._spaces = " ".repeat(VMUtil.indentation);
}

VMUtil = Object.freeze(VMUtil);
export default VMUtil;
