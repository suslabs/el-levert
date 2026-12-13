import path from "node:path";

import { expect, test } from "vitest";

import TagMassAddCommand from "../../../src/commands/tag/massadd.js";
import CommandParser from "../../../src/parsers/command/CommandParser.js";

import FileUtil from "../../../src/util/misc/FileUtil.js";

test("keeps mass-add paths opaque and resolves relative or omitted paths from the project root", () => {
    const parser = new CommandParser(TagMassAddCommand.info);
    const dir = "one folder\\second folder";
    const projectRoot = globalThis.projRoot ?? process.cwd();
    const session = parser.parse({ argsText: `prefix 123 ${dir}` });

    expect(session.results.get("owner").value).toBe("123");
    const inputDir = session.results.get("inputDir").value;
    expect(inputDir).toBe(dir);
    expect(FileUtil.resolve(inputDir)).toBe(path.resolve(projectRoot, dir));

    const omitted = parser.parse({ argsText: "prefix 123" });
    expect(FileUtil.resolve(omitted.results.get("inputDir").value)).toBe(projectRoot);
});
