import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { json } from "node:stream/consumers";
import { fileURLToPath } from "node:url";

import { parse } from "@babel/parser";
import traverseModule from "@babel/traverse";

import Util from "../src/util/Util.js";

const root = fileURLToPath(new URL("../", import.meta.url)),
    skill = path.join(root, ".agents/skills/clean-code/SKILL.md");

function git(...args) {
    return execFileSync("git", args, { cwd: root, encoding: "utf8" });
}

function changedLines(file) {
    const diff = git("diff", "--cached", "--unified=0", "--", file),
        lines = new Set();

    for (const match of diff.matchAll(/^@@ .*? \+(\d+)(?:,(\d+))? @@/gm)) {
        const start = Number(match[1]),
            count = Number(match[2] ?? 1);

        for (let i = start; i < start + count; i++) {
            lines.add(i);
        }
    }

    return lines;
}

function checkConventions(code, file) {
    const lines = changedLines(file),
        ast = parse(code, {
            sourceType: "unambiguous",
            plugins: ["importAssertions", "classProperties", "classPrivateProperties", "classPrivateMethods"]
        });

    const issues = [],
        globals = new Set(["getClient", "getConfig", "getLogger"]);

    function report(node, message) {
        if (lines.has(node.loc.start.line)) {
            issues.push(`${file}:${node.loc.start.line}: ${message}`);
        }
    }

    traverseModule.default(ast, {
        Function(functionPath) {
            const node = functionPath.node;

            if (node.type === "ArrowFunctionExpression") {
                return;
            }

            for (const param of node.params) {
                const pattern = param.type === "AssignmentPattern" ? param.left : param;

                if (pattern.type === "ObjectPattern") {
                    report(pattern, "Destructure inside the function body.");
                }
            }
        },
        VariableDeclarator(declarationPath) {
            const node = declarationPath.node,
                { id, init } = node;

            if (
                id.type === "ObjectPattern" &&
                Util.single(id.properties) &&
                Util.first(id.properties).type === "ObjectProperty" &&
                init?.type !== "AwaitExpression"
            ) {
                const property = Util.first(id.properties);

                if (property.value.type === "Identifier") {
                    report(id, "Access a single property directly.");
                }
            }

            if (init?.type === "CallExpression" && init.callee.type === "Identifier" && globals.has(init.callee.name)) {
                report(node, "Use the runtime singleton at the point of use; bind only a specific collaborator.");
            }
        }
    });

    return issues;
}

async function checkIndex() {
    git("diff", "--cached", "--check");

    const names = git("diff", "--cached", "--name-only", "--diff-filter=ACMR", "-z", "--", "src", "scripts"),
        files = names.split("\0").filter(name => /\.c?js$/.test(name));

    if (Util.empty(files)) {
        return;
    }

    const { ESLint } = await import("eslint"),
        { default: ClassOrderChecker } = await import("./check-class-order.cjs");

    const lint = new ESLint({ cwd: root, overrideConfigFile: ".eslintrc.cjs", ignorePath: ".gitignore" }),
        formatter = await lint.loadFormatter();

    const issues = [];

    for (const file of files) {
        const code = git("show", `:${file}`),
            filePath = path.join(root, file);

        const results = await lint.lintText(code, { filePath }),
            errors = ESLint.getErrorResults(results);

        if (!Util.empty(errors)) {
            issues.push(formatter.format(errors));
        }

        issues.push(...ClassOrderChecker.checkSource(code, filePath));
        issues.push(...checkConventions(code, file));
    }

    return issues.join("\n");
}

const { hook_event_name: hookEventName, tool_input: input } = await json(process.stdin);

switch (hookEventName) {
    case "SessionStart":
        console.log(await readFile(skill, "utf8"));

        break;
    case "PostToolUse": {
        const rules = await readFile(skill, "utf8"),
            sections = rules.split(/\r?\n(?=## )/),
            additionalContext = sections.find(section => section.startsWith("## Review each patch")) ?? rules;

        console.log(JSON.stringify({ hookSpecificOutput: { hookEventName, additionalContext } }));

        break;
    }
    case "PreToolUse": {
        if (
            typeof input?.command !== "string" ||
            !/(?:^|[\n;&|])\s*git(?:\.exe)?\s+commit(?=\s|$)/i.test(input.command)
        ) {
            break;
        }

        let reason;

        try {
            reason = await checkIndex();
        } catch (err) {
            reason = err.stdout?.toString() || err.message;
        }

        if (reason) {
            const hookSpecificOutput = { hookEventName, permissionDecision: "deny", permissionDecisionReason: reason };
            console.log(JSON.stringify({ hookSpecificOutput }));
        }

        break;
    }
}
