import Util from "../Util.js";
import ArrayUtil from "../ArrayUtil.js";
import ObjectUtil from "../ObjectUtil.js";
import TypeTester from "../TypeTester.js";
import UnicodeUtil from "./UnicodeUtil.js";

import UtilError from "../../errors/UtilError.js";

const RegexUtil = Object.freeze({
    _regexEscapeRegex: /[.*+?^${}()|[\]\\]/g,
    escapeRegex: str => {
        return str.replace(RegexUtil._regexEscapeRegex, "\\$&");
    },

    _charClassExcapeRegex: /[-\\\]^]/g,
    escapeCharClass: str => {
        return str.replace(RegexUtil._charClassExcapeRegex, "\\$&");
    },

    flagsRegex: /^[gimsuy]*$/,

    validFlags: flags => {
        return RegexUtil.flagsRegex.test(flags) && !Util.hasDuplicates(flags);
    },

    execFromStart: (pattern, str) => {
        if (!pattern.global && !pattern.sticky) {
            return pattern.exec(str);
        }

        const idx = pattern.lastIndex;
        pattern.lastIndex = 0;

        try {
            return pattern.exec(str);
        } finally {
            pattern.lastIndex = idx;
        }
    },

    firstGroup: (match, name) => {
        if (!match || typeof match.groups === "undefined") {
            return null;
        }

        const foundName = Object.entries(match.groups).find(
            ([key, value]) => typeof value !== "undefined" && key.startsWith(name)
        )?.[0];

        return foundName && match.groups[foundName];
    },

    wordStart: (str, idx) => {
        const char = str[idx - 1];
        return idx <= 0 || char === " " || !Util.alphanumeric.includes(char);
    },

    wordEnd: (str, idx) => {
        const char = str[idx + 1];
        return idx >= str.length - 1 || char === " " || !Util.alphanumeric.includes(char);
    },

    getWordRegex: (words, flags = "gu") => {
        words = ArrayUtil.guaranteeArray(words, null, true);
        const validWords = [...new Set(words.filter(word => typeof word === "string" && !Util.empty(word)))];

        if (Util.empty(validWords)) {
            return null;
        }

        const expFlags = Util.unique(flags.includes("u") ? flags : flags + "u"),
            patterns = validWords
                .map(word => RegexUtil.escapeRegex(word))
                .sort((a, b) => b.length - a.length || a.localeCompare(b));

        return new RegExp(`(?<![\\p{L}\\p{N}])(?:${patterns.join("|")})(?![\\p{L}\\p{N}])`, expFlags);
    },

    getMergedRegex: exps => {
        exps = Array.isArray(exps) ? exps.filter(TypeTester.isRegex) : [];

        if (exps.length < 1) {
            return null;
        }

        const regexCtor = exps[0].constructor;

        const expText = `(?:${exps.map(exp => exp.source).join(")|(?:")})`,
            expFlags = Util.unique(exps.map(exp => exp.flags).join(""));

        return new regexCtor(expText, expFlags);
    },

    _substituteRegex: /\$([$&`']|\d{1,2}|<([^>]+)>)/g,

    _evaluateReplacement: (replacement, match, str) => {
        if (typeof replacement === "function") {
            const args = [match[0], ...match.slice(1), match.index, str];

            if (typeof match.groups !== "undefined") {
                args.push(match.groups);
            }

            return String(replacement(...args));
        }

        if (typeof replacement !== "string" || !replacement.includes("$")) {
            return String(replacement ?? "");
        }

        return replacement.replace(RegexUtil._substituteRegex, (fullToken, token, groupName) => {
            switch (token) {
                case "$":
                    return "$";
                case "&":
                    return match[0];
                case "`":
                    return str.slice(0, match.index);
                case "'":
                    return str.slice(match.index + match[0].length);
            }

            if (groupName && match.groups) {
                return match.groups[groupName] ?? "";
            }

            const num = Number(token);

            if (!Number.isNaN(num)) {
                if (num > 0 && num < match.length) {
                    return match[num] ?? "";
                } else if (token.length === 2) {
                    const tens = Number(token[0]);

                    if (tens > 0 && tens < match.length) {
                        return (match[tens] ?? "") + token[1];
                    }
                }
            }

            return fullToken;
        });
    },

    _checkMaxLength: (length, maxLength) => {
        if (maxLength !== null && length > maxLength) {
            throw new UtilError(`Replacement output exceeds maximum of ${maxLength} characters`, {
                length,
                maxLength
            });
        }
    },

    _replaceSequential: (str, rules, maxLength = null) => {
        let out = str;

        for (const rule of rules) {
            if (maxLength !== null) {
                out = RegexUtil._replaceParallel(out, [rule], maxLength);
                continue;
            }

            const [regex, replacement] = rule,
                repl = typeof replacement === "function" ? replacement : String(replacement ?? "");

            if (regex.global || regex.sticky) {
                const prevIdx = regex.lastIndex;
                regex.lastIndex = 0;

                try {
                    out = out.replace(regex, repl);
                } finally {
                    regex.lastIndex = prevIdx;
                }
            } else {
                out = out.replace(regex, repl);
            }
        }

        return out;
    },

    _replaceParallel: (str, rules, maxLength = null) => {
        const ruleEntries = rules.map(([regex, replacement]) => {
            const RegexCtor = regex.constructor;

            const isGlobal = regex.flags.includes("g"),
                isSticky = regex.sticky,
                newFlags = Util.unique(regex.flags + "g");

            return {
                replacement,
                isGlobal,
                isSticky,
                minIndex: 0,
                stickyIndex: 0,
                nextMatch: null,
                scanner: new RegexCtor(regex.source, newFlags)
            };
        });

        const activeRules = new Set(ruleEntries);

        const out = [];

        let outLength = 0;

        let cursor = 0;

        while (cursor <= str.length && activeRules.size > 0) {
            let bestMatch = null,
                bestRule = null;

            for (const rule of activeRules) {
                const start = Math.max(cursor, rule.minIndex);

                if (start > str.length || (rule.isSticky && start > rule.stickyIndex)) {
                    activeRules.delete(rule);
                    continue;
                }

                let match = rule.nextMatch;

                if (match === null || match.index < start) {
                    rule.scanner.lastIndex = start;
                    match = rule.scanner.exec(str);
                    rule.nextMatch = match;
                }

                if (match === null) {
                    activeRules.delete(rule);
                    continue;
                }

                if (bestMatch === null || match.index < bestMatch.index) {
                    bestMatch = match;
                    bestRule = rule;

                    if (bestMatch.index === cursor) {
                        break;
                    }
                }
            }

            if (bestMatch === null) {
                break;
            }

            const prefix = str.slice(cursor, bestMatch.index),
                replaced = RegexUtil._evaluateReplacement(bestRule.replacement, bestMatch, str);

            outLength += prefix.length + replaced.length;
            RegexUtil._checkMaxLength(outLength, maxLength);

            out.push(prefix, replaced);
            bestRule.nextMatch = null;

            if (bestMatch[0].length === 0) {
                const isUnicode = bestRule.scanner.unicode || bestRule.scanner.unicodeSets,
                    nextIdx = UnicodeUtil.advanceIndex(str, bestMatch.index, isUnicode);

                cursor = bestMatch.index;
                bestRule.minIndex = nextIdx;

                if (bestRule.isSticky) {
                    bestRule.stickyIndex = nextIdx;
                }
            } else {
                cursor = bestMatch.index + bestMatch[0].length;

                if (bestRule.isSticky) {
                    bestRule.stickyIndex = cursor;
                }
            }

            if (!bestRule.isGlobal) {
                activeRules.delete(bestRule);
            }
        }

        const tail = str.slice(cursor);
        RegexUtil._checkMaxLength(outLength + tail.length, maxLength);

        out.push(tail);
        return out.join("");
    },

    multipleReplace: (str, rules = [], options) => {
        if (rules.length < 1) {
            return str;
        }

        options = ObjectUtil.guaranteeObject(options);

        const sequential = options.sequential ?? false,
            maxLength = options.maxLength ?? null;

        if (sequential || rules.length === 1) {
            return RegexUtil._replaceSequential(str, rules, maxLength);
        } else {
            return RegexUtil._replaceParallel(str, rules, maxLength);
        }
    },

    _templateReplaceRegex: /(?<!\\){{(.*?)}}(?!\\)/g,
    templateReplace: (template, strings) => {
        return template.replace(RegexUtil._templateReplaceRegex, (match, key) => {
            key = key.trim();
            return Object.hasOwn(strings, key) ? (strings[key] ?? match) : match;
        });
    }
});

export default RegexUtil;
