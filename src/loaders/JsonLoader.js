import path from "node:path";

import Ajv from "ajv";

import TextLoader from "./TextLoader.js";

import { LoadStatus } from "./LoadStatus.js";
import WriteModes from "./WriteModes.js";

import Util from "../util/Util.js";
import FileUtil from "../util/misc/FileUtil.js";
import ObjectUtil from "../util/ObjectUtil.js";
import FunctionUtil from "../util/misc/FunctionUtil.js";

class JsonLoader extends TextLoader {
    static ajvOptions = {
        useDefaults: true,
        allowUnionTypes: true,
        allErrors: true
    };

    constructor(name, filePath, logger, options) {
        options = ObjectUtil.guaranteeObject(options);

        super(name, filePath, logger, {
            type: "json_file",
            ...options
        });

        this.validateWithSchema = options.validateWithSchema ?? false;
        this.forceSchemaValidation = options.forceSchemaValidation ?? true;

        this.schema = options.schema;

        this.customStringify = options.stringify;
        this.replacer = options.replacer;
        this.spaces = options.spaces ?? 0;

        FunctionUtil.wrapMethods(this, "validate");
    }

    set path(val) {
        super.path = val;
        this._schemaPath = JsonLoader._getSchemaPath(val, this.options);
    }

    stringifyData(data, options) {
        options = ObjectUtil.guaranteeObject(options);

        const stringify = options.stringify ?? this.customStringify,
            replacer = options.replacer ?? this.replacer,
            spaces = options.spaces ?? this.spaces;

        return FunctionUtil.callOr(stringify, () => JSON.stringify(data, replacer, spaces), data, options);
    }

    load() {
        const res = super.load();

        if (this.sync) {
            if (res === LoadStatus.failed) {
                return res;
            }

            return this._loadJson();
        } else {
            return res.then(status => {
                if (status === LoadStatus.failed) {
                    return status;
                }

                return this._loadJson();
            });
        }
    }

    write(data, options, mode = WriteModes.replace) {
        options = ObjectUtil.guaranteeObject(options);

        switch (mode) {
            case WriteModes.append:
                return this.append(data, options);
            case WriteModes.replace:
                break;
            default:
                return this.failure(`Invalid write mode: ${mode}`);
        }

        const status = this.validate(data);

        if (status === LoadStatus.failed) {
            return this.sync ? status : Promise.resolve(status);
        }

        return this._writeJson(data, options);
    }

    static _ajv = new Ajv(JsonLoader.ajvOptions);

    static _formatValidationErrors(errors) {
        return errors
            .map(err => {
                const split = err.instancePath.split("/"),
                    newPath = Util.after(split, 0).join(".");

                return Util.empty(newPath) ? Util.capitalize(err.message) : `Property ${newPath} ${err.message}`;
            })
            .join("\n");
    }

    static _getSchemaPath(filePath, options) {
        if (typeof options.schemaPath === "string") {
            return options.schemaPath;
        }

        if (typeof filePath !== "string" || typeof options.schemaDir !== "string") {
            return null;
        }

        const parsed = path.parse(filePath),
            schemaPath = FileUtil.resolve(options.schemaDir, `${parsed.name}.schema.json`);

        return schemaPath;
    }

    _parse() {
        try {
            this.data = JSON.parse(this._jsonString);
            return LoadStatus.successful;
        } catch (err) {
            return this.failure(err, `Error occured while parsing ${this.getName()}:`);
        }
    }

    _loadJson() {
        this._jsonString = this.data;
        this.data = null;

        const status = this._parse();

        if (status === LoadStatus.failed) {
            return status;
        }

        if (!this.validateWithSchema) {
            return this.validate(this.data);
        }

        const res = this._loadSchema();

        if (this.sync) {
            return this.validate(this.data);
        } else {
            return res.then(_ => this.validate(this.data));
        }
    }

    _handleSchemaLoad(res) {
        const [schemaString, status] = res;

        if (status === LoadStatus.failed) {
            return status;
        }

        try {
            this.schema = JSON.parse(schemaString);
            return LoadStatus.successful;
        } catch (err) {
            return this.failure(err, `Error occurred while parsing schema for ${this.getName()}:`);
        }
    }

    _loadSchemaFile() {
        const schemaOptions = {
            type: "json_file",

            throwOnFailure: this.throwOnFailure,
            sync: this.sync
        };

        const schemaLoader = new TextLoader("schema", this._schemaPath, this.logger, schemaOptions),
            res = schemaLoader.load();

        if (this.sync) {
            return this._handleSchemaLoad(res);
        } else {
            return res.then(res => this._handleSchemaLoad(res));
        }
    }

    _loadSchema() {
        if (typeof this._schemaPath === "string") {
            const res = this._loadSchemaFile();

            if (this.sync) {
                this._schemaLoadStatus = res;
            } else {
                return res.then(status => (this._schemaLoadStatus = status));
            }
        } else {
            this._schemaLoadStatus =
                typeof this.schema === "undefined" ? this.failure("No schema provided") : LoadStatus.successful;
        }

        return this.sync ? undefined : Promise.resolve();
    }

    _initValidator() {
        if (typeof this.schema === "undefined") {
            return this.failure("Can't initialize validator, no schema provided");
        }

        if (typeof this._ajvValidate !== "undefined") {
            delete this._ajvValidate;
        }

        const existing = JsonLoader._ajv.getSchema(this.schema.$id);
        this._ajvValidate = existing ?? JsonLoader._ajv.compile(this.schema);

        return LoadStatus.successful;
    }

    _schemaValidate(data) {
        const schemaStatus = this._schemaLoadStatus,
            status = schemaStatus === LoadStatus.failed ? schemaStatus : this._initValidator();

        if (status === LoadStatus.failed) {
            if (this.forceSchemaValidation) {
                return [false, null];
            } else {
                this.logger?.warn("Schema validation skipped");
                return [true, null];
            }
        }

        const valid = this._ajvValidate(data),
            errors = this._ajvValidate.errors;

        return [valid, valid ? null : errors];
    }

    _validate(data) {
        let valid, error;

        if (typeof this._childValidate === "function") {
            const res = this._childValidate(data);

            if (Array.isArray(res)) {
                [valid, error] = res;
            } else {
                valid = res;
            }

            if (!valid) {
                const errText = error ? `\n${error}` : "";
                return this.failure("Validation failed." + errText);
            }
        }

        if (this.validateWithSchema) {
            [valid, error] = this._schemaValidate(data);

            if (!valid) {
                const errMessage =
                    error == null
                        ? "Validation failed."
                        : `Validation failed:\n${JsonLoader._formatValidationErrors(error)}`;

                return this.failure(errMessage);
            }
        }

        return LoadStatus.successful;
    }

    _writeJson(data, options) {
        const jsonData = this.stringifyData(data, options),
            res = super.write(jsonData);

        if (this.sync) {
            if (res !== LoadStatus.failed) {
                this.data = data;
            }

            return res;
        } else {
            return res.then(status => {
                if (status !== LoadStatus.failed) {
                    this.data = data;
                }

                return status;
            });
        }
    }

    _handleAppend(data, options) {
        const newData = { ...this.data, ...data };
        return this.write(newData, options);
    }
}

export default JsonLoader;
