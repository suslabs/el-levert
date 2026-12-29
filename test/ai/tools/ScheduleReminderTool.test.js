import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { createDiscordInteraction, createDiscordMessage, createDiscordUser } from "../../helpers/discordStubs.js";
import { cleanupRuntime, createCommandRuntime, getButton } from "../../helpers/commandHarness.js";

let runtime;
let AITool, ScheduleReminderTool, AISession, AIConversation, AIReplyView, CommandContext, AIError;

function createSessionStub() {
    const reminders = [];

    return {
        reminders,
        toolTimeout: () => -1,
        proposeReminder(proposal) {
            if (reminders.length >= AISession.maxReminders) {
                throw new AIError(`Maximum of ${AISession.maxReminders} reminder proposals per answer reached.`);
            }

            reminders.push({ ...proposal, created: false });
        }
    };
}

function makeResult(reminders = [], followUps = []) {
    return {
        answer: "I offered a reminder button below.",
        followUps,
        sources: [],
        files: [],
        images: [],
        models: ["test-model"],
        tokens: 10,
        reasoning: 0,
        elapsed: 500,
        trace: [],
        reminders
    };
}

beforeEach(async () => {
    runtime = await createCommandRuntime({
        loadHandlers: true,
        loadVMs: false,
        config: { enableAI: true },
        auth: { geminiKey: "test-key" }
    });
    ({ default: AITool } = await import("../../../src/ai/tools/AITool.js"));
    ({ default: ScheduleReminderTool } = await import("../../../src/ai/tools/misc/ScheduleReminderTool.js"));
    ({ default: AISession } = await import("../../../src/ai/AISession.js"));
    ({ default: AIConversation } = await import("../../../src/structures/ai/AIConversation.js"));
    ({ default: AIReplyView } = await import("../../../src/structures/views/AIReplyView.js"));
    ({ default: CommandContext } = await import("../../../src/structures/command/context/CommandContext.js"));
    ({ default: AIError } = await import("../../../src/errors/AIError.js"));
}, 30000);

afterEach(async () => {
    await cleanupRuntime(runtime);
});

describe("ScheduleReminderTool and owner-only Set reminder control", () => {
    test("treats ReminderError as an expected tool error and checks availability", () => {
        expect(AITool.expectedErrors.has("ReminderError")).toBe(true);

        const tool = new ScheduleReminderTool();
        const prevConfig = runtime.client.config.enableReminders;
        const prevEnabled = runtime.client.reminderManager.enabled;

        try {
            runtime.client.config.enableReminders = true;
            runtime.client.reminderManager.enabled = true;
            expect(tool.isAvailable(createSessionStub())).toBe(true);

            runtime.client.config.enableReminders = false;
            expect(tool.isAvailable(createSessionStub())).toBe(false);

            runtime.client.config.enableReminders = true;
            runtime.client.reminderManager.enabled = false;
            expect(tool.isAvailable(createSessionStub())).toBe(false);
        } finally {
            runtime.client.config.enableReminders = prevConfig;
            runtime.client.reminderManager.enabled = prevEnabled;
        }
    });

    test("proposes valid reminders without writing to DB, rejects invalid inputs silently, and caps proposals", async () => {
        const tool = new ScheduleReminderTool(),
            session = createSessionStub(),
            manager = runtime.client.reminderManager;

        const addSpy = vi.spyOn(manager, "add"),
            errSpy = vi.spyOn(runtime.client.logger, "error");

        const invalidSchedule = await tool.execute({ when: "nonsense" }, session);
        expect(invalidSchedule.error).toContain("Invalid date");

        const pastDate = await tool.execute({ when: "2020-01-01" }, session);
        expect(pastDate.error).toContain("Invalid start time");

        const shortInterval = await tool.execute({ when: "in 10m", every: "10s" }, session);
        expect(shortInterval.error).toContain("at least");

        const multiline = await tool.execute({ when: "in 10m", message: "line 1\nline 2" }, session);
        expect(multiline.error).toContain("single line");

        expect(errSpy).not.toHaveBeenCalled();
        expect(session.reminders).toEqual([]);

        const first = await tool.execute({ when: "in 10m", message: "Check oven" }, session);
        expect(first.status).toBe("proposed");
        expect(first.message).toBe("Check oven");
        expect(first.note).toContain("Not saved yet");

        await tool.execute({ when: "in 20m", message: "Second" }, session);
        await tool.execute({ when: "in 30m", message: "Third" }, session);

        const fourth = await tool.execute({ when: "in 40m", message: "Fourth" }, session);
        expect(fourth.error).toContain("Maximum of 3");

        expect(session.reminders).toHaveLength(3);
        expect(addSpy).not.toHaveBeenCalled();
        expect((await manager.list({ user: "owner-1" })).totalCount).toBe(0);
    });

    test("renders owner-only Set reminder button, enforces ownership under followUpsAnyone, and persists state", async () => {
        const tool = new ScheduleReminderTool(),
            sessionStub = createSessionStub(),
            owner = createDiscordUser({ id: "owner-1" }),
            visitor = createDiscordUser({ id: "visitor-2" }),
            handler = runtime.client.interactionHandler,
            manager = runtime.client.reminderManager;

        await tool.execute({ when: "in 15m", message: "Pull bread" }, sessionStub);

        const prevAnyone = runtime.client.config.ai.followUpsAnyone;
        runtime.client.config.ai.followUpsAnyone = true;

        try {
            const view = new AIReplyView(runtime.client.replyDelivery.renderer, { createReply: null });
            const ctx = new CommandContext({
                message: createDiscordMessage("%ask remind me", { author: owner }),
                handler: runtime.client.commandHandler
            });
            const result = makeResult(sessionStub.reminders);

            const sent = await view.publish(ctx, () => view.renderResult(result));
            view.controls.recordCompletion("remind me", null, result, new AIConversation(), sent);
            expect(view.session.interactionMode).toBe("anyone");

            const reminderBtnId = getButton(sent, "reminder");
            expect(reminderBtnId).toBeTruthy();

            const makeClick = (id, user) => {
                const interaction = createDiscordInteraction(reminderBtnId, { user, message: sent });
                interaction.id = id;
                return interaction;
            };

            const foreignInteraction = makeClick("int-foreign", visitor);
            await handler.execute(foreignInteraction);
            expect(foreignInteraction.calls[0][1].content).toContain("Only the owner");
            expect((await manager.list({ user: owner.id })).totalCount).toBe(0);
            expect((await manager.list({ user: visitor.id })).totalCount).toBe(0);

            const ownerInteraction = makeClick("int-owner", owner);
            await handler.execute(ownerInteraction);
            expect((await manager.list({ user: owner.id })).totalCount).toBe(1);
            expect(sessionStub.reminders[0].created).toBe(true);

            const followUpReply = ownerInteraction.calls.find(([kind]) => kind === "followUp")?.[1];
            expect(followUpReply.content).toContain("Pull bread");
            expect(followUpReply.ephemeral).toBe(true);

            const editPayload = ownerInteraction.calls.find(([kind]) => kind === "update")?.[1];
            const disabledBtn = editPayload.components[0].toJSON().components[0];
            expect(disabledBtn.label).toBe("Reminder set");
            expect(disabledBtn.disabled).toBe(true);

            const repeatInteraction = makeClick("int-repeat", owner);
            await handler.execute(repeatInteraction);
            expect(repeatInteraction.calls[0][1].content).toContain("already been set");
            expect((await manager.list({ user: owner.id })).totalCount).toBe(1);
        } finally {
            runtime.client.config.ai.followUpsAnyone = prevAnyone;
        }
    });
});
