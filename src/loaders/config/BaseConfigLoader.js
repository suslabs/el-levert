import path from "node:path";

import JsonLoader from "../JsonLoader.js";

import configPaths from "../../config/configPaths.json" assert { type: "json" };

import { LoadStatus } from "../LoadStatus.js";

import Util from "../../util/Util.js";
import TypeTester from "../../util/TypeTester.js";
import ObjectUtil from "../../util/ObjectUtil.js";
import FunctionUtil from "../../util/misc/FunctionUtil.js";

class BaseConfigLoader extends JsonLoader {
    static applyDefaults(data, defaults) {
        if (!TypeTester.isObject(data) || !TypeTester.isObject(defaults)) {
            return data;
        }

        for (const [key, def] of Object.entries(defaults)) {
            if (this._isSection(def)) {
                data[key] = this.applyDefaults(data[key] ?? {}, def);
            } else {
                data[key] = this._applyDescriptor(data[key], def);
            }
        }

        return data;
    }

    constructor(name, logger, options) {
        options = ObjectUtil.guaranteeObject(options);

        const configFilename = configPaths[name],
            configPath = path.join(configPaths.dir, configFilename);

        super(name, configPath, logger, {
            validateWithSchema: true,
            forceSchemaValidation: false,
            schemaDir: configPaths.schemaDir,
            ...options
        });

        FunctionUtil.wrapMethods(this, "modify");
    }

    async load() {
        const status = await super.load();

        if (status === LoadStatus.failed) {
            return status;
        }

        await this.modify();

        return LoadStatus.successful;
    }

    static _isSection(def) {
        return TypeTester.isObject(def) && Object.values(def).some(TypeTester.isObject);
    }

    static _applyDescriptor(val, def) {
        if (!TypeTester.isObject(def) || Array.isArray(def) || Util.empty(Object.keys(def))) {
            if (val != null) {
                return val;
            } else {
                return TypeTester.isObject(def) ? structuredClone(def) : def;
            }
        }

        if (def.limit) {
            val = val ?? def.base ?? def.min ?? -1;

            if (def.mult != null && typeof val === "number" && val > 0) {
                val *= def.mult;
            }

            return Util.normalizeLimit(val, def);
        }

        val = val ?? def.base ?? def.min ?? 0;

        if (def.mult != null) {
            val *= def.mult;
        }

        if (def.round) {
            val = Math.round(val);
        }

        if (def.min != null || def.max != null) {
            val = Util.clamp(val, def.min, def.max);
        }

        return val;
    }

    _modify() {
        if (this.constructor.defaults != null) {
            this.constructor.applyDefaults(this.data, this.constructor.defaults);
        }

        if (typeof this._childModify === "function") {
            return Util.maybeAsyncThen(
                () => this._childModify(this.data),
                config => {
                    this.data = config ?? this.data;
                }
            );
        }
    }
}

export default BaseConfigLoader;
