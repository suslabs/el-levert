import CommandOptionParser from "./CommandOptionParser.js";
import { BaseOptionCommandReader, GroupCommandReader } from "./reader/index.js";
import CommandReaderClasses from "./reader/CommandReaderClasses.js";

import { GroupCommandType } from "./type/index.js";
import CommandTypeClasses from "./type/CommandTypeClasses.js";

import CommandArgumentSchema from "./schema/CommandArgumentSchema.js";
import commandArgumentShorthands from "./schema/commandArgumentShorthands.js";

import CommandParseSession from "./structs/CommandParseSession.js";
import CommandArgument from "./structs/CommandArgument.js";
import CommandArgumentResult from "./structs/CommandArgumentResult.js";
import CommandValidationIssue from "./structs/CommandValidationIssue.js";

import CommandArgumentStates from "./structs/CommandArgumentStates.js";
import CommandReaderKinds from "./reader/CommandReaderKinds.js";
import CommandTypeNames from "./type/CommandTypeNames.js";

import Util from "../../util/Util.js";
import ObjectUtil from "../../util/ObjectUtil.js";

import CommandError from "../../errors/CommandError.js";
import ParserError from "../../errors/ParserError.js";

class CommandParser {
    static parseInvocation(raw, content = raw) {
        const trimmed = content.trim();

        if (Util.empty(trimmed)) {
            return null;
        }

        const match = trimmed.match(/\s/);

        let name = trimmed,
            argsText = "";

        if (match) {
            const idx = match.index;

            name = trimmed.slice(0, idx);
            argsText = trimmed.slice(idx).trim();
        }

        return {
            raw,
            content,
            name,
            argsText
        };
    }

    constructor(command) {
        this.command = command;
        this.config = ObjectUtil.guaranteeObject(command.info?.parser);

        this._compileArguments();
        this._optionParsers = this._compileOptions();
        this._inflight = new WeakMap();
    }

    hasArgument(name) {
        return this.arguments.some(arg => arg.name === name);
    }

    parse(context) {
        const session = new CommandParseSession(context);

        try {
            this._parseArguments(session);
        } catch (err) {
            this._handleParseError(session, err);
            session.abortPending();
        }

        return session;
    }

    resolve(session) {
        if (!session.syntaxValid || !session.hasPending) {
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

    _prepareSource(session, from) {
        const parser = this._optionParsers.get(from);

        if (
            typeof parser === "undefined" ||
            session.hasTextSource(from) ||
            session.results.get(from)?.valid === false
        ) {
            return;
        }

        const scanned = parser.scan(session.getSourceText(from));
        session.openTextSource(from, scanned.text, scanned.occurrences);
    }

    _parseArguments(session) {
        for (const arg of this.arguments) {
            if (arg.hasPendingDependency(session)) {
                session.addResult(CommandArgumentResult.pendingRead(arg.name));
                continue;
            }

            this._prepareSource(session, arg.from);
            session.addResult(arg.parseSync(session));
        }
    }

    async _resolvePending(session) {
        try {
            for (const arg of this.arguments) {
                const result = session.results.get(arg.name);

                if (!result?.pending) {
                    continue;
                }

                if (result.state === CommandArgumentStates.pendingRead) {
                    this._prepareSource(session, arg.from);
                }

                const settled = await arg.resolvePending(session, result);
                session.addResult(settled);
            }
        } catch (err) {
            this._handleParseError(session, err);
            session.abortPending();
        }

        return session;
    }

    _handleParseError(session, err) {
        if (!(err instanceof ParserError)) {
            throw err;
        }

        session.failSyntax(new CommandValidationIssue("unclosed_quote", err.message, { index: err.ref }));
    }

    _compileArguments() {
        const args = CommandArgumentSchema.compile(this.command.arguments ?? []),
            compiled = [];

        for (const arg of args) {
            this._compileArgument(arg, compiled);
        }

        this._checkSources(compiled);
        this.arguments = compiled;

        const hasRequired = compiled.some(arg => arg.valid?.required);
        this.requireArgs = this.config.requireArgs === true || hasRequired;
    }

    _checkSources(args) {
        const names = new Set();

        for (const arg of args) {
            if (arg.name === "args" || names.has(arg.name)) {
                throw new CommandError(`Conflicting command argument name: ${arg.name}`);
            }

            names.add(arg.name);
        }

        const parsed = new Set();

        for (const arg of args) {
            if (names.has(arg.from) && !parsed.has(arg.from)) {
                throw new CommandError(`Argument "${arg.name}" reads "${arg.from}" before it is parsed`);
            }

            parsed.add(arg.name);
        }
    }

    _compileArgument(arg, compiled) {
        if (arg.kind === CommandReaderKinds.group) {
            this._compileGroupArgument(arg, compiled);
            return;
        }

        compiled.push(this._createArgument(arg));
    }

    _compileGroupArgument(arg, compiled) {
        const properties = {};

        for (const [key, child] of Object.entries(arg.properties ?? {})) {
            const name = `${arg.name}_${key}`,
                childArg = {
                    ...child,
                    name,
                    from: child.from ?? arg.from ?? "args"
                };

            this._compileArgument(childArg, compiled);
            properties[key] = {
                name
            };
        }

        compiled.push(
            new CommandArgument(
                arg.name,
                arg.from ?? "args",
                new GroupCommandReader({
                    kind: CommandReaderKinds.group,
                    properties
                }),
                new GroupCommandType({}),
                arg.valid,
                null
            )
        );
    }

    _createArgument(arg) {
        const typeName = this._normalizeTypeName(arg.type),
            reader = this._createReader(arg, typeName),
            type = this._createType(arg, typeName);

        const lowercase = arg.reader?.lowercase ?? null;

        return new CommandArgument(arg.name, arg.from ?? "args", reader, type, arg.valid, lowercase);
    }

    _createReader(arg, typeName) {
        const readerDef = arg.reader;

        if (!readerDef) {
            return null;
        }

        const ReaderClass = CommandReaderClasses.get(readerDef.kind);

        if (typeof ReaderClass === "undefined") {
            throw new CommandError(`Unsupported command reader kind: ${readerDef.kind}`);
        }

        return new ReaderClass({
            ...readerDef,
            from: arg.from ?? "args",
            kind: readerDef.kind,
            name: arg.name,
            type: typeName
        });
    }

    _createType(arg, typeName) {
        const TypeClass = CommandTypeClasses.get(typeName);

        if (typeof TypeClass === "undefined") {
            throw new CommandError(`Unsupported command type: ${typeName}`);
        }

        return new TypeClass(ObjectUtil.guaranteeObject(arg.type));
    }

    _normalizeTypeName(type) {
        const name = typeof type === "string" ? type : (type?.name ?? CommandTypeNames.string);
        return commandArgumentShorthands.type.fields[name] ?? name;
    }

    _compileOptions() {
        const sources = new Map();

        for (const arg of this.arguments) {
            if (!(arg.reader instanceof BaseOptionCommandReader)) {
                continue;
            }

            if (!sources.has(arg.from)) {
                sources.set(arg.from, []);
            }

            sources.get(arg.from).push(arg.reader);
        }

        const parsers = new Map();

        for (const [from, readers] of sources) {
            const leading = from === "args" && this.config.leadingOptions === true;
            parsers.set(from, new CommandOptionParser(readers, leading, this.config.quotes));
        }

        return parsers;
    }
}

export default CommandParser;
