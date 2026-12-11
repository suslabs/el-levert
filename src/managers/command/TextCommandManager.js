import BaseCommandManager from "./BaseCommandManager.js";
import CommandParser from "../../parsers/command/CommandParser.js";

import TextCommand from "../../structures/command/TextCommand.js";

import categoryNames from "./categoryNames.json" assert { type: "json" };

import { fmt, code, join } from "../../structures/text/format.js";

import Util from "../../util/Util.js";
import ArrayUtil from "../../util/ArrayUtil.js";
import CaseUtil from "../../util/misc/CaseUtil.js";

class TextCommandManager extends BaseCommandManager {
    static commandClass = TextCommand;

    constructor(enabled, commandsDir, commandPrefix, options) {
        super(enabled, commandsDir, options);

        this.commandPrefix = commandPrefix;
    }

    isCommand(str, ...etc) {
        if (typeof str !== "string" || str.length <= this.commandPrefix.length) {
            return false;
        }

        return str.startsWith(this.commandPrefix);
    }

    getCommand(str, ...etc) {
        if (!this.isCommand(str, ...etc)) {
            return [null, "", "", null];
        }

        const content = this._getCommandContent(str, ...etc),
            parsed = content == null ? null : CommandParser.parseInvocation(str, content);

        if (parsed === null) {
            return [null, "", "", null];
        }

        const cmd = this.searchCommands(parsed.name);
        return [cmd, parsed.name, parsed.argsText, parsed];
    }

    getHelp(discord = false, indentation = 4, ...etc) {
        const categories = this._categorizeCommands(true, ...etc);

        const headers = this._getCategoryHeaders(categories, discord),
            names = this._getCategoryCmdNames(categories, discord, indentation);

        const format = Array.from(
            {
                length: categories.size
            },
            (_, i) => headers[i] + names[i]
        );

        return format.join("\n\n");
    }

    _getCommandContent(str) {
        return str.slice(this.commandPrefix.length);
    }

    _isInvalidCategory(name) {
        return name === this._commandInvalidValues.category;
    }

    _categorizeCommands(sort, ...etc) {
        const allowedCmds = this.getCommands(...etc),
            categories = ArrayUtil.groupByMap(allowedCmds, "category");

        if (!sort) {
            return categories;
        }

        let entries = Array.from(categories.entries());

        entries.sort(([aName], [bName]) => {
            const aInvalid = this._isInvalidCategory(aName),
                bInvalid = this._isInvalidCategory(bName);

            if (aInvalid === bInvalid) {
                return aName.localeCompare(bName);
            } else {
                return aInvalid ? -1 : 1;
            }
        });

        for (const [, cmds] of entries) {
            cmds.sort(({ name: aName }, { name: bName }) =>
                aName.localeCompare(bName, undefined, {
                    numeric: true,
                    sensitivity: "base"
                })
            );
        }

        return new Map(entries);
    }

    _getCategoryHeaders(categories, discord = false) {
        if (!(categories instanceof Map)) {
            const perm = categories;
            categories = this._categorizeCommands(perm, true);
        }

        const headers = Array(categories.size),
            categoryKeys = categories.keys();

        let i = 0,
            num = 1;

        for (const name of categoryKeys) {
            const foundName = categoryNames[name],
                formattedName = Util.nonemptyString(foundName)
                    ? Util.capitalize(foundName)
                    : Util.capitalize(CaseUtil.toWords(name));

            headers[i++] = this._isInvalidCategory(name) ? "" : fmt(discord)`${num++}. ${formattedName} commands:`;
        }

        return headers;
    }

    _getCategoryCmdNames(categories, discord = false, indentation = 0) {
        if (!(categories instanceof Map)) {
            const perm = categories;
            categories = this._categorizeCommands(perm, true);
        }

        const namesFormat = Array(categories.size),
            categoryEntries = categories.entries();

        const spaces = " ".repeat(indentation);

        let i = 0;

        for (const [name, cmds] of categoryEntries) {
            const formattedNames = join(
                    cmds.map(cmd => code(cmd.getName())),
                    ", "
                ),
                prefix = this._isInvalidCategory(name) ? "" : "\n" + spaces;

            namesFormat[i++] = fmt(discord)`${prefix}- ${formattedNames}`;
        }

        return namesFormat;
    }
}

export default TextCommandManager;
