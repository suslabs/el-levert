import childProcess from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, test } from "vitest";

import { archive } from "../../scripts/archive.cjs";
import { safeguardDirectory, unarchive } from "../../scripts/unarchive.cjs";

const tempDirs = [];

function makeTempDir(prefix) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
    tempDirs.push(dir);
    return dir;
}

afterEach(() => {
    while (tempDirs.length > 0) {
        fs.rmSync(tempDirs.pop(), { recursive: true, force: true });
    }
});

describe("deploy scripts preserve-config option", () => {
    test("archive excludes config directory only when preserveConfig is enabled", () => {
        const outDir = makeTempDir("el-levert-archive-"),
            withConfig = path.join(outDir, "with-config.tar.gz"),
            withoutConfig = path.join(outDir, "without-config.tar.gz");

        archive({ output: withConfig });
        archive({ output: withoutConfig, preserveConfig: true });

        const listEntries = file =>
            childProcess
                .execFileSync("tar", ["-ztf", file], { encoding: "utf8" })
                .split(/\r?\n/)
                .map(line => line.replace(/^(?:\.[/\\])+/, "").trim())
                .filter(Boolean);

        const defaultEntries = listEntries(withConfig),
            preservedEntries = listEntries(withoutConfig);

        expect(defaultEntries.some(entry => entry === "config/config.json" || entry === "config/reactions.json")).toBe(
            true
        );
        expect(preservedEntries.some(entry => entry === "config" || entry.startsWith("config/"))).toBe(false);
        expect(preservedEntries).toContain("src/config/schemas/config.schema.json");
        expect(preservedEntries).toContain("src/loaders/config/ConfigLoader.js");
        expect(preservedEntries).toContain(".git/HEAD");
    });

    test("unarchive safeguards and restores existing config directory files when preserveConfig is enabled", () => {
        const root = makeTempDir("el-levert-unarchive-"),
            srcDir = path.join(root, "src"),
            targetDefault = path.join(root, "target-default"),
            targetPreserved = path.join(root, "target-preserved"),
            archivePath = path.join(root, "release.tar.gz");

        fs.mkdirSync(path.join(srcDir, "config", "nested"), { recursive: true });
        fs.writeFileSync(path.join(srcDir, "index.js"), "new-code\n");
        fs.writeFileSync(path.join(srcDir, "config", "config.json"), '{"from":"archive"}\n');
        fs.writeFileSync(path.join(srcDir, "config", "reactions.json"), '{"from":"archive"}\n');
        fs.writeFileSync(path.join(srcDir, "config", "nested", "extra.json"), '{"new":true}\n');

        childProcess.execFileSync("tar", ["-czf", archivePath, "index.js", "config"], { cwd: srcDir });

        for (const target of [targetDefault, targetPreserved]) {
            fs.mkdirSync(path.join(target, "config"), { recursive: true });
            fs.writeFileSync(path.join(target, "index.js"), "old-code\n");
            fs.writeFileSync(path.join(target, "config", "auth.json"), '{"token":"secret"}\n');
            fs.writeFileSync(path.join(target, ".env"), "SECRET=1\n");
            fs.writeFileSync(path.join(target, "config", "config.json"), '{"from":"remote"}\n');
            fs.writeFileSync(path.join(target, "config", "reactions.json"), '{"enableReacts":true}\n');
        }

        unarchive({ archive: archivePath, target: targetDefault, clean: false });
        expect(fs.readFileSync(path.join(targetDefault, "config", "auth.json"), "utf8")).toBe('{"token":"secret"}\n');
        expect(fs.readFileSync(path.join(targetDefault, ".env"), "utf8")).toBe("SECRET=1\n");
        expect(fs.readFileSync(path.join(targetDefault, "config", "reactions.json"), "utf8")).toBe(
            '{"from":"archive"}\n'
        );

        expect(safeguardDirectory(targetPreserved, "config").length).toBe(3);

        unarchive({ archive: archivePath, target: targetPreserved, clean: false, preserveConfig: true });
        expect(fs.readFileSync(path.join(targetPreserved, "index.js"), "utf8")).toBe("new-code\n");
        expect(fs.readFileSync(path.join(targetPreserved, "config", "auth.json"), "utf8")).toBe('{"token":"secret"}\n');
        expect(fs.readFileSync(path.join(targetPreserved, ".env"), "utf8")).toBe("SECRET=1\n");
        expect(fs.readFileSync(path.join(targetPreserved, "config", "config.json"), "utf8")).toBe(
            '{"from":"remote"}\n'
        );
        expect(fs.readFileSync(path.join(targetPreserved, "config", "reactions.json"), "utf8")).toBe(
            '{"enableReacts":true}\n'
        );
        expect(fs.readFileSync(path.join(targetPreserved, "config", "nested", "extra.json"), "utf8")).toBe(
            '{"new":true}\n'
        );
    });
});
