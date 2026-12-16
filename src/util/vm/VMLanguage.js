import path from "node:path";

import { languageSpecs } from "../../structures/vm/VMLanguages.js";

import Util from "../Util.js";
import TypeTester from "../TypeTester.js";

let VMLanguage = {
    resolve: (language, fallback = null) => {
        const key = String(language ?? "")
            .trim()
            .toLowerCase();

        return VMLanguage._aliasMap.get(key) ?? fallback;
    },

    resolveFromExtension: (ext, fallback = null) => {
        let key = String(ext ?? "")
            .trim()
            .toLowerCase();

        if (Util.empty(key)) {
            return fallback;
        }

        if (!key.startsWith(".")) {
            key = `.${key}`;
        }

        return VMLanguage._extensionMap.get(key) ?? fallback;
    },

    resolveFromPath: (filePath, fallback = null) => {
        if (!Util.nonemptyString(filePath)) {
            return fallback;
        }

        return VMLanguage.resolveFromExtension(path.extname(filePath), fallback);
    },

    resolveFromContentType: (contentType, fallback = null) => {
        const raw = String(contentType ?? "").trim();

        if (Util.empty(raw)) {
            return fallback;
        }

        const parts = raw.split(";"),
            mime = Util.first(parts).trim().toLowerCase();

        return VMLanguage._contentTypeMap.get(mime) ?? fallback;
    },

    resolveScript: (input, fallback = null) => {
        if (!TypeTester.isObject(input)) {
            return VMLanguage.resolve(input, fallback);
        }

        return (
            VMLanguage.resolve(input.language, null) ??
            VMLanguage.resolveFromExtension(input.ext, null) ??
            VMLanguage.resolveFromPath(input.path, null) ??
            VMLanguage.resolveFromContentType(input.contentType, null) ??
            fallback
        );
    },

    getCodeBlock: language => {
        const resolved = VMLanguage.resolve(language);
        return resolved === null ? undefined : languageSpecs[resolved].codeBlock;
    }
};

{
    const aliasMap = new Map(),
        extensionMap = new Map(),
        contentTypeMap = new Map();

    for (const [language, spec] of Object.entries(languageSpecs)) {
        aliasMap.set(language, language);

        for (const alias of spec.aliases) {
            aliasMap.set(alias, language);
        }

        for (const ext of spec.extensions) {
            extensionMap.set(ext, language);
        }

        for (const contentType of spec.contentTypes) {
            contentTypeMap.set(contentType, language);
        }
    }

    VMLanguage._aliasMap = aliasMap;
    VMLanguage._extensionMap = extensionMap;
    VMLanguage._contentTypeMap = contentTypeMap;
}

VMLanguage = Object.freeze(VMLanguage);
export default VMLanguage;
