import TextValues from "./TextValues.js";
import TextSequence from "./TextSequence.js";
import TextLayout from "./TextLayout.js";
import TableText from "./table/TableText.js";
import TextKinds from "./TextKinds.js";

const inlineContent = { kind: TextKinds.inline, ref: TextValues.inlineContent, emit: TextValues.emitContent };

const TextOperations = Object.freeze({
    literal: { kind: TextKinds.inline, ref: TextValues.literal, emit: TextValues.emitLiteral },
    join: { kind: TextSequence.kind, ref: TextSequence.normalize, emit: TextSequence.emit, boundary: false },
    paragraphs: { kind: TextKinds.block, ref: TextSequence.paragraphs, emit: TextSequence.emitParagraphs },
    variant: { kind: TextSequence.kind, ref: TextSequence.variant, emit: TextSequence.emitVariant, boundary: false },
    rich: { kind: TextSequence.kind, ref: TextValues.rich, emit: TextValues.emitRich },

    bold: inlineContent,
    italic: inlineContent,
    underline: inlineContent,
    strike: inlineContent,
    spoiler: inlineContent,
    code: { kind: TextKinds.inline, ref: TextValues.literal, emit: TextValues.emitLiteral },
    codeBlock: { kind: TextKinds.block, ref: TextValues.codeBlock, emit: TextValues.emitCodeBlock },

    heading: { kind: TextKinds.block, ref: TextLayout.heading, emit: TextLayout.emitHeading },
    subtext: { ...inlineContent, kind: TextKinds.block },
    quote: { kind: TextKinds.block, ref: TextValues.content, emit: TextValues.emitContent },
    indent: { kind: TextKinds.block, ref: TextLayout.indent, emit: TextLayout.emitIndent },
    item: { kind: TextKinds.item, ref: TextLayout.item, emit: TextLayout.emitItem },
    list: { kind: TextKinds.block, ref: TextLayout.list, emit: TextLayout.emitList },
    keyValues: { kind: TextKinds.block, ref: TextLayout.keyValues, emit: TextLayout.emitKeyValues },
    table: { kind: TextKinds.block, ref: TableText.normalize, emit: TableText.emit },

    number: { kind: TextKinds.inline, ref: TextValues.number, emit: TextValues.emitLiteral },
    size: { kind: TextKinds.inline, ref: TextValues.size, emit: TextValues.emitLiteral },
    duration: { kind: TextKinds.inline, ref: TextValues.duration, emit: TextValues.emitLiteral },
    shortDuration: { kind: TextKinds.inline, ref: TextValues.shortDuration, emit: TextValues.emitLiteral },
    date: { kind: TextKinds.inline, ref: TextValues.date, emit: TextValues.emitLiteral },
    timestamp: { kind: TextKinds.inline, ref: TextValues.timestamp, emit: TextValues.emitTimestamp },

    link: { kind: TextKinds.inline, ref: TextValues.link, emit: TextValues.emitLink },
    url: { kind: TextKinds.inline, ref: TextValues.url, emit: TextValues.emitUrl },
    userMention: { kind: TextKinds.inline, ref: TextValues.userMention, emit: TextValues.emitMention },
    roleMention: { kind: TextKinds.inline, ref: TextValues.roleMention, emit: TextValues.emitMention },
    channelMention: { kind: TextKinds.inline, ref: TextValues.channelMention, emit: TextValues.emitMention },
    commandMention: { kind: TextKinds.inline, ref: TextValues.commandMention, emit: TextValues.emitCommand },
    emoji: { kind: TextKinds.inline, ref: TextValues.emoji, emit: TextValues.emitEmoji },
    configEmoji: { kind: TextKinds.inline, ref: TextValues.configEmoji, emit: TextValues.emitEmoji }
});

export default TextOperations;
