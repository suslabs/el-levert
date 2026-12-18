import DirectoryLoader from "../DirectoryLoader.js";
import CommandObjectLoader from "./CommandObjectLoader.js";

import ObjectUtil from "../../util/ObjectUtil.js";
import ArrayUtil from "../../util/ArrayUtil.js";

import { LoadStatus } from "../LoadStatus.js";

class CommandLoader extends DirectoryLoader {
    constructor(dirPath, logger, options) {
        options = ObjectUtil.guaranteeObject(options);

        super("command", dirPath, logger, {
            throwOnFailure: false,
            ...options,
            dataField: "commands",
            fileLoaderClass: CommandObjectLoader
        });

        this.commandClass = options.commandClass;
        this.extraOptions = options.extraOptions;
    }

    async load() {
        try {
            const status = await super.load();

            if (status === LoadStatus.failed) {
                this.deleteAllData();
                return status;
            }

            this.commands = Array.from(this.data.values());
            return LoadStatus.successful;
        } catch (err) {
            this.deleteAllData();
            throw err;
        }
    }

    dispose() {
        return this.deleteAllData();
    }

    deleteData(command, errorIfNotFound = false) {
        const loader = this.loaded ? this.getLoader(command) : null;

        if (loader === null) {
            return errorIfNotFound ? this.failure("Command loader not found") : false;
        }

        const result = super.deleteData(command, errorIfNotFound);

        if (result === false || result === LoadStatus.failed) {
            return result;
        }

        ArrayUtil.removeItem(this.commands, command);
        loader.dispose();
        return result;
    }

    deleteAllData() {
        if (this.loaders instanceof Map) {
            const parents = [];

            for (const loader of this.loaders.values()) {
                if (loader.data.subcommand) {
                    loader.dispose();
                } else {
                    parents.push(loader);
                }
            }

            for (const loader of parents) {
                loader.dispose();
            }
        }

        super.deleteAllData();

        let n = 0;

        if (Array.isArray(this.commands)) {
            n = ArrayUtil.wipeArray(this.commands);
            delete this.commands;
        }

        this.loaded = false;
        return n;
    }

    deleteCommands() {
        this.logger?.debug("Deleting commands...");

        const n = this.dispose();

        this.logger?.debug(`Deleted ${n} commands.`);
        return n;
    }

    getLoadingMessage() {
        return `Loading ${this.name}s...`;
    }

    getLoadedMessage() {
        return `Loaded ${this.name}s successfully.`;
    }
}

export default CommandLoader;
