import BaseStructure from "../BaseStructure.js";
import { ScriptCommandType } from "../../parsers/command/type/index.js";

import TagBitField from "./TagBitField.js";

import { TagTypes } from "./TagTypes.js";
import { VMLanguages } from "../vm/VMLanguages.js";

import { fmt, bold, codeBlock, literal, timestamp } from "../text/format.js";

import Util from "../../util/Util.js";
import ArrayUtil from "../../util/ArrayUtil.js";
import ObjectUtil from "../../util/ObjectUtil.js";
import TypeTester from "../../util/TypeTester.js";
import DiscordUtil from "../../util/DiscordUtil.js";
import FunctionUtil from "../../util/misc/FunctionUtil.js";
import VMLanguage from "../../util/vm/VMLanguage.js";

import TagError from "../../errors/TagError.js";

class Tag extends BaseStructure {
    static invalidValues = {
        owner: "0"
    };

    static defaultValues = {
        name: "",
        body: "",
        bin: null,
        owner: this.invalidValues.owner,
        args: "",
        aliasName: ""
    };

    static dataProps = ["aliasName", "name", "body", "bin", "owner", "args", "registered", "lastEdited", "type"];
    static nullableDataProps = ["aliasName", "args", "body", "bin"];

    static emulatableFields = Object.freeze([
        { name: "name", type: "string" },
        { name: "aliasName", type: "string" },
        { name: "body", type: "string" },
        { name: "bin", type: "object" },
        { name: "owner", type: "string" },
        { name: "args", type: "string" },
        { name: "type", type: "string" },
        { name: "language", type: "string" }
    ]);

    static getFlag(names) {
        names = ArrayUtil.guaranteeArray(names, null, true);

        let include = true;

        if (typeof Util.first(names) === "boolean") {
            include = Util.first(names);
            names.shift();
        }

        names = names.filter(name => !Util.empty(name));
        return TagBitField.filter(names, include);
    }

    static normalizeMeta(meta) {
        if (!TypeTester.isObject(meta)) {
            throw new TagError("Invalid tag meta", meta);
        }

        meta = ObjectUtil.setValuesWithDefaults({}, meta, TagTypes.defaults.meta);

        return {
            version: this._normalizeVersion(meta.version),
            type: this._normalizeScriptType(meta.type),
            language: this._normalizeLanguage(meta.language)
        };
    }

    static getParsedMeta(parsed, type) {
        if (parsed.isBinary || type === "binary") {
            return {
                type: "binary"
            };
        }

        const explicitScript = TagTypes.types.validScript.has(type);

        if (!parsed.isScript && !explicitScript) {
            return {};
        }

        return {
            type: type ?? TagTypes.defaults.scriptType,
            language: VMLanguage.resolveScript(parsed, TagTypes.defaults.language)
        };
    }

    static parseTagBody(body, type) {
        const parsed = ScriptCommandType.parse(body);

        return {
            body: parsed.body,
            meta: this.getParsedMeta(parsed, type)
        };
    }

    static formatType(type) {
        if (type == null) {
            return "<unset>";
        }

        const tag = new this({ type }),
            scriptType = tag.getScriptType(),
            version = tag.getVersion(),
            language = tag.getScriptLanguage();

        if (Util.nonemptyString(language)) {
            return `${scriptType} [${language}] (${version})`;
        }

        return `${scriptType} (${version})`;
    }

    constructor(data) {
        data = ObjectUtil.guaranteeObject(data);

        super(data);

        this.aliasName = this._resolveAliasName(data.hops);
        this._fetched = false;

        const type = typeof this.type === "number" ? TagBitField.toUint8Array(this.type) : this.type;
        this.type = TagBitField.from(type);

        if (data.meta != null) {
            this.setMeta(data.meta);
        } else if (this.isBinary) {
            this._setBinaryBody();
        }

        if (this.isAlias) {
            this.body = this.constructor.defaultValues.body;
            this.bin = null;
            this.setScriptType(TagTypes.defaults.type);
        }
    }

    get isAlias() {
        return Util.nonemptyString(this.aliasName);
    }

    get hops() {
        if (Array.isArray(this._hops)) {
            return this._hops;
        }

        return this.isAlias ? [this.name, this.aliasName] : [this.name];
    }

    setName(name) {
        name ??= this.constructor.defaultValues.name;

        this.name = name;

        if (Array.isArray(this._hops)) {
            Util.setFirst(this._hops, name);
        }

        return true;
    }

    setOwner(owner) {
        this.owner = owner ?? this.constructor.defaultValues.owner;
        return true;
    }

    setBody(body, meta) {
        this.body = body ?? this.constructor.defaultValues.body;
        this.bin = null;

        if (meta != null) {
            this.setMeta(meta);
        } else if (this.isBinary) {
            this._setBinaryBody();
        }

        return true;
    }

    aliasTo(target, args) {
        if (target == null) {
            throw new TagError("No target tag provided");
        }

        this.aliasName = target.name;
        delete this._hops;

        this.args = args ?? this.constructor.defaultValues.args;

        this.body = this.constructor.defaultValues.body;
        this.bin = null;
        this.setScriptType(TagTypes.defaults.type);
    }

    getVersion() {
        const entry = TagTypes.versions.entries.find(
            ([, version]) => this.type.hasFlag(version.flag) === version.value
        );

        return Util.first(entry);
    }

    setVersion(version) {
        version = this.constructor._normalizeVersion(version);

        const config = TagTypes.versions[version];
        this.type.setFlag(config.flag, config.value);

        return this;
    }

    getScriptType() {
        const entry = TagTypes.types.entries.find(([, type]) =>
            type.flags.every(([flag, value]) => this.type.hasFlag(flag) === value)
        );

        return Util.first(entry);
    }

    setScriptType(type) {
        type = this.constructor._normalizeScriptType(type);

        const config = TagTypes.types[type],
            specialFlags = TagTypes.types.entries.map(([, t]) => t.flag).filter(Boolean);

        this.type.setFlags(specialFlags, false);

        if (!config.script) {
            this.setScriptLanguage(TagTypes.defaults.language);
        }

        this.type.setFlag("script", config.script);

        if (type === "binary") {
            this.type.setFlag("hidden", true);
        }

        if (typeof config.flag !== "undefined") {
            this.type.setFlag(config.flag, true);
        }

        if (type === "binary") {
            this._setBinaryBody();
        } else if (this.bin != null) {
            this.bin = null;
            if (typeof this.body !== "string") {
                this.body = this.constructor.defaultValues.body;
            }
        }

        return this;
    }

    getType() {
        return this.getScriptType();
    }

    setType(type) {
        return this.setScriptType(type);
    }

    getScriptLanguage() {
        const matched = TagTypes.languages.matches.find(([, language]) =>
            language.flags.every(([flag, value]) => this.type.hasFlag(flag) === value)
        )?.[0];

        return VMLanguage.resolve(matched) ?? undefined;
    }

    getCodeBlockLanguage() {
        return VMLanguage.getCodeBlock(this.getScriptLanguage());
    }

    setScriptLanguage(language) {
        language = Tag._normalizeLanguage(language);

        const config = TagTypes.languages[language];
        this.type.setFlags(TagTypes.languages.flags, false);

        if (typeof config.flag !== "undefined") {
            this.type.setFlag(config.flag, config.value);
        }

        return this;
    }

    getMeta() {
        return {
            version: this.getVersion(),
            type: this.getScriptType(),
            language: this.getScriptLanguage()
        };
    }

    setMeta(meta) {
        meta = Tag.normalizeMeta(meta);

        this.setVersion(meta.version);
        this.setScriptType(meta.type);
        this.setScriptLanguage(meta.language);

        return this;
    }

    getData(data, prefix = "", nullable = true, props = this.constructor.dataProps) {
        const db = !Util.empty(prefix);

        if (props == null || props.includes("type")) {
            data.type = db ? this.type.toBuffer() : this.type.toNumber();
        }

        if (this.isBinary) {
            const binaryBody = this.body instanceof Uint8Array ? this.body : ArrayUtil.toUint8Array(this.bin ?? []);

            if (props == null || props.includes("body")) {
                data.body = db ? null : binaryBody;
            }

            if (props == null || props.includes("bin")) {
                data.bin = this.bin ?? ArrayUtil.toBuffer(binaryBody);
            }
        } else if (props == null || props.includes("bin")) {
            data.bin = null;
        }

        return data;
    }

    shallowProps(options) {
        options = ObjectUtil.guaranteeObject(options);

        const shallow = ArrayUtil.guaranteeArray(options.shallow, null, true),
            keepBody = options.keepBody ?? true;

        if (keepBody) {
            shallow.push("body", "bin");
        } else if (this.isBinary) {
            shallow.push("body");
        }

        return shallow;
    }

    clone(instance, overrides) {
        instance._hops = this._hops?.slice();
        instance._usageName = this._usageName;
        instance._fetched = this._fetched;

        return instance;
    }

    getSize() {
        const body = this.isBinary ? (this.bin ?? this.body) : this.body;
        return (Util.getByteLength(body) + Util.getByteLength(this.args)) / Util.dataBytes.kilobyte;
    }

    async getOwner(username = true, onlyMembers = false, sv_id) {
        if (Util.empty(this.owner) || this.owner === this.constructor.invalidValues.owner) {
            return username ? "invalid" : null;
        }

        const { getClient } = await import("../../LevertClient.js");

        let owner;

        if (onlyMembers) {
            owner = Util.first(
                await getClient().findUsers(this.owner, {
                    onlyMembers,
                    sv_id
                })
            );
        } else {
            owner = await getClient().findUserById(this.owner);
        }

        if (owner == null) {
            return username ? "not found" : null;
        } else if (!username) {
            return owner;
        }

        return owner.user.username + (owner.nickname ? `(${owner.nickname})` : "");
    }

    async getUsage() {
        const { getClient } = await import("../../LevertClient.js");
        return (await getClient().tagManager.fetchUsage(this.name)) ?? 0;
    }

    async getAliases() {
        const { getClient } = await import("../../LevertClient.js");
        return (await getClient().tagManager.fetchAliases(this.name)) ?? [];
    }

    async formatOwner(options) {
        const { getClient } = await import("../../LevertClient.js");
        return await getClient().formatUser(this.owner, options);
    }

    formatName() {
        return literal(this.name);
    }

    formatAliasName() {
        return literal(this.aliasName);
    }

    formatHops() {
        return this.hops.map(literal);
    }

    format(argsLimit = 100) {
        let text = this.formatName();

        if (this.isAlias) {
            const args = Util.empty(this.args) ? "" : fmt`: ${Util.trimString(this.args, argsLimit)}`;
            text = fmt`${text} (-> ${this.formatAliasName()}${args})`;
        }

        return this.isHidden ? fmt`${text} (hidden)` : text;
    }

    formatType() {
        return this.constructor.formatType(this.type);
    }

    sameBody(tag) {
        if (this.isBinary !== tag.isBinary) {
            return false;
        }

        return Util.sameValue(this.bin ?? this.body, tag.bin ?? tag.body) && this.args === tag.args;
    }

    sameType(tag) {
        tag = this.constructor.from(tag);
        return this.type.equals(tag.type) && this.isAlias === tag.isAlias;
    }

    equivalent(tag) {
        return this.sameBody(tag) && this.sameType(tag);
    }

    sameAlias(tag) {
        return this.aliasName === tag.aliasName;
    }

    equals(tag) {
        return this.equivalent(tag) && this.sameAlias(tag);
    }

    getRaw(discord = false) {
        if (this.isBinary) {
            return discord ? DiscordUtil.getFileAttach(this.body, `${this.name}.bin`) : this.body;
        }

        const body = this.body.trim(),
            args = this.args.trim();

        if (this.isScript) {
            const header = fmt`Script type is ${bold(this.getScriptType())}.`,
                ext = this.getCodeBlockLanguage() ?? VMLanguages.js;

            if (discord) {
                return {
                    content: header,
                    ...DiscordUtil.getFileAttach(body, `${this.name}.${ext}`)
                };
            } else {
                return fmt(false)`${header}\n---\n${body}\n---`;
            }
        }

        if (this.isAlias) {
            const header = fmt`${bold(this.name)} is an alias of ${bold(this.aliasName)}.`;

            if (Util.empty(args)) {
                return discord ? { content: header } : header.render(false);
            } else if (discord) {
                const out = fmt`${header} (with args:)`;

                if (Util.overSizeLimits(args, 500, 1)) {
                    return {
                        content: out,
                        ...DiscordUtil.getFileAttach(args, `${this.name}-args.txt`)
                    };
                }

                return { content: fmt`${out}\n${codeBlock(args)}` };
            } else {
                return fmt(false)`${header} (with args: ${args})`;
            }
        }

        return discord ? DiscordUtil.getFileAttach(body, `${this.name}.txt`) : body;
    }

    getTimeInfo(raw = false, discord = false) {
        return Object.fromEntries(
            this.constructor._timeProps.map(prop => {
                const value = this[prop];

                if (raw) {
                    const timestampName = `${prop}Timestamp`;
                    return [timestampName, value];
                } else {
                    return [prop, this.formatTime(prop).render(discord)];
                }
            })
        );
    }

    formatTime(prop) {
        const value = this[prop];
        return value === this.constructor.invalidValues[prop] ? literal("not set") : timestamp(value);
    }

    getInfo(raw = false, bodyLimit = 300) {
        if (raw) {
            return this.getData();
        }

        return (async () => {
            const aliasName = this.isAlias ? this.aliasName : "none";

            let body;

            if (this.isBinary) {
                body = `[binary data: ${Util.getByteLength(this.bin ?? this.body)} bytes]`;
            } else if (Util.empty(this.body)) {
                body = "empty";
            } else {
                body = Util.trimString(this.body, bodyLimit, null, { showDiff: true });
            }

            const args = Util.empty(this.args)
                ? "none"
                : Util.trimString(this.args, bodyLimit, null, { showDiff: true });

            const info = {
                hops: this.hops,
                isAlias: this.isAlias,
                name: this.name,
                aliasName,
                body,
                size: this.getSize(),
                uses: await this.getUsage(),
                isScript: this.isScript,
                isBinary: this.isBinary,
                isHidden: this.isHidden,
                owner: await this.getOwner(),
                ownerId: this.owner,
                args,
                ...this.getTimeInfo(false),
                ...this.getTimeInfo(true),
                type: this.getScriptType(),
                language: this.getScriptLanguage(),
                version: this.getVersion(),
                rawType: this.type.toNumber()
            };

            return info;
        })();
    }

    static _hopsSeparator = ",";
    static _argsSeparator = " ";

    static _timeProps = ["registered", "lastEdited"];

    static _dataFilter = key => key !== "hops" && key !== "meta";

    static _normalizeMetaValue(value, options) {
        options = ObjectUtil.guaranteeObject(options);

        const name = options.name,
            valid = options.valid;

        const enumOptions = {
            ...options,
            unknown: options.unknown ?? true
        };

        return TypeTester.normalizeEnum(value, valid, name, TagError, enumOptions);
    }

    static _normalizeVersion(version) {
        return this._normalizeMetaValue(version, {
            name: "version",
            valid: TagTypes.versions.valid
        });
    }

    static _normalizeScriptType(type) {
        return this._normalizeMetaValue(type, {
            name: "type",
            valid: TagTypes.types.valid
        });
    }

    static _normalizeLanguage(language) {
        return this._normalizeMetaValue(language, {
            name: "language",
            normalize: VMLanguage.resolve,
            valid: TagTypes.languages.valid,
            unknown: "Unsupported script"
        });
    }

    static _setupDefaultValues() {
        const invalidTimes = Object.fromEntries(this._timeProps.map(prop => [prop, 0]));
        Object.assign(this.invalidValues, invalidTimes);

        for (const prop of this._timeProps) {
            this.defaultValues[prop] ??= invalidTimes[prop];
        }
    }

    static _setTimeFunc(prop) {
        const funcName = `set${Util.capitalize(prop)}`,
            func = function setTime(time) {
                time ??= Date.now();
                this[prop] = time;
                return time;
            };

        return {
            propName: funcName,
            desc: { value: func }
        };
    }

    static _getFlagFunc(name, is, flagName = null, value = true) {
        flagName ??= name;

        const getFunc = (suffix, val) => {
            const funcName = `is${suffix}${Util.capitalize(name)}`,
                func = function hasFlag() {
                    return this.type.hasFlag(flagName) === val;
                };

            return {
                propName: funcName,
                desc: { get: func }
            };
        };

        if (is === "both") {
            return [getFunc("", value), getFunc("Not", !value)];
        } else {
            const suffix = is ? "" : "Not";
            return getFunc(suffix, value);
        }
    }

    static _setFlagFunc(name, set, flagName = null, value = true) {
        flagName ??= name;

        const setFunc = (prefix, val) => {
            const funcName = `${prefix}set${Util.capitalize(name)}`,
                func = FunctionUtil.bindArgs(
                    function setFlag(flagName, val) {
                        this.type.setFlag(flagName, val);
                        return this;
                    },
                    [flagName, val]
                );

            return {
                propName: funcName,
                desc: { value: func }
            };
        };

        if (set === "both") {
            return [setFunc("", value), setFunc("un", !value)];
        } else {
            const prefix = set ? "" : "un";
            return setFunc(prefix, value);
        }
    }

    static _registerFunc(factory, ...args) {
        ObjectUtil.defineProperty(this.prototype, factory, ...args);
    }

    static _processFlagConfig(name, type, config) {
        const factoryFunc = this[`_${type}FlagFunc`],
            [flagName, value] = config;

        if (type === "set" && value === "both") {
            this._registerFunc(factoryFunc, name, value, flagName, true);
        } else if (type === "get" || type === "set") {
            this._registerFunc(factoryFunc, name, true, flagName, value);
        }
    }

    static _registerFlagFuncs() {
        for (const prop of this._timeProps) {
            this._registerFunc(this._setTimeFunc, prop);
        }

        for (const [flag, config] of TagTypes.flags.entries) {
            switch (config.accessors) {
                case "write":
                    this._registerFunc(this._getFlagFunc, flag, true);
                    this._registerFunc(this._setFlagFunc, flag, "both");

                    break;
                case "read":
                    this._registerFunc(this._getFlagFunc, flag, true);
                    break;
            }
        }

        for (const [version, config] of TagTypes.versions.entries) {
            this._processFlagConfig(version, "get", [config.flag, config.value]);
            this._processFlagConfig(version, "set", [config.flag, config.value]);
        }
    }

    static {
        this._setupDefaultValues();
        this._registerFlagFuncs();
    }

    _resolveAliasName(hops) {
        const fallback = this.constructor.defaultValues.aliasName;

        if (Util.nonemptyString(this.aliasName)) {
            return this.aliasName;
        } else if (Array.isArray(hops)) {
            return hops[1] ?? fallback;
        } else if (typeof hops !== "string") {
            return this.aliasName;
        }

        const [name, target] = hops.split(Tag._hopsSeparator, 2);

        if (typeof target !== "undefined") {
            return target;
        }

        return name !== this.name && Util.empty(this.body) ? name : fallback;
    }

    _setBinaryBody() {
        this.bin = ArrayUtil.toBuffer(this.bin ?? this.body);
        this.body = ArrayUtil.toUint8Array(this.bin);
    }

    _setAliasProps(hops, args, setAlias = true) {
        if (Array.isArray(hops) && !Util.empty(hops)) {
            this._hops = hops;

            if (setAlias) {
                this.aliasName = hops[1] ?? this.constructor.defaultValues.aliasName;
            }
        }

        const argsList = ArrayUtil.guaranteeArray(args, null, true).filter(arg => !Util.empty(arg));
        this.args = argsList.join(this.constructor._argsSeparator);

        this._fetched = true;
    }

    _setOriginalProps(tag) {
        this.name = tag.name;
        this.owner = tag.owner;
    }
}

export default Tag;
