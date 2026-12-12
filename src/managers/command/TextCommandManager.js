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

    getHelp(indentation = 4, ...etc) {
        const categories = this._categorizeCommands(true, ...etc);

        const spaces = " ".repeat(indentation),
            sections = [];

        let num = 1;

        for (const [name, cmds] of categories) {
            const names = join(
                cmds.map(cmd => code(cmd.getName())),
                ", "
            );

            if (this._isInvalidCategory(name)) {
                sections.push(fmt`- ${names}`);
            } else {
                const title = Util.capitalize(categoryNames[name] ?? CaseUtil.toWords(name));
                sections.push(fmt`${num++}. ${title} commands:\n${spaces}- ${names}`);
            }
        }

        return join(sections, "\n\n");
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
}

export default TextCommandManager;
