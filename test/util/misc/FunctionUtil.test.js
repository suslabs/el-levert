import { describe, expect, test } from "vitest";

import FunctionUtil from "../../../src/util/misc/FunctionUtil.js";

import TagError from "../../../src/errors/TagError.js";
import UtilError from "../../../src/errors/UtilError.js";

describe("FunctionUtil", () => {
    test("selects and validates callbacks without invoking them", () => {
        let calls = 0;
        const fn = () => ++calls;

        expect(FunctionUtil.guaranteeFunction(null, null)).toBeNull();
        expect(FunctionUtil.guaranteeFunction(false, fn)).toBe(fn);
        expect(FunctionUtil.requireFunction(fn, UtilError, "missing")).toBe(fn);
        expect(calls).toBe(0);
    });

    test("forwards the message and reference to the requested error class", () => {
        const ref = { name: "test" };
        const validate = () => FunctionUtil.requireFunction(null, TagError, "missing", ref);

        expect(validate).toThrow(TagError);
        expect(validate).toThrow(expect.objectContaining({ message: "missing", ref }));
    });

    test("binds only functions and captures inherited and resolved methods before rebinding", () => {
        const proto = {
            read(value) {
                return this.prefix + value;
            },
            _read(value) {
                return this._childRead(value);
            },
            _write() {
                return this._childWrite();
            }
        };
        const target = Object.assign(Object.create(proto), { prefix: "a" });
        const bound = FunctionUtil.bindIfFunction(target.read, target);
        expect(bound("b")).toBe("ab");
        expect(FunctionUtil.bindIfFunction(proto, target)).toBe(proto);
        FunctionUtil.wrapMethods(target, "read");
        FunctionUtil.wrapMethods(
            target,
            ["write"],
            name =>
                function () {
                    return this.prefix + name;
                }
        );
        const { read, write } = target;
        expect(target._childRead).toBe(proto.read);
        expect(read("b")).toBe("ab");
        expect(write()).toBe("awrite");
    });

    test("installs each wrapper before resolving the next hook and respects explicit absence", () => {
        const target = {
            load() {},
            unload() {},
            _load() {},
            _unload() {}
        };
        const original = target.load;
        FunctionUtil.wrapMethods(target, ["load", "unload"], name => {
            if (name === "load") {
                return target.load;
            }

            expect(target._childLoad).toBe(original);
            expect(target.load).not.toBe(original);
            return null;
        });

        expect(target._childUnload).toBeNull();
    });

    test("forwards plain calls and selects defaults only for missing hooks", () => {
        function inspect(...args) {
            return [this, args];
        }
        expect(FunctionUtil.call(null)).toBeUndefined();
        expect(FunctionUtil.call(inspect, null, 2)).toEqual([undefined, [null, 2]]);
        expect(FunctionUtil.callOr(null, false)).toBe(false);
        expect(FunctionUtil.callOr(null, inspect, 1)).toEqual([undefined, [1]]);
        expect(FunctionUtil.callOr(inspect, undefined, null, 2)).toEqual([undefined, [null, 2]]);
        const fail = () => {
            throw new UtilError("failed");
        };
        for (const result of [undefined, null, false, Promise.resolve(1)]) {
            expect(FunctionUtil.callOr(() => result, fail)).toBe(result);
        }
        expect(() => FunctionUtil.callOr(fail, true)).toThrow("failed");
    });

    test("requires an explicit fallback before selecting or invoking a callback", () => {
        let calls = 0;
        const fn = () => ++calls;

        for (const hook of [null, fn]) {
            expect(() => FunctionUtil.guaranteeFunction(hook)).toThrow(UtilError);
            expect(() => FunctionUtil.callOr(hook)).toThrow(UtilError);
            expect(() => FunctionUtil.applyOr(hook, {})).toThrow(UtilError);
            expect(() => FunctionUtil.applyOr(hook, {}, null)).toThrow(UtilError);
        }

        expect(calls).toBe(0);
    });

    test.each([null, undefined])("accepts an explicit %s fallback", fallback => {
        expect(FunctionUtil.guaranteeFunction(false, fallback)).toBe(fallback);
        expect(FunctionUtil.callOr(null, fallback)).toBe(fallback);
        expect(FunctionUtil.applyOr(null, {}, null, fallback)).toBe(fallback);
        expect(FunctionUtil.callOr(value => value, fallback, 42)).toBe(42);
        expect(FunctionUtil.applyOr(value => value, {}, [42], fallback)).toBe(42);
    });

    test("applies the same receiver and argument list to a hook or its lazy fallback", () => {
        const owner = {};
        function inspect(...args) {
            expect(this).toBe(owner);
            return args;
        }
        expect(FunctionUtil.apply(null, owner)).toBeUndefined();
        expect(FunctionUtil.apply(inspect, owner)).toEqual([]);
        expect(FunctionUtil.apply(inspect, owner, null)).toEqual([]);
        expect(FunctionUtil.applyOr(null, owner, null, inspect)).toEqual([]);
        expect(FunctionUtil.apply(inspect, owner, [null])).toEqual([null]);
        expect(FunctionUtil.apply(inspect, owner, 1)).toEqual([1]);
        expect(FunctionUtil.applyOr(inspect, owner, [1, 2], null)).toEqual([1, 2]);
        expect(FunctionUtil.applyOr(false, owner, [1, 2], inspect)).toEqual([1, 2]);
        const args = Object.freeze([1, 2]);
        expect(FunctionUtil.applyOr(inspect, owner, args, null)).toEqual([1, 2]);
    });

    test("binds arguments while preserving the calling context", () => {
        const bound = FunctionUtil.bindArgs(function (first, second) {
            return [this.value, first, second];
        }, "alpha");

        expect(bound.call({ value: 7 }, "beta")).toEqual([7, "alpha", "beta"]);
    });

    test("extracts function arguments and their positions", () => {
        function sample(first, second, third) {}

        expect(FunctionUtil.functionArgumentNames(sample)).toEqual(["first", "second", "third"]);
        expect(FunctionUtil.functionArgumentNames(null)).toEqual([]);
        expect(FunctionUtil.functionArgumentNames(() => {})).toEqual([]);
        expect(FunctionUtil.functionArgumentNames((a, b) => Math.max(a, b))).toEqual(["a", "b"]);
        expect(FunctionUtil.getArgumentPositions(sample, ["third", "missing", "first"])).toEqual([2, 0]);
        expect(FunctionUtil.getArgumentPositions(sample, "second")).toEqual([1]);
    });
});
