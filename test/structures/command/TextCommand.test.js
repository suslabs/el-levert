import { describe, expect, test, vi } from "vitest";

import TextCommand from "../../../src/structures/command/TextCommand.js";
import TextCommandContext from "../../../src/structures/command/context/TextCommandContext.js";
import BaseCommandType from "../../../src/parsers/command/type/BaseCommandType.js";

class ParentTextCommand extends TextCommand {
    async handler(context) {
        return `parent:${context.argsText}`;
    }
}

class ChildTextCommand extends TextCommand {
    async handler(context) {
        return `sub:${context.argsText}`;
    }
}

describe("TextCommand", () => {
    test("requires subcommands to define a parent", () => {
        expect(() => new ChildTextCommand({ name: "child", parent: "", subcommand: true })).toThrow(
            "Subcommands must have a parent command"
        );
    });

    test("supports help text, subcommands, aliases, and execution routing", async () => {
        const parent = new ParentTextCommand({
            name: "tag",
            description: "Command description",
            usage: "tag <subcommand>",
            prefix: "!"
        });
        const subcommand = new ChildTextCommand({
            name: "add",
            aliases: ["a"],
            parent: "tag",
            subcommand: true
        });

        parent.addSubcommand(subcommand);

        expect(parent.getSubcmd("add")).toBe(subcommand);
        expect(parent.getSubcmd("a")).toBe(subcommand);
        expect(parent.getSubcmdList().split("|")).toEqual(["a", "add"]);
        expect(parent.getHelpText()).toContain("Description:");
        expect(parent.formatArgsHelp("name value").render(true)).toContain("!**tag** `name value`");

        await expect(parent.execute(new TextCommandContext({ argsText: "-help" }))).resolves.toContain("Usage:");
        await expect(parent.execute(new TextCommandContext({ argsText: "add body" }))).resolves.toBe("sub:body");

        parent.removeSubcommand(subcommand);

        expect(parent.getSubcmd("a")).toBeNull();
        await expect(parent.execute(new TextCommandContext({ argsText: "body" }))).resolves.toBe("parent:body");
    });

    test("formats help embed with 2 fields and default messages in discord mode", () => {
        const cmd = new ParentTextCommand({
            name: "sample",
            description: "Sample description",
            usage: "sample <arg>",
            prefix: "!"
        });
        const help = cmd.getHelpText(true);

        expect(help.embeds).toHaveLength(1);
        expect(help.embeds[0].data.fields).toEqual([
            { name: "Description", value: "Sample description" },
            { name: "Usage", value: "sample <arg>" }
        ]);

        const emptyCmd = new ParentTextCommand({ name: "empty" });
        const emptyHelp = emptyCmd.getHelpText(true);

        expect(emptyHelp.embeds).toHaveLength(1);
        expect(emptyHelp.embeds[0].data.fields).toEqual([
            { name: "Description", value: "No description provided." },
            { name: "Usage", value: "No usage provided." }
        ]);
    });

    test("auto-generates subcommand help using summaries, first sentences, and embed limits", () => {
        const parent = new ParentTextCommand({
            name: "tool",
            description: "Tool parent description.",
            usage: "tool <subcommand>",
            prefix: "!"
        });

        parent.addSubcommand(
            new ChildTextCommand({
                name: "zeta",
                parent: "tool",
                subcommand: true,
                args: "<input>",
                summary: "Custom concise summary.",
                description: "Long description that should be overridden by the custom summary."
            })
        );
        parent.addSubcommand(
            new ChildTextCommand({
                name: "alpha",
                parent: "tool",
                subcommand: true,
                args: "<name>",
                description: "Delay an action (e.g. 5m, 10m). Extra details follow in sentence two."
            })
        );

        const plainHelp = parent.getHelpText();
        expect(plainHelp).toContain(
            "Subcommands:\n- alpha <name>: Delay an action (e.g. 5m, 10m).\n- zeta <input>: Custom concise summary."
        );

        const discordHelp = parent.getHelpText(true);
        expect(discordHelp.embeds).toHaveLength(1);
        expect(discordHelp.embeds[0].data.fields[2]).toEqual({
            name: "Subcommands",
            value: "- **alpha** `<name>`: Delay an action (e.g. 5m, 10m).\n- **zeta** `<input>`: Custom concise summary."
        });

        const hugeParent = new ParentTextCommand({
            name: "huge",
            description: "Huge command",
            usage: "huge <subcommand>"
        });

        for (let i = 0; i < 45; i++) {
            hugeParent.addSubcommand(
                new ChildTextCommand({
                    name: `sub_${String(i).padStart(2, "0")}`,
                    parent: "huge",
                    subcommand: true,
                    args: "<arg>",
                    summary: "A".repeat(90)
                })
            );
        }

        const hugeHelp = hugeParent.getHelpText(true);
        expect(hugeHelp.embeds.length).toBeGreaterThan(1);
        for (const embed of hugeHelp.embeds) {
            expect(embed.data.description.length).toBeLessThanOrEqual(4096);
        }
    });

    test("execute() runs eager sync parse before handler, keeps async args lazy, and skips parent parse for subcommands and help", async () => {
        class AsyncTargetType extends BaseCommandType {
            static isAsync = true;

            async coerce(input) {
                return this._createSuccess(`resolved:${input}`);
            }
        }

        const coerceType = new AsyncTargetType();
        const coerceSpy = vi.spyOn(coerceType, "coerce");

        class MixedTextCommand extends TextCommand {
            async handler(context) {
                expect(context._parsedSession).not.toBeNull();

                const mode = context.arg("mode");
                expect(mode).not.toBeInstanceOf(Promise);

                if (mode === "skip") {
                    return "skipped";
                }

                const target = await context.arg("target");
                return `${mode}:${target}`;
            }
        }

        const parent = new MixedTextCommand({
            name: "mixedparent",
            description: "Parent with mixed sync and async args.",
            arguments: [
                { name: "mode", kind: "positional", index: 0 },
                { name: "target", kind: "positional", index: 1 }
            ]
        });
        parent.parser.arguments[1].type = coerceType;
        const parentParseSpy = vi.spyOn(parent.parser, "parse");

        const sub = new ChildTextCommand({
            name: "sub",
            parent: "mixedparent",
            subcommand: true
        });
        parent.addSubcommand(sub);

        await expect(parent.execute(new TextCommandContext({ argsText: "sub tail" }))).resolves.toBe("sub:tail");
        expect(parentParseSpy).not.toHaveBeenCalled();

        await expect(parent.execute(new TextCommandContext({ argsText: "-help" }))).resolves.toContain(
            "Parent with mixed sync and async args."
        );
        expect(parentParseSpy).not.toHaveBeenCalled();

        await expect(parent.execute(new TextCommandContext({ argsText: "skip alice" }))).resolves.toBe("skipped");
        expect(parentParseSpy).toHaveBeenCalledTimes(1);
        expect(coerceSpy).not.toHaveBeenCalled();

        await expect(parent.execute(new TextCommandContext({ argsText: "run alice" }))).resolves.toBe(
            "run:resolved:alice"
        );
        expect(coerceSpy).toHaveBeenCalledTimes(1);
    });
});
