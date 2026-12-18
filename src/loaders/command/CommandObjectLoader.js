import ObjectLoader from "../ObjectLoader.js";

import ObjectUtil from "../../util/ObjectUtil.js";
import deriveCommandClass from "../../util/commands/deriveCommandClass.js";
import FunctionUtil from "../../util/misc/FunctionUtil.js";

import { LoadStatus } from "../LoadStatus.js";

class CommandObjectLoader extends ObjectLoader {
    constructor(filePath, logger, options) {
        options = ObjectUtil.guaranteeObject(options);

        super("command", filePath, logger, {
            throwOnFailure: false,
            ...options,
            type: null
        });

        this._ownsCommand = false;
    }

    async load() {
        this.dispose();

        const status = await super.load();

        if (status === LoadStatus.failed) {
            return status;
        }

        const plainClass = this.data.default ?? this.data;

        if (typeof plainClass !== "function") {
            return this.failure("Command files must export a default class");
        }

        const DerivedCommand = deriveCommandClass(this.parentLoader.commandClass, plainClass),
            command = new DerivedCommand({
                ...plainClass.info,
                ...this.parentLoader.extraOptions
            });

        Object.assign(command, new plainClass());

        this.data = command;
        this._ownsCommand = true;

        if (typeof command.load !== "function") {
            return LoadStatus.successful;
        }

        try {
            const shouldLoad = (await command.load()) ?? true;

            if (shouldLoad) {
                return LoadStatus.successful;
            }
        } catch (err) {
            this.dispose();
            return this.failure(err, "Error occurred while loading command:");
        }

        this.dispose();
        return LoadStatus.ignore;
    }

    dispose() {
        if (!this._ownsCommand) {
            return;
        }

        this._ownsCommand = false;
        const command = this.data;

        try {
            FunctionUtil.apply(command.unload, command);
        } catch (err) {
            this.logger?.log("error", `Error unloading command "${command.name}":`, err);
        }
    }

    getLoadedMessage() {
        return `Loaded ${this.getName()}: ${this.data.name}`;
    }

    getIgnoredMessage() {
        return `Didn't load ${this.getName()}: ${this.data.name}`;
    }
}

export default CommandObjectLoader;
