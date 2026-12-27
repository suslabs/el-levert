import { describe, expect, test } from "vitest";

import CallContext from "../../../src/util/misc/CallContext.js";
import AbortContext from "../../../src/util/misc/AbortContext.js";
import HTTPUtil from "../../../src/util/vm/HTTPUtil.js";

describe("CallContext and AbortContext", () => {
    test("isolates async stores between CallContext and subclasses", async () => {
        expect(CallContext.get()).toBeNull();
        expect(AbortContext.get()).toBeNull();

        await CallContext.run({ traceId: "abc" }, async () => {
            expect(CallContext.get()).toEqual({ traceId: "abc" });
            expect(AbortContext.get()).toBeNull();

            await AbortContext.run({ timeout: 1000 }, () => {
                expect(CallContext.get()).toEqual({ traceId: "abc" });
                expect(AbortContext.get()).toEqual({ timeout: 1000 });
            });
        });
    });

    test("exposes active scope via get, getSignal, getTimeout, and resolve with explicit overrides", async () => {
        const outer = new AbortController(),
            explicit = new AbortController();

        expect(AbortContext.get()).toBeNull();
        expect(AbortContext.getSignal()).toBeNull();
        expect(AbortContext.getTimeout()).toBeUndefined();
        expect(AbortContext.resolve()).toEqual({ timeout: undefined, signal: null });

        await AbortContext.run({ timeout: 2500, signal: outer.signal }, () => {
            expect(AbortContext.get()).toEqual({ timeout: 2500, signal: outer.signal });
            expect(AbortContext.getSignal()).toBe(outer.signal);
            expect(AbortContext.getSignal(explicit.signal)).toBe(explicit.signal);
            expect(AbortContext.getTimeout()).toBe(2500);
            expect(AbortContext.getTimeout(500)).toBe(500);

            expect(AbortContext.resolve()).toEqual({ timeout: 2500, signal: outer.signal });
            expect(AbortContext.resolve({ timeout: 500, signal: explicit.signal })).toEqual({
                timeout: 500,
                signal: explicit.signal
            });
        });
    });

    test("applies AbortContext defaults via HTTPUtil.applyRequestDefaults attached after createAxiosClient", async () => {
        const controller = new AbortController(),
            seen = [];

        const recordAdapter = config => {
            seen.push({ signal: config.signal, timeout: config.timeout });
            return Promise.resolve({ status: 200, statusText: "OK", headers: {}, data: "ok", config });
        };

        const plainClient = HTTPUtil.createAxiosClient({ allowLocalhostRequests: true });
        plainClient.defaults.adapter = recordAdapter;

        const scopedClient = HTTPUtil.createAxiosClient({ allowLocalhostRequests: true });
        scopedClient.interceptors.request.use(reqConfig =>
            HTTPUtil.applyRequestDefaults(reqConfig, AbortContext.get())
        );
        scopedClient.defaults.adapter = recordAdapter;

        await AbortContext.run({ timeout: 2500, signal: controller.signal }, async () => {
            await plainClient.request({ url: "http://example.com/plain" });
            await scopedClient.request({ url: "http://example.com/scoped" });
            await scopedClient.request({ url: "http://example.com/no-timeout", timeout: -1 });
        });

        expect(seen).toEqual([
            { signal: undefined, timeout: undefined },
            { signal: controller.signal, timeout: 2500 },
            { signal: controller.signal, timeout: undefined }
        ]);
    });
});
