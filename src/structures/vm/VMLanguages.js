import createEnum from "../../util/createEnum.js";
import TypeTester from "../../util/TypeTester.js";

import VMError from "../../errors/VMError.js";

const VMLanguages = createEnum({
    js: "js",
    ts: "ts"
});

const languageSpecs = Object.freeze({
    [VMLanguages.js]: {
        aliases: ["javascript"],
        extensions: [".js", ".mjs", ".cjs"],
        contentTypes: ["application/javascript", "text/javascript"],
        codeBlock: VMLanguages.js
    },
    [VMLanguages.ts]: {
        aliases: ["typescript"],
        extensions: [".ts", ".mts", ".cts"],
        contentTypes: ["application/typescript", "text/typescript", "text/x-typescript"],
        codeBlock: VMLanguages.ts
    }
});

function normalizeVMLanguage(language) {
    return TypeTester.normalizeEnum(language, VMLanguages, "language", VMError, {
        normalize: val => (typeof val === "string" ? val.trim().toLowerCase() : val),
        unknown: "Unsupported script"
    });
}

export { VMLanguages, languageSpecs, normalizeVMLanguage };
