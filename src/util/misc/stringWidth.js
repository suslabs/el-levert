import { stripVTControlCharacters } from "node:util";

import eastAsianWideRanges from "./eastAsianWideRanges.js";

const segmenter = new Intl.Segmenter();

const printableAscii = /^[\x20-\x7e]*$/,
    nonPrinting = /[\p{Default_Ignorable_Code_Point}\p{Cc}\p{Cf}\p{Mn}\p{Me}\p{Cs}]/u,
    spacingMark = /\p{Mc}/u;

const emoji = /^(?:\p{RGI_Emoji}|[0-9#*]\u20E3)$/v,
    joinedEmoji = /\p{Extended_Pictographic}[^\u200d]*\u200d\p{Extended_Pictographic}/u,
    jamo = /[\u1100-\u11ff\ua960-\ua97c\ud7b0-\ud7fb]/u;

function isPrintableAscii(text) {
    return printableAscii.test(text);
}

function* graphemes(text) {
    if (isPrintableAscii(text)) {
        yield* text;
    } else {
        for (const { segment } of segmenter.segment(text)) {
            yield segment;
        }
    }
}

function scalarWidth(cp) {
    let lo = 0,
        hi = eastAsianWideRanges.length / 2;

    while (lo < hi) {
        const i = Math.floor((lo + hi) / 2);

        const start = eastAsianWideRanges[2 * i],
            end = eastAsianWideRanges[2 * i + 1];

        if (cp < start) {
            hi = i;
        } else if (cp > end) {
            lo = i + 1;
        } else {
            return 2;
        }
    }

    return 1;
}

function hangulWidth(text) {
    let width = 0,
        leading = false,
        syllable = false;

    for (const char of text) {
        if (nonPrinting.test(char)) {
            continue;
        }

        const cp = char.codePointAt(0);

        const vowel = (cp >= 0x1160 && cp <= 0x11a7) || (cp >= 0xd7b0 && cp <= 0xd7c6),
            trailing = (cp >= 0x11a8 && cp <= 0x11ff) || (cp >= 0xd7cb && cp <= 0xd7fb);

        if (leading && vowel) {
            syllable = true;
        } else {
            if (!syllable || !trailing) {
                width += scalarWidth(cp);
            }

            syllable = false;
        }

        leading = (cp >= 0x1100 && cp <= 0x115f) || (cp >= 0xa960 && cp <= 0xa97c);
    }

    return width;
}

function graphemeWidth(text) {
    if (isPrintableAscii(text)) {
        return text.length;
    } else if (emoji.test(text) || joinedEmoji.test(text)) {
        return 2;
    } else if (jamo.test(text)) {
        return hangulWidth(text);
    }

    let width = 0;

    for (const char of text) {
        if (nonPrinting.test(char)) {
            continue;
        }

        const cp = char.codePointAt(0);

        if (width === 0 || spacingMark.test(char) || (cp >= 0xff00 && cp <= 0xffef)) {
            width += scalarWidth(cp);
        }
    }

    return width;
}

function stringWidth(text) {
    if (text.includes("\u001b") || text.includes("\u009b")) {
        text = stripVTControlCharacters(text);
    }

    if (isPrintableAscii(text)) {
        return text.length;
    }

    let width = 0;

    for (const { segment } of segmenter.segment(text)) {
        width += graphemeWidth(segment);
    }

    return width;
}

export { graphemes, graphemeWidth, isPrintableAscii, stringWidth };
