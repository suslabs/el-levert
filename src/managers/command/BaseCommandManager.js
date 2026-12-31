import Manager from "../Manager.js";
import CommandLoader from "../../loaders/command/CommandLoader.js";

import BaseCommand from "../../structures/command/BaseCommand.js";

import { LoadStatus } from "../../loaders/LoadStatus.js";

import { getLogger } from "../../LevertClient.js";

import Util from "../../util/Util.js";
import ArrayUtil from "../../util/ArrayUtil.js";

import CommandError from "../../errors/CommandError.js";

class BaseCommandManager extends Manager {
    static commandClass = BaseCommand;

    constructor(enabled, commandsDir, options) {
        super(enabled, options);

        this.commandsDir = commandsDir;

        this.excludeDirs = this.options.excludeDirs;
        this.cmdFileExtension = this.options.cmdFileExtension ?? ".js";

        this.commands = [];
    }

    getCommands(includeSubcommands = false) {
        return includeSubcommands ? this.commands : this.commands.filter(command => !command.subcommand);
    }

    searchCommands(name) {
        const commands = this.getCommands(),
            command = commands.find(command => command.matches(name));

        return command ?? null;
    }

    bindSubcommand(command, subName) {
        const subcmd = this.commands.find(cmd => cmd.subcmdOf(command, subName));

        if (typeof subcmd === "undefined") {
            getLogger().warn(`Subcommand "${subName}" of command "${command.name}" not found.`);
            return false;
        }

        command.addSubcommand(subcmd);
        getLogger().debug(`Bound subcommand "${subcmd.name}" to command "${command.name}".`);

        return true;
    }

    deleteCommands() {
        const loader = this._commandLoader;
        let n = 0;

        if (typeof loader !== "undefined") {
            delete this._commandLoader;
            n = loader.deleteCommands();
        } else {
            getLogger().debug("No commands to delete.");
        }

        if (!Util.empty(this.commands)) {
            if (n === 0) {
                n = this.commands.length;
            }

            ArrayUtil.wipeArray(this.commands);
        }

        return n;
    }

    deleteCommand(command, removeSubcommands = true, errorIfNotFound = false) {
        if (command.subcommand) {
            throw new CommandError("Can only delete parent commands");
        }

        if (removeSubcommands && this.commands.includes(command) && !Util.empty(command.subcmds)) {
            this.deleteSubcommands(command, errorIfNotFound);
        }

        return this._removeCommand(command, errorIfNotFound);
    }

    deleteSubcommands(command, errorIfNotFound = false) {
        if (Util.empty(command.subcmds)) {
            if (errorIfNotFound) {
                throw new CommandError("Command has no subcommands");
            }

            return false;
        }

        let deleted = true;

        for (const subcmd of command.getSubcmds()) {
            if (!this._removeCommand(subcmd, errorIfNotFound)) {
                deleted = false;
            }
        }

        command.removeSubcommands();
        return deleted;
    }

    deleteSubcommand(subcmd, parent, errorIfNotFound = false) {
        if (!subcmd.subcommand) {
            throw new CommandError("Can only delete subcommands");
        }

        parent ??= subcmd.parentCmd;
        const deleted = this._removeCommand(subcmd, errorIfNotFound);

        if (deleted) {
            parent?.removeSubcommand(subcmd);
        }

        return deleted;
    }

    async reloadCommands() {
        getLogger().info("Reloading commands...");

        return await this._loadCommands();
    }

    async load() {
        return await this._loadCommands();
    }

    unload() {
        return this.deleteCommands();
    }

    get _commandInvalidValues() {
        return this.constructor.commandClass.invalidValues;
    }

    _removeCommand(command, errorIfNotFound) {
        if (errorIfNotFound && !this.commands.includes(command)) {
            throw new CommandError(`Couldn't delete ${command.getName(true)}`, command.getName());
        }

        if (typeof this._commandLoader === "undefined") {
            return Util.first(ArrayUtil.removeItem(this.commands, command));
        }

        const result = this._commandLoader.deleteData(command, errorIfNotFound);
        return result === true || result === LoadStatus.successful;
    }

    _bindSubcommands() {
        getLogger().info("Loading subcommands...");

        let total = 0,
            bound = 0;

        for (const command of this.commands) {
            total += +command.subcommand;

            if (command.subcommand || Util.empty(command.subcommands)) {
                continue;
            }

            for (const subName of command.subcommands) {
                if (this.bindSubcommand(command, subName)) {
                    bound++;
                }
            }
        }

        if (total < 1) {
            getLogger().info("No subcommands were found.");
        } else if (bound > 0) {
            getLogger().info(`Loaded ${bound} subcommand${Util.s(bound)}.`);
        } else {
            getLogger().info("No subcommands were loaded.");
        }

        const unbound = total - bound;

        if (unbound > 0) {
            const unboundCmds = this.commands.filter(cmd => cmd.subcommand && !cmd.bound),
                format = unboundCmds.map((cmd, i) => `${i + 1}. "${cmd.getName(false, '" -> "')}"`).join("\n");

            getLogger().warn(`Found ${unbound} orphaned subcommand${Util.s(unbound)}:\n${format}`);

            ArrayUtil.wipeArray(unboundCmds, command => this.deleteSubcommand(command));
        }

        return bound;
    }

    _findDuplicateCommands() {
        return this.commands
            .map((command, i) => {
                const previous = Util.before(this.commands, i),
                    duplicate = previous.findLast(other => command.equivalent(other));

                if (typeof duplicate === "undefined") {
                    return duplicate;
                }

                const duplicatePath = this._commandLoader.getPath(duplicate);
                getLogger().warn(`Duplicate command of "${command.getName()}" found: ${duplicatePath}`);

                return duplicate;
            })
            .filter(Boolean);
    }

    _deleteDuplicateCommands() {
        const duplicates = this._findDuplicateCommands();

        ArrayUtil.wipeArray(duplicates, command => {
            if (command.subcommand) {
                this.deleteSubcommand(command);
            } else {
                this.deleteCommand(command, false);
            }

            getLogger().info(`Deleted duplicate of "${command.getName()}".`);
        });
    }

    async _loadCommands() {
        this.deleteCommands();

        const commandLoader = new CommandLoader(this.commandsDir, getLogger(), {
            excludeDirs: this.excludeDirs,
            fileExtension: this.cmdFileExtension,

            commandClass: this.constructor.commandClass,
            extraOptions: {
                prefix: this.commandPrefix
            }
        });

        this._commandLoader = commandLoader;
        let published = false;

        try {
            const [commands, status] = await commandLoader.load();

            if (this._commandLoader !== commandLoader || status === LoadStatus.failed) {
                return null;
            }

            this.commands = commands;
            this._deleteDuplicateCommands();
            this._bindSubcommands();

            published = true;
            return commandLoader.result;
        } finally {
            if (!published) {
                if (this._commandLoader === commandLoader) {
                    delete this._commandLoader;
                }

                commandLoader.dispose();
            }
        }
    }
}

export default BaseCommandManager;
