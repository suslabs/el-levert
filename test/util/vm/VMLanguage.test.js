import { describe, expect, test } from "vitest";

import { VMLanguages } from "../../../src/structures/vm/VMLanguages.js";
import VMLanguage from "../../../src/util/vm/VMLanguage.js";

describe("VMLanguage", () => {
    test("exposes a frozen utility class with fallback resolution", () => {
        expect(Object.isFrozen(VMLanguage)).toBe(true);
        expect(VMLanguage.resolve("js")).toBe(VMLanguages.js);
        expect(VMLanguage.resolve("ts")).toBe(VMLanguages.ts);
        expect(VMLanguage.resolve(" TypeScript ")).toBe(VMLanguages.ts);

        expect(VMLanguage.resolve(undefined, VMLanguages.js)).toBe(VMLanguages.js);
        expect(VMLanguage.resolve(null, VMLanguages.js)).toBe(VMLanguages.js);
        expect(VMLanguage.resolve("", VMLanguages.js)).toBe(VMLanguages.js);
        expect(VMLanguage.resolve("py", VMLanguages.js)).toBe(VMLanguages.js);
    });

    test("resolves script languages symmetrically across extensions, paths, content types, and codeblocks", () => {
        expect(VMLanguage.resolveFromExtension(".mjs")).toBe(VMLanguages.js);
        expect(VMLanguage.resolveFromExtension("mts")).toBe(VMLanguages.ts);
        expect(VMLanguage.resolveFromExtension(".txt")).toBeNull();

        expect(VMLanguage.resolveFromPath("/tmp/handler.cts")).toBe(VMLanguages.ts);
        expect(VMLanguage.resolveFromPath("/tmp/handler.js")).toBe(VMLanguages.js);
        expect(VMLanguage.resolveFromPath("/tmp/readme.md")).toBeNull();

        expect(VMLanguage.resolveFromContentType("application/typescript; charset=utf-8")).toBe(VMLanguages.ts);
        expect(VMLanguage.resolveFromContentType("text/javascript")).toBe(VMLanguages.js);
        expect(VMLanguage.resolveFromContentType("text/plain")).toBeNull();

        expect(VMLanguage.resolveScript({ ext: ".ts", contentType: "application/javascript" })).toBe(VMLanguages.ts);
        expect(VMLanguage.resolveScript({ language: "javascript" })).toBe(VMLanguages.js);
        expect(VMLanguage.resolveScript({ path: "/tmp/file.txt" }, VMLanguages.js)).toBe(VMLanguages.js);

        expect(VMLanguage.getCodeBlock("js")).toBe("js");
        expect(VMLanguage.getCodeBlock("typescript")).toBe("ts");
        expect(VMLanguage.getCodeBlock("none")).toBeUndefined();
        expect(VMLanguage.getCodeBlock(undefined)).toBeUndefined();
    });
});
