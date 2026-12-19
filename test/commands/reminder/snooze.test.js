import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import Util from "../../../src/util/Util.js";

import { createDiscordInteraction, createDiscordUser } from "../../helpers/discordStubs.js";

import {
    cleanupRuntime,
    createCommandMessage,
    createCommandRuntime,
    getCommand,
    renderCommandContent
} from "../../helpers/commandHarness.js";

const minute = Util.durationMillis.minute;

let runtime;
let msg;
let CommandContext, SnoozePrompt;

function addReminder(text) {
    const now = Date.now();
    return runtime.client.reminderManager.add(msg.author.id, { now, start: now + minute }, text);
}

beforeEach(async () => {
    runtime = await createCommandRuntime({
        loadHandlers: true,
        loadVMs: false
    });
    ({ default: CommandContext } = await import("../../../src/structures/command/context/CommandContext.js"));
    SnoozePrompt = (await import("../../../src/structures/views/SnoozePrompt.js")).default;
    msg = createCommandMessage("%reminder snooze");
});

afterEach(async () => {
    await cleanupRuntime(runtime);
});

describe("reminder snooze command", () => {
    test("validates input and snoozes reminders through reminderManager", async () => {
        const command = getCommand(runtime, "reminder");

        await expect(renderCommandContent(runtime, command, "snooze", { msg })).resolves.toContain(
            "[index] <duration>"
        );
        await expect(renderCommandContent(runtime, command, "snooze nonsense", { msg })).resolves.toContain(
            "Invalid duration"
        );

        await expect(renderCommandContent(runtime, command, "snooze 10m", { msg })).resolves.toContain(
            "You don't have any reminders to snooze."
        );

        await addReminder("Pay bill");

        const out = await renderCommandContent(runtime, command, "snooze 15m", { msg });
        expect(out).toContain("Reminder snoozed until");
        expect(out).toContain("Pay bill");

        const outWithIdx = await renderCommandContent(runtime, command, "snooze 1 30m", { msg });
        expect(outWithIdx).toContain("Reminder snoozed until");
        expect(outWithIdx).toContain("Pay bill");

        await expect(renderCommandContent(runtime, command, "snooze 5 10m", { msg })).resolves.toContain(
            "doesn't exist"
        );
    });

    test("tries the entire duration before separating a position", async () => {
        const command = getCommand(runtime, "r");
        const db = runtime.client.reminderManager.remind_db;

        for (let i = 1; i <= 10; i++) {
            await addReminder(`task ${i}`);
        }

        for (const [input, idx, minutes] of [
            ["10 minutes", 0, 10],
            ["1 hour 30 minutes", 0, 90],
            ["2 10 minutes", 1, 10]
        ]) {
            const rows = await db.fetch(msg.author.id);
            const row = rows[idx];
            await renderCommandContent(runtime, command, "delay " + input, { msg });
            expect((await db.fetchById(row.id)).nextAt).toBe(row.nextAt + minutes * minute);
        }

        const before = await db.fetch(msg.author.id);
        for (const input of ["0 2m", "-1 2m", "2 10m junk", "2", "0m"]) {
            await renderCommandContent(runtime, command, "snooze " + input, { msg });
        }
        expect((await db.fetch(msg.author.id)).map(row => row.nextAt)).toEqual(before.map(row => row.nextAt));
    });

    test("consumes a reminder prompt only once and rejects the overlapping action", async () => {
        const reminder = await addReminder("Clean room");

        const prompt = new SnoozePrompt(reminder, msg.author);
        const sent = await prompt.send(new CommandContext({ author: msg.author }), "Reminder");
        const session = prompt.session;

        expect(session.context).toBeInstanceOf(CommandContext);
        expect(session.message).toBe(sent);
        const preset = createDiscordInteraction(prompt.buildCustomId("5m"), {
            user: msg.author,
            message: sent
        });
        const duplicate = createDiscordInteraction(prompt.buildCustomId("15m"), { user: msg.author, message: sent });

        const handler = runtime.client.interactionHandler;
        await expect(Promise.all([handler.execute(preset), handler.execute(duplicate)])).resolves.toEqual([
            true,
            false
        ]);
        expect(preset.calls).toEqual([
            [
                "reply",
                expect.objectContaining({ content: expect.stringContaining("Reminder snoozed until"), ephemeral: true })
            ]
        ]);
        expect(duplicate.calls).toEqual([
            [
                "reply",
                expect.objectContaining({ content: expect.stringContaining("previous command"), ephemeral: true })
            ]
        ]);
        expect(preset.calls[0][1].content).toContain("Clean room");
        expect(session.active).toBe(false);
    });

    test("opens the snooze modal during a text command and rejects its submission", async () => {
        const { commandHandler, interactionHandler, reminderManager } = runtime.client;
        let enter, release;
        const entered = new Promise(resolve => {
            enter = resolve;
        });
        const gate = new Promise(resolve => {
            release = resolve;
        });
        const ping = getCommand(runtime, "ping");
        vi.spyOn(ping, "execute").mockImplementation(async () => {
            enter();
            await gate;
        });

        const reminder = await addReminder("Walk dog");
        const prompt = new SnoozePrompt(reminder, msg.author);
        const sent = await prompt.send(new CommandContext({ author: msg.author }), "Reminder");

        const active = createCommandMessage("%ping", { author: msg.author, id: "ongoing" });
        const running = commandHandler.execute(active);
        await entered;

        try {
            const duplicate = createCommandMessage("%ping", { author: msg.author, id: "duplicate" });
            const reply = vi.spyOn(duplicate, "reply");
            await expect(commandHandler.execute(duplicate)).resolves.toBe(true);
            expect(reply).toHaveBeenCalledWith(
                expect.objectContaining({ content: expect.stringContaining("previous command") })
            );

            const custom = createDiscordInteraction(prompt.buildCustomId("custom"), {
                user: msg.author,
                message: sent
            });
            await expect(interactionHandler.execute(custom)).resolves.toBe(true);
            const [kind, modal] = custom.calls[0];
            expect(kind).toBe("showModal");

            const submit = createDiscordInteraction(modal.toJSON().custom_id, {
                user: msg.author,
                message: sent,
                fields: { getTextInputValue: () => "45m" }
            });

            await expect(interactionHandler.execute(submit)).resolves.toBe(false);
            expect(submit.calls).toEqual([
                [
                    "reply",
                    expect.objectContaining({
                        content: expect.stringContaining("previous command"),
                        ephemeral: true
                    })
                ]
            ]);
            expect(commandHandler.userTracker.hasUser(msg.author.id)).toBe(true);
        } finally {
            release();
            await running;
        }

        expect(commandHandler.userTracker.hasUser(msg.author.id)).toBe(false);
    });

    test("shares one slot between an active snooze, a second prompt, and a text command", async () => {
        const { commandHandler, interactionHandler, reminderManager } = runtime.client;
        const reminder = await addReminder("Walk dog");
        const context = new CommandContext({ author: msg.author });
        const first = new SnoozePrompt(reminder, msg.author);
        const second = new SnoozePrompt(reminder, msg.author);
        const sent = await first.send(context, "Reminder");
        const other = await second.send(context, "Reminder");

        let release;
        const gate = new Promise(resolve => {
            release = resolve;
        });
        const snooze = reminderManager.snooze.bind(reminderManager);
        const mutation = vi.spyOn(reminderManager, "snooze").mockImplementation(async (...args) => {
            await gate;
            return await snooze(...args);
        });

        const preset = createDiscordInteraction(first.buildCustomId("5m"), { user: msg.author, message: sent });
        const running = interactionHandler.execute(preset);

        try {
            await vi.waitFor(() => expect(mutation).toHaveBeenCalledOnce());

            const overlap = createDiscordInteraction(second.buildCustomId("5m"), { user: msg.author, message: other });
            await expect(interactionHandler.execute(overlap)).resolves.toBe(false);
            expect(overlap.calls).toEqual([
                [
                    "reply",
                    expect.objectContaining({ content: expect.stringContaining("previous command"), ephemeral: true })
                ]
            ]);

            const command = createCommandMessage("%ping", { author: msg.author, id: "busy-ping" });
            const reply = vi.spyOn(command, "reply");
            await expect(commandHandler.execute(command)).resolves.toBe(true);
            expect(reply).toHaveBeenCalledWith(
                expect.objectContaining({ content: expect.stringContaining("previous command") })
            );
            expect(mutation).toHaveBeenCalledOnce();
        } finally {
            release();
            await running;
        }

        expect(commandHandler.userTracker.hasUser(msg.author.id)).toBe(false);
        expect(second.session.active).toBe(true);
    });

    test("rejects interactions from non-author callers", async () => {
        const reminder = await addReminder("Clean room");

        const prompt = new SnoozePrompt(reminder, msg.author);
        const sent = await prompt.send(new CommandContext({ author: msg.author }), "Reminder");
        const session = prompt.session;
        const interaction = createDiscordInteraction(`snooze:5m:${session.id}`, {
            user: createDiscordUser({ id: "intruder-user" }),
            message: sent
        });

        const result = await runtime.client.interactionHandler.execute(interaction);
        expect(result).toBe(true);
        expect(interaction.calls).toEqual([
            ["reply", expect.objectContaining({ content: expect.stringContaining("Only the owner"), ephemeral: true })]
        ]);
        expect(session.active).toBe(true);
    });

    test("handles custom modal snooze workflow", async () => {
        const reminder = await addReminder("Walk dog");

        const prompt = new SnoozePrompt(reminder, msg.author);
        const sent = await prompt.send(new CommandContext({ author: msg.author }), "Reminder");
        const session = prompt.session;
        const customButtonInteraction = createDiscordInteraction(`snooze:custom:${session.id}`, {
            user: msg.author,
            message: sent
        });

        const customResult = await runtime.client.interactionHandler.execute(customButtonInteraction);
        expect(customResult).toBe(true);
        const [kind, modal] = customButtonInteraction.calls[0];
        expect(kind).toBe("showModal");

        const modalSubmitInteraction = createDiscordInteraction(modal.toJSON().custom_id, {
            user: msg.author,
            message: sent,
            fields: { getTextInputValue: () => "45m" }
        });

        const modalResult = await runtime.client.interactionHandler.execute(modalSubmitInteraction);
        expect(modalResult).toBe(true);
        expect(modalSubmitInteraction.calls).toEqual([
            [
                "reply",
                expect.objectContaining({ content: expect.stringContaining("Reminder snoozed until"), ephemeral: true })
            ]
        ]);
        expect(modalSubmitInteraction.calls[0][1].content).toContain("Walk dog");
        expect(session.active).toBe(false);
    });
});
