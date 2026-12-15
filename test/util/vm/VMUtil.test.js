import { describe, expect, test } from "vitest";

import VMHttpErrorTypes from "../../../src/util/vm/VMHttpErrorTypes.js";
import VMUtil from "../../../src/util/vm/VMUtil.js";

import VMError from "../../../src/errors/VMError.js";

describe("VMUtil", () => {
    test("resolves nested properties and removes circular references", () => {
        const source = { root: { child: { value: 4 } } };
        const propertyMap = new Map([["root", source.root]]);

        expect(VMUtil.resolveObject("root.child.value", propertyMap).obj).toBe(4);
        expect(() => VMUtil.resolveObject("", propertyMap)).toThrow("no path");
        expect(() => VMUtil.resolveObject("root", null)).toThrow("no property map");
        expect(() => VMUtil.resolveObject("root.missing", propertyMap)).toThrow("Property not found");

        const circular = { alpha: 1 };
        circular.self = circular;
        circular.deep = {
            child: circular
        };

        expect(VMUtil.removeCircularReferences(circular)).toEqual({
            alpha: 1,
            self: "[Circular reference]",
            deep: {
                child: "[Circular reference]"
            }
        });
    });

    test("formats output and replies for script-safe transport", () => {
        expect(VMUtil.formatOutput(null)).toBeNull();
        expect(VMUtil.formatOutput(["a", "b"])).toBe("a, b");
        expect(VMUtil.formatOutput(12n)).toBe("12");
        expect(VMUtil.formatOutput(false)).toBe("false");
        expect(VMUtil.formatOutput(Symbol("x"))).toBeNull();

        const circular = {};
        circular.self = circular;
        expect(VMUtil.formatOutput(circular)).toBeNull();

        const reply = VMUtil.formatReply("hello", {
            embed: {
                description: "text",
                title: "title",
                ignored: "value"
            },
            file: {
                name: "out.txt"
            }
        });

        expect(reply.content).toBe("hello");
        expect(reply.embeds).toEqual([
            {
                description: "text",
                title: "title"
            }
        ]);
        expect(reply.file).toEqual({ name: "out.txt" });

        expect(
            VMUtil.formatReply({
                content: 7,
                embed: {
                    title: "only title"
                }
            })
        ).toEqual({
            content: "7",
            embeds: [
                {
                    title: "only title",
                    description: ""
                }
            ]
        });
    });

    test("builds request configs and response payloads", () => {
        const context = {
            abortSignal: {},
            timeRemaining: 25
        };

        const stringConfig = VMUtil.makeRequestConfig("https://example.com/test.json", context);
        expect(stringConfig.url).toBe("https://example.com/test.json");
        expect(stringConfig.timeout).toBe(25);
        expect(stringConfig.signal).toBe(context.abortSignal);
        expect(stringConfig.maxRedirects).toBe(5);
        expect(stringConfig.validateStatus(500)).toBe(true);

        const valueConfig = VMUtil.makeRequestConfig(
            {
                url: "https://example.com/test.json",
                timeout: 50,
                errorType: VMHttpErrorTypes.value
            },
            context
        );
        expect(valueConfig.timeout).toBe(25);
        expect(valueConfig.responseType).toBe("json");

        expect(
            VMUtil.makeRequestConfig(
                {
                    url: "https://example.com/page",
                    errorType: VMHttpErrorTypes.value
                },
                context
            ).responseType
        ).toBe("text");

        const malformedConfig = VMUtil.makeRequestConfig(
            {
                url: "https://example.com/a/",
                method: true,
                headers: true,
                params: true,
                data: {},
                auth: true,
                responseType: true,
                responseEncoding: true,
                proxy: true,
                decompress: "yes",
                maxRedirects: "lots",
                validateStatus: true,
                errorType: true
            },
            context
        );

        expect(malformedConfig).toMatchObject({
            url: "https://example.com/a/",
            data: {},
            signal: context.abortSignal,
            timeout: 25,
            maxRedirects: 5
        });
        expect(malformedConfig.validateStatus(500)).toBe(true);
        expect(typeof malformedConfig.method).toBe("undefined");
        expect(typeof malformedConfig.headers).toBe("undefined");
        expect(typeof malformedConfig.params).toBe("undefined");
        expect(typeof malformedConfig.auth).toBe("undefined");
        expect(typeof malformedConfig.responseType).toBe("undefined");
        expect(typeof malformedConfig.responseEncoding).toBe("undefined");
        expect(typeof malformedConfig.proxy).toBe("undefined");
        expect(typeof malformedConfig.decompress).toBe("undefined");
        expect(typeof malformedConfig.errorType).toBe("undefined");

        const validConfig = VMUtil.makeRequestConfig(
            {
                url: "https://example.com/test.json",
                method: "POST",
                headers: {
                    "x-test": "1"
                },
                params: {
                    a: 1
                },
                auth: {
                    username: "a",
                    password: "b"
                },
                responseType: "JSON",
                responseEncoding: "utf8",
                proxy: {
                    host: "proxy.example.com",
                    port: 8080
                },
                decompress: false,
                maxRedirects: 2,
                validateStatus: status => status === 201,
                errorType: VMHttpErrorTypes.value
            },
            context
        );

        expect(validConfig.method).toBe("post");
        expect(validConfig.headers).toEqual({
            "x-test": "1"
        });
        expect(validConfig.params).toEqual({
            a: 1
        });
        expect(validConfig.auth).toEqual({
            username: "a",
            password: "b"
        });
        expect(validConfig.responseType).toBe("json");
        expect(validConfig.responseEncoding).toBe("utf8");
        expect(validConfig.proxy).toEqual({
            host: "proxy.example.com",
            port: 8080
        });
        expect(validConfig.decompress).toBe(false);
        expect(validConfig.maxRedirects).toBe(2);
        expect(validConfig.validateStatus(201)).toBe(true);
        expect(validConfig.errorType).toBe(VMHttpErrorTypes.value);

        const unlimitedContext = {
            abortSignal: {},
            timeRemaining: NaN
        };
        const unlimitedTimed = VMUtil.makeRequestConfig(
            {
                url: "https://example.com/slow",
                timeout: 50
            },
            unlimitedContext
        );
        expect(unlimitedTimed.timeout).toBe(50);

        expect(VMUtil.makeRequestConfig("https://example.com/slow", unlimitedContext).timeout).toBeUndefined();
        expect(VMUtil.makeRequestConfig({ url: "https://example.com/slow", timeout: 30 }).timeout).toBe(30);

        expect(() => VMUtil.makeRequestConfig(42, context)).toThrow("Invalid request data");

        expect(
            VMUtil.getResponseData(
                {
                    status: 200,
                    statusText: "OK",
                    headers: {
                        "Content-Type": ["text/plain"]
                    },
                    data: "ok"
                },
                null,
                {}
            )
        ).toEqual({
            status: 200,
            statusText: "OK",
            headers: {
                "content-type": "text/plain"
            },
            data: "ok"
        });

        expect(() =>
            VMUtil.getResponseData(
                {
                    status: 500,
                    headers: {},
                    data: null
                },
                new Error("bad"),
                {}
            )
        ).toThrow("Request failed with status code 500");

        expect(() => VMUtil.getResponseData(null, new Error("network"), {}, VMError)).toThrow(VMError);
        expect(() => VMUtil.getResponseData(null, new Error("network"), {}, VMError)).toThrow(
            "Request failed with status code -1"
        );

        expect(
            VMUtil.getResponseData(
                {
                    status: 404,
                    statusText: "Missing",
                    headers: {},
                    data: null,
                    request: {
                        res: {
                            responseUrl: "https://example.com/final"
                        }
                    }
                },
                new Error("missing"),
                {
                    errorType: VMHttpErrorTypes.value,
                    url: "https://example.com/start"
                }
            )
        ).toEqual({
            status: 404,
            statusText: "Missing",
            headers: {},
            data: null,
            ok: false,
            url: "https://example.com/final",
            error: {
                message: "missing"
            }
        });

        expect(
            VMUtil.getResponseData(null, new Error("offline"), {
                errorType: VMHttpErrorTypes.value,
                url: "https://example.com/start"
            })
        ).toEqual({
            status: -1,
            statusText: "offline",
            headers: {},
            data: null,
            ok: false,
            url: "https://example.com/start",
            error: {
                message: "offline"
            }
        });
    });

    test("adds debugger statements, rewrites stack traces, and writes socket packets", () => {
        expect(VMUtil.addDebuggerStmt('"use strict";\nconsole.log(1)')).toContain("debugger;");
        expect(VMUtil.addDebuggerStmt("console.log(1)").startsWith("/* break on script start */ debugger;")).toBe(true);

        const ivmErr = new Error("boom");
        ivmErr.stack = "Error: boom\n at first\n at (<isolated-vm boundary>)\n at hidden";
        VMUtil.rewriteIVMStackTrace(ivmErr);
        expect(ivmErr.stack).not.toContain("hidden");

        const replErr = new Error("boom");
        replErr.stack = "Error: boom\n at first\n at REPL\n at hidden";
        VMUtil.rewriteReplStackTrace(replErr);
        expect(replErr.stack).not.toContain("hidden");

        const untouchedErr = new Error("boom");
        untouchedErr.stack = "Error: boom\n at first";
        VMUtil.rewriteIVMStackTrace(untouchedErr);
        expect(untouchedErr.stack).toContain("at first");

        const noStackErr = {};
        expect(VMUtil.rewriteStackTrace(noStackErr, () => true)).toBeUndefined();

        const blockedErr = new Error("boom");
        blockedErr.stack = "Error: boom\n at first\n at second";
        VMUtil.rewriteStackTrace(blockedErr, () => false);
        expect(blockedErr.stack).toContain("at second");

        const socket = {
            write: value => {
                socket.value = value;
            }
        };
        VMUtil.sockWrite(socket, "event", { ok: true });
        expect(socket.value).toBe('{"ok":true,"packetType":"event"}\n');

        const defaultPacketSocket = {
            write: value => {
                defaultPacketSocket.value = value;
            }
        };
        VMUtil.sockWrite(defaultPacketSocket, null, { ok: true });
        expect(defaultPacketSocket.value).toBe('{"ok":true,"packetType":"unknown"}\n');
    });

    test("extensively tests rewriteIVMStackTrace and its edge cases", () => {
        const errBasic = new Error("boom");
        errBasic.stack =
            "Error: boom\n    at first (file.js:1:1)\n    at (<isolated-vm boundary>)\n    at hidden (file.js:2:1)";
        VMUtil.rewriteIVMStackTrace(errBasic);
        expect(errBasic.stack).toBe("Error: boom\n    at first (file.js:1:1)\n    at (<isolated-vm boundary>)");

        const errNoBoundary = new Error("boom");
        errNoBoundary.stack = "Error: boom\n    at first (file.js:1:1)\n    at second (file.js:2:1)";
        const originalStack = errNoBoundary.stack;
        VMUtil.rewriteIVMStackTrace(errNoBoundary);
        expect(errNoBoundary.stack).toBe(originalStack);

        const errCompileHost = new Error("SyntaxError: Unexpected token");
        errCompileHost.stack =
            "SyntaxError: Unexpected token\n    at Isolate.compileScript (isolated-vm.js:1:1)\n    at async EvalContext._compileScript (EvalContext.js:1:1)";
        VMUtil.rewriteIVMStackTrace(errCompileHost);
        expect(errCompileHost.stack).toBe("SyntaxError: Unexpected token");
        expect(VMUtil._compileScript).toBe("compileScript");

        const errTimeout = new Error("Script execution timed out.");
        errTimeout.stack =
            "Error: Script execution timed out.\n    at Isolate.run (isolated-vm.js:1:1)\n    at async EvalContext.runScript (EvalContext.js:1:1)";
        VMUtil.rewriteIVMStackTrace(errTimeout);
        expect(errTimeout.stack).toBe("Error: Script execution timed out.");

        const errVMError = new Error("Script execution timed out");
        errVMError.name = "VMError";
        errVMError.stack =
            "VMError: Script execution timed out\n    at TagVM._handleScriptError (TagVM.js:1:1)\n    at TagVM.runScript (TagVM.js:1:1)";
        VMUtil.rewriteIVMStackTrace(errVMError);
        expect(errVMError.stack).toBe("VMError: Script execution timed out");

        const errMultiLine = new Error("first line\nsecond line\nthird line");
        errMultiLine.stack =
            "Error: first line\nsecond line\nthird line\n    at first (file.js:1:1)\n    at (<isolated-vm boundary>)\n    at hidden (file.js:2:1)";
        VMUtil.rewriteIVMStackTrace(errMultiLine);
        expect(errMultiLine.stack).toBe(
            "Error: first line\nsecond line\nthird line\n    at first (file.js:1:1)\n    at (<isolated-vm boundary>)"
        );

        const errWithProps = new Error("boom");
        errWithProps.code = "ERR_CODE";
        errWithProps.customField = { x: 1 };
        errWithProps.stack =
            "Error: boom\n    at first (file.js:1:1)\n    at (<isolated-vm boundary>)\n    at hidden (file.js:2:1)";
        VMUtil.rewriteIVMStackTrace(errWithProps);
        expect(errWithProps.name).toBe("Error");
        expect(errWithProps.message).toBe("boom");
        expect(errWithProps.code).toBe("ERR_CODE");
        expect(errWithProps.customField).toEqual({ x: 1 });
        expect(errWithProps.stack).toBe("Error: boom\n    at first (file.js:1:1)\n    at (<isolated-vm boundary>)");

        const frozenErr = new Error("boom");
        frozenErr.stack =
            "Error: boom\n    at first (file.js:1:1)\n    at (<isolated-vm boundary>)\n    at hidden (file.js:2:1)";
        Object.freeze(frozenErr);
        expect(() => VMUtil.rewriteIVMStackTrace(frozenErr)).not.toThrow();

        const nonConfigurableErr = new Error("boom");
        Object.defineProperty(nonConfigurableErr, "stack", {
            value: "Error: boom\n    at first (file.js:1:1)\n    at (<isolated-vm boundary>)\n    at hidden (file.js:2:1)",
            configurable: false,
            writable: true,
            enumerable: false
        });
        expect(() => VMUtil.rewriteIVMStackTrace(nonConfigurableErr)).not.toThrow();
        expect(nonConfigurableErr.stack).toBe(
            "Error: boom\n    at first (file.js:1:1)\n    at (<isolated-vm boundary>)"
        );

        const nonWritableErr = new Error("boom");
        Object.defineProperty(nonWritableErr, "stack", {
            value: "Error: boom\n    at first (file.js:1:1)\n    at (<isolated-vm boundary>)\n    at hidden (file.js:2:1)",
            configurable: true,
            writable: false,
            enumerable: false
        });
        expect(() => VMUtil.rewriteIVMStackTrace(nonWritableErr)).not.toThrow();
        expect(nonWritableErr.stack).toBe("Error: boom\n    at first (file.js:1:1)\n    at (<isolated-vm boundary>)");

        const readOnlyErr = new Error("boom");
        Object.defineProperty(readOnlyErr, "stack", {
            value: "Error: boom\n    at first (file.js:1:1)\n    at (<isolated-vm boundary>)\n    at hidden (file.js:2:1)",
            configurable: false,
            writable: false,
            enumerable: false
        });
        expect(() => VMUtil.rewriteIVMStackTrace(readOnlyErr)).not.toThrow();

        const errMismatch = new Error("original message");
        errMismatch.stack =
            "Error: original message\nline 2\n    at first (file.js:1:1)\n    at (<isolated-vm boundary>)\n    at hidden (file.js:2:1)";
        errMismatch.message = "new message";
        VMUtil.rewriteIVMStackTrace(errMismatch);
        expect(errMismatch.stack).toBe(
            "Error: original message\nline 2\n    at first (file.js:1:1)\n    at (<isolated-vm boundary>)"
        );

        const errNoFrames = new Error("message\nline 2");
        errNoFrames.stack = "Error: message\nline 2";
        VMUtil.rewriteIVMStackTrace(errNoFrames);
        expect(errNoFrames.stack).toBe("Error: message\nline 2");

        const errHostAboveBoundary = new Error("Request failed with status code -1");
        errHostAboveBoundary.stack = [
            "Error: Request failed with status code -1",
            "    at Object.getResponseData (file:///home/app/src/util/vm/VMUtil.js:238:27)",
            "    at request (file:///home/app/src/vm/isolated-vm/classes/FakeHTTP.js:89:32)",
            "    at process.processTicksAndRejections (node:internal/process/task_queues:95:5)",
            "    at (<isolated-vm boundary>)"
        ].join("\n");
        VMUtil.rewriteIVMStackTrace(errHostAboveBoundary);
        expect(errHostAboveBoundary.stack).toBe("Error: Request failed with status code -1");

        const errMixedAboveBoundary = new Error("Request failed with status code -1");
        errMixedAboveBoundary.stack = [
            "Error: Request failed with status code -1",
            "    at Object.getResponseData (file:///home/app/src/util/vm/VMUtil.js:238:27)",
            "    at (<evaluated script>):3:10",
            "    at (<isolated-vm boundary>)",
            "    at async EvalContext.runScript (file:///home/app/src/vm/isolated-vm/context/EvalContext.js:143:18)"
        ].join("\n");
        VMUtil.rewriteIVMStackTrace(errMixedAboveBoundary);
        expect(errMixedAboveBoundary.stack).toBe(
            "Error: Request failed with status code -1\n    at (<evaluated script>):3:10\n    at (<isolated-vm boundary>)"
        );

        expect(VMUtil.normalizeDelay(-5)).toBe(0);
        expect(VMUtil.normalizeDelay(NaN)).toBe(0);
        expect(VMUtil.normalizeDelay(12.6)).toBe(13);
        expect(VMUtil.normalizeDelay(Infinity)).toBe(VMUtil.maxTimeout);
    });
});
