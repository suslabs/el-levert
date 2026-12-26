import StreamOperators from "./StreamOperators.js";

import Util from "../../Util.js";
import TypeTester from "../../TypeTester.js";
import FunctionUtil from "../../misc/FunctionUtil.js";

import UtilError from "../../../errors/UtilError.js";

class StreamOperatorRegistry {
    static register(operator, handler) {
        this._ensureInit();

        let descriptor;

        if (TypeTester.isObject(operator)) {
            const fn = operator.execute ?? operator.handler;

            descriptor = {
                name: operator.name,
                execute: fn,
                argsAsInput: operator.argsAsInput ?? true,
                usage: operator.usage ?? operator.name,
                description: operator.description ?? ""
            };
        } else {
            descriptor = {
                name: operator,
                execute: handler,
                argsAsInput: true,
                usage: operator,
                description: ""
            };
        }

        if (!Util.nonemptyString(descriptor.name)) {
            throw new UtilError("Invalid operator name", descriptor.name);
        }

        FunctionUtil.requireFunction(
            descriptor.execute,
            UtilError,
            "Operator handler must be a function",
            descriptor.execute
        );

        this._operators.set(descriptor.name.toLowerCase(), descriptor);
    }

    static load(operators) {
        for (const op of operators) {
            this.register(op);
        }
    }

    static unregister(name) {
        this._ensureInit();

        if (!Util.nonemptyString(name)) {
            return false;
        }

        return this._operators.delete(name.toLowerCase());
    }

    static has(name) {
        this._ensureInit();

        if (!Util.nonemptyString(name)) {
            return false;
        }

        return this._operators.has(name.toLowerCase());
    }

    static get(name) {
        return this.getDescriptor(name)?.execute ?? null;
    }

    static getDescriptor(name) {
        this._ensureInit();

        if (!Util.nonemptyString(name)) {
            return null;
        }

        return this._operators.get(name.toLowerCase()) ?? null;
    }

    static getAll() {
        this._ensureInit();

        return Array.from(this._operators.values());
    }

    static getNames() {
        this._ensureInit();

        return Array.from(this._operators.keys());
    }

    static async execute(name, input, args, msg, options) {
        this._ensureInit();

        const handler = this.get(name);

        if (handler === null) {
            throw new UtilError("Unknown stream operator", name);
        }

        return await handler(input, args, msg, options);
    }

    static _operators = new Map();
    static _initialized = false;

    static _ensureInit() {
        if (!this._initialized) {
            this._initialized = true;
            this.load(StreamOperators);
        }
    }
}

export default StreamOperatorRegistry;
