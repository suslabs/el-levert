import { afterEach, beforeEach, describe, expect, test } from "vitest";

import Util from "../../../src/util/Util.js";

import { createDiscordInteraction, createDiscordUser } from "../../helpers/discordStubs.js";

import {
    cleanupRuntime,
    createCommandMessage,
    createCommandRuntime,
    getCommand,
    executeCommand
} from "../../helpers/commandHarness.js";

const minute = Util.durationMillis.minute;

let runtime;
let msg;
let CommandContext, SnoozePrompt;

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

        await expect(executeCommand(command, "snooze", { msg })).resolves.toContain("[index] <duration>");
        await expect(executeCommand(command, "snooze nonsense", { msg })).resolves.toContain("Invalid duration");

        await expect(executeCommand(command, "snooze 10m", { msg })).resolves.toContain(
            "You don't have any reminders to snooze."
        );

        await runtime.client.reminderManager.add(msg.author.id, Date.now() + minute, "Pay bill", false);

        const out = await executeCommand(command, "snooze 15m", { msg });
        expect(out).toContain("Reminder snoozed until");
        expect(out).not.toContain("Pay bill");

        const outWithIdx = await executeCommand(command, "snooze 1 30m", { msg });
        expect(outWithIdx).toContain("Reminder snoozed until");
        expect(outWithIdx).not.toContain("Pay bill");

        await expect(executeCommand(command, "snooze 5 10m", { msg })).resolves.toContain("doesn't exist");
    });

    test("binds a clonable context and consumes a reminder prompt only once", async () => {
        const reminder = await runtime.client.reminderManager.add(
            msg.author.id,
            Date.now() + minute,
            "Clean room",
            false
        );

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
            ["deferReply", { ephemeral: true }],
            ["editReply", expect.objectContaining({ content: expect.stringContaining("expired") })]
        ]);
        expect(preset.calls[0][1].content).not.toContain("Clean room");
        expect(session.active).toBe(false);
    });

    test("rejects interactions from non-author callers", async () => {
        const reminder = await runtime.client.reminderManager.add(
            msg.author.id,
            Date.now() + minute,
            "Clean room",
            false
        );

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
        const reminder = await runtime.client.reminderManager.add(
            msg.author.id,
            Date.now() + minute,
            "Walk dog",
            false
        );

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
        expect(modalSubmitInteraction.calls[0][1].content).not.toContain("Walk dog");
        expect(session.active).toBe(false);
    });
});
