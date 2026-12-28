import RE2 from "re2";

import { ScriptCommandType } from "../command/type/index.js";

import SedErrorTypes from "./SedErrorTypes.js";
import SedModes from "./SedModes.js";

import Util from "../../util/Util.js";
import ObjectUtil from "../../util/ObjectUtil.js";
import RegexUtil from "../../util/misc/RegexUtil.js";

import ParserError from "../../errors/ParserError.js";

class SedParser {
    static prefix = "sed/";
    static defaultFlags = "i";
    static defaultMode = SedModes.parallel;

    static hasPrefix(str) {
        return typeof str === "string" && str.slice(0, SedParser.prefix.length).toLowerCase() === SedParser.prefix;
    }

    static isHelp(str) {
        return SedParser.hasPrefix(str) && Util.empty(str.slice(SedParser.prefix.length).trim());
    }

    static parse(str, options) {
        options = ObjectUtil.guaranteeObject(options);

        const defaultFlags = options.defaultFlags ?? SedParser.defaultFlags,
            defaultMode = options.defaultMode ?? SedParser.defaultMode,
            maxRules = options.maxRules ?? null;

        const rawRules = SedParser._scanRules(str, maxRules),
            singleRule = Util.single(rawRules);

        const rules = [];

        let mode = null;

        for (let i = 0; i < rawRules.length; i++) {
            const idx = singleRule ? undefined : i,
                { rule, mode: ruleMode } = SedParser._parseRule(rawRules[i], idx, defaultFlags);

            if (ruleMode !== null) {
                if (mode !== null && mode !== ruleMode) {
                    throw new ParserError("Invalid regex flags", {
                        code: SedErrorTypes.invalidFlags,
                        i: idx,
                        flagsText: rawRules[i].flagsText
                    });
                }

                mode = ruleMode;
            }

            rules.push(rule);
        }

        return { rules, mode: mode ?? defaultMode };
    }

    static _whitespaceRegex = /\s/;
    static _unescapeSlashRegex = /\\(.)/g;
    static _inlineCodeRegex = /^`([^`\r\n]*)`$/;

    static _throwInvalidInput(str) {
        throw new ParserError("Invalid input string", {
            code: SedErrorTypes.invalidInput,
            str
        });
    }

    static _throwInvalidRule(idx, str) {
        throw new ParserError("Invalid regex args", {
            code: SedErrorTypes.invalidRule,
            i: idx,
            str
        });
    }

    static _scanFenced(str, start, stopAtWhitespace = false) {
        if (str[start] !== "`") {
            return null;
        }

        const fenceLen = str.startsWith("```", start) ? 3 : 1,
            fence = "`".repeat(fenceLen);

        const closeIdx = str.indexOf(fence, start + fenceLen);

        if (closeIdx === -1) {
            return null;
        }

        const after = closeIdx + fenceLen,
            closed = str[after] === "/";

        if (after >= str.length || closed || (stopAtWhitespace && SedParser._whitespaceRegex.test(str[after]))) {
            return {
                value: str.slice(start, after),
                end: closed ? after + 1 : after,
                closed
            };
        }

        return null;
    }

    static _scanSegment(str, start, stopAtWhitespace = false) {
        const fenced = SedParser._scanFenced(str, start, stopAtWhitespace);

        if (fenced !== null) {
            return fenced;
        }

        let i = start;

        let closed = false;

        while (i < str.length) {
            const ch = str[i];

            if (ch === "\\") {
                i += i + 1 < str.length ? 2 : 1;
            } else if (ch === "/") {
                closed = true;
                break;
            } else if (stopAtWhitespace && SedParser._whitespaceRegex.test(ch)) {
                break;
            } else {
                i++;
            }
        }

        return {
            value: str.slice(start, i),
            end: closed ? i + 1 : i,
            closed
        };
    }

    static _scanRule(str, start) {
        const regexSeg = SedParser._scanSegment(str, start);

        if (!regexSeg.closed || Util.empty(regexSeg.value)) {
            return null;
        }

        const replaceSeg = SedParser._scanSegment(str, regexSeg.end);

        if (!replaceSeg.closed && Util.empty(replaceSeg.value)) {
            return null;
        }

        let cursor = replaceSeg.end;

        let flagsText;

        if (replaceSeg.closed) {
            const flagsSeg = SedParser._scanSegment(str, cursor, true);

            if (flagsSeg.closed) {
                return null;
            }

            flagsText = Util.empty(flagsSeg.value) ? undefined : flagsSeg.value;
            cursor = flagsSeg.end;
        }

        return {
            regexText: regexSeg.value,
            replace: replaceSeg.value,
            flagsText,
            end: cursor
        };
    }

    static _scanRules(str, maxRules = null) {
        if (!SedParser.hasPrefix(str) || str.length === SedParser.prefix.length) {
            SedParser._throwInvalidInput(str);
        }

        const rawRules = [];

        let cursor = SedParser.prefix.length;

        while (cursor < str.length) {
            if (maxRules !== null && rawRules.length >= maxRules) {
                throw new ParserError(`Too many sed expressions (maximum ${maxRules})`, {
                    code: SedErrorTypes.tooManyRules,
                    maxRules
                });
            }

            const rule = SedParser._scanRule(str, cursor);

            if (rule === null) {
                if (Util.empty(rawRules)) {
                    SedParser._throwInvalidInput(str);
                }

                SedParser._throwInvalidRule(rawRules.length, str);
            }

            rawRules.push(rule);
            cursor = rule.end;

            while (cursor < str.length && SedParser._whitespaceRegex.test(str[cursor])) {
                cursor++;
            }

            if (cursor >= str.length) {
                break;
            }

            if (str[cursor] !== "/") {
                SedParser._throwInvalidInput(str);
            }

            cursor++;

            if (cursor >= str.length) {
                SedParser._throwInvalidRule(rawRules.length, str);
            }
        }

        return rawRules;
    }

    static _parsePattern(str = "") {
        const inlineMatch = str.match(SedParser._inlineCodeRegex),
            body = inlineMatch !== null ? inlineMatch[1] : ScriptCommandType.parse(str).body;

        return body.replace(SedParser._unescapeSlashRegex, (match, char) => (char === "/" ? "/" : match));
    }

    static _parseFlags(rawFlags, idx, defaultFlags) {
        const body = typeof rawFlags === "undefined" ? "" : ScriptCommandType.parse(rawFlags).body;

        let mode = null,
            regexChars = "";

        for (const ch of body) {
            if (ch === "S" || ch === "P") {
                if (mode !== null) {
                    throw new ParserError("Invalid regex flags", {
                        code: SedErrorTypes.invalidFlags,
                        i: idx,
                        flagsText: body
                    });
                }

                mode = ch === "S" ? SedModes.sequential : SedModes.parallel;
            } else {
                regexChars += ch.toLowerCase();
            }
        }

        const flags = Util.empty(regexChars) ? defaultFlags.toLowerCase() : regexChars;

        if (!RegexUtil.validFlags(flags) || flags.includes("y")) {
            throw new ParserError("Invalid regex flags", {
                code: SedErrorTypes.invalidFlags,
                i: idx,
                flagsText: body || flags
            });
        }

        return { flags, mode };
    }

    static _parseRule(rawRule, idx, defaultFlags) {
        const regexText = SedParser._parsePattern(rawRule.regexText),
            replace = SedParser._parsePattern(rawRule.replace);

        if (Util.empty(regexText)) {
            if (typeof idx === "number") {
                SedParser._throwInvalidRule(idx, rawRule.regexText);
            }

            SedParser._throwInvalidInput(rawRule.regexText);
        }

        const { flags, mode } = SedParser._parseFlags(rawRule.flagsText, idx, defaultFlags);

        try {
            const regex = new RE2(regexText, flags);
            return { rule: [regex, replace], mode };
        } catch (err) {
            if (err instanceof SyntaxError) {
                throw new ParserError("Invalid regex or flags", {
                    code: SedErrorTypes.invalidRegex,
                    i: idx,
                    regexText,
                    flagsText: flags
                });
            }

            throw err;
        }
    }
}

export default SedParser;
