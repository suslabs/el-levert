import { EmbedBuilder, escapeMarkdown, bold, inlineCode } from "discord.js";

import BaseCommand from "./BaseCommand.js";

import Util from "../../util/Util.js";
import ArrayUtil from "../../util/ArrayUtil.js";
import DiscordUtil from "../../util/DiscordUtil.js";

import CommandParser from "../../parsers/command/CommandParser.js";
import PositionalCommandReader from "../../parsers/command/reader/PositionalCommandReader.js";

import TextCommandInfo from "./info/TextCommandInfo.js";
import TextCommandContext from "./context/TextCommandContext.js";

function extractSummary(description) {
    if (!Util.nonemptyString(description)) {
        return "";
    }

    const firstPara = Util.first(description.trim().split(/\r?\n\s*\r?\n/)),
        normalized = firstPara.replace(/\s+/g, " ").trim();

    const match = normalized.match(/^.+?[.!?](?=\s+[A-Z]|$)/);
    return match ? Util.first(match) : normalized;
}

function chunkHelpText(text, maxLen) {
    const lines = text.split("\n"),
        chunks = [];

    let current = "";

    for (const line of lines) {
        const safeLine = line.length > maxLen ? Util.trimString(line, maxLen) : line,
            next = Util.empty(current) ? safeLine : `${current}\n${safeLine}`;

        if (next.length > maxLen && !Util.empty(current)) {
            chunks.push(current);
            current = safeLine;
        } else {
            current = next;
        }
    }

    if (!Util.empty(current)) {
        chunks.push(current);
    }

    return chunks;
}

class TextCommand extends BaseCommand {
    static infoClass = TextCommandInfo;
    static contextClass = TextCommandContext;

    static {
        this._registerInfoGetters();
    }

    constructor(info) {
        super(info);

        this.parser = new CommandParser(this);
    }

    get hasHelp() {
        return (
            !Util.empty(this.description) ||
            !Util.empty(this.usage) ||
            (!this.subcommand && !Util.empty(this.getSubcmds()))
        );
    }

    matches(name, checkAliases = true) {
        return super.matches(name) || (checkAliases && this.aliases.includes(name));
    }

    matchesSubcmd(name, checkAliases = true) {
        return this.getSubcmdNames(checkAliases).includes(name);
    }

    getName(full, parentSep, aliasSep = "/") {
        let name = this.name;

        if (aliasSep !== false && !Util.empty(this.aliases)) {
            const names = [name].concat(this.aliases);
            name = names.join(aliasSep);
        }

        return super._getName(name, full, parentSep);
    }

    getSubcmd(name, includeAliases = true) {
        const subcmds = this.getSubcmdMap(includeAliases);
        return subcmds.get(name) ?? null;
    }

    getSubcmdNames(includeAliases = true) {
        return includeAliases ? Array.from(super.getSubcmdMap().keys()) : super.getSubcmdNames();
    }

    getSubcmds() {
        return Array.from(this.getSubcmdMap(false).values());
    }

    getSubcmdList(includeAliases = true, sep = "|") {
        if (this.subcommand) {
            return "";
        }

        let subNames = this.getSubcmdNames(includeAliases);
        ArrayUtil.sort(subNames);

        return subNames.join(sep);
    }

    getSubcmdMap(includeAliases = true) {
        const subMap = super.getSubcmdMap();

        if (includeAliases) {
            return subMap;
        }

        const entries = Array.from(subMap.entries()),
            uniqueSubcmds = entries.filter(([name, cmd]) => name === cmd.name);

        return new Map(uniqueSubcmds);
    }

    addSubcommand(subcmd) {
        super.addSubcommand(subcmd);

        for (const alias of subcmd.aliases) {
            this.subcmds.set(alias, subcmd);
        }
    }

    removeSubcommand(subcmd) {
        super.removeSubcommand(subcmd);

        for (const alias of subcmd.aliases) {
            this.subcmds.delete(alias);
        }
    }

    isHelpCall(context) {
        if (!this.hasHelp) {
            return false;
        }

        const [firstArg, rest] = PositionalCommandReader.split(context.argsText);

        if (firstArg === "usage") {
            return Util.empty(rest);
        }

        return this.helpArgs.includes(firstArg);
    }

    getSummary() {
        return Util.empty(this.summary) ? extractSummary(this.description) : this.summary;
    }

    getHelpText(discord = false, context = null) {
        const description = Util.empty(this.description) ? "No description provided." : this.description,
            usage = this.usage ?? "",
            args = this.args ?? "";

        let text = usage;

        if (!Util.empty(args)) {
            const syntax = this.getArgsHelp(args, false);

            if (!usage.includes(syntax) && !usage.includes(args)) {
                text = Util.empty(usage) ? syntax : `${syntax}\n\n${usage}`;
            }
        }

        const usageText = Util.empty(text) ? "No usage provided." : text;

        const subcmds = this.subcommand ? [] : this.getSubcmds(context?.perm),
            subcmdsText = this._formatSubcmdsHelp(subcmds, discord);

        const sections = [
            { name: "Description", value: description },
            { name: "Usage", value: usageText }
        ];

        if (!Util.empty(subcmdsText)) {
            sections.push({ name: "Subcommands", value: subcmdsText });
        }

        if (discord) {
            return {
                embeds: this._buildHelpEmbeds(sections)
            };
        } else {
            return sections.map(section => `${section.name}:\n${section.value}`).join("\n\n");
        }
    }

    getArgsHelp(args, discord = false) {
        args ??= this.args;

        const prefix = this.prefix + (this.subcommand ? this.parent + " " : "");

        const formattedName = discord ? bold(escapeMarkdown(this.name)) : this.name,
            formattedArgs = Util.empty(args) ? "" : " " + (discord ? inlineCode(args) : args);

        return `${prefix}${formattedName}${formattedArgs}`;
    }

    getSubcmdHelp(discord = false) {
        const subcmds = this.getSubcmdList(false);
        return this._formatSubcmdHelp(subcmds, discord);
    }

    async execute(context) {
        context = this.createContext(context);

        if (!this.subcommand) {
            const [subName, subArgs] = PositionalCommandReader.split(context.argsText),
                subCmd = this.getSubcmd(subName);

            if (subCmd !== null) {
                return await subCmd.execute(
                    context.withArgs(subArgs, {
                        commandName: subName
                    })
                );
            }
        }

        if (this.isHelpCall(context)) {
            return this.getHelpText(undefined, context);
        }

        return await super.execute(context);
    }

    equals(cmd) {
        return super.equals(cmd) && ArrayUtil.sameElements(this.aliases, cmd.aliases, false);
    }

    _getSubcmdHelpBadge() {
        return "";
    }

    _formatSubcmdHelpEntry(subcmd, discord) {
        const name = discord ? bold(escapeMarkdown(subcmd.name)) : subcmd.name,
            args = Util.empty(subcmd.args) ? "" : " " + (discord ? inlineCode(subcmd.args) : subcmd.args),
            badge = this._getSubcmdHelpBadge(subcmd, discord),
            summary = subcmd.getSummary();

        const suffix = Util.empty(summary) ? "" : `: ${summary}`;
        return `- ${name}${args}${badge}${suffix}`;
    }

    _formatSubcmdsHelp(subcmds, discord) {
        if (Util.empty(subcmds)) {
            return "";
        }

        const sorted = [...subcmds].sort((a, b) => a.name.localeCompare(b.name));
        return sorted.map(subcmd => this._formatSubcmdHelpEntry(subcmd, discord)).join("\n");
    }

    _buildHelpEmbeds(sections) {
        const totalChars = sections.reduce((sum, section) => sum + section.name.length + section.value.length, 0),
            fitsFields =
                sections.length <= DiscordUtil.embedLimits.fields &&
                totalChars <= DiscordUtil.embedLimits.total &&
                sections.every(section => section.value.length <= DiscordUtil.embedLimits.fieldValue);

        if (fitsFields) {
            return [new EmbedBuilder().addFields(sections)];
        }

        const fullText = sections.map(section => `**${section.name}:**\n${section.value}`).join("\n\n");

        if (fullText.length <= DiscordUtil.embedLimits.description) {
            return [new EmbedBuilder().setDescription(fullText)];
        }

        return chunkHelpText(fullText, DiscordUtil.embedLimits.description).map(chunk =>
            new EmbedBuilder().setDescription(chunk)
        );
    }

    _formatSubcmdHelp(subcmds, discord) {
        const formattedName = discord ? bold(escapeMarkdown(this.name)) : this.name,
            formattedSubcmds = discord ? inlineCode(subcmds) : subcmds;

        return `${this.prefix}${formattedName} ${formattedSubcmds}`;
    }
}

export default TextCommand;
