import { describe, expect, test, vi } from "vitest";

import VMError from "../../../src/errors/VMError.js";
import { ExecutionTypes, FuncTypes } from "../../../src/structures/vm/FuncTypes.js";
import VMFunction from "../../../src/structures/vm/VMFunction.js";
import EvalContext from "../../../src/vm/isolated-vm/context/EvalContext.js";

function createEvalContext(evalClosure, id) {
    const evalContext = new EvalContext();
    evalContext.context = { evalClosure };

    if (id !== undefined) {
        evalContext.id = id;
    }

    return evalContext;
}

describe("VMFunction", () => {
    test("validates constructor options and resolves bot references", async () => {
        expect(() => new VMFunction()).toThrow("must have a name");
        expect(() => new VMFunction("run", new Map())).toThrow("must have a name");
        expect(() => new VMFunction({}, new Map())).toThrow("must have a name");
        expect(() => new VMFunction({ name: "run" }, new Map())).toThrow("must have a reference");
        expect(() => new VMFunction({ name: "run", ref: () => {}, type: "bad" }, new Map())).toThrow(
            "Invalid function type"
        );

        const service = {
            name: "svc",
            run(context, value) {
                return `${this.name}:${context.id}:${value}`;
            }
        };
        const propertyMap = new Map([["service", service]]);
        const evalClosure = vi.fn();

        const vmFunction = new VMFunction(
            {
                name: "run",
                ref: "path:service.run"
            },
            propertyMap
        );

        expect(vmFunction.ref("ctx", "value")).toBe("svc:undefined:value");

        await vmFunction.register(createEvalContext(evalClosure, "ctx"), propertyMap);

        expect(evalClosure).toHaveBeenCalledWith(
            expect.any(String),
            [expect.any(Function)],
            VMFunction.registerOptions
        );
        await expect(vmFunction.register(createEvalContext(evalClosure), propertyMap)).rejects.toThrow(
            "already been registered"
        );
    });

    test("resolves bound references and script helpers", () => {
        const refs = {
            service: {
                run(prefix, suffix) {
                    return `${prefix}:${suffix}`;
                }
            },
            helper(value, suffix) {
                return `${value}-${suffix}`;
            },
            value: "bound"
        };
        const propertyMap = new Map(Object.entries(refs));

        const bound = VMFunction._resolveBinds(refs.helper, ["path:value"], propertyMap);
        expect(bound("tail")).toBe("bound-tail");

        const script = new VMFunction(
            {
                name: "scriptFn",
                ref: function scriptFn() {
                    return true;
                },
                execution: ExecutionTypes.script,
                singleContext: false,
                otherRefs: [
                    {
                        ref: "path:helper",
                        binds: ["path:value"]
                    }
                ]
            },
            propertyMap
        );

        expect(script._getRegisterCode()).toContain("scriptFn");
        expect(script._getOtherRefs(propertyMap)).toHaveLength(1);
        expect(script._getOtherRefs(propertyMap)[0]("tail")).toBe("bound-tail");
        expect(script.getData("vm_")).toEqual(expect.objectContaining({ vm_name: "scriptFn", vm_execution: "script" }));
        expect(() => VMFunction._resolveReference("bad", propertyMap)).toThrow(VMError);
        expect(() => VMFunction._resolveBinds(null, [], propertyMap)).toThrow("unresolved ref");
        expect(Object.values(FuncTypes)).toContain("applySync");
    });

    test("sanitizes host stacks for sync and async errors across registered bridge callbacks", async () => {
        const evalClosure = vi.fn();
        const propertyMap = new Map();

        const syncFail = new VMFunction(
            {
                name: "syncFail",
                ref() {
                    const err = new VMError("sync broken");
                    err.stack = "VMError: sync broken\n    at host (file:///app/src/Host.js:10:5)";
                    throw err;
                }
            },
            propertyMap
        );

        await syncFail.register(createEvalContext(evalClosure), propertyMap);
        const wrappedSync = evalClosure.mock.calls[0][1][0];

        let caughtSync;
        try {
            wrappedSync();
        } catch (err) {
            caughtSync = err;
        }

        expect(caughtSync).toBeInstanceOf(VMError);
        expect(caughtSync.message).toBe("sync broken");
        expect(caughtSync.stack).toBe("VMError: sync broken");

        evalClosure.mockClear();

        const asyncFail = new VMFunction(
            {
                name: "asyncFail",
                type: FuncTypes.syncPromise,
                async ref() {
                    const err = new Error("async broken");
                    err.stack = "Error: async broken\n    at host (file:///app/src/FakeHTTP.js:89:32)";
                    throw err;
                }
            },
            propertyMap
        );

        await asyncFail.register(createEvalContext(evalClosure), propertyMap);
        const wrappedAsync = evalClosure.mock.calls[0][1][0];

        let caughtAsync;
        try {
            await wrappedAsync();
        } catch (err) {
            caughtAsync = err;
        }

        expect(caughtAsync.name).toBe("Error");
        expect(caughtAsync.message).toBe("async broken");
        expect(caughtAsync.stack).toBe("Error: async broken");
    });
});
