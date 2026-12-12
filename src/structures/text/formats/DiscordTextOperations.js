import DiscordTextValues from "./DiscordTextValues.js";
import TextKinds from "../TextKinds.js";

const DiscordTextOperations = Object.freeze({
    timestamp: { kind: TextKinds.inline, ref: DiscordTextValues.timestamp, emit: DiscordTextValues.emitTimestamp },
    userMention: {
        kind: TextKinds.inline,
        prepare: DiscordTextValues.userMention,
        emit: DiscordTextValues.emitMention
    },
    roleMention: {
        kind: TextKinds.inline,
        prepare: DiscordTextValues.roleMention,
        emit: DiscordTextValues.emitMention
    },
    channelMention: {
        kind: TextKinds.inline,
        prepare: DiscordTextValues.channelMention,
        emit: DiscordTextValues.emitMention
    },
    commandMention: {
        kind: TextKinds.inline,
        ref: DiscordTextValues.commandMention,
        emit: DiscordTextValues.emitCommand
    },
    emoji: { kind: TextKinds.inline, ref: DiscordTextValues.emoji, emit: DiscordTextValues.emitEmoji },
    configEmoji: { kind: TextKinds.inline, ref: DiscordTextValues.configEmoji, emit: DiscordTextValues.emitEmoji }
});

export default DiscordTextOperations;
