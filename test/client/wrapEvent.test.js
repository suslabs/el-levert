import { afterEach, describe, expect, test, vi } from "vitest";

import wrapEvent from "../../src/client/wrapEvent.js";
import { createSilentLogger } from "../helpers/runtimeHarness.js";

let logger = null;

afterEach(() => {
    logger?.end();
    logger = null;
    vi.restoreAllMocks();
});

describe("wrapEvent", () => {
    test("returns sync values and logs thrown errors", () => {
        logger = createSilentLogger();
        const errorSpy = vi.spyOn(logger, "error");
        const wrapped = wrapEvent(logger, value => value.toUpperCase());

        expect(wrapped("ok")).toBe("OK");

        const failing = wrapEvent(logger, () => {
            throw new Error("boom");
        });

        expect(failing("ignored")).toBeUndefined();
        expect(errorSpy).toHaveBeenCalledWith("Event exception:", expect.any(Error));
    });

    test("catches rejected promises", async () => {
        logger = createSilentLogger();
        const errorSpy = vi.spyOn(logger, "error").mockImplementation(() => {});
        const wrapped = wrapEvent(logger, async () => {
            throw new Error("async boom");
        });

        await expect(wrapped()).resolves.toBeUndefined();
        expect(errorSpy).toHaveBeenCalledWith("Event exception:", expect.any(Error));
    });
});
