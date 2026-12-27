import { afterEach, beforeEach, describe, expect, test } from "vitest";

import Util from "../../../src/util/Util.js";

import { createDiscordInteraction, createDiscordUser } from "../../helpers/discordStubs.js";
import {
    cleanupRuntime,
    createCommandRuntime,
    createInteractionCommandContext,
    getButton
} from "../../helpers/commandHarness.js";

const hour = Util.durationMillis.hour;

let runtime, ctx, manager, handler;
let CommandContext, ReminderReasons, SnoozePrompt;

function buttonsOf(msg) {
    return (msg.components ?? []).flatMap(row => {
        const json = typeof row.toJSON === "function" ? row.toJSON() : row;
        return json.components ?? [];
    });
}

beforeEach(async () => {
    runtime = await createCommandRuntime({ loadHandlers: true, loadVMs: false });
    ({ default: CommandContext } = await import("../../../src/structures/command/context/CommandContext.js"));
    ({ default: ReminderReasons } = await import("../../../src/structures/ReminderReasons.js"));
    ({ default: SnoozePrompt } = await import("../../../src/structures/views/SnoozePrompt.js"));

    ctx = createInteractionCommandContext(runtime, "r");
    manager = runtime.client.reminderManager;
    handler = runtime.client.interactionHandler;
}, 30000);

afterEach(async () => {
    await cleanupRuntime(runtime);
});

describe("reminder skip and Skip next controls", () => {
    test("skips the next occurrence of a recurring reminder, audits ReminderReasons.skip, and ends at cutoff", async () => {
        const now = Date.now(),
            start = now + hour,
            end = start + hour;

        const recurring = await manager.add(ctx.user, { now, start, interval: hour, end }, "Water plants");
        await manager.add(ctx.user, { now, start: now + 2 * hour }, "One-time task");

        const oneTimeErr = await ctx.send("skip 2");
        expect(oneTimeErr.content).toContain("Only recurring reminders can be skipped");

        const missingErr = await ctx.send("skip 9");
        expect(missingErr.content).toContain("doesn't exist");

        const firstSkip = await ctx.send("skip 1");
        expect(firstSkip.content).toContain("Skipped occurrence on");
        expect(firstSkip.content).toContain("Next occurrence:");
        expect(firstSkip.content).toContain("Water plants");

        const afterFirst = await manager.remind_db.fetchById(recurring.id);
        expect(afterFirst.nextAt).toBe(start + hour);

        const secondSkip = await ctx.send("skip 1");
        expect(secondSkip.content).toContain("last occurrence");
        expect(secondSkip.content).toContain("ended");
        expect(await manager.remind_db.fetchById(recurring.id)).toBeNull();

        const audit = await manager.audit({ owner: ctx.user }),
            skipEntries = audit.items.filter(entry => entry.reason === ReminderReasons.skip);

        expect(skipEntries.map(entry => entry.operation)).toEqual(["delete", "update"]);
    });

    test("shows Skip next on ReminderListView only for recurring active reminders", async () => {
        const now = Date.now(),
            start = now + hour;

        const recurring = await manager.add(ctx.user, { now, start, interval: hour }, "Standup");
        await manager.add(ctx.user, { now, start: now + 2 * hour }, "Errand");

        const oneTimeDetail = await ctx.send("info 2");
        expect(buttonsOf(oneTimeDetail).map(btn => btn.label)).toEqual(["Snooze", "Reschedule", "Delete"]);

        const recurringDetail = await ctx.send("info 1");
        expect(buttonsOf(recurringDetail).map(btn => btn.label)).toEqual([
            "Snooze",
            "Reschedule",
            "Skip next",
            "Delete"
        ]);

        const skipClick = ctx.click(recurringDetail, getButton(recurringDetail, "skip"));
        await handler.execute(skipClick);

        const updated = await manager.remind_db.fetchById(recurring.id);
        expect(updated.nextAt).toBe(start + hour);
        expect((await skipClick.fetchReply()).content).toContain("Skipped occurrence on");
    });

    test("shows Skip next as the 5th SnoozePrompt button on recurring DMs and guards delivered occurrence", async () => {
        const user = createDiscordUser({ id: ctx.user }),
            now = Date.now();

        const oneTime = await manager.add(user.id, { now, start: now + hour }, "Once");
        const oneTimePrompt = new SnoozePrompt(oneTime, user);
        const oneTimeSent = await oneTimePrompt.send(new CommandContext({ author: user }), "Reminder");
        expect(buttonsOf(oneTimeSent).map(btn => btn.label)).toEqual(["5m", "15m", "1h", "Custom"]);

        const recurring = await manager.add(user.id, { now, start: now - 1000, interval: hour }, "Stretch");
        const deliveredAt = recurring.getOccurrence(0);

        const prompt = new SnoozePrompt(recurring, user, { at: deliveredAt });
        const sent = await prompt.send(new CommandContext({ author: user }), "Reminder");
        expect(buttonsOf(sent).map(btn => btn.label)).toEqual(["5m", "15m", "1h", "Custom", "Skip next"]);

        await manager.completeOccurrence(recurring, 0, {
            messageId: sent.id,
            sessionId: prompt.session.id
        });
        expect((await manager.remind_db.fetchById(recurring.id)).nextAt).toBe(deliveredAt + hour);

        const skipInteraction = createDiscordInteraction(prompt.buildCustomId(SnoozePrompt.skipAction), {
            user,
            message: sent
        });
        const session = prompt.session;
        await expect(handler.execute(skipInteraction)).resolves.toBe(true);

        // Skipping from the delivered DM advances past the upcoming occurrence (deliveredAt + hour),
        // never double-advancing the already-delivered occurrence.
        expect((await manager.remind_db.fetchById(recurring.id)).nextAt).toBe(deliveredAt + 2 * hour);
        expect(skipInteraction.calls[0][1].content).toContain("Skipped occurrence on");
        expect(skipInteraction.calls[0][1].content).toContain("Stretch");
        expect(session.active).toBe(false);

        const stalePrompt = new SnoozePrompt(recurring, user, { at: deliveredAt });
        const staleSent = await stalePrompt.send(new CommandContext({ author: user }), "Reminder");
        await manager.edit(user.id, { idx: 0, id: recurring.id }, { now, interval: 2 * hour });

        const staleClick = createDiscordInteraction(stalePrompt.buildCustomId(SnoozePrompt.skipAction), {
            user,
            message: staleSent
        });
        await expect(handler.execute(staleClick)).resolves.toBe(true);
        expect(staleClick.calls[0][1].content).toContain("Reminder changed");
    });
});
