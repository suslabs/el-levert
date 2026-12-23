import { Buffer } from "node:buffer";
import { readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import Util from "../src/util/Util.js";

import UtilError from "../src/errors/UtilError.js";

class AgentInstructions {
    static maxBytes = 32 * Util.dataBytes.kilobyte;
    static requiredRules = [
        "workflow.md",
        "architecture.md",
        "code-style.md",
        "configuration.md",
        "runtime-contracts.md"
    ];

    constructor(root) {
        this.rules = path.join(root, ".agents", "rules");
        this.file = path.join(root, "AGENTS.md");
    }

    async run(check) {
        const files = await readdir(this.rules),
            others = files
                .filter(name => name.endsWith(".md") && !AgentInstructions.requiredRules.includes(name))
                .sort();

        const sections = [
            "<!-- Generated from .agents/rules/*.md by node scripts/generate-agents.js. Edit the source rules. -->"
        ];

        for (const name of [...AgentInstructions.requiredRules, ...others]) {
            sections.push(await this._readRule(name));
        }

        const instructions = sections.join("\n\n") + "\n",
            bytes = Buffer.byteLength(instructions.replaceAll("\n", "\r\n"));

        if (bytes > AgentInstructions.maxBytes) {
            throw new UtilError(`AGENTS.md would use ${bytes} bytes with CRLF and exceed the Codex 32 KiB default`);
        }

        if (check) {
            const current = await readFile(this.file, "utf8");

            if (current.replaceAll("\r\n", "\n") !== instructions) {
                throw new UtilError("AGENTS.md is stale. Review local edits and run node scripts/generate-agents.js");
            }
        } else {
            await writeFile(this.file, instructions);
        }
    }

    async _readRule(name) {
        const source = await readFile(path.join(this.rules, name), "utf8"),
            text = source.replaceAll("\r\n", "\n").trim();

        const body = text.replace(/^---\n[\s\S]*?\n---(?:\n|$)/, "").trim();

        if (Util.empty(body) || body.startsWith("---")) {
            throw new UtilError(`Empty rule or invalid front matter in ${name}`);
        }

        return body;
    }
}

if (pathToFileURL(process.argv[1]).href === import.meta.url) {
    const root = fileURLToPath(new URL("../", import.meta.url));
    await new AgentInstructions(root).run(process.argv.includes("--check"));
}

export default AgentInstructions;
