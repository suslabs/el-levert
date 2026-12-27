import { describe, expect, test, vi } from "vitest";

import CommandOperation from "../../../../src/structures/command/CommandOperation.js";
import BaseCommandContext from "../../../../src/structures/command/context/BaseCommandContext.js";
import CommandContext from "../../../../src/structures/command/context/CommandContext.js";
import ReplyView from "../../../../src/structures/views/ReplyView.js";
import InteractionContext from "../../../../src/structures/interaction/InteractionContext.js";

describe("BaseCommandContext vs CommandContext separation", () => {
    test("BaseCommandContext does not define Discord-specific fields", () => {
        const baseCtx = new BaseCommandContext({});

        expect(baseCtx.raw).toBe("");
        expect(baseCtx.rawContent).toBeUndefined();
        expect(baseCtx.replyMsg).toBeUndefined();
        expect(baseCtx.isEdit).toBeUndefined();
        expect(baseCtx.processingReplySent).toBeUndefined();
    });

    test("CommandContext initializes Discord-specific fields with defaults", () => {
        const cmdCtx = new CommandContext({});

        expect(cmdCtx.raw).toBe("");
        expect(cmdCtx.rawContent).toBeUndefined();
        expect(cmdCtx.replyMsg).toBeNull();
        expect(cmdCtx.isEdit).toBe(false);
        expect(cmdCtx.processingReplySent).toBe(false);
        expect(cmdCtx.previousContext).toBeNull();
    });

    test("getReply distinguishes a missing handler method from an empty method result", () => {
        const message = { id: "m1" };
        const handler = {
            getReply(msg) {
                expect(this).toBe(handler);
                expect(msg).toBe(message);
                return this.reply;
            }
        };
        const ctx = new CommandContext({ handler, message });

        expect(new CommandContext({}).getReply()).toBeNull();
        expect(new CommandContext({ handler: {} }).getReply()).toBeNull();
        expect(ctx.getReply()).toBeUndefined();
        handler.reply = { id: "r1" };
        expect(ctx.getReply()).toBe(handler.reply);
    });

    test("CommandContext sets Discord-specific fields when provided", () => {
        const mockMsg = { id: "msg-123", content: "referenced" };

        const cmdCtx = new CommandContext({
            replyMsg: mockMsg,
            isEdit: true,
            processingReplySent: true
        });

        expect(cmdCtx.replyMsg).toBe(mockMsg);
        expect(cmdCtx.isEdit).toBe(true);
        expect(cmdCtx.processingReplySent).toBe(true);
    });

    test("CommandContext preserves Discord-specific fields across clone", () => {
        const mockMsg1 = { id: "msg-1" },
            mockMsg2 = { id: "msg-2" };

        const previousContext = new CommandContext({
            argsText: "earlier question"
        });

        const cmdCtx = new CommandContext({
            replyMsg: mockMsg1,
            isEdit: true,
            processingReplySent: true,
            previousContext
        });

        const cloned = cmdCtx.clone();
        expect(cloned.replyMsg).toBe(mockMsg1);
        expect(cloned.isEdit).toBe(true);
        expect(cloned.processingReplySent).toBe(true);
        expect(cloned.previousContext).toBe(previousContext);

        const overridden = cmdCtx.clone({
            replyMsg: mockMsg2,
            isEdit: false,
            processingReplySent: false,
            previousContext: null
        });
        expect(overridden.replyMsg).toBe(mockMsg2);
        expect(overridden.isEdit).toBe(false);
        expect(overridden.processingReplySent).toBe(false);
        expect(overridden.previousContext).toBeNull();
    });

    test("BaseCommandContext clone works without child clone hook", () => {
        const baseCtx = new BaseCommandContext({
            raw: "test raw",
            argsText: "test args"
        });

        const cloned = baseCtx.clone();
        expect(cloned.raw).toBe("test raw");
        expect(cloned.argsText).toBe("test args");
        expect(cloned.replyMsg).toBeUndefined();
        expect(cloned.isEdit).toBeUndefined();
        expect(cloned.processingReplySent).toBeUndefined();
    });

    test("keeps the invocation message and author when attaching a live interaction", () => {
        const mockMsg = { id: "msg-123", author: { id: "u-1" }, channel: { id: "c-1" } };
        const interaction = { id: "int-123", user: { id: "u-2" } };
        const interactionContext = new InteractionContext({ interaction });

        const ctxWithMsg = new CommandContext({ message: mockMsg });
        expect(ctxWithMsg.message).toBe(mockMsg);
        expect(ctxWithMsg.msg).toBe(mockMsg);
        expect(ctxWithMsg.author).toBe(mockMsg.author);
        expect(ctxWithMsg.channel).toBe(mockMsg.channel);
        expect(ctxWithMsg.interaction).toBeNull();
        expect(ctxWithMsg.isInteraction).toBe(false);

        const cloned = ctxWithMsg.clone({ interactionContext });
        expect(cloned.isInteraction).toBe(true);
        expect(cloned.interaction).toBe(interaction);
        expect(cloned.author).toBe(mockMsg.author);
        expect(cloned.interactionContext.user).toBe(interaction.user);
    });

    test("shares the operation across same-run clones and isolates a new interaction", () => {
        const ctx = new CommandContext({});
        const subcommand = ctx.withArgs("second");
        const textRun = new CommandOperation("author");
        const clickRun = new CommandOperation("visitor");

        ctx.runOperation(textRun, () => {
            const interactionContext = new InteractionContext({ interaction: { user: { id: "visitor" } } });
            const click = subcommand.clone({ interactionContext });

            expect(subcommand.operation).toBe(textRun);
            expect(Object.keys(click.data)).not.toContain("_operationStack");
            expect(click.operation).toBeNull();

            click.runOperation(clickRun, () => {
                expect(click.withArgs("clicked").operation).toBe(clickRun);
                expect(subcommand.operation).toBe(textRun);
            });

            expect(click.operation).toBeNull();
        });

        expect(ctx.operation).toBeNull();
        expect(subcommand.operation).toBeNull();
    });

    test("restores the enclosing operation after nested work fails", async () => {
        const ctx = new CommandContext({});
        const child = ctx.withArgs("nested");
        const outer = new CommandOperation("author");
        const inner = new CommandOperation("author");
        const err = new Error("nested work failed");

        await ctx.runOperation(outer, async () => {
            const pending = child.runOperation(inner, () => Promise.reject(err));
            expect(ctx.operation).toBe(inner);
            await expect(pending).rejects.toBe(err);
            expect(child.operation).toBe(outer);
        });

        expect(child.operation).toBeNull();
    });

    test("restores only scopes that are still live when work settles out of order", async () => {
        const ctx = new CommandContext({});
        const child = ctx.withArgs("nested");
        const outer = new CommandOperation("author");
        const inner = new CommandOperation("author");
        let finishOuter, finishInner;

        const outerWork = new Promise(resolve => {
            finishOuter = resolve;
        });
        const innerWork = new Promise(resolve => {
            finishInner = resolve;
        });
        const outerRun = ctx.runOperation(outer, () => outerWork);
        const innerRun = child.runOperation(inner, () => innerWork);

        finishOuter();
        await outerRun;
        expect(ctx.operation).toBe(inner);

        finishInner();
        await innerRun;
        expect(child.operation).toBeNull();
    });

    test("defaults reply visibility without modifying caller options", async () => {
        const message = { id: "msg-123" };
        const handler = { contextReply: vi.fn() };
        const ctx = new CommandContext({ message, handler, ephemeral: true });

        const options = Object.freeze({ fetchMessage: true });
        await ctx.reply("private", options);
        await ctx.reply("public", { ephemeral: false });

        expect(handler.contextReply).toHaveBeenNthCalledWith(1, ctx, "private", {
            fetchMessage: true,
            ephemeral: true
        });
        expect(handler.contextReply).toHaveBeenNthCalledWith(2, ctx, "public", { ephemeral: false });
    });

    test("preserves replyMsg in constructor and clone without mutating message", () => {
        const mockMsg = { id: "msg-123" },
            replyMsg = { id: "reply-123" };

        const ctx = new CommandContext({
            message: mockMsg,
            replyMsg
        });

        expect(ctx.replyMsg).toBe(replyMsg);
        expect(mockMsg.replyMsg).toBeUndefined();

        const newReply = { id: "reply-456" };
        const cloned = ctx.clone({ replyMsg: newReply });

        expect(cloned.replyMsg).toBe(newReply);
        expect(cloned.msg.replyMsg).toBeUndefined();
    });

    test("manages processing reply lifecycle and abort controller", async () => {
        const replyMock = vi.fn(async () => ({ id: "proc-reply" }));

        const mockHandler = { reply: replyMock };

        const mockMsg = { id: "msg-1" };

        const ctx = new CommandContext({
            handler: mockHandler,
            message: mockMsg
        });

        expect(ctx.processingSignal).toBeInstanceOf(AbortSignal);
        expect(ctx.processingAborted).toBe(false);
        expect(ctx.processingReplySent).toBe(false);

        const replyRes = await ctx.sendProcessingReply("Processing...");

        expect(replyRes).toEqual({ id: "proc-reply" });
        expect(ctx.processingReplySent).toBe(true);
        expect(replyMock).toHaveBeenCalledWith(
            mockMsg,
            "Processing...",
            expect.objectContaining({
                signal: ctx.processingSignal,
                deleteOnAbort: true
            })
        );

        expect(await ctx.sendProcessingReply("Duplicate")).toBeNull();

        ctx.abortProcessing();
        expect(ctx.processingAborted).toBe(true);
        expect(ctx.processingSignal.aborted).toBe(true);

        const freshCtx = new CommandContext({
            handler: mockHandler,
            message: mockMsg
        });

        freshCtx.abortProcessing();
        expect(await freshCtx.sendProcessingReply("Aborted")).toBeNull();
    });

    test("routes sendTimeoutReply through reply or cleared edit based on replied state", async () => {
        const message = { id: "msg-1" };
        const handler = {
            contextReply: vi.fn(async () => "replied"),
            editFromContext: vi.fn(async () => "edited")
        };

        const ctx = new CommandContext({ message, handler });
        await expect(ctx.sendTimeoutReply("Timed out")).resolves.toBe("replied");
        expect(handler.contextReply).toHaveBeenCalledWith(ctx, "Timed out", {});
        expect(handler.editFromContext).not.toHaveBeenCalled();

        await expect(ctx.sendTimeoutReply("Timed out again")).resolves.toBe("edited");
        const [editCtx, editView, editOptions] = handler.editFromContext.mock.calls[0];
        expect(editCtx).toBe(ctx);
        expect(editView).toBeInstanceOf(ReplyView);
        expect(editView.parts[0].render()).toEqual({ content: "", embeds: [], attachments: [], components: [] });
        expect(editView.parts[1].render()).toEqual({ content: "Timed out again" });
        expect(editOptions).toEqual({});
    });

    test("disableTimeout disables the active operation and timeout hook", () => {
        const ctx = new CommandContext({}),
            operation = new CommandOperation("author"),
            clearHook = vi.fn();

        ctx.setDisableTimeoutHook(clearHook);
        ctx.runOperation(operation, () => {
            expect(ctx.disableTimeout()).toBe(ctx);
            expect(operation.timeoutDisabled).toBe(true);
            expect(ctx.timeoutDisabled).toBe(true);
            expect(clearHook).toHaveBeenCalledOnce();
        });

        const standalone = new CommandContext({}),
            standaloneHook = vi.fn();

        standalone.setDisableTimeoutHook(standaloneHook);
        expect(standalone.disableTimeout()).toBe(standalone);
        expect(standalone.timeoutDisabled).toBe(true);
        expect(standaloneHook).toHaveBeenCalledOnce();
    });
});
