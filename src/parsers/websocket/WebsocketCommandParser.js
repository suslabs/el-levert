import Ajv from "ajv";

import PropertyWebsocketReader from "./reader/PropertyWebsocketReader.js";
import WebsocketCommandSchema from "./WebsocketCommandSchema.js";

import CommandTypeClasses from "../command/type/CommandTypeClasses.js";
import commandArgumentShorthands from "../command/schema/commandArgumentShorthands.js";

import WebsocketCommandArgument from "./structs/WebsocketCommandArgument.js";
import WebsocketCommandParseSession from "./structs/WebsocketCommandParseSession.js";
import WebsocketCommandValidationIssue from "./structs/WebsocketCommandValidationIssue.js";

import CommandReaderKinds from "../command/reader/CommandReaderKinds.js";
import CommandTypeNames from "../command/type/CommandTypeNames.js";

import ObjectUtil from "../../util/ObjectUtil.js";

import CommandError from "../../errors/CommandError.js";

const ajv = new Ajv({
    coerceTypes: true,
    useDefaults: true,
    removeAdditional: true,
    allowUnionTypes: true,
    allErrors: true
});

class WebsocketCommandParser {
    constructor(argsDef, isResponse = false) {
        this.isResponse = isResponse;

        this._compileArguments(argsDef);
        this._inflight = new WeakMap();
    }

    parse(data, context) {
        data = ObjectUtil.guaranteeObject(data);

        const coercedData = structuredClone(data);

        const session = new WebsocketCommandParseSession(context);

        this._validateData(session, coercedData);
        this._buildResults(session, data, coercedData);

        return session;
    }

    resolve(session) {
        if (!session.valid || !session.hasPending) {
            return session;
        }

        const inflight = this._inflight.get(session);

        if (typeof inflight !== "undefined") {
            return inflight;
        }

        const promise = this._resolvePending(session).finally(() => {
            this._inflight.delete(session);
        });

        this._inflight.set(session, promise);
        return promise;
    }

    _compileArguments(argsDef) {
        const compiledArgs = WebsocketCommandSchema.compile(this._normalizeArguments(argsDef));

        this.arguments = compiledArgs.map(arg => this._createArgument(arg));
        this.validateFn = ajv.compile({
            type: "object",
            ...WebsocketCommandArgument.getObjectSchema(this.arguments)
        });
    }

    _normalizeArguments(argsDef) {
        if (Array.isArray(argsDef)) {
            return argsDef;
        }

        return Object.entries(argsDef ?? {}).map(([name, value]) => ({
            ...value,
            name
        }));
    }

    _createArgument(arg) {
        const typeName = this._normalizeTypeName(arg.type),
            TypeClass = CommandTypeClasses.get(
                arg.kind === CommandReaderKinds.group ? CommandTypeNames.group : typeName
            );

        if (typeof TypeClass === "undefined") {
            throw new CommandError(`Unsupported websocket type: ${typeName}`);
        }

        const properties =
            arg.kind === CommandReaderKinds.group
                ? Object.values(arg.properties).map(child => this._createArgument(child))
                : null;

        const items = arg.items ? this._createArgument(arg.items) : null;

        return new WebsocketCommandArgument({
            name: arg.name,
            reader: new PropertyWebsocketReader({
                name: arg.name
            }),
            type: new TypeClass(ObjectUtil.guaranteeObject(arg.type)),
            valid: arg.valid,
            kind: arg.kind,
            properties,
            items,
            defaultValue: arg.defaultValue,
            additionalProperties: arg.additionalProperties
        });
    }

    _validateData(session, data) {
        if (this.validateFn(data)) {
            return;
        }

        for (const error of this.validateFn.errors) {
            session.addIssue(this._createIssue(error));
        }
    }

    _createIssue(error) {
        let path = error.instancePath;

        if (error.keyword === "required") {
            const name = error.params.missingProperty.replaceAll("~", "~0").replaceAll("/", "~1");
            path += `/${name}`;
        }

        const propName = path ? path.slice(1) : "unknown";

        let msg = `Validation error for field "${propName}": ${error.message}`;

        switch (error.keyword) {
            case "required":
                msg = `Missing required ${this.isResponse ? "response field" : "parameter"}: ${propName}`;
                break;
            case "type":
                msg = `Invalid type for field "${propName}": ${error.message}`;
                break;
        }

        return new WebsocketCommandValidationIssue(error.keyword, msg, {
            instancePath: path
        });
    }

    _buildResults(session, rawData, coercedData) {
        for (const arg of this.arguments) {
            session.addResult(arg.createResult(rawData, coercedData, session.issues));
        }
    }

    async _resolvePending(session) {
        for (const arg of this.arguments) {
            const result = session.results.get(arg.name);

            if (!result?.pending) {
                continue;
            }

            const settled = await arg.resolvePending(session, result);
            session.addResult(settled);

            for (const issue of settled.issues) {
                session.addIssue(issue);
            }
        }

        return session;
    }

    _normalizeTypeName(type) {
        const name = typeof type === "string" ? type : (type?.name ?? CommandTypeNames.string);
        return commandArgumentShorthands.type.fields[name] ?? name;
    }
}

export default WebsocketCommandParser;
