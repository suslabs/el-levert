import { describe, expect, test } from "vitest";

import VMError from "../../../src/errors/VMError.js";
import { VMLanguages, languageSpecs, normalizeVMLanguage } from "../../../src/structures/vm/VMLanguages.js";

describe("VMLanguages", () => {
    test("exposes shallow-frozen enum values, language specs, and strict normalization", () => {
        expect(VMLanguages).toEqual({
            js: "js",
            ts: "ts"
        });
        expect(Object.isFrozen(VMLanguages)).toBe(true);
        expect(Object.isFrozen(languageSpecs)).toBe(true);
        expect(languageSpecs[VMLanguages.js].extensions).toContain(".js");
        expect(languageSpecs[VMLanguages.ts].extensions).toContain(".ts");
        expect(languageSpecs[VMLanguages.js].codeBlock).toBe("js");
        expect(languageSpecs[VMLanguages.ts].codeBlock).toBe("ts");

        expect(normalizeVMLanguage(" TS ")).toBe(VMLanguages.ts);
        expect(normalizeVMLanguage(" JS ")).toBe(VMLanguages.js);
        expect(() => normalizeVMLanguage("typescript")).toThrow(VMError);
        expect(() => normalizeVMLanguage("py")).toThrow(VMError);
        expect(() => normalizeVMLanguage("")).toThrow(VMError);
        expect(() => normalizeVMLanguage(null)).toThrow("Invalid language");
    });
});
