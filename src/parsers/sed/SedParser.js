import RE2 from "re2";

import SedScanner from "./SedScanner.js";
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
        const scanner = SedScanner.fromString(str);

        if (scanner === null) {
            return null;
        }

        if (scanner.delimiter === "/") {
            return scanner.command.prefix;
        }

        const { rawRules, invalidRule } = scanner.tryScan();
        return rawRules !== null || invalidRule !== null ? scanner.command.prefix : null;
    }

    static hasPrefix(str) {
        return this.getCommand(str) !== null;
    }

    static isHelp(str) {
        const match = SedScanner.matchPrefix(str);
        return match !== null && match.delimiter === "/" && Util.empty(str.slice(match.start).trim());
    }

    static parse(str, options) {
        options = ObjectUtil.guaranteeObject(options);

        const maxRules = options.maxRules ?? null;

        const scanner = SedScanner.fromString(str);

        if (scanner === null) {
            this._throwInvalidInput(str);
        }

        const rawRules = scanner.scanRules(maxRules),
            singleRule = Util.single(rawRules);

        const ruleOptions = {
            defaultFlags: options.defaultFlags ?? scanner.command.defaultFlags,
            flagModes: options.flagModes ?? sedFlagModes,
            literal: options.literal ?? scanner.command.literal
        };

        const rules = [],
            modes = [];

        for (let i = 0; i < rawRules.length; i++) {
            const idx = singleRule ? undefined : i,
                { rule, modes: ruleModes } = this._compileRule(rawRules[i], idx, ruleOptions);

            rules.push(rule);

            for (const mode of ruleModes) {
                if (!modes.includes(mode)) {
                    modes.push(mode);
                }
            }
        }

        return { command: scanner.command.prefix, rules, modes };
    }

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

    static _unwrapCode(str) {
        const inlineMatch = str.match(this._inlineCodeRegex);
        return inlineMatch !== null ? inlineMatch[1] : ScriptCommandType.parse(str).body;
    }

    static _parsePattern(str = "") {
        const body = this._unwrapCode(str);
        return body.replace(this._unescapeSlashRegex, (match, char) => (char === "/" ? "/" : match));
    }

    static _parseFlags(rawFlags, idx, defaultFlags, flagModes = sedFlagModes) {
        const body = typeof rawFlags === "undefined" ? "" : this._unwrapCode(rawFlags);

        const modes = [];

        let regexChars = "";

        let literal = false;

        for (const ch of body) {
            if (Object.hasOwn(flagModes, ch)) {
                const mode = flagModes[ch];

                if (modes.includes(mode)) {
                    this._throwInvalidFlags(idx, body);
                }

                modes.push(mode);
            } else if (ch === this.literalFlag) {
                if (literal) {
                    this._throwInvalidFlags(idx, body);
                }

                literal = true;
            } else {
                regexChars += ch.toLowerCase();
            }
        }

        const flags = Util.empty(regexChars) ? defaultFlags.toLowerCase() : regexChars,
            hasDisallowed = Array.from(flags).some(ch => this._disallowedFlags.has(ch));

        if (!RegexUtil.validFlags(flags) || hasDisallowed) {
            this._throwInvalidFlags(idx, body || flags);
        }

        return { flags, modes, literal };
    }

    static _compileRule(rawRule, idx, ruleOptions) {
        let regexText = this._parsePattern(rawRule.regexText),
            replace = this._parsePattern(rawRule.replace);

        if (Util.empty(regexText)) {
            if (typeof idx === "number") {
                this._throwInvalidRule(idx, rawRule.regexText);
            }

            this._throwInvalidInput(rawRule.regexText);
        }

        const { flags, modes, literal } = this._parseFlags(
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
