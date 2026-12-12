import TextValues from "./TextValues.js";
import TextSequence from "./TextSequence.js";
import TextLayout from "./TextLayout.js";
import TableText from "./table/TableText.js";
import TextKinds from "./TextKinds.js";

const inlineContent = { kind: TextKinds.inline, prepare: TextValues.inlineContent, emit: TextValues.emitContent };

const CoreTextOperations = Object.freeze({
    literal: { kind: TextKinds.inline, ref: TextValues.literal, emit: TextValues.emitLiteral },
    join: { kind: TextSequence.kind, prepare: TextSequence.normalize, emit: TextSequence.emit, boundary: false },
    paragraphs: { kind: TextKinds.block, prepare: TextSequence.paragraphs, emit: TextSequence.emitParagraphs },
    variant: {
        kind: TextSequence.kind,
        prepare: TextSequence.variant,
        emit: TextSequence.emitVariant,
        boundary: false
    },
    rich: { kind: TextKinds.inline, prepare: TextValues.rich, emit: TextValues.emitMarkup },
    richBlock: { kind: TextKinds.block, prepare: TextValues.richBlock, emit: TextValues.emitMarkup },
    verbatim: { kind: TextKinds.inline, ref: TextValues.verbatim, emit: TextValues.emitMarkup },

    bold: inlineContent,
    italic: inlineContent,
    underline: inlineContent,
    strike: inlineContent,
    spoiler: inlineContent,
    code: { kind: TextKinds.inline, ref: TextValues.literal, emit: TextValues.emitLiteral },
    codeBlock: { kind: TextKinds.block, ref: TextValues.codeBlock, emit: TextValues.emitCodeBlock },

    heading: { kind: TextKinds.block, prepare: TextLayout.heading, emit: TextLayout.emitHeading },
    subtext: { ...inlineContent, kind: TextKinds.block },
    quote: { kind: TextKinds.block, prepare: TextValues.content, emit: TextValues.emitContent },
    indent: { kind: TextKinds.block, prepare: TextLayout.indent, emit: TextLayout.emitIndent },
    item: { kind: TextKinds.item, prepare: TextLayout.item, emit: TextLayout.emitItem },
    list: { kind: TextKinds.block, prepare: TextLayout.list, emit: TextLayout.emitList },
    keyValues: { kind: TextKinds.block, prepare: TextLayout.keyValues, emit: TextLayout.emitKeyValues },
    table: { kind: TextKinds.block, prepare: TableText.normalize, emit: TableText.emit },

    number: { kind: TextKinds.inline, ref: TextValues.number, emit: TextValues.emitLiteral },
    size: { kind: TextKinds.inline, ref: TextValues.size, emit: TextValues.emitLiteral },
    duration: { kind: TextKinds.inline, ref: TextValues.duration, emit: TextValues.emitLiteral },
    shortDuration: { kind: TextKinds.inline, ref: TextValues.shortDuration, emit: TextValues.emitLiteral },
    date: { kind: TextKinds.inline, ref: TextValues.date, emit: TextValues.emitLiteral },

    link: { kind: TextKinds.inline, prepare: TextValues.link, emit: TextValues.emitLink },
    url: { kind: TextKinds.inline, ref: TextValues.url, emit: TextValues.emitUrl }
});

export default CoreTextOperations;
