import BaseCommandManager from "./BaseCommandManager.js";
import CommandParser from "../../parsers/command/CommandParser.js";

import TextCommand from "../../structures/command/TextCommand.js";

import categoryNames from "./categoryNames.json" assert { type: "json" };

import { fmt, code, indent, join } from "../../structures/text/format.js";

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

        const headers = this._getCategoryHeaders(categories),
            names = this._getCategoryCmdNames(categories, indentation);

        const sections = headers.map((header, i) => fmt`${header}${names[i]}`);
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

    _getCategoryHeaders(categories) {
        if (!(categories instanceof Map)) {
            categories = this._categorizeCommands(true, categories);
        }

        const headers = Array(categories.size);

        let i = 0,
            num = 1;

        for (const name of categories.keys()) {
            if (this._isInvalidCategory(name)) {
                headers[i++] = "";
            } else {
                const foundName = categoryNames[name],
                    title = Util.capitalize(Util.nonemptyString(foundName) ? foundName : CaseUtil.toWords(name));

                headers[i++] = fmt`${num++}. ${title} commands:`;
            }
        }

        return headers;
    }

    _getCategoryCmdNames(categories, indentation = 0) {
        if (!(categories instanceof Map)) {
            categories = this._categorizeCommands(true, categories);
        }

        const names = Array(categories.size);
        let i = 0;

        for (const [name, cmds] of categories) {
            const formattedNames = join(
                cmds.map(cmd => code(cmd.getName())),
                ", "
            );

            const line = fmt`- ${formattedNames}`;
            names[i++] = this._isInvalidCategory(name) ? line : fmt`\n${indent(line, indentation)}`;
        }

        return names;
    }
}

export default TextCommandManager;
