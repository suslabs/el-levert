import { describe, expect, test, vi } from "vitest";

import "../../../../src/LevertClient.js";
import InteractionTracker from "../../../../src/handlers/discord/tracker/InteractionTracker.js";
import CommandContext from "../../../../src/structures/command/context/CommandContext.js";
import ComponentSession from "../../../../src/structures/interaction/ComponentSession.js";

import { createDiscordUser } from "../../../helpers/discordStubs.js";

import Util from "../../../../src/util/Util.js";

describe("TimedTracker sweep loop", () => {
    test("stops the tracker synchronously while an expiration callback finishes", async () => {
        const interval = Util.durationMillis.milli;

        let release;
        const pending = new Promise(resolve => {
            release = resolve;
        });

        let notifyStart;
        const started = new Promise(resolve => {
            notifyStart = resolve;
        });

        const session = new ComponentSession(new CommandContext({ author: createDiscordUser({ id: "user-1" }) }), {
            id: "session",
            timeout: interval
        });
        const destroy = vi.spyOn(session, "destroy").mockImplementation(async () => {
            notifyStart();
            await pending;
        });
        const tracker = new InteractionTracker(interval);
        tracker.addSession(session);
        session.timestamp = Date.now() - 10 * interval;

        await started;
        await Util.delay(5 * interval);
        expect(destroy).toHaveBeenCalledTimes(1);

        expect(tracker.destroy()).toBeUndefined();
        expect(tracker.getSession("session")).toBeNull();

        release();
        await Util.delay(5 * interval);

        expect(destroy).toHaveBeenCalledTimes(1);
    });
});
