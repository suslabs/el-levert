import RE2 from "re2";

import { ScriptCommandType } from "../command/type/index.js";

import { SedCommands, sedCommandSpecs } from "./SedCommands.js";
import SedErrorTypes from "./SedErrorTypes.js";
import { sedFlagModes } from "./SedModes.js";

import Util from "../../util/Util.js";
import ObjectUtil from "../../util/ObjectUtil.js";
import RegexUtil from "../../util/misc/RegexUtil.js";

import ParserError from "../../errors/ParserError.js";

class SedParser {
    static literalFlag = "L";
    static defaultFlags = sedCommandSpecs[SedCommands.sed].defaultFlags;

    static getCommand(str) {
        const match = SedParser._matchPrefix(str);

        if (match === null || !SedParser._isValidPrefix(str, match)) {
            return null;
        }

        return match.command.prefix;
    }

    static hasPrefix(str) {
        return SedParser.getCommand(str) !== null;
    }

    static isHelp(str) {
        const match = SedParser._matchPrefix(str);
        return match !== null && match.delimiter === "/" && Util.empty(str.slice(match.start).trim());
    }

    static parse(str, options) {
        options = ObjectUtil.guaranteeObject(options);

        const maxRules = options.maxRules ?? null,
            { command, rawRules } = SedParser._scanRules(str, maxRules);

        const ruleOptions = {
            defaultFlags: options.defaultFlags ?? command.defaultFlags,
            flagModes: options.flagModes ?? sedFlagModes,
            literal: options.literal ?? command.literal
        };

        const singleRule = Util.single(rawRules);

        const rules = [],
            modes = [];

        for (let i = 0; i < rawRules.length; i++) {
            const idx = singleRule ? undefined : i,
                { rule, modes: ruleModes } = SedParser._parseRule(rawRules[i], idx, ruleOptions);

            rules.push(rule);

            for (const mode of ruleModes) {
                if (!modes.includes(mode)) {
                    modes.push(mode);
                }
            }
        }

        return { command: command.prefix, rules, modes };
    }

    static _whitespaceRegex = /\s/;
    static _unescapeSlashRegex = /\\(.)/g;
    static _inlineCodeRegex = /^`([^`\r\n]*)`$/;
    static _disallowedFlags = new Set(["y"]);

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

    static _throwInvalidFlags(idx, flagsText) {
        throw new ParserError("Invalid regex flags", {
            code: SedErrorTypes.invalidFlags,
            i: idx,
            flagsText
        });
    }

    static _matchPrefix(str) {
        if (typeof str !== "string") {
            return null;
        }

        const lower = str.toLowerCase();

        for (const command of Object.values(sedCommandSpecs)) {
            const prefix = command.prefix;

            if (!lower.startsWith(prefix)) {
                continue;
            }

            const next = str[prefix.length];

            if (next === "/") {
                return {
                    command,
                    delimiter: "/",
                    start: prefix.length + 1
                };
            }

            if (typeof next !== "undefined" && SedParser._whitespaceRegex.test(next)) {
                let start = prefix.length + 1;

                while (start < str.length && SedParser._whitespaceRegex.test(str[start])) {
                    start++;
                }

                return {
                    command,
                    delimiter: " ",
                    start
                };
            }
        }

        return null;
    }

    static _isValidPrefix(str, match) {
        if (match.delimiter === "/") {
            return true;
        }

        if (match.start >= str.length || str[match.start] === "/") {
            return false;
        }

        return SedParser._scanRule(str, match.start) !== null;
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
        const match = SedParser._matchPrefix(str);

        if (match === null || match.start >= str.length) {
            SedParser._throwInvalidInput(str);
        } else if (match.delimiter === " " && str[match.start] === "/") {
            SedParser._throwInvalidInput(str);
        }

        const rawRules = [];

        let cursor = match.start;

        while (cursor < str.length) {
            if (maxRules !== null && rawRules.length >= maxRules) {
                throw new ParserError(`Too many sed expressions (maximum ${maxRules})`, {
                    code: SedErrorTypes.tooManyRules,
                    maxRules
                });
            }

            const hasLeadingSlash = !Util.empty(rawRules) && str[cursor] === "/";

            if (hasLeadingSlash) {
                cursor++;

                if (cursor >= str.length) {
                    SedParser._throwInvalidRule(rawRules.length, str);
                }
            }

            const rule = SedParser._scanRule(str, cursor);

            if (rule === null) {
                if (hasLeadingSlash) {
                    SedParser._throwInvalidRule(rawRules.length, str);
                }

                SedParser._throwInvalidInput(str);
            }

            rawRules.push(rule);
            cursor = rule.end;

            while (cursor < str.length && SedParser._whitespaceRegex.test(str[cursor])) {
                cursor++;
            }
        }

        return { command: match.command, rawRules };
    }

    static _unwrapCode(str) {
        const inlineMatch = str.match(SedParser._inlineCodeRegex);
        return inlineMatch !== null ? inlineMatch[1] : ScriptCommandType.parse(str).body;
    }

    static _parsePattern(str = "") {
        const body = SedParser._unwrapCode(str);
        return body.replace(SedParser._unescapeSlashRegex, (match, char) => (char === "/" ? "/" : match));
    }

    static _parseFlags(rawFlags, idx, defaultFlags, flagModes = sedFlagModes) {
        const body = typeof rawFlags === "undefined" ? "" : SedParser._unwrapCode(rawFlags);

        const modes = [];

        let regexChars = "";

        let literal = false;

        for (const ch of body) {
            if (Object.hasOwn(flagModes, ch)) {
                const mode = flagModes[ch];

                if (modes.includes(mode)) {
                    SedParser._throwInvalidFlags(idx, body);
                }

                modes.push(mode);
            } else if (ch === SedParser.literalFlag) {
                if (literal) {
                    SedParser._throwInvalidFlags(idx, body);
                }

                literal = true;
            } else {
                regexChars += ch.toLowerCase();
            }
        }

        const flags = Util.empty(regexChars) ? defaultFlags.toLowerCase() : regexChars,
            hasDisallowed = Array.from(flags).some(ch => SedParser._disallowedFlags.has(ch));

        if (!RegexUtil.validFlags(flags) || hasDisallowed) {
            SedParser._throwInvalidFlags(idx, body || flags);
        }

        return { flags, modes, literal };
    }

    static _parseRule(rawRule, idx, ruleOptions) {
        let regexText = SedParser._parsePattern(rawRule.regexText),
            replace = SedParser._parsePattern(rawRule.replace);

        if (Util.empty(regexText)) {
            if (typeof idx === "number") {
                SedParser._throwInvalidRule(idx, rawRule.regexText);
            }

            SedParser._throwInvalidInput(rawRule.regexText);
        }

        const { flags, modes, literal } = SedParser._parseFlags(
            rawRule.flagsText,
            idx,
            ruleOptions.defaultFlags,
            ruleOptions.flagModes
        );

        if (ruleOptions.literal || literal) {
            regexText = RegexUtil.escapeRegex(regexText);
            replace = replace.replaceAll("$", "$$$$");
        }

        try {
            const regex = new RE2(regexText, flags);
            return { rule: [regex, replace], modes };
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
