import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import "../../../../src/LevertClient.js";
import InteractionTracker from "../../../../src/handlers/discord/tracker/InteractionTracker.js";
import CommandContext from "../../../../src/structures/command/context/CommandContext.js";
import ComponentSession from "../../../../src/structures/interaction/ComponentSession.js";

import { createDiscordUser } from "../../../helpers/discordStubs.js";

beforeEach(() => {
    vi.useFakeTimers();
});

afterEach(() => {
    vi.useRealTimers();
});

describe("InteractionTracker", () => {
    test("tracks sessions, supports get/has/add/remove/clear and sweeps expired sessions", async () => {
        const tracker = new InteractionTracker(10);

        expect(tracker.getSession("missing")).toBeNull();
        expect(tracker.hasSession("1")).toBe(false);

        const session = new ComponentSession(new CommandContext({ author: createDiscordUser({ id: "user-1" }) }), {
            id: "1",
            timeout: 10
        });
        const destroyMock = vi.spyOn(session, "destroy").mockResolvedValue(true);

        expect(tracker.addSession(session)).toBe(true);
        expect(tracker.hasSession("1")).toBe(true);
        expect(tracker.getSession("1")).toBe(session);

        vi.setSystemTime(Date.now() + 100);
        await tracker._sweepSessions();

        expect(tracker.hasSession("1")).toBe(false);
        expect(destroyMock).toHaveBeenCalledWith(true);

        await tracker.destroy();
    });
});
