import RE2 from "re2";

import { ScriptCommandType } from "../command/type/index.js";

import SedErrorTypes from "./SedErrorTypes.js";

import Util from "../../util/Util.js";
import ObjectUtil from "../../util/ObjectUtil.js";
import RegexUtil from "../../util/misc/RegexUtil.js";

import ParserError from "../../errors/ParserError.js";

class SedParser {
    static defaultFlags = "i";

    static parse(str, options) {
        options = ObjectUtil.guaranteeObject(options);
        const defaultFlags = options.defaultFlags ?? SedParser.defaultFlags;

        const rawRules = SedParser._scanRules(str),
            singleRule = Util.single(rawRules);

        const rules = rawRules.map((rawRule, i) =>
            SedParser._parseRule(rawRule, singleRule ? undefined : i, defaultFlags)
        );

        return [rules, singleRule];
    }

    static _throwInvalidInput(str) {
        throw new ParserError("Invalid input string", {
            code: SedErrorTypes.invalidInput,
            str
        });
    }

    static _throwInvalidRule(i, str) {
        throw new ParserError("Invalid regex args", {
            code: SedErrorTypes.invalidRule,
            i,
            str
        });
    }

    static _scanSegment(str, start, stopAtWhitespace = false) {
        let i = start,
            closed = false;

        while (i < str.length) {
            const ch = str[i];

            if (ch === "\\") {
                i += i + 1 < str.length ? 2 : 1;
                continue;
            }

            if (ch === "/") {
                closed = true;
                break;
            }

            if (stopAtWhitespace && /\s/.test(ch)) {
                break;
            }

            i++;
        }

        return {
            value: str.slice(start, i),
            end: closed ? i + 1 : i,
            closed
        };
    }

    static _scanRule(str, start) {
        const regexSeg = SedParser._scanSegment(str, start),
            replaceSeg = SedParser._scanSegment(str, regexSeg.end);

        if ([regexSeg, replaceSeg].some(seg => Util.empty(seg.value) && (seg === regexSeg || !seg.closed))) {
            return null;
        }

        let cursor = replaceSeg.end,
            flagsText;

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

    static _scanRules(str) {
        if (typeof str !== "string") {
            SedParser._throwInvalidInput(str);
        }

        if (!str.toLowerCase().startsWith("sed/") || str.length === 4) {
            SedParser._throwInvalidInput(str);
        }

        let rawRules = [],
            cursor = 4;

        while (cursor < str.length) {
            const rule = SedParser._scanRule(str, cursor);

            if (rule === null) {
                if (Util.empty(rawRules)) {
                    SedParser._throwInvalidInput(str);
                }

                SedParser._throwInvalidRule(rawRules.length, str);
            }

            rawRules.push(rule);
            cursor = rule.end;

            while (cursor < str.length && /\s/.test(str[cursor])) {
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
        const body = ScriptCommandType.parse(str).body;
        return body.replace(/\\(.)/g, (match, char) => (char === "/" ? "/" : match));
    }

    static _parseRule(rawRule, expIndex, defaultFlags) {
        const regexText = SedParser._parsePattern(rawRule.regexText),
            replace = SedParser._parsePattern(rawRule.replace);

        const rawFlags = rawRule.flagsText ?? defaultFlags,
            flags = ScriptCommandType.parse(rawFlags).body.toLowerCase();

        if (!RegexUtil.validFlags(flags) || flags.includes("y")) {
            throw new ParserError("Invalid regex flags", {
                code: SedErrorTypes.invalidFlags,
                i: expIndex,
                flagsText: flags
            });
        }

        try {
            const regex = new RE2(regexText, flags);
            return [regex, replace];
        } catch (err) {
            if (err instanceof SyntaxError) {
                throw new ParserError("Invalid regex or flags", {
                    code: SedErrorTypes.invalidRegex,
                    i: expIndex,
                    regexText,
                    flagsText: flags
                });
            }

            throw err;
        }
    }
}

export default SedParser;
