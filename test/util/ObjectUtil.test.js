import { describe, expect, test } from "vitest";

import ObjectUtil from "../../src/util/ObjectUtil.js";
import AssignPropertyTypes from "../../src/util/AssignPropertyTypes.js";

describe("ObjectUtil", () => {
    test("filters, clones, assigns, and defines properties", () => {
        expect(ObjectUtil.filterObject({ a: 1, b: 2 }, key => key === "a")).toEqual({ a: 1 });
        expect(
            ObjectUtil.rewriteObject(
                { a: 1 },
                key => key.toUpperCase(),
                value => value + 1
            )
        ).toEqual({ A: 2 });
        expect(ObjectUtil.removeUndefinedValues({ a: 1, b: undefined })).toEqual({ a: 1 });
        expect(ObjectUtil.reverseObject({ a: "x", b: "y" })).toEqual({ x: "a", y: "b" });
        expect(ObjectUtil.guaranteeObject({ a: 1 })).toEqual({ a: 1 });
        expect(ObjectUtil.guaranteeObject(null)).toEqual({});
        expect(ObjectUtil.guaranteeObject(null, { fallback: true })).toEqual({ fallback: true });
        expect(ObjectUtil.guaranteeObject(5, "limit")).toEqual({ limit: 5 });
        expect(ObjectUtil.guaranteeObject("plain", "name")).toEqual({ name: "plain" });
        expect(ObjectUtil.guaranteeObject(true, "enabled")).toEqual({ enabled: true });
        expect(ObjectUtil.guaranteeObject({ limit: 10 }, "limit")).toEqual({ limit: 10 });
        expect(ObjectUtil.guaranteeObject(null, "limit")).toEqual({});
        expect(ObjectUtil.guaranteeObject(null, { fallback: true }, "limit")).toEqual({ fallback: true });

        const target = {};
        ObjectUtil.setValuesWithDefaults(target, { a: 1 }, { a: 3, b: () => 5, c: [1] });
        expect(target.a).toBe(1);
        expect(typeof target.b).toBe("function");
        expect(target.b()).toBe(5);
        expect(target.c).toEqual([1]);

        class GetterTarget {
            get computed() {
                return "getter";
            }
        }

        const getterTarget = new GetterTarget();
        expect(ObjectUtil._isGetterOnly(getterTarget, "computed")).toBe(true);
        expect(ObjectUtil._isGetterOnly(getterTarget, "regular")).toBe(false);

        ObjectUtil.setValuesWithDefaults(
            getterTarget,
            { a: 1, computed: "ignored" },
            { a: 2, computed: "ignored-def", b: 3 }
        );
        expect(getterTarget.a).toBe(1);
        expect(getterTarget.b).toBe(3);
        expect(getterTarget.computed).toBe("getter");

        const filteredTarget = {};
        ObjectUtil.setValuesWithDefaults(filteredTarget, { x: 1, y: 2 }, { x: 0, y: 0, z: 3 }, key => key !== "y");
        expect(filteredTarget.x).toBe(1);
        expect(filteredTarget.z).toBe(3);
        expect("y" in filteredTarget).toBe(false);
        expect(ObjectUtil.getBooleanOptions(true, { a: false, b: false })).toEqual({ a: true, b: true });
        expect(ObjectUtil.getBooleanOptions(null, { a: false, b: true })).toEqual({ a: false, b: true });
        expect(ObjectUtil.getBooleanOptions({ a: true }, { a: false, b: false }, { a: false, b: true })).toEqual({
            a: true,
            b: true
        });
        expect(ObjectUtil.getBooleanOptions(null, false, { a: true, b: true })).toEqual({ a: false, b: false });

        const source = {};
        Object.defineProperty(source, "hidden", {
            value: 2,
            enumerable: false
        });
        source.visible = 1;

        const assigned = ObjectUtil.assign({}, source, [AssignPropertyTypes.both]);
        expect(assigned.visible).toBe(1);
        expect(Object.getOwnPropertyDescriptor(assigned, "hidden").enumerable).toBe(false);

        const keysOnly = ObjectUtil.assign({}, source, AssignPropertyTypes.keys);
        expect(keysOnly.visible).toBe(1);
        expect("hidden" in keysOnly).toBe(false);

        const clone = ObjectUtil.shallowClone(source, AssignPropertyTypes.both);
        expect(Object.getOwnPropertyDescriptor(clone, "hidden").value).toBe(2);

        const obj = {};
        ObjectUtil.defineProperty(
            obj,
            value => [
                {
                    propName: "answer",
                    desc: { value }
                },
                {
                    propName: "computed",
                    desc: { get: () => value + 1 }
                }
            ],
            41
        );
        expect(obj.answer).toBe(41);
        expect(obj.computed).toBe(42);

        expect(() =>
            ObjectUtil.defineProperty({}, () => ({
                propName: "",
                desc: null
            }))
        ).toThrow("Invalid property recieved from factory");

        expect(() => ObjectUtil.assign({}, {}, [])).toThrow("Invalid property options");
    });

    test("assigns selected values by reference without reading skipped fields", () => {
        const bytes = new Uint8Array([1, 2, 3]);
        const checked = [];
        let reads = 0;
        const source = {
            bytes,
            get skipped() {
                reads++;
                return "unused";
            }
        };

        const assigned = ObjectUtil.setValuesWithDefaults(
            {},
            source,
            { bytes: null, skipped: null, label: "default" },
            key => {
                checked.push(key);
                return key !== "skipped";
            }
        );

        expect(assigned.bytes).toBe(bytes);
        expect(assigned.label).toBe("default");
        expect(assigned).not.toHaveProperty("skipped");
        expect(reads).toBe(0);
        expect(checked).toEqual(["bytes", "skipped", "label"]);
    });

    test("skips getter-only fields on targets without an object prototype", () => {
        const target = Object.create(null, { value: { get: () => "computed" } });

        ObjectUtil.setValuesWithDefaults(target, { value: "provided" }, { value: "fallback", label: "default" });

        expect(target.value).toBe("computed");
        expect(target.label).toBe("default");
    });

    test("uses native source lookup and copies symbols when filtering is off", () => {
        const key = Symbol("source");
        const source = Object.create({ inherited: "provided" });
        Object.defineProperty(source, "hidden", { value: "provided" });
        source[key] = "symbol value";
        source.empty = null;

        const defaults = { inherited: "fallback", hidden: "fallback", empty: "fallback" };

        expect(ObjectUtil.setValuesWithDefaults({}, source, defaults, false)).toEqual({
            [key]: "symbol value",
            empty: "fallback"
        });
        expect(ObjectUtil.setValuesWithDefaults({}, source, defaults)).toEqual(defaults);
    });

    test("assigns a default once when a source field is null", () => {
        const writes = [];
        const target = {
            set value(value) {
                writes.push(value);
            }
        };

        ObjectUtil.setValuesWithDefaults(target, { value: null }, { value: "fallback" });

        expect(writes).toEqual(["fallback"]);
    });

    test("wipes object entries synchronously and asynchronously", async () => {
        const sync = { a: 1, b: 2 };
        expect(ObjectUtil.wipeObject(sync, key => key === "a")).toBe(1);
        expect(sync).toEqual({ b: 2 });

        const asyncObj = { a: 1, b: 2 };
        await expect(ObjectUtil.wipeObject(asyncObj, key => Promise.resolve(key === "b"))).resolves.toBe(1);
        expect(asyncObj).toEqual({ a: 1 });

        const all = { a: 1, b: 2 };
        expect(ObjectUtil.wipeObject(all)).toBe(2);
        expect(all).toEqual({});

        const order = [],
            reversed = { first: 1, second: 2, third: 3 };
        expect(ObjectUtil.wipeObject(reversed, key => order.push(key), { reverse: true })).toBe(3);
        expect(order).toEqual(["third", "second", "first"]);
        expect(reversed).toEqual({});
    });

    test("resolves component names from strings, classes, and instances", () => {
        class Base {
            static $name = "base";
        }

        class Unnamed extends Base {}

        class Named extends Base {
            static $name = "named";

            get name() {
                return this.constructor.$name;
            }
        }

        expect(ObjectUtil.resolveName("direct")).toBe("direct");
        expect(ObjectUtil.resolveName(Named)).toBe("named");
        expect(ObjectUtil.resolveName(new Named())).toBe("named");
        expect(ObjectUtil.resolveName(Unnamed)).toBe("base");
        expect(ObjectUtil.resolveName(Unnamed, true)).toBe("");
        expect(ObjectUtil.resolveName(Object.create(null))).toBe("");
        expect(ObjectUtil.resolveName(null)).toBe("");

        class BadName {
            static $name = 123;
        }

        expect(() => ObjectUtil.resolveName(BadName)).toThrow(TypeError);
        expect(() => ObjectUtil.resolveName({ name: 123 })).toThrow(TypeError);
    });

    test("parses JSON values with cloned fallbacks", () => {
        const fallback = { ok: true };
        expect(ObjectUtil.parseJson('{"a":1}', fallback)).toEqual({ a: 1 });
        expect(ObjectUtil.parseJson({ a: 2 }, fallback)).toEqual({ a: 2 });
        expect(ObjectUtil.parseJson("null")).toBeNull();
        expect(ObjectUtil.parseJson("not json")).toBeUndefined();

        const invalid = ObjectUtil.parseJson("not json", fallback);
        expect(invalid).toEqual({ ok: true });
        expect(invalid).not.toBe(fallback);

        const errors = [];
        expect(ObjectUtil.parseJson("not json", err => errors.push(err.message) && undefined)).toBeUndefined();
        expect(errors).toHaveLength(1);

        expect(ObjectUtil.parseJson(null, [])).toEqual([]);
        expect(ObjectUtil.parseJson("bad", "raw")).toBe("raw");
    });
});
