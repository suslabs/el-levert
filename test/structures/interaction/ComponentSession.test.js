import { describe, expect, test } from "vitest";

import ComponentSession from "../../../src/structures/interaction/ComponentSession.js";
import CommandContext from "../../../src/structures/command/context/CommandContext.js";

import { createDiscordUser } from "../../helpers/discordStubs.js";

describe("ComponentSession", () => {
    test("creates and parses component routes with named query parameters", () => {
        expect(ComponentSession.createCustomId("page", "next", "sess1")).toBe("page:next:sess1");
        const id = ComponentSession.createCustomId("ai", "followup", "sess2", { index: 2, label: "a + b&c?" });
        expect(id).toBe("ai:followup:sess2?index=2&label=a+%2B+b%26c%3F");

        expect(ComponentSession.parseCustomId("")).toBeNull();
        expect(ComponentSession.parseCustomId("page:next")).toBeNull();
        expect(ComponentSession.parseCustomId("page::sess1")).toBeNull();
        expect(ComponentSession.parseCustomId("page:%:sess1")).toBeNull();

        expect(ComponentSession.parseCustomId("page:next:sess1")).toMatchObject({
            prefix: "page",
            action: "next",
            sessionId: "sess1",
            params: new URLSearchParams()
        });

        const parsed = ComponentSession.parseCustomId(id);
        expect(parsed).toMatchObject({
            prefix: "ai",
            action: "followup",
            sessionId: "sess2"
        });
        expect(Object.fromEntries(parsed.params)).toEqual({ index: "2", label: "a + b&c?" });
    });

    test("enforces the complete encoded ID's 100-character limit", () => {
        const sessionId = "s".repeat(90);
        const id = ComponentSession.createCustomId("page", "next", sessionId);

        expect(id).toHaveLength(100);
        expect(ComponentSession.parseCustomId(id).sessionId).toBe(sessionId);
        expect(() => ComponentSession.createCustomId("page", "next", sessionId, { label: "x" })).toThrow(
            "100-character limit"
        );
        expect(() => ComponentSession.parseCustomId(`${id}x`)).toThrow("100-character limit");

        const scope = "r".repeat(36);
        const terminate = ComponentSession.createCustomId("inspector", "terminate", "s".repeat(36), { scope });
        expect(ComponentSession.parseCustomId(terminate).params.get("scope")).toBe(scope);
    });

    test("acknowledges a queued action synchronously and waits for the previous action", async () => {
        const session = new ComponentSession(new CommandContext({ author: createDiscordUser({ id: "owner" }) }), {
            message: null,
            timeout: 0
        });
        const order = [];
        let resume;
        const pending = new Promise(resolve => {
            resume = resolve;
        });
        const first = session.runAction(() => pending);
        const second = session.runAction(
            () => order.push("action"),
            () => order.push("acknowledge")
        );

        expect(order).toEqual(["acknowledge"]);
        resume();
        await Promise.all([first, second]);
        expect(order).toEqual(["acknowledge", "action"]);
    });
});
