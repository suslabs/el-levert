import path from "node:path";

import { expect, test } from "vitest";

import TagMassAddCommand from "../../../src/commands/tag/massadd.js";
import TextCommand from "../../../src/structures/command/TextCommand.js";
import TextCommandContext from "../../../src/structures/command/context/TextCommandContext.js";

import FileUtil from "../../../src/util/misc/FileUtil.js";

class MassAddFixture extends TextCommand {
    handler() {}
}

test("keeps mass-add paths opaque and resolves relative or omitted paths from the project root", () => {
    const command = new MassAddFixture(TagMassAddCommand.info);
    const dir = "one folder\\second folder";
    const projectRoot = globalThis.projRoot ?? process.cwd();
    const session = command.parser.parse(new TextCommandContext({ argsText: `prefix 123 ${dir}` }));

    expect(session.results.get("owner").value).toBe("123");
    const inputDir = session.results.get("inputDir").value;
    expect(inputDir).toBe(dir);
    expect(FileUtil.resolve(inputDir)).toBe(path.resolve(projectRoot, dir));

    const omitted = command.parser.parse(new TextCommandContext({ argsText: "prefix 123" }));
    expect(FileUtil.resolve(omitted.results.get("inputDir").value)).toBe(projectRoot);
});
