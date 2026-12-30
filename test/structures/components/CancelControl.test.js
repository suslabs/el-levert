import { ButtonStyle } from "discord.js";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import {
    cleanupRuntime,
    createCommandRuntime,
    createDiscordCommandContext,
    getCommand
} from "../../helpers/commandHarness.js";
import { createDiscordInteraction, createDiscordUser } from "../../helpers/discordStubs.js";

let runtime, ctx, handler;
let CancelControl, CommandOperation, ComponentSession, InteractiveView, InteractionModes, HandlerError;

function createActionView(action) {
    class ActionView extends InteractiveView {
        static customIdPrefix = CancelControl.customIdPrefix;

        handleInteraction(actionCtx) {
            return action(actionCtx);
        }
    }

    return new ActionView();
}

beforeEach(async () => {
    runtime = await createCommandRuntime({ loadHandlers: true });
    CancelControl = (await import("../../../src/structures/components/CancelControl.js")).default;
    CommandOperation = (await import("../../../src/structures/command/CommandOperation.js")).default;
    ComponentSession = (await import("../../../src/structures/interaction/ComponentSession.js")).default;
    InteractiveView = (await import("../../../src/structures/views/InteractiveView.js")).default;
    InteractionModes = (await import("../../../src/structures/interaction/InteractionModes.js")).default;
    HandlerError = (await import("../../../src/errors/HandlerError.js")).default;
    handler = runtime.client.interactionHandler;

    const command = getCommand(runtime, "ping");
    ctx = createDiscordCommandContext(command, "", { handler: runtime.client.commandHandler });
});

afterEach(async () => {
    vi.restoreAllMocks();
    await cleanupRuntime(runtime);
    runtime = null;
});

describe("CancelControl", () => {
    test("requires a cancel handler function", () => {
        expect(() => new CancelControl()).toThrow(HandlerError);
        expect(() => new CancelControl("nope")).toThrow(HandlerError);
    });

    test("renders a danger cancel button only while the bound operation can cancel", () => {
        const control = new CancelControl(() => true, { label: "Stop", style: ButtonStyle.Secondary });
        const operation = new CommandOperation(ctx.author.id);
        const view = createActionView(vi.fn());
        const session = new ComponentSession(ctx, { view, operation });
        const idleSession = new ComponentSession(ctx, { view });

        expect(control.renderRows(null)).toEqual([]);
        expect(control.renderRows(idleSession)).toEqual([]);
        expect(control.renderRows(session)).toEqual([]);

        operation.run(() => {
            const [row] = control.renderRows(session),
                [button] = row.render().components[0].toJSON().components;

            expect(button).toMatchObject({
                label: "Stop",
                style: ButtonStyle.Secondary,
                custom_id: `cancel:stop:${session.id}?scope=${operation.id}`
            });

            operation.closeCancellation();
            expect(control.renderRows(session)).toEqual([]);
        });
    });

    test("ignores mismatched interactions and executes valid clicks inside runInteractionCancellation", async () => {
        const onCancel = vi.fn(() => true),
            control = new CancelControl(onCancel);

        const view = createActionView(actionCtx => control.handleInteraction(actionCtx)),
            operation = new CommandOperation(ctx.author.id),
            session = new ComponentSession(ctx, {
                view,
                operation,
                interactionMode: InteractionModes.authorOnly
            });
        handler.registerSession(session);

        await operation.run(async () => {
            const [row] = control.renderRows(session),
                customId = row.render().components[0].toJSON().components[0].custom_id;

            const modalSubmit = createDiscordInteraction(customId, {
                user: ctx.author,
                fields: { getTextInputValue: () => "" }
            });
            await expect(handler.execute(modalSubmit)).resolves.toBe(false);
            expect(onCancel).not.toHaveBeenCalled();

            const other = createDiscordInteraction(customId, { user: createDiscordUser({ id: "other-user" }) });
            await expect(handler.execute(other)).resolves.toBe(true);
            expect(onCancel).not.toHaveBeenCalled();

            const valid = createDiscordInteraction(customId, { user: ctx.author });
            await expect(handler.execute(valid)).resolves.toBe(true);

            expect(onCancel).toHaveBeenCalledOnce();
            expect(operation.signal.aborted).toBe(true);
            expect(valid.calls).toEqual([["deferUpdate"]]);
        });
    });
});
