import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, test } from "vitest";

const script = fileURLToPath(new URL("../../scripts/codex-review.js", import.meta.url));

function runHook(event, command, env) {
    const input = JSON.stringify({ hook_event_name: event, tool_input: { command } });
    return execFileSync(process.execPath, [script], { input, env, encoding: "utf8" });
}

describe("Codex review hooks", () => {
    test("provides the current workflow at startup and targeted review guidance after a patch", () => {
        expect(runHook("SessionStart")).toContain("## Before each work package");

        const { hookSpecificOutput } = JSON.parse(runHook("PostToolUse"));
        expect(hookSpecificOutput.hookEventName).toBe("PostToolUse");
        expect(hookSpecificOutput.additionalContext).toContain("## Review each patch");
        expect(hookSpecificOutput.additionalContext).not.toContain("## Finish");
    });

    test("checks the staged version only on commit and reports class order and lint errors", async () => {
        const root = await mkdtemp(path.join(tmpdir(), "el-levert-review-"));
        const file = path.join(root, "src/Example.js");
        const env = { ...process.env, GIT_DIR: path.join(root, ".git"), GIT_WORK_TREE: root };

        try {
            execFileSync("git", ["init", "--quiet"], { cwd: root, env });
            await mkdir(path.dirname(file));

            await writeFile(file, "export class Example { _run() {} run() {} }\n");
            execFileSync("git", ["add", "src"], { cwd: root, env });
            await writeFile(file, "export class Example { run() {} }\n");

            expect(runHook("PreToolUse", "git diff", env)).toBe("");
            const result = JSON.parse(runHook("PreToolUse", "git status; git commit -m example", env));
            expect(result.hookSpecificOutput.permissionDecision).toBe("deny");
            expect(result.hookSpecificOutput.permissionDecisionReason).toContain("private section");

            execFileSync("git", ["add", "src"], { cwd: root, env });
            await writeFile(file, "throw new Error();\n");
            expect(runHook("PreToolUse", "git commit", env)).toBe("");

            execFileSync("git", ["add", "src"], { cwd: root, env });
            const lint = JSON.parse(runHook("PreToolUse", "git commit", env));
            expect(lint.hookSpecificOutput.permissionDecisionReason).toContain("repo error class");

            await writeFile(file, "export function example({ owner }) { const { id } = owner; return id; }\n");
            execFileSync("git", ["add", "src"], { cwd: root, env });
            const conventions = JSON.parse(runHook("PreToolUse", "git commit", env));
            expect(conventions.hookSpecificOutput.permissionDecisionReason).toContain("Destructure inside");
            expect(conventions.hookSpecificOutput.permissionDecisionReason).toContain("Access a single property");

            await writeFile(file, "import { getClient } from './client.js';\nexport const client = getClient();\n");
            execFileSync("git", ["add", "src"], { cwd: root, env });
            const singleton = JSON.parse(runHook("PreToolUse", "git commit", env));
            expect(singleton.hookSpecificOutput.permissionDecisionReason).toContain("runtime singleton");

            await writeFile(file, "export const pairs = [[1, 2]].map(([a, b]) => a + b);\n");
            execFileSync("git", ["add", "src"], { cwd: root, env });
            expect(runHook("PreToolUse", "git commit", env)).toBe("");

            await writeFile(file, "export class Example { _run() {} run() { throw new Error(); } }\n");
            execFileSync("git", ["add", "src"], { cwd: root, env });
            const combined = JSON.parse(runHook("PreToolUse", "git commit", env));
            expect(combined.hookSpecificOutput.permissionDecisionReason).toContain("repo error class");
            expect(combined.hookSpecificOutput.permissionDecisionReason).toContain("private section");

            const missingInput = JSON.stringify({ hook_event_name: "PreToolUse", tool_input: {} });
            expect(execFileSync(process.execPath, [script], { input: missingInput, env, encoding: "utf8" })).toBe("");
        } finally {
            await rm(root, { recursive: true });
        }
    }, 30000);
});
