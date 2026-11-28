import { getClient, getEmoji } from "../../LevertClient.js";

import TextCommand from "./TextCommand.js";

import CommandInfo from "./info/CommandInfo.js";
import CommandContext from "./context/CommandContext.js";

import Util from "../../util/Util.js";
import ArrayUtil from "../../util/ArrayUtil.js";
import ObjectUtil from "../../util/ObjectUtil.js";

import CommandError from "../../errors/CommandError.js";

class Command extends TextCommand {
    static infoClass = CommandInfo;
    static contextClass = CommandContext;

    static {
        this._registerInfoGetters();
    }

    constructor(info) {
        super(info);

        const ownerLevel = getClient().permManager.getLevels().owner;

        if (this.ownerOnly) {
            this.info.allowed = ownerLevel;
        } else if (this.allowed === ownerLevel || this.allowed === "owner") {
            this.info.ownerOnly = true;
            this.info.allowed = ownerLevel;
        }
    }

    canExecute(perm) {
        if (!this.ownerOnly) {
            return getClient().permManager.allowed(perm, this.allowed);
        }

        return perm === this.allowed ? true : 0;
    }

    getSubcmds(perm) {
        const subList = Array.from(this.getSubcmdMap(false).values());

        if (perm == null) {
            return subList;
        }

        return subList.filter(subcmd => subcmd.canExecute(perm));
    }

    getSubcmdList(perm, includeAliases = true, sep = "|") {
        if (this.subcommand) {
            return "";
        }

        let subNames = [];

        if (perm == null) {
            subNames = this.getSubcmdNames(includeAliases);
        } else {
            const subcmds = this.getSubcmds(perm);

            subNames = includeAliases
                ? subcmds.flatMap(command => [command.name, ...command.aliases])
                : subcmds.map(cmd => cmd.name);
        }

        ArrayUtil.sort(subNames);
        return subNames.join(sep);
    }

    getHelpText(discord = true, context = null) {
        return super.getHelpText(discord, context);
    }

    getArgsHelp(args, discord = true) {
        return super.getArgsHelp(args, discord);
    }

    getSubcmdHelp(perm) {
        const subcmds = this.getSubcmdList(perm, false);
        return this._formatSubcmdHelp(subcmds, true);
    }

    async execute(context, options) {
        context = this.createContext(context);
        options = ObjectUtil.guaranteeObject(options);

        const perm = context.perm ?? (await Command._getPermLevel(context.message, options)),
            canExecute = this.canExecute(perm);

        switch (canExecute) {
            case 0:
                return `${getEmoji("warn")} Access denied.\nOnly the bot owner can execute this command.`;
            case false:
                return `${getEmoji("warn")} Access denied.\nOnly permission level ${this.allowed} and above can execute this command.`;
            default:
                context.perm = perm;

                if (this.parser.requireArgs && Util.empty(context.argsText)) {
                    return `${getEmoji("info")} ${this.getArgsHelp()}`;
                }

                return await super.execute(context);
        }
    }

    async executeInteraction(context, interactionContext) {
        if (typeof this.interactionHandler !== "function") {
            throw new CommandError(`Command "${this.name}" has no interaction handler`);
        }

        const cmdContext = this.createContext(context);

        if (interactionContext != null) {
            cmdContext.interactionContext = interactionContext;
        }

        return await this.interactionHandler(cmdContext);
    }

    static async _getPermLevel(msg, options) {
        options = ObjectUtil.guaranteeObject(options);
        const { asLevel, asUser } = options;

        if (asLevel != null) {
            return asLevel;
        }

        const userId = asUser ?? msg?.author.id;

        if (userId == null) {
            return getClient().permManager.getLevels().default;
        }

        return await getClient().permManager.maxLevel(userId);
    }

    _getHelpSubcmds(context) {
        return this.getSubcmds(context?.perm);
    }

    _getSubcmdHelpBadge(subcmd, discord) {
        let label = null;

        if (subcmd.ownerOnly) {
            label = "owner";
        } else if (typeof subcmd.allowed === "string") {
            label = subcmd.allowed;
        } else if (subcmd.allowed > getClient().permManager.getLevels().default) {
            const levels = getClient().permManager.getLevels(),
                matched = Object.entries(levels).find(([, val]) => val === subcmd.allowed);

            label = matched ? Util.first(matched) : `perm ${subcmd.allowed}`;
        }

        if (label === null) {
            return "";
        }

        return discord ? ` *(${label})*` : ` (${label})`;
    }
}

export default Command;
