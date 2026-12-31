import { Buffer } from "node:buffer";

import { afterEach, describe, expect, test, vi } from "vitest";

import Util from "../../src/util/Util.js";
import LengthTypes from "../../src/util/LengthTypes.js";
import CountTypes from "../../src/util/CountTypes.js";

afterEach(async () => {
    vi.restoreAllMocks();
});

describe("Util", () => {
    test("exposes the same duration units in milliseconds", () => {
        expect(Object.keys(Util.durationMillis)).toEqual(Object.keys(Util.durationSeconds));
        expect(Util.durationMillis.micro).toBe(0.001);
        expect(Util.durationMillis.milli).toBe(1);
        expect(Util.durationMillis.second).toBe(1000);
        expect(Util.durationMillis.minute).toBe(60000);
        expect(Util.durationMillis.year).toBe(31536000000);
        expect(Object.isFrozen(Util)).toBe(true);
        expect(Object.isFrozen(Util.durationMillis)).toBe(false);
    });

    test("parses numbers and booleans with defaults", () => {
        expect(Util.parseInt(" ff ", 16)).toBe(255);
        expect(Util.parseInt("1,234", 10)).toBe(1234);
        expect(Number.isNaN(Util.parseInt("xyz", 10))).toBe(true);
        expect(Util.parseInt("xyz", 10, 7)).toBe(7);
        expect(Util.parseBool(" YES ")).toBe(true);
        expect(Util.parseBool("No")).toBe(false);
        expect(Util.parseBool("maybe", "fallback")).toBe("fallback");
    });

    test("formats and transforms strings", () => {
        expect(Util.formatNumber(1.23456, 2)).toBe("1.23");
        expect(Util.formatNumber(1e25, 2)).toContain("e");
        expect(Util.splitAt("alpha beta")).toEqual(["alpha", " beta"]);
        expect(Util.stripSpaces(" a \n b ")).toBe("ab");
        expect(Util.splitChars("hello")).toEqual(["h", "e", "l", "l", "o"]);
        expect(Util.capitalize("  hello  ")).toBe("  Hello  ");
        expect(Util.uncapitalize("  Hello  ")).toBe("  hello  ");
        expect(Util.toggleCase("Hello World!")).toBe("hELLO wORLD!");
        expect(Util.hasDuplicates("abba")).toBe(true);
        expect(Util.unique("abca")).toBe("abc");
        expect(Util.removeStringRange("abcdef", 2, 2)).toBe("abef");
        expect(Util.replaceStringRange("abcdef", "XY", 2, 2)).toBe("abXYef");
        expect(Util.maskRanges("abcdef", [[1, 3]])).toBe("a  def");
        expect(
            Util.maskRanges("abcdef", [
                [4, 6],
                [1, 3]
            ])
        ).toBe("a  d  ");
        expect(
            Util.maskRanges("abcdef", [
                [1, 4],
                [3, 5]
            ])
        ).toBe("a    f");
        expect(
            Util.maskRanges(
                "abcdef",
                [
                    [-2, 2],
                    [8, 10]
                ],
                "_"
            )
        ).toBe("__cdef");
        expect(Util.findNthCharacter("a-b-c-d", "-", 3)).toBe(5);
        expect(Util.hasPrefix(["pre", "x"], "prefix")).toBe(true);
    });

    test("counts and trims content", () => {
        expect(Util.getByteLength("A")).toBe(1);
        expect(Util.getByteLength("é")).toBe(2);
        expect(Util.getByteLength(Buffer.from([1, 2, 3]))).toBe(3);
        expect(Util.getByteLength(new Uint8Array([1, 2]))).toBe(2);
        expect(Util.getByteLength(new ArrayBuffer(4))).toBe(4);
        expect(Util.getByteLength([1, 2, 3])).toBe(3);
        expect(Util.getByteLength({ type: "Buffer", data: [1, 2] })).toBe(2);
        expect(Util.getByteLength({ a: 1 })).toBe(Buffer.byteLength(JSON.stringify({ a: 1 })));
        expect(Util.getByteLength(null)).toBe(0);
        expect(Util.countChars("abc")).toBe(3);
        expect(Util.countChars("")).toBe(0);
        expect(Util.countChars(null)).toBe(0);
        expect(Util.countLines("a\nb\nc")).toBe(3);
        expect(Util.countLines("")).toBe(0);
        expect(Util.countLines(null)).toBe(0);
        expect(Util.getCount("a\nb", CountTypes.lines)).toBe(2);
        expect(() => Util.getCount("x", "bad")).toThrow("Invalid count type");
        expect(Util.overSizeLimits("abcdef", 4)).toEqual([6, null]);
        expect(Util.overSizeLimits("a\nb\nc", null, 2)).toEqual([null, 3]);
        expect(Util.overSizeLimits("abc\ndef\nghi", 5, 2)).toEqual([11, 3]);
        expect(Util.overSizeLimits("ab\ncd", 10, 5)).toBe(false);
        expect(Util.trimString("abcdef", 4)).toBe("abcd...");
        expect(Util.trimString("abcdef", 4, null, 5)).toBe("abcd...");
        expect(Util.trimString("abcdef", 5, null, { showDiff: true })).toContain("more character");
        expect(Util.trimString("a\nb\nc", 50, 2, { showDiff: true })).toContain("more line");

        expect(Util.trimString("a\nb\nc\nd", null, 2, { tight: true })).toBe("a\nb...");
        expect(Util.trimString("a\nb\nc\nd", null, 2, { tight: true, showDiff: true })).toBe("a\nb ... (2 more lines)");

        const dualTrimmed = Util.trimString("abcdefghij\nklmnopqrst\nuvwxyz", 12, 2, { tight: true });
        expect(dualTrimmed.length).toBeLessThanOrEqual(12);
        expect(dualTrimmed.split("\n").length).toBeLessThanOrEqual(2);

        const dualDiffTrimmed = Util.trimString("abcdefghij\nklmnopqrst\nuvwxyz", 12, 2, {
            tight: true,
            showDiff: true
        });
        expect(dualDiffTrimmed.length).toBeLessThanOrEqual(12);
        expect(dualDiffTrimmed.split("\n").length).toBeLessThanOrEqual(2);

        expect(Util.trimString("abcdef", 0, null, { tight: true })).toBe("");
        expect(Util.trimString("abcdef", 1, null, { tight: true })).toBe(".");
        expect(Util.trimString("abcdef", 2, null, { tight: true })).toBe("..");
        expect(Util.trimString("abcdef", 0, null, { tight: true, showDiff: true })).toBe("");
        expect(Util.trimString("abcdef", 1, null, { tight: true, showDiff: true })).toBe(".");
        expect(Util.trimString("abcdef", 2, null, { tight: true, showDiff: true })).toBe("..");
        expect(Util.trimString("a\nb", null, 0, { tight: true })).toBe("");
        expect(Util.trimString("a\nb", 10, 0, { tight: true, showDiff: true })).toBe("");
        expect(Util.trimString("abcdefghij", 6, null, { tight: true, showDiff: true })).toBe("abc...");
        expect(Util.trimString("a😀b", 2)).toBe("a...");
        expect(Util.trimString("a😀bcde", 5, null, { tight: true })).toBe("a...");
        expect(Util.trimString("a😀bcde", 5, null, { tight: true, showDiff: true })).toBe("a...");

        expect(Util.trimWithSuffix("hello", "END", 20, 5)).toBe("hello\n\nEND");
        expect(Util.trimWithSuffix("abcdefghij", "END", 10, null)).toBe("ab...\n\nEND");
        expect(Util.trimWithSuffix("1\n2\n3\n4", "END", null, 4)).toBe("1\n2...\n\nEND");

        const dualSuffix = Util.trimWithSuffix("abcdef\nghijkl\nmnopqr\nstuvwx", "END", 16, 4);
        expect(dualSuffix.endsWith("\n\nEND")).toBe(true);
        expect(dualSuffix.length).toBeLessThanOrEqual(16);
        expect(dualSuffix.split("\n").length).toBeLessThanOrEqual(4);

        expect(Util.trimWithSuffix("abcdefghij", "END", 8, null)).toBe("END");
        expect(Util.trimWithSuffix("😀😀x", "END", 9, null)).toBe("END");
        expect(Util.trimWithSuffix("1\n2\n3", "END", null, 2)).toBe("END");
        expect(Util.trimWithSuffix("", "END", 10, 2)).toBe("END");
        expect(Util.trimWithSuffix("abcdef", "", 4, null)).toBe("abcd...");
        expect(Util.trimWithSuffix("", "", 10, 2, { fallback: "\u200b" })).toBe("\u200b");
        expect(Util.trimWithSuffix("body", "END", 10, null, { oversized: [100, null] })).toBe("body\n\nEND");
        expect(Util.trimWithSuffix("body text", "", 10, null, { oversized: [100, null] })).toBe("body text");
        expect(Util.trimWithSuffix("abcdefghij", "END", 8, null, { oversized: [100, null] })).toBe("END");
    });

    test("works with lengths, slices, and setters", () => {
        expect(Util.length([1, 2, 3])).toBe(3);
        expect(Util.stringLength(10)).toBe(2);
        expect(Util.getLength([1], LengthTypes.array)).toBe(1);
        expect(() => Util.getLength("x", "bad")).toThrow("Invalid length type");
        expect(Util.nonemptyString("x")).toBe(true);
        expect(Util.nonemptyString(["x"])).toBe(false);
        expect(Util.nonemptyString(0)).toBe(false);
        expect(Util.empty([])).toBe(true);
        expect(Util.empty({ length: 1 })).toBe(false);
        expect(Util.empty({})).toBe(true);
        expect(Util.empty({ enabled: false })).toBe(false);
        expect(Util.single({ enabled: false })).toBe(true);
        expect(Util.multiple(Object.assign(Object.create(null), { first: 1, second: 2 }))).toBe(true);
        expect(Util.single([1])).toBe(true);
        expect(Util.multiple([1, 2])).toBe(true);
        expect(Util.s(0)).toBe("s");
        expect(Util.s(1)).toBe("");
        expect(Util.s(2)).toBe("s");
        expect(Util.s([1])).toBe("");
        expect(Util.s([1, 2])).toBe("s");
        expect(Util.s([1], "es")).toBe("");
        expect(Util.s([1, 2], "es")).toBe("es");
        expect(Util.s(1, "are", "is")).toBe("is");
        expect(Util.s(2, "are", "is")).toBe("are");
        expect(Util.first("abcd", 1, 2)).toBe("bc");
        expect(Util.last("abcd", 0, 2)).toBe("cd");
        expect(Util.after("abcd", 1)).toBe("cd");
        expect(Util.before("abcd", -1)).toBe("abc");

        const arr = [1, 2, 3, 4];
        expect(Util.setFirst([...arr], 9, 1)).toEqual([1, 9, 3, 4]);
        expect(Util.setLast([...arr], 8, 1)).toEqual([1, 2, 8, 4]);
        expect(Util.setAfter([...arr], [7, 6], 1)).toEqual([1, 2, 7, 6]);
    });

    test("uses randomness helpers deterministically when Math.random is mocked", () => {
        vi.spyOn(Math, "random").mockReturnValue(0);

        expect(Util.random(3, 9)).toBe(3);
        expect(Util.randomElement("abcd", 0, 4, 2)).toEqual(["a", "a"]);
        expect(Util.randomString(3)).toBe("000");
        expect(Util.setRandomElement([1, 2, 3], 9, 0, 3)).toEqual([9, 2, 3]);
        expect(Util.deviate(10, 2)).toBe(8);
    });

    test("handles math, urls, dates, and durations", async () => {
        expect(Util.clamp(10, 0, 5)).toBe(5);
        expect(Util.round(1.2345, 2)).toBe(1.23);
        expect(Util.smallRound(0.000123, 2)).toBe(0.0001);
        expect(Util.approxEquals(0.1 + 0.2, 0.3, 1e-10)).toBe(true);
        expect(Util.countDigits(-255, 16)).toBe(2);
        expect(Util.numberToBytes(0x1234)).toEqual(new Uint8Array([0x34, 0x12]));
        expect(Util.numberToBytes(-1)).toBeNull();
        expect(Util.bytesToNumber(new Uint8Array([0x34, 0x12]))).toBe(0x1234);
        expect(Util.bytesToHex(new Uint8Array([0x34, 0x12]))).toBe("3412");
        expect(Util.bytesToHex(new Uint8Array([0x34, 0x12]).buffer)).toBe("3412");
        expect(Util.bytesToHex([0x34, 0x12])).toBe("3412");
        expect(Util.bytesToHex(Buffer.from([0x34, 0x12]))).toBe("3412");
        expect(Util.bytesToHex(null)).toBe("");
        expect(Util.hexToBytes("3412")).toEqual(Buffer.from([0x34, 0x12]));
        expect(Util.hexToBytes("0x3412")).toEqual(Buffer.from([0x34, 0x12]));
        expect(Util.hexToBytes("312")).toEqual(Buffer.from([0x03, 0x12]));
        expect(Util.hexToBytes([0x34, 0x12])).toEqual(Buffer.from([0x34, 0x12]));
        expect(Util.hexToBytes(new Uint8Array([0x34, 0x12]))).toEqual(Buffer.from([0x34, 0x12]));
        expect(Util.hexToBytes(new Uint8Array([0x34, 0x12]).buffer)).toEqual(Buffer.from([0x34, 0x12]));
        expect(Util.hexToBytes(Buffer.from([0x34, 0x12]))).toEqual(Buffer.from([0x34, 0x12]));
        expect(Util.hexToBytes(null)).toEqual(Buffer.alloc(0));
        expect(Util.validUrl("https://example.com/test")).toBe(true);
        expect(Util.timeDelta(10n, 42n, 2n)).toBe(16n);
        expect(Util.duration(65_000)).toEqual({ minute: 1, second: 5 });
        expect(Util.duration(65_000, 5)).toEqual({ minute: 1, second: 5 });
        expect(Util.duration(65_000, { largestOnly: true, format: true })).toBe("1 minute");
        expect(Util.duration(65_000, { largestN: 1, format: true, whitelist: ["minute", "second"] })).toBe("1 minute");
        expect(Util.duration(65_000, { format: true })).toBe("1 minute, 5 seconds");
        expect(Util.formatUnitDurations({ year: 1, day: 2 }, Util.durationNames, { format: true })).toBe(
            "1 year, 2 days"
        );
        expect(Util.formatUnitDurations({ minute: 2 }, Util.durationNames)).toEqual({ minute: 2 });
        expect(Util.formatUnitDurations({ minute: 2 }, Util.durationNames, { format: true, short: true })).toBe("2m");
        expect(
            Util.formatUnitDurations({ minute: 2 }, Util.durationNames, {
                format: true,
                short: true,
                spaceOnShort: true
            })
        ).toBe("2 m");
    });

    test("coordinates async helpers and timeouts", async () => {
        await expect(Util.delay(1)).resolves.toBeUndefined();
        await expect(Util.runWithTimeout(() => Promise.resolve("ok"), null, 10)).resolves.toBe("ok");
        await expect(Util.runWithTimeout(() => "sync", null, 0)).resolves.toBe("sync");
        await expect(
            Util.runWithTimeout(() => new Promise(resolve => setTimeout(() => resolve("late"), 20)), "Too slow", 1)
        ).rejects.toMatchObject({ name: "UtilError", message: "Too slow" });
        await expect(Util.waitForCondition(() => true, null, { timeout: 20, interval: 1 })).resolves.toBeUndefined();
        await expect(Util.waitForCondition(() => false, "Nope", { timeout: 5, interval: 1 })).rejects.toThrow("Nope");
        await expect(
            Util.waitForCondition(
                () => {
                    throw new Error("boom");
                },
                null,
                { timeout: 5, interval: 1 }
            )
        ).rejects.toThrow("boom");

        const aborter = new AbortController(),
            reason = new DOMException("stopped", "AbortError"),
            pending = Util.waitForCondition(() => false, "Nope", {
                timeout: 1000,
                interval: 10,
                signal: aborter.signal
            });

        aborter.abort(reason);
        await expect(pending).rejects.toBe(reason);
        await expect(
            Util.waitForCondition(() => false, "Nope", { timeout: 1000, interval: 10, signal: aborter.signal })
        ).rejects.toBe(reason);
    });

    test("chains callback results and handles only failures from the initial callback", async () => {
        const cbError = new Error("callback failed");
        const fail = () => {
            throw cbError;
        };
        const onRejected = vi.fn(err => err.message);

        expect(
            Util.maybeAsyncThen(
                () => 2,
                value => value + 1,
                null
            )
        ).toBe(3);
        expect(Util.maybeAsyncThen(() => 2, null, null)).toBe(2);
        await expect(
            Util.maybeAsyncThen(
                () => Promise.resolve(2),
                value => value + 2
            )
        ).resolves.toBe(4);
        expect(() => Util.maybeAsyncThen(fail, null, null)).toThrow(cbError);
        expect(Util.maybeAsyncThen(fail, null, onRejected)).toBe("callback failed");
        await expect(Util.maybeAsyncThen(() => Promise.reject(cbError), null, onRejected)).resolves.toBe(
            "callback failed"
        );

        expect(() => Util.maybeAsyncThen(() => 2, fail, onRejected)).toThrow(cbError);
        await expect(Util.maybeAsyncThen(() => Promise.resolve(2), fail, onRejected)).rejects.toBe(cbError);
        expect(onRejected.mock.calls).toEqual([[cbError], [cbError]]);
    });

    test("finalizes sync and async callback results and allows cleanup to replace a failure", async () => {
        const onFinally = vi.fn(() => "ignored");
        const cbError = new Error("callback failed");
        const finalError = new Error("cleanup failed");
        const fail = () => {
            throw cbError;
        };

        expect(Util.maybeAsyncFinally(() => "sync", onFinally)).toBe("sync");
        expect(Util.maybeAsyncFinally(() => "sync", null)).toBe("sync");
        expect(() => Util.maybeAsyncFinally(fail, onFinally)).toThrow(cbError);
        await expect(Util.maybeAsyncFinally(() => Promise.reject(cbError), onFinally)).rejects.toBe(cbError);
        expect(onFinally.mock.calls).toEqual([[], [], []]);

        const thenable = { then: resolve => resolve("async") };
        await expect(Util.maybeAsyncFinally(() => thenable, onFinally)).resolves.toBe("async");
        await expect(
            Util.maybeAsyncFinally(
                () => "sync",
                () => Promise.reject(finalError)
            )
        ).rejects.toBe(finalError);
    });

    test("allows timeout timers to be cleared externally", async () => {
        let timeoutData = null;

        await expect(
            Util.runWithTimeout(
                () =>
                    new Promise(resolve => {
                        setTimeout(() => {
                            timeoutData.clearTimer();
                        }, 2);

                        setTimeout(() => resolve("late"), 20);
                    }),
                "Too slow",
                5,
                {
                    timeoutControls: data => {
                        timeoutData = data;
                    }
                }
            )
        ).resolves.toBe("late");
    });

    test("races promises against AbortSignal", async () => {
        await expect(Util.raceSignal(Promise.resolve("value"))).resolves.toBe("value");

        const activeController = new AbortController();
        await expect(Util.raceSignal(Promise.resolve("active"), activeController.signal)).resolves.toBe("active");

        const abortedController = new AbortController();
        abortedController.abort(new Error("already aborted"));
        await expect(Util.raceSignal(Promise.resolve("noop"), abortedController.signal)).rejects.toThrow(
            "already aborted"
        );

        const rejected = Promise.reject(new TypeError("dispatch failed"));
        await expect(Util.raceSignal(rejected, abortedController.signal)).rejects.toThrow("already aborted");

        const delayedController = new AbortController();
        const slowPromise = new Promise(resolve => setTimeout(() => resolve("slow"), 100));

        const racePromise = Util.raceSignal(slowPromise, delayedController.signal);
        delayedController.abort(new Error("aborted in flight"));

        await expect(racePromise).rejects.toThrow("aborted in flight");
    });

    test("formats duration and handles units", () => {
        const options = { format: true, short: true, spaceOnShort: true };

        expect(Util.duration(5000)).toEqual({ second: 5 });
        expect(Util.duration(5000, { format: true })).toBe("5 seconds");
        expect(Util.duration(1000, { format: true })).toBe("1 second");
        expect(Util.duration(5000, { format: true, short: true })).toBe("5s");
        expect(Util.duration(5000, options)).toBe("5s");
        expect(options).toEqual({ format: true, short: true, spaceOnShort: true });
        expect(Util.duration(65000, { format: true, short: true })).toBe("1m, 5s");
        expect(Util.duration(65000, { format: true, short: true, largestOnly: true })).toBe("1m");
        expect(Util.shortDuration(65000)).toBe("1m");
        expect(Util.duration(125000, { format: true, largestOnly: true, digits: 2 })).toBe("2.08 minutes");
        expect(Util.duration(0, { format: true })).toBe("0 seconds");
        expect(Util.duration(0, { format: true, short: true })).toBe("0s");
        expect(Util.duration(null)).toEqual({ second: 0 });
        expect(Util.duration(undefined)).toEqual({ second: 0 });
        expect(Util.duration(-5000)).toEqual({ second: 0 });
        expect(Util.duration(null, { format: true })).toBe("0 seconds");
        expect(Util.duration(undefined, { format: true })).toBe("0 seconds");
        expect(Util.duration(5000, { unit: "second", format: true, short: true })).toBe("5s");
        expect(Util.duration(1.5, { unit: "micro", format: true, short: true })).toBe("1,500us");
        expect(Util.duration(125000, { unit: "minute", format: true, digits: 2 })).toBe("2.08 minutes");
        expect(Util.duration(125000, { unit: "minute", format: true, short: true, digits: 2 })).toBe("2.08m");
        expect(() => Util.duration(5000, { unit: "invalid" })).toThrow();
    });

    test("formats byte sizes with formatSize", () => {
        const options = { short: true, spaceOnShort: false };

        expect(Util.formatSize(1024)).toBe("1 kilobyte");
        expect(Util.formatSize(2048)).toBe("2 kilobytes");
        expect(Util.formatSize(1024, { short: true })).toBe("1 KB");
        expect(Util.formatSize(1024, options)).toBe("1 KB");
        expect(options).toEqual({ short: true, spaceOnShort: false });
        expect(Util.formatSize(1048576, { short: true })).toBe("1 MB");
        expect(Util.formatSize(1200000, { short: true })).toBe("1.14 MB");
        expect(Util.formatSize(null)).toBe("0 bytes");
        expect(Util.formatSize(undefined)).toBe("0 bytes");
        expect(Util.formatSize(1200000, { short: true, largestOnly: true, digits: 2 })).toBe("1.14 MB");
        expect(Util.formatSize(1048576, { short: true, largestOnly: true, digits: 2 })).toBe("1 MB");
        expect(Util.formatSize(0)).toBe("0 bytes");
        expect(Util.formatSize(0, { short: true })).toBe("0 B");
        expect(Util.formatSize(500, { short: true, largestOnly: true })).toBe("500 B");
        expect(Util.formatSize(1536, { short: true, largestOnly: true, digits: 1 })).toBe("1.5 KB");
        expect(Util.formatSize(2500, { unit: "kilobyte", short: true, digits: 2 })).toBe("2.44 KB");
        expect(Util.formatSize(1048576, { format: false })).toEqual({ megabyte: 1 });
        expect(() => Util.formatSize(1024, { unit: "bad" })).toThrow();
    });

    test("extracts error messages with getErrorMessage", () => {
        const errWithStack = new Error("something went wrong");
        expect(Util.getErrorMessage(errWithStack)).toBe(errWithStack.stack);

        expect(Util.getErrorMessage({ message: "custom error" })).toBe("custom error");
        expect(Util.getErrorMessage("direct error string")).toBe("direct error string");
        expect(Util.getErrorMessage(null)).toBe("No error message available");
        expect(Util.getErrorMessage(null, "custom fallback")).toBe("custom fallback");
    });

    test("takeArgument consumes supplied values and names a missing argument", () => {
        const args = [undefined, null, "last"];

        expect(Util.takeArgument(args, "first")).toBeUndefined();
        expect(Util.takeArgument(args, "second")).toBeNull();
        expect(args).toEqual(["last"]);
        expect(Util.takeArgument(args, "third")).toBe("last");
        expect(() => Util.takeArgument(args, "value")).toThrow("Missing required argument: value");
    });

    test("runWithTimeout allows disabling the timeout synchronously inside callback", async () => {
        let clearTimer = null;

        const result = await Util.runWithTimeout(
            () => {
                clearTimer();
                return new Promise(resolve => setTimeout(() => resolve("done"), 30));
            },
            "timed out",
            5,
            {
                timeoutControls: controls => {
                    clearTimer = controls.clearTimer;
                }
            }
        );

        expect(result).toBe("done");
    });

    test("resolveValidation handles throwing and tuple modes with custom error classes", () => {
        class CustomError extends Error {
            constructor(msg, ref) {
                super(msg);
                this.ref = ref;
            }
        }

        expect(Util.resolveValidation("ok", undefined, undefined)).toBe("ok");
        expect(Util.resolveValidation("ok", undefined, undefined, CustomError, false)).toEqual(["ok", null]);
        expect(Util.resolveValidation("ok", "bad value", { field: "name" }, CustomError, false)).toEqual([
            null,
            "bad value"
        ]);

        expect(() => Util.resolveValidation("ok", "bad value", { field: "name" })).toThrow("bad value");

        try {
            Util.resolveValidation("ok", "custom failure", { field: "name" }, CustomError, true);
            expect.unreachable("Expected CustomError to be thrown");
        } catch (err) {
            expect(err).toBeInstanceOf(CustomError);
            expect(err.message).toBe("custom failure");
            expect(err.ref).toEqual({ field: "name" });
        }
    });

    test("compares primitives, buffers, and objects with sameValue", () => {
        expect(Util.sameValue(1, 1)).toBe(true);
        expect(Util.sameValue("str", "str")).toBe(true);
        expect(Util.sameValue(true, true)).toBe(true);
        expect(Util.sameValue(1, 2)).toBe(false);
        expect(Util.sameValue("a", "b")).toBe(false);
        expect(Util.sameValue(null, null)).toBe(true);
        expect(Util.sameValue(null, undefined)).toBe(false);
        expect(Util.sameValue(1, "1")).toBe(false);

        const buf1 = Buffer.from([1, 2, 3]),
            buf2 = Buffer.from([1, 2, 3]),
            buf3 = Buffer.from([1, 2, 4]),
            bufShort = Buffer.from([1, 2]);

        expect(Util.sameValue(buf1, buf2)).toBe(true);
        expect(Util.sameValue(buf1, buf3)).toBe(false);
        expect(Util.sameValue(buf1, bufShort)).toBe(false);
        expect(Util.sameValue(buf1, new Uint8Array([1, 2, 3]))).toBe(true);
        expect(Util.sameValue(buf1, new Uint8Array([1, 2, 4]))).toBe(false);

        const ab1 = new Uint8Array([1, 2, 3]).buffer,
            ab2 = new Uint8Array([1, 2, 3]).buffer,
            ab3 = new Uint8Array([1, 2, 4]).buffer;

        expect(Util.sameValue(ab1, ab2)).toBe(true);
        expect(Util.sameValue(ab1, ab3)).toBe(false);

        const u1 = new Uint8Array([10, 20]),
            u2 = new Uint8Array([10, 20]),
            u3 = new Uint8Array([10, 30]);

        expect(Util.sameValue(u1, u2)).toBe(true);
        expect(Util.sameValue(u1, u3)).toBe(false);

        expect(Util.sameValue({ a: 1, b: 2 }, { a: 1, b: 2 })).toBe(true);
        expect(Util.sameValue({ a: 1 }, { a: 2 })).toBe(false);
        expect(Util.sameValue([1, 2], [1, 2])).toBe(true);
        expect(Util.sameValue([1, 2], [1, 3])).toBe(false);
    });

    test("normalizes numeric limits with normalizeLimit", () => {
        expect(Util.normalizeLimit(150.6)).toBe(151);
        expect(Util.normalizeLimit(0)).toBe(-1);
        expect(Util.normalizeLimit(-5)).toBe(-1);
        expect(Util.normalizeLimit(0.2)).toBe(-1);
        expect(Util.normalizeLimit(Number.NaN)).toBe(-1);
        expect(Util.normalizeLimit(Number.POSITIVE_INFINITY)).toBe(-1);
        expect(Util.normalizeLimit("10")).toBe(-1);

        expect(Util.normalizeLimit(0, { allowZero: true })).toBe(0);
        expect(Util.normalizeLimit(-0, { allowZero: true })).toBe(0);
        expect(Util.normalizeLimit(-0.4, { allowZero: true })).toBe(-1);
        expect(Util.normalizeLimit(-1, { allowZero: true })).toBe(-1);
        expect(Util.normalizeLimit(12.4, { allowZero: true, round: false })).toBe(12.4);
        expect(Util.normalizeLimit(5000, { max: 1000 })).toBe(1000);
        expect(Util.normalizeLimit(2, { min: 10 })).toBe(10);
        expect(Util.normalizeLimit(-5, { fallback: 0 })).toBe(0);
    });

    test("creates deadlines and resolves remaining time with unlimited -1 bounds", () => {
        expect(Util.createDeadline(-1)).toBeNull();
        expect(Util.createDeadline(0)).toBeNull();

        const deadline = Util.createDeadline(5000);
        expect(deadline).toBeGreaterThan(Date.now());

        expect(Util.getRemainingTime(null)).toBe(-1);
        expect(Util.getRemainingTime(null, 2000)).toBe(2000);
        expect(Util.getRemainingTime(Date.now() - 100)).toBe(0);
        expect(Util.getRemainingTime(Date.now() - 100, 2000, 1)).toBe(1);
        expect(Util.getRemainingTime(Date.now() + 5000, 2000, 1)).toBe(2000);

        const fixedDeadline = Util.createDeadline(5000, 1000);
        expect(fixedDeadline).toBe(6000);
        expect(Util.getRemainingTime(fixedDeadline, -1, null, 2500)).toBe(3500);
        expect(Util.getRemainingTime(fixedDeadline, 2000, 1, 2500)).toBe(2000);
        expect(Util.getRemainingTime(fixedDeadline, -1, null, 7000)).toBe(0);
    });
});
