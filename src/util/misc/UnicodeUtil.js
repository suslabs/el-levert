const UnicodeUtil = Object.freeze({
    highSurrogateMin: 0xd800,
    highSurrogateMax: 0xdbff,
    lowSurrogateMin: 0xdc00,
    lowSurrogateMax: 0xdfff,
    bmpMax: 0xffff,

    _resolveCodeUnit: value => {
        return typeof value === "string" ? value.charCodeAt(0) : value;
    },

    getCodepoint: (str, idx = 0) => {
        return str.codePointAt(idx);
    },

    isHighSurrogate: value => {
        const code = UnicodeUtil._resolveCodeUnit(value);
        return code >= UnicodeUtil.highSurrogateMin && code <= UnicodeUtil.highSurrogateMax;
    },

    isLowSurrogate: value => {
        const code = UnicodeUtil._resolveCodeUnit(value);
        return code >= UnicodeUtil.lowSurrogateMin && code <= UnicodeUtil.lowSurrogateMax;
    },

    isSurrogate: value => {
        const code = UnicodeUtil._resolveCodeUnit(value);
        return code >= UnicodeUtil.highSurrogateMin && code <= UnicodeUtil.lowSurrogateMax;
    },

    isAstral: codepoint => {
        return codepoint > UnicodeUtil.bmpMax;
    },

    codepointStep: (str, idx = 0) => {
        const cp = str.codePointAt(idx);
        return UnicodeUtil.isAstral(cp) ? 2 : 1;
    },

    advanceIndex: (str, idx, unicode = true) => {
        return unicode ? idx + UnicodeUtil.codepointStep(str, idx) : idx + 1;
    },

    getLastChar: str => {
        if (str.length === 0) {
            return { char: "", idx: 0 };
        }

        let idx = str.length - 1;

        if (
            idx > 0 &&
            UnicodeUtil.isLowSurrogate(str.charCodeAt(idx)) &&
            UnicodeUtil.isHighSurrogate(str.charCodeAt(idx - 1))
        ) {
            idx--;
        }

        return { char: str.slice(idx), idx };
    },

    sliceSafe: (str, start = 0, end = str.length) => {
        const len = str.length;

        start = start < 0 ? Math.max(len + start, 0) : Math.min(start, len);
        end = end < 0 ? Math.max(len + end, 0) : Math.min(end, len);

        if (end <= start) {
            return "";
        }

        if (
            start > 0 &&
            UnicodeUtil.isLowSurrogate(str.charCodeAt(start)) &&
            UnicodeUtil.isHighSurrogate(str.charCodeAt(start - 1))
        ) {
            start++;
        }

        if (
            end < len &&
            end > start &&
            UnicodeUtil.isHighSurrogate(str.charCodeAt(end - 1)) &&
            UnicodeUtil.isLowSurrogate(str.charCodeAt(end))
        ) {
            end--;
        }

        return str.slice(start, end);
    }
});

export default UnicodeUtil;
