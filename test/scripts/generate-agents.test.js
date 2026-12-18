import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, test } from "vitest";

import AgentInstructions from "../../scripts/generate-agents.js";

async function createRules(root) {
    const generator = new AgentInstructions(root);
    await mkdir(generator.rules, { recursive: true });

    for (const name of AgentInstructions.requiredRules) {
        await writeFile(path.join(generator.rules, name), `# ${name}`);
    }

    return generator;
}

describe("Codex project instructions", () => {
    test("the checked-in instructions are current when checked from a subdirectory", () => {
        const script = fileURLToPath(new URL("../../scripts/generate-agents.js", import.meta.url));
        execFileSync(process.execPath, [script, "--check"], { cwd: path.dirname(script) });
    });

    test("publishes workflow first, includes new rules and detects stale output without overwriting it", async () => {
        const root = await mkdtemp(path.join(tmpdir(), "el-levert-rules-"));

        try {
            const generator = await createRules(root);
            await writeFile(path.join(generator.rules, "workflow.md"), "---\r\nname: workflow\r\n---\r\n# Scope");
            await writeFile(path.join(generator.rules, "architecture.md"), "# Ownership");
            await generator.run(false);

            const original = await readFile(generator.file, "utf8");
            expect(original).toContain("# Scope\n\n# Ownership");
            expect(original).not.toContain("name: workflow");

            await writeFile(path.join(generator.rules, "new.md"), "# New rule");
            await expect(generator.run(true)).rejects.toThrow("AGENTS.md is stale");
            expect(await readFile(generator.file, "utf8")).toBe(original);
            await generator.run(false);
            expect(await readFile(generator.file, "utf8")).toContain("# New rule");
        } finally {
            await rm(root, { recursive: true });
        }
    });

    test("a missing core rule prevents publication and verification even with extra rules", async () => {
        const root = await mkdtemp(path.join(tmpdir(), "el-levert-missing-"));

        try {
            const generator = await createRules(root);
            await writeFile(path.join(generator.rules, "extra.md"), "# Extra rule");
            await generator.run(false);
            const original = await readFile(generator.file, "utf8");

            await rm(path.join(generator.rules, "runtime-contracts.md"));
            await expect(generator.run(false)).rejects.toThrow("runtime-contracts.md");
            await expect(generator.run(true)).rejects.toThrow("runtime-contracts.md");
            expect(await readFile(generator.file, "utf8")).toBe(original);
        } finally {
            await rm(root, { recursive: true });
        }
    });

    test("rejects empty rules and oversized UTF-8 output before writing", async () => {
        const root = await mkdtemp(path.join(tmpdir(), "el-levert-budget-"));

        try {
            const generator = await createRules(root);
            const workflow = path.join(generator.rules, "workflow.md");
            await writeFile(generator.file, "existing");
            await writeFile(workflow, "---\nname: workflow\n---\n");
            await expect(generator.run(false)).rejects.toThrow("Empty rule");

            await writeFile(workflow, "€".repeat(12000));
            await expect(generator.run(false)).rejects.toThrow("32 KiB");
            await writeFile(workflow, "a\n".repeat(12000));
            await expect(generator.run(false)).rejects.toThrow("32 KiB");
            expect(await readFile(generator.file, "utf8")).toBe("existing");
        } finally {
            await rm(root, { recursive: true });
        }
    });
});
