import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";

import {
    cleanupRuntime,
    createCommandRuntime,
    executeCommand,
    renderCommandContent,
    renderCommandReply,
    getCommand
} from "../../helpers/commandHarness.js";

let runtime;

beforeAll(async () => {
    runtime = await createCommandRuntime({
        loadVMs: false
    });
}, 30000);

afterAll(async () => {
    await cleanupRuntime(runtime);
}, 30000);

describe("overclock command", () => {
    test("resolves under overclock, oc, and oceu aliases", () => {
        expect(getCommand(runtime, "overclock")).toBeDefined();
        expect(getCommand(runtime, "oc")).toBeDefined();
        expect(getCommand(runtime, "oceu")).toBeDefined();
    });

    test("shows invalid arguments error when no arguments are provided", async () => {
        const command = getCommand(runtime, "overclock"),
            out = await renderCommandContent(runtime, command, "");

        expect(out).toContain("Invalid arguments specified");
        expect(out).toContain("[mode] <EU> <duration>");
        expect(out).toContain("ebf <EU> <duration>");
    });

    test("shows built-in help text with options when --help is passed", async () => {
        const command = getCommand(runtime, "overclock"),
            out = await renderCommandReply(runtime, command, "--help");

        expect(out.embeds).toHaveLength(1);
        const description = out.embeds[0].description;
        expect(description).toContain("Description:");
        expect(description).toContain("Usage:");
        expect(description).toContain("macerator");
        expect(description).toContain("--tape");
        expect(description).toContain("--subtick");
        expect(description).toContain("--rates");
    });

    test("calculates standard recipe and formats embed table", async () => {
        const command = getCommand(runtime, "overclock"),
            out = await renderCommandReply(runtime, command, "32 20s");

        expect(out.content).toContain("Input");
        expect(out.embeds).toHaveLength(1);
        expect(out.embeds[0].description).toContain("EU/t");
        expect(out.embeds[0].description).toContain("Time");
        expect(out.embeds[0].description).toContain("Voltage");
    });

    test("renders chance, parallel, and custom amperage", async () => {
        const command = getCommand(runtime, "overclock"),
            out = await renderCommandReply(runtime, command, "32 20s 10 5 4 2");

        expect(out.embeds[0].description).toContain("Chance");
        expect(out.embeds[0].description).toContain("Parallel");
        expect(out.embeds[0].footer.text).toContain("running 2A of the specified tier");
    });

    test("calculates EBF mode recipe with heat arguments", async () => {
        const command = getCommand(runtime, "overclock"),
            out = await renderCommandReply(runtime, command, "ebf 1920 60.3s 3600 5200 4 2");

        expect(out.content).toContain("Input");
        expect(out.embeds[0].description).toContain("EU/t");
        expect(out.embeds[0].description).not.toContain("Chance");
    });

    test("calculates LCR mode with perfect overclock", async () => {
        const command = getCommand(runtime, "overclock"),
            out = await renderCommandReply(runtime, command, "lcr 120 20s");

        expect(out.content).toContain("Input");
        expect(out.embeds[0].description).toContain("EU/t");
    });

    test("calculates CE and macerator modes with GTCE footer", async () => {
        const command = getCommand(runtime, "overclock");

        const ceOut = await renderCommandReply(runtime, command, "ce 120 20s");
        expect(ceOut.embeds[0].footer.text).toContain("Applicable for GTCE");

        const macOut = await renderCommandReply(runtime, command, "macerator 120 20s 10 5");
        expect(macOut.embeds[0].footer.text).toContain("Applicable for GTCE");
        expect(macOut.embeds[0].description).toContain("Chance");
    });

    test("supports modifiers: --tape, --subtick, --extra, --rf, --tick, --text", async () => {
        const command = getCommand(runtime, "overclock");

        const rendered = await renderCommandReply(runtime, command, "32 20s --tape --subtick --text");
        expect(rendered.content).toContain("```lua");

        const tickOut = await renderCommandReply(runtime, command, "32 20s --tick --rf");
        expect(tickOut.embeds[0].description).toContain("t");
    });

    test("supports rates and item multipliers", async () => {
        const command = getCommand(runtime, "overclock"),
            out = await renderCommandReply(runtime, command, "32 20s --rates --input 2 --output 4 --count 2");

        expect(out.embeds[0].description).toContain("Input");
        expect(out.embeds[0].description).toContain("Output");
    });

    test("supports automatic JSON and bulk recipes", async () => {
        const command = getCommand(runtime, "overclock");
        const auto = await executeCommand(command, "32 20s --auto");

        expect(JSON.parse(auto)).toEqual(expect.any(Array));

        const renderer = runtime.client.replyDelivery.renderer;
        const render = vi.spyOn(renderer, "render");

        try {
            const result = await executeCommand(command, "--bulk\n32 20s\n120 20s");
            expect(render).not.toHaveBeenCalled();

            const bulk = renderer.render(result).content;
            expect(bulk).toContain("Recipe 1:");
            expect(bulk).toContain("Recipe 2:");
            expect(bulk).toContain("```lua");
        } finally {
            render.mockRestore();
        }
    });

    test("supports voltage targeting via option and flags", async () => {
        const command = getCommand(runtime, "overclock");

        const optOut = await renderCommandReply(runtime, command, "32 20s --voltage HV");
        expect(optOut.embeds[0].description).toContain("HV");

        const colonOut = await renderCommandReply(runtime, command, "32 20s --voltage:HV");
        expect(colonOut.embeds[0].description).toContain("HV");

        const flagOut = await renderCommandReply(runtime, command, "32 20s --hv");
        expect(flagOut.embeds[0].description).toContain("HV");
    });

    test("does not consume following numeric arguments into flags", async () => {
        const command = getCommand(runtime, "overclock");

        const lvOut = await renderCommandReply(runtime, command, "--lv 1 20s");
        expect(lvOut.embeds[0].description).toContain("1 EU/t");
        expect(lvOut.embeds[0].description).toContain("LV");

        const ratesOut = await renderCommandReply(runtime, command, "--rates 1 20s");
        expect(ratesOut.embeds[0].description).toContain("1 EU/t");
    });

    test("formats errors explicitly using ParserError and OCError context", async () => {
        const command = getCommand(runtime, "overclock");

        await expect(renderCommandContent(runtime, command, "32")).resolves.toContain(
            "Missing required argument: **duration**"
        );
        await expect(renderCommandContent(runtime, command, "32 nope")).resolves.toContain(
            "Invalid **duration**: `nope`"
        );
        await expect(renderCommandContent(runtime, command, "ebf 1920 60.3s")).resolves.toContain(
            "Missing required argument: **recipe heat**"
        );
        await expect(renderCommandContent(runtime, command, "32 20s --voltage bogus")).resolves.toContain(
            "Invalid voltage specified"
        );
        await expect(renderCommandContent(runtime, command, "ce 32 20s --extra")).resolves.toContain(
            "Nomifactory CE does not have UEV+ voltage"
        );
        await expect(renderCommandContent(runtime, command, "3000000000 20s")).resolves.toContain(
            "Could not calculate"
        );
        await expect(renderCommandContent(runtime, command, "badmode 120 20s")).resolves.toContain(
            "Invalid recipe mode: `badmode`"
        );
    });
});
