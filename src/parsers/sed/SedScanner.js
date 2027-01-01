import { sedCommandSpecs } from "./SedCommands.js";
import SedErrorTypes from "./SedErrorTypes.js";

import ParserError from "../../errors/ParserError.js";

class SedScanner {
    static matchPrefix(str) {
        if (typeof str !== "string") {
            return null;
        }

        const lower = str.toLowerCase();

        for (const command of Object.values(sedCommandSpecs)) {
            const prefix = command.prefix,
                next = str[prefix.length];

            if (!lower.startsWith(prefix)) {
                continue;
            }

            if (next === "/") {
                return {
                    command,
                    delimiter: "/",
                    start: prefix.length + 1
                };
            } else if (typeof next !== "undefined" && this._whitespaceRegex.test(next)) {
                let start = prefix.length + 1;

                while (start < str.length && this._whitespaceRegex.test(str[start])) {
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

    static fromString(str) {
        const match = this.matchPrefix(str);
        return match === null ? null : new this(str, match);
    }

    constructor(str, match) {
        this.str = str;
        this.command = match.command;
        this.delimiter = match.delimiter;
        this.start = match.start;

        this._failedPositions = new Set();
        this._furthestInvalidRule = null;
    }

    tryScan() {
        if (this.start >= this.str.length) {
            return { rawRules: null, invalidRule: null };
        }

        if (this.delimiter === " " && this.str[this.start] === "/") {
            return { rawRules: null, invalidRule: null };
        }

        this._failedPositions.clear();
        this._furthestInvalidRule = null;

        const rawRules = this._parseRuleList(this.start, 0);
        return { rawRules, invalidRule: this._furthestInvalidRule };
    }

    scanRules(maxRules = null) {
        const { rawRules, invalidRule } = this.tryScan();

        if (rawRules === null) {
            if (invalidRule !== null) {
                throw new ParserError("Invalid regex args", {
                    code: SedErrorTypes.invalidRule,
                    i: invalidRule.idx,
                    str: this.str
                });
            }

            throw new ParserError("Invalid input string", {
                code: SedErrorTypes.invalidInput,
                str: this.str
            });
        }

        if (maxRules !== null && rawRules.length > maxRules) {
            throw new ParserError(`Too many sed expressions (maximum ${maxRules})`, {
                code: SedErrorTypes.tooManyRules,
                maxRules
            });
        }

        return rawRules;
    }

    static _whitespaceRegex = /\s/;

    _isWhitespace(idx) {
        return idx < this.str.length && SedScanner._whitespaceRegex.test(this.str[idx]);
    }

    _skipWhitespace(idx) {
        while (this._isWhitespace(idx)) {
            idx++;
        }

        return idx;
    }

    _recordInvalidRule(idx) {
        if (this._furthestInvalidRule === null || idx > this._furthestInvalidRule.idx) {
            this._furthestInvalidRule = { idx };
        }
    }

    _scanFenced(start) {
        if (this.str[start] !== "`") {
            return null;
        }

        const isBlock = this.str.startsWith("```", start),
            fenceLen = isBlock ? 3 : 1,
            fence = "`".repeat(fenceLen);

        const closeIdx = this.str.indexOf(fence, start + fenceLen);

        if (closeIdx === -1) {
            return null;
        }

        if (!isBlock) {
            const inner = this.str.slice(start + fenceLen, closeIdx);

            if (inner.includes("\n") || inner.includes("\r")) {
                return null;
            }
        }

        const end = closeIdx + fenceLen;
        return { value: this.str.slice(start, end), end };
    }

    _scanPattern(start) {
        const fenced = this._scanFenced(start);

        if (fenced !== null && this.str[fenced.end] === "/") {
            return { value: fenced.value, end: fenced.end + 1 };
        }

        let i = start;

        while (i < this.str.length) {
            const ch = this.str[i];

            if (ch === "\\") {
                i += i + 1 < this.str.length ? 2 : 1;
            } else if (ch === "/") {
                if (i === start) {
                    return null;
                }

                return { value: this.str.slice(start, i), end: i + 1 };
            } else {
                i++;
            }
        }

        return null;
    }

    _scanReplace(start) {
        const fenced = this._scanFenced(start);

        if (fenced !== null) {
            if (this.str[fenced.end] === "/") {
                return {
                    value: fenced.value,
                    end: fenced.end + 1,
                    closed: true,
                    hasTrailing: false,
                    splitPoints: []
                };
            } else if (fenced.end >= this.str.length) {
                return {
                    value: fenced.value,
                    end: fenced.end,
                    closed: false,
                    hasTrailing: false,
                    splitPoints: []
                };
            } else if (this._isWhitespace(fenced.end)) {
                const next = this._skipWhitespace(fenced.end);

                if (next >= this.str.length) {
                    return {
                        value: fenced.value,
                        end: this.str.length,
                        closed: false,
                        hasTrailing: false,
                        splitPoints: []
                    };
                }

                return {
                    value: fenced.value,
                    end: fenced.end,
                    closed: false,
                    hasTrailing: true,
                    splitPoints: [{ end: fenced.end, next }]
                };
            }
        }

        const splitPoints = [];

        let closed = false,
            i = start;

        while (i < this.str.length) {
            const ch = this.str[i];

            if (ch === "\\") {
                i += i + 1 < this.str.length ? 2 : 1;
            } else if (ch === "/") {
                closed = true;
                break;
            } else if (this._isWhitespace(i)) {
                const wsStart = i,
                    next = this._skipWhitespace(i);

                if (next < this.str.length) {
                    splitPoints.push({ end: wsStart, next });
                }

                i = next;
            } else {
                i++;
            }
        }

        return {
            value: this.str.slice(start, i),
            end: closed ? i + 1 : i,
            closed,
            hasTrailing: false,
            splitPoints
        };
    }

    _scanFlags(start) {
        const fenced = this._scanFenced(start);

        if (fenced !== null) {
            if (fenced.end >= this.str.length || this._isWhitespace(fenced.end)) {
                return { value: fenced.value, end: fenced.end };
            } else if (this.str[fenced.end] === "/") {
                return null;
            }
        }

        let i = start;

        while (i < this.str.length) {
            const ch = this.str[i];

            if (ch === "\\") {
                i += i + 1 < this.str.length ? 2 : 1;
            } else if (ch === "/") {
                return null;
            } else if (this._isWhitespace(i)) {
                break;
            } else {
                i++;
            }
        }

        return {
            value: i === start ? undefined : this.str.slice(start, i),
            end: i
        };
    }

    _parseRuleList(cursor, ruleIdx) {
        if (cursor >= this.str.length) {
            return [];
        }

        if (this._failedPositions.has(cursor)) {
            return null;
        }

        const isChained = ruleIdx > 0,
            hasLeadingSlash = isChained && this.str[cursor] === "/";

        let ruleStart = cursor;

        if (hasLeadingSlash) {
            ruleStart++;

            if (ruleStart >= this.str.length) {
                this._recordInvalidRule(ruleIdx);
                this._failedPositions.add(cursor);

                return null;
            }
        }

        const patternSeg = this._scanPattern(ruleStart);

        if (patternSeg === null) {
            if (hasLeadingSlash) {
                this._recordInvalidRule(ruleIdx);
            }

            this._failedPositions.add(cursor);
            return null;
        }

        const replaceStart = patternSeg.end,
            replaceInfo = this._scanReplace(replaceStart);

        let hadValidClosedRule = false;

        if (replaceInfo.closed) {
            const flagsSeg = this._scanFlags(replaceInfo.end);

            if (flagsSeg !== null) {
                hadValidClosedRule = true;

                const nextCursor = this._skipWhitespace(flagsSeg.end),
                    rest = this._parseRuleList(nextCursor, ruleIdx + 1);

                if (rest !== null) {
                    const rule = {
                        regexText: patternSeg.value,
                        replace: replaceInfo.value,
                        flagsText: flagsSeg.value
                    };

                    return [rule, ...rest];
                }
            }
        }

        if (!replaceInfo.closed && !replaceInfo.hasTrailing) {
            return [
                {
                    regexText: patternSeg.value,
                    replace: replaceInfo.value,
                    flagsText: undefined
                }
            ];
        }

        for (let i = replaceInfo.splitPoints.length - 1; i >= 0; i--) {
            const { end, next } = replaceInfo.splitPoints[i];

            if (this.delimiter === "/" && this.str[next] !== "/") {
                continue;
            }

            const rest = this._parseRuleList(next, ruleIdx + 1);

            if (rest !== null) {
                const rule = {
                    regexText: patternSeg.value,
                    replace: replaceInfo.hasTrailing ? replaceInfo.value : this.str.slice(replaceStart, end),
                    flagsText: undefined
                };

                return [rule, ...rest];
            }
        }

        if (hasLeadingSlash && !hadValidClosedRule) {
            this._recordInvalidRule(ruleIdx);
        }

        this._failedPositions.add(cursor);
        return null;
    }
}

export default SedScanner;
