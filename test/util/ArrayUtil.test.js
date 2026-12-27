import { describe, expect, test } from "vitest";

import ArrayUtil from "../../src/util/ArrayUtil.js";
import LengthTypes from "../../src/util/LengthTypes.js";

describe("ArrayUtil", () => {
    test("supports array creation, aggregation, sorting, and grouping", () => {
        expect(ArrayUtil.withLength(3, i => i * 2)).toEqual([0, 2, 4]);
        expect(ArrayUtil.withLength(3, "x")).toEqual(["x", "x", "x"]);
        expect(ArrayUtil.guaranteeArray("x")).toEqual(["x"]);
        expect(ArrayUtil.guaranteeArray(["x"], 3)).toEqual(["x", undefined, undefined]);
        expect(ArrayUtil.guaranteeArray(null, null, true)).toEqual([]);
        expect(ArrayUtil.compact([0, "a", null, false, "b"])).toEqual(["a", "b"]);
        expect(ArrayUtil.compactStrings(null)).toEqual([]);
        expect(ArrayUtil.compactStrings("a")).toEqual(["a"]);
        expect(ArrayUtil.compactStrings(["a", "", null, 1, "b"])).toEqual(["a", "b"]);
        const existingSet = new Set(["a", "b"]);
        expect(ArrayUtil.guaranteeSet(existingSet)).toBe(existingSet);
        expect(ArrayUtil.guaranteeSet(null)).toEqual(new Set());
        expect(ArrayUtil.guaranteeSet(undefined)).toEqual(new Set());
        expect(ArrayUtil.guaranteeSet(["x", "y"])).toEqual(new Set(["x", "y"]));
        expect(ArrayUtil.guaranteeSet("single")).toEqual(new Set(["single"]));
        expect(ArrayUtil.guaranteeSet(42)).toEqual(new Set([42]));
        expect(ArrayUtil.guaranteeFirst([1, 2])).toBe(1);
        expect(ArrayUtil.sum([{ n: 1 }, { n: 2 }], "n")).toBe(3);
        expect(ArrayUtil.concat(["a"], "b", "c")).toEqual(["a", "b", "c"]);
        expect(ArrayUtil.frequency(["a", "b", "a"]).get("a")).toBe(2);
        expect(ArrayUtil.unique([{ id: 1 }, { id: 1 }, { id: 2 }], "id")).toEqual([{ id: 1 }, { id: 2 }]);
        expect(ArrayUtil.hasDuplicates([{ id: 1 }, { id: 2 }, { id: 1 }], "id")).toBe(true);
        expect(ArrayUtil.sameElements([1, 2], [2, 1], false)).toBe(true);
        expect(ArrayUtil.sort(["10", "2", "1"])).toEqual(["1", "2", "10"]);
        expect(ArrayUtil.groupBy([1, 2, 3], value => (value % 2 === 0 ? "even" : "odd"))).toEqual({
            odd: [1, 3],
            even: [2]
        });
        expect(
            ArrayUtil.groupBy(
                [
                    { category: "fruit", name: "apple" },
                    { category: "vegetable", name: "carrot" },
                    { category: "fruit", name: "banana" }
                ],
                "category"
            )
        ).toEqual({
            fruit: [
                { category: "fruit", name: "apple" },
                { category: "fruit", name: "banana" }
            ],
            vegetable: [{ category: "vegetable", name: "carrot" }]
        });
        expect(ArrayUtil.groupBy(["a", "b", "c"], (_, i) => i % 2)).toEqual({
            0: ["a", "c"],
            1: ["b"]
        });
        expect(Object.getPrototypeOf(ArrayUtil.groupBy([1], () => "toString"))).toBeNull();
        expect(ArrayUtil.groupBy(["item"], () => "toString").toString).toEqual(["item"]);
        expect(Object.getPrototypeOf(ArrayUtil.groupBy([]))).toBeNull();
        expect(ArrayUtil.groupBy(["x", "y", "x"])).toEqual({
            x: ["x", "x"],
            y: ["y"]
        });

        {
            const mapGroups = ArrayUtil.groupByMap([1, 2, 3], value => value % 2 === 0);
            expect(mapGroups instanceof Map).toBe(true);
            expect(mapGroups.get(false)).toEqual([1, 3]);
            expect(mapGroups.get(true)).toEqual([2]);

            const mapByProp = ArrayUtil.groupByMap([{ k: "a" }, { k: "b" }, { k: "a" }], "k");
            expect(mapByProp.get("a")).toEqual([{ k: "a" }, { k: "a" }]);
            expect(mapByProp.get("b")).toEqual([{ k: "b" }]);

            const objKey = { id: 1 },
                mapByObj = ArrayUtil.groupByMap(["val"], () => objKey);
            expect(mapByObj.get(objKey)).toEqual(["val"]);
        }
        expect(ArrayUtil.split([1, 2, 3], value => value % 2)).toEqual([[2], [1, 3]]);
        expect(ArrayUtil.zip([1, 2], ["a", "b", "c"])).toEqual([
            [1, "a"],
            [2, "b"]
        ]);
        {
            const out = ArrayUtil.diff(["a", "a", "b"], ["a"]);
            expect(ArrayUtil.sameElements(out.shared, ["a"], false)).toBe(true);
            expect(ArrayUtil.sameElements(out.removed, ["a", "b"], false)).toBe(true);
            expect(ArrayUtil.sameElements(out.added, [], false)).toBe(true);
        }

        {
            const out = ArrayUtil.diff(["a", "b", "a"], ["b", "c", "a", "a"]);
            expect(ArrayUtil.sameElements(out.shared, ["a", "a", "b"], false)).toBe(true);
            expect(ArrayUtil.sameElements(out.removed, [], false)).toBe(true);
            expect(ArrayUtil.sameElements(out.added, ["c"], false)).toBe(true);
        }

        {
            const out = ArrayUtil.diff([{ id: 1 }, { id: 1 }, { id: 2 }], [{ id: 1 }, { id: 3 }], "id");
            expect(ArrayUtil.sameElements(out.shared, [{ id: 1 }], false, "id")).toBe(true);
            expect(ArrayUtil.sameElements(out.removed, [{ id: 1 }, { id: 2 }], false, "id")).toBe(true);
            expect(ArrayUtil.sameElements(out.added, [{ id: 3 }], false, "id")).toBe(true);
        }
        expect(ArrayUtil.maxLength(["a", "abcd", "ab"], LengthTypes.string)).toBe(4);
    });

    test("removes items and supports async loops", async () => {
        const values = [1, 2, 3];
        expect(ArrayUtil.removeItem(values, 2)).toEqual([true, 3]);
        expect(values).toEqual([1, 2]);

        const asyncValues = [1, 2, 3];
        await expect(
            ArrayUtil.removeItem(
                asyncValues,
                item => item === 2,
                async idx => idx === 1
            )
        ).resolves.toEqual([true, 2]);
        expect(asyncValues).toEqual([1, 3]);

        const visited = [];
        ArrayUtil.maybeAsyncForEach([1, 2], value => visited.push(value));
        expect(visited).toEqual([1, 2]);

        const asyncVisited = [];
        await ArrayUtil.maybeAsyncForEach([1, 2], async value => {
            asyncVisited.push(value);
        });
        expect(asyncVisited).toEqual([1, 2]);

        const wipeSync = [1, 2, 3];
        expect(ArrayUtil.wipeArray(wipeSync, value => value !== 2)).toBe(2);
        expect(wipeSync).toEqual([2]);

        const wipeAsync = [1, 2, 3];
        await expect(ArrayUtil.wipeArray(wipeAsync, async value => value === 1)).resolves.toBe(1);
        expect(wipeAsync).toEqual([2, 3]);

        const wipeOrder = [],
            wipeReversed = [1, 2, 3, 4];
        expect(
            ArrayUtil.wipeArray(
                wipeReversed,
                (value, idx) => {
                    wipeOrder.push([value, idx]);
                    return value % 2 === 1;
                },
                { reverse: true }
            )
        ).toBe(2);
        expect(wipeOrder).toEqual([
            [4, 3],
            [3, 2],
            [2, 1],
            [1, 0]
        ]);
        expect(wipeReversed).toEqual([2, 4]);
    });

    test("converts buffers and views zero-copy where possible", () => {
        const rawBuf = Buffer.from([1, 2, 3]);
        expect(ArrayUtil.toBuffer(rawBuf)).toBe(rawBuf);

        const u8 = new Uint8Array([4, 5, 6]);
        const viewBuf = ArrayUtil.toBuffer(u8);
        expect(Buffer.isBuffer(viewBuf)).toBe(true);
        expect(viewBuf.buffer).toBe(u8.buffer);
        expect(ArrayUtil.toUint8Array(u8)).toBe(u8);

        const fromBufU8 = ArrayUtil.toUint8Array(rawBuf);
        expect(fromBufU8.buffer).toBe(rawBuf.buffer);

        expect(ArrayUtil.toBuffer(null).length).toBe(0);
        expect(ArrayUtil.toUint8Array(null).length).toBe(0);

        expect(ArrayUtil.toBuffer("hello").toString("utf8")).toBe("hello");
        expect(ArrayUtil.toUint8Array("hello")).toEqual(new Uint8Array(Buffer.from("hello")));

        expect(ArrayUtil.toBuffer([10, 20])).toEqual(Buffer.from([10, 20]));
        expect(ArrayUtil.toUint8Array([10, 20])).toEqual(new Uint8Array([10, 20]));

        expect(ArrayUtil.toBuffer({ 0: 65, 1: 66 })).toEqual(Buffer.from("AB"));
        expect(ArrayUtil.toBuffer({ data: [65, 66] })).toEqual(Buffer.from("AB"));
        expect(ArrayUtil.toUint8Array({ data: [65, 66] })).toEqual(new Uint8Array([65, 66]));

        expect(ArrayUtil.compact(["a", null, "", 0, "b", false, undefined])).toEqual(["a", "b"]);
        expect(ArrayUtil.compact(null)).toEqual([]);
        expect(ArrayUtil.compact("only")).toEqual(["only"]);
    });

    test("mapBatch filters items, skips batch calls when empty, and scatters sync or async results", async () => {
        expect(
            ArrayUtil.mapBatch(
                [],
                () => true,
                () => [],
                false
            )
        ).toEqual([]);

        let batchCalls = 0;
        const skippedSync = ArrayUtil.mapBatch(
            ["skip-a", "skip-b"],
            () => false,
            () => {
                batchCalls++;
                return [];
            },
            item => `${item}!`
        );
        expect(skippedSync).toEqual(["skip-a!", "skip-b!"]);
        expect(batchCalls).toBe(0);

        const syncOut = ArrayUtil.mapBatch(
            ["owner", "u1", "u2"],
            item => item !== "owner",
            items => items.map(item => item === "u1"),
            false
        );
        expect(syncOut).toEqual([false, true, false]);

        const asyncOut = await ArrayUtil.mapBatch(
            ["echo", "real-a", "real-b"],
            item => item !== "echo",
            async items => items.map(item => item === "real-b"),
            true
        );
        expect(asyncOut).toEqual([true, false, true]);
    });
});
