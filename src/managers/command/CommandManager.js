import TextCommandManager from "./TextCommandManager.js";

import Command from "../../structures/command/Command.js";

import { getClient, getConfig } from "../../LevertClient.js";

import RegexUtil from "../../util/misc/RegexUtil.js";

class CommandManager extends TextCommandManager {
    static $name = "commandManager";
    static loadPriority = 2;

    static commandClass = Command;

    constructor(enabled) {
        const commandsDir = getConfig().paths.commands,
            commandPrefix = getConfig().cmdPrefix;

        // prettier-ignore
        super(enabled, commandsDir, commandPrefix, {
            excludeDirs: [
                getConfig().paths.cliCommands,
                getConfig().paths.websocketCommands
            ]
        });
    }

    isCommand(str, msg) {
        const author = msg?.author.id;

        if (getClient().isBridgeBot(author)) {
            return this._getBridgeBotExp(author).test(str);
        } else {
            return super.isCommand(str);
        }
    }

    getAllowedCommands(perm, includeSubcommands = false) {
        const commands = this.getCommands(includeSubcommands);
        return perm == null ? commands : commands.filter(command => command.canExecute(perm));
    }

    getHelp(perm) {
        return super.getHelp(undefined, perm);
    }

    async load() {
        const res = await super.load();
        this._setBridgeBotConfig();

        return res;
    }

    _getHelpCommands(perm) {
        return this.getAllowedCommands(perm);
    }

    _getCommandContent(str, msg) {
        const author = msg?.author.id;

        if (getClient().isBridgeBot(author)) {
            const match = str.match(this._getBridgeBotExp(author));
            return RegexUtil.firstGroup(match, "content");
        } else {
            return super._getCommandContent(str);
        }
    }

    _getBridgeBotExp(id) {
        return this._individualBridgeBotExps ? this._bridgeBotExps.get(id) : this._bridgeBotExp;
    }

    _wrapBridgeBotExp(exp) {
        const prefix = RegexUtil.escapeRegex(this.commandPrefix),
            source = exp.source.replace(/\(\?<content(\d+)>\)/g, (_, i) => `${prefix}(?<content${i}>[\\s\\S]+)`);

        return new RegExp(`^(?:${source})`);
    }

    _setBridgeBotConfig() {
        if (!getClient().useBridgeBot) {
            return;
        }

        const individual = getClient().individualBridgeBotFormats;
        this._individualBridgeBotExps = individual;

        if (individual) {
            const exp = getClient().bridgeBotExps;
            this._bridgeBotExps = new Map();

            for (const [key, value] of exp) {
                this._bridgeBotExps.set(key, this._wrapBridgeBotExp(value));
            }
        } else {
            const exp = getClient().bridgeBotExp;
            this._bridgeBotExp = this._wrapBridgeBotExp(exp);
        }
    }
}

export default CommandManager;
