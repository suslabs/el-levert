import { describe, expect, test, vi } from "vitest";

import BaseCommandContext from "../../../../src/structures/command/context/BaseCommandContext.js";
import CommandContext from "../../../../src/structures/command/context/CommandContext.js";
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
});
