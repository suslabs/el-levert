import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import {
    cleanupRuntime,
    createCommandMessage,
    createCommandRuntime,
    getCommand,
    executeCommand
} from "../../helpers/commandHarness.js";

let runtime;

beforeEach(async () => {
    runtime = await createCommandRuntime({
        loadVMs: false,
        loadHandlers: true
    });
});

afterEach(async () => {
    vi.restoreAllMocks();
    await cleanupRuntime(runtime);
});

describe("ping command", () => {
    test("replies with pinging text, then edits in measured latencies", async () => {
        const command = getCommand(runtime, "ping");
        const msg = createCommandMessage("%ping", {
            createdTimestamp: 1000
        });

        const sentMessage = {
            id: "reply-1",
            createdTimestamp: 1123
        };
        const handler = runtime.client.commandHandler,
            contextReply = vi.spyOn(handler, "contextReply").mockResolvedValue(sentMessage),
            editFromContext = vi.spyOn(handler, "editFromContext").mockImplementation(async (_context, data) => data);

        vi.spyOn(performance, "now").mockReturnValueOnce(2000).mockReturnValueOnce(2012);

        await expect(executeCommand(command, "", { msg, handler })).resolves.toBeUndefined();

        expect(contextReply).toHaveBeenCalledWith(
            expect.objectContaining({
                msg
            }),
            expect.anything(),
            {}
        );
        expect(editFromContext).toHaveBeenCalledWith(
            expect.objectContaining({
                msg
            }),
            expect.anything(),
            {}
        );

        const renderer = runtime.client.replyDelivery.renderer;
        const [, sending] = contextReply.mock.calls[0];
        const [, sent] = editFromContext.mock.calls[0];
        expect(renderer.render(sending).content).toBe(":information_source: Pinging...");
        expect(renderer.render(sent).content).toBe(
            ":white_check_mark: Pong!\n**Total latency:** `123ms`\n**Server latency:** `12ms`"
        );
    });
});
