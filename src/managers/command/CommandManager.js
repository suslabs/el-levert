import TextCommandManager from "./TextCommandManager.js";

import Command from "../../structures/command/Command.js";

import { getClient, getConfig } from "../../LevertClient.js";

import RegexUtil from "../../util/misc/RegexUtil.js";

class CommandManager extends TextCommandManager {
    static $name = "commandManager";
    static loadPriority = 2;

    static commandClass = Command;

    constructor(enabled) {
        const commandsDir = getConfig().commandsPath,
            commandPrefix = getConfig().cmdPrefix;

        // prettier-ignore
        super(enabled, commandsDir, commandPrefix, {
            excludeDirs: [
                getConfig().cliCommandsPath,
                getConfig().websocketCommandsPath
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

    getCommands(perm, includeSubcommands) {
        const commands = super.getCommands(includeSubcommands);
        return perm == null ? commands : commands.filter(command => command.canExecute(perm));
    }

    searchCommands(name) {
        const commands = this.getCommands(),
            command = commands.find(command => command.matches(name));

        return command ?? null;
    }

    getHelp(perm) {
        return super.getHelp(true, undefined, perm);
    }

    async load() {
        await super.load();
        this._setBridgeBotConfig();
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

    _getBridgeBotExp(id) {
        return this._individualBridgeBotExps ? this._bridgeBotExps.get(id) : this._bridgeBotExp;
    }
}

export default CommandManager;
