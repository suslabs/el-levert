import { afterEach, describe, expect, test, vi } from "vitest";

import { registerGlobalErrorHandler, removeGlobalErrorHandler } from "../../src/client/GlobalErrorHandler.js";
import { createSilentLogger } from "../helpers/runtimeHarness.js";

let globalHandlerRegistered = false,
    logger = null;

afterEach(() => {
    if (globalHandlerRegistered) {
        removeGlobalErrorHandler();
        globalHandlerRegistered = false;
    }

    logger?.end();
    logger = null;
    vi.restoreAllMocks();
});

describe("GlobalErrorHandler", () => {
    test("registers listeners, logs handled errors, and removes listeners again", () => {
        logger = createSilentLogger();

        const errorSpy = vi.spyOn(logger, "error"),
            infoSpy = vi.spyOn(logger, "info");

        registerGlobalErrorHandler(logger);
        globalHandlerRegistered = true;

        expect(infoSpy).toHaveBeenCalledWith("Registered global error handler.");

        process.emit("unhandledRejection", "reason", Promise.resolve());
        process.emit("uncaughtException", new Error("boom"));

        expect(errorSpy).toHaveBeenCalledWith("Unhandled promise rejection:", "reason");
        expect(errorSpy).toHaveBeenCalledWith("Uncaught exception:", expect.any(Error));

        removeGlobalErrorHandler();
        globalHandlerRegistered = false;

        expect(infoSpy).toHaveBeenLastCalledWith("Removed global error handler.");
    });

    test("falls back to console logging when reporting an uncaught exception fails", () => {
        logger = createSilentLogger();
        vi.spyOn(logger, "error").mockImplementation(() => {
            throw new Error("logger failed");
        });

        const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
        const exceptionCount = process.listeners("uncaughtException").length;

        registerGlobalErrorHandler(logger);
        globalHandlerRegistered = true;

        const exceptionListener = process.listeners("uncaughtException")[exceptionCount];
        exceptionListener(new Error("boom"));

        expect(consoleSpy).toHaveBeenCalled();
    });
});
