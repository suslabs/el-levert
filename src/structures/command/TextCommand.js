import { EmbedBuilder } from "discord.js";

import BaseCommand from "./BaseCommand.js";
import CommandParser from "../../parsers/command/CommandParser.js";
import PositionalCommandReader from "../../parsers/command/reader/PositionalCommandReader.js";

import TextCommandInfo from "./info/TextCommandInfo.js";
import TextCommandContext from "./context/TextCommandContext.js";

import { fmt, bold, code, join, list, rich, richBlock, TextFormats } from "../text/format.js";
import FormattedText from "../text/FormattedText.js";

import Util from "../../util/Util.js";
import ArrayUtil from "../../util/ArrayUtil.js";
import DiscordUtil from "../../util/DiscordUtil.js";

function extractSummary(description) {
    if (!Util.nonemptyString(description)) {
        return "";
    }

    const paragraphs = description.trim().split(/\r?\n\s*\r?\n/),
        firstPara = Util.first(paragraphs),
        normalized = firstPara.replace(/\s+/g, " ").trim();

    const match = normalized.match(/^.+?[.!?](?=\s+[A-Z]|$)/);
    return match ? Util.first(match) : normalized;
}

function chunkHelpText(text, maxLen) {
    const lines = text.split("\n"),
        chunks = [];

    let current = "";

    for (const line of lines) {
        const part = line.length > maxLen ? Util.trimString(line, maxLen) : line,
            next = Util.empty(current) ? part : `${current}\n${part}`;

        if (next.length > maxLen && !Util.empty(current)) {
            chunks.push(current);
            current = part;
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
        return includeAliases ? Array.from(super.getSubcmdMap().keys()) : [...super.getSubcmdNames()];
    }

    getSubcmds() {
        return Array.from(this.getSubcmdMap(false).values());
    }

    getSubcmdList(includeAliases = true, sep = "|") {
        if (this.subcommand) {
            return "";
        }

        const subNames = this.getSubcmdNames(includeAliases);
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
            const syntax = this.formatArgsHelp(args).render(false);

            if (!usage.includes(syntax) && !usage.includes(args)) {
                text = Util.empty(usage) ? syntax : `${syntax}\n\n${usage}`;
            }
        }

        const usageText = Util.empty(text) ? "No usage provided." : text;

        const subcmds = this.subcommand ? [] : this.getSubcmds(context?.perm),
            subcmdsText = this._formatSubcmdsHelp(subcmds);

        const sections = [
            { name: "Description", value: description },
            { name: "Usage", value: usageText }
        ];

        if (subcmdsText !== null) {
            sections.push({ name: "Subcommands", value: subcmdsText });
        }

        if (discord) {
            return {
                embeds: this._buildHelpEmbeds(sections)
            };
        } else {
            return sections
                .map(({ name, value }) => `${name}:\n${FormattedText.materialize(value, false)}`)
                .join("\n\n");
        }
    }

    formatArgsHelp(args) {
        args ??= this.args;

        const prefix = this.prefix + (this.subcommand ? this.parent + " " : ""),
            suffix = Util.empty(args) ? "" : fmt` ${code(args)}`;
        return fmt`${prefix}${bold(this.name)}${suffix}`;
    }

    formatSubcmdHelp() {
        const subcmds = this.getSubcmdList(false);
        return this._formatSubcmdHelp(subcmds);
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

        context.parseArgs();
        return await super.execute(context);
    }

    equals(cmd) {
        return super.equals(cmd) && ArrayUtil.sameElements(this.aliases, cmd.aliases, false);
    }

    _getSubcmdHelpBadge() {
        return "";
    }

    _formatSubcmdHelpEntry(subcmd) {
        const args = Util.empty(subcmd.args) ? "" : fmt` ${code(subcmd.args)}`,
            badge = this._getSubcmdHelpBadge(subcmd),
            summary = subcmd.getSummary();

        const suffix = Util.empty(summary) ? "" : fmt`: ${rich(TextFormats.discord, summary)}`;
        return fmt`${bold(subcmd.name)}${args}${badge}${suffix}`;
    }

    _formatSubcmdsHelp(subcmds) {
        if (Util.empty(subcmds)) {
            return null;
        }

        const sorted = [...subcmds].sort((a, b) => a.name.localeCompare(b.name));
        return list(sorted.map(subcmd => this._formatSubcmdHelpEntry(subcmd)));
    }

    _buildHelpEmbeds(sections) {
        sections = sections.map(({ name, value }) => ({ name, value: FormattedText.materialize(value, true) }));

        const totalChars = ArrayUtil.sum(sections, section => section.name.length + section.value.length),
            fitsFields =
                sections.length <= DiscordUtil.embedLimits.fields &&
                totalChars <= DiscordUtil.embedLimits.total &&
                sections.every(section => section.value.length <= DiscordUtil.embedLimits.fieldValue);

        if (fitsFields) {
            return [new EmbedBuilder().addFields(sections)];
        }

        const entries = sections.map(
            section => fmt`${bold(section.name + ":")}\n${richBlock(TextFormats.discord, section.value)}`
        );

        const fullText = join(entries, "\n\n").render(true);

        if (fullText.length <= DiscordUtil.embedLimits.description) {
            return [new EmbedBuilder().setDescription(fullText)];
        }

        return chunkHelpText(fullText, DiscordUtil.embedLimits.description).map(chunk =>
            new EmbedBuilder().setDescription(chunk)
        );
    }

    _formatSubcmdHelp(subcmds) {
        return fmt`${this.prefix}${bold(this.name)} ${code(subcmds)}`;
    }
}

export default TextCommand;
