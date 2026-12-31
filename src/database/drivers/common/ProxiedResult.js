import util from "node:util";

import { infoProps, infoDefaults } from "./ResultProperties.js";

class ProxiedResult {
    constructor() {
        Object.defineProperties(this, {
            data: {
                configurable: true,
                value: undefined
            },
            info: {
                configurable: true,
                value: {}
            }
        });

        this.setInfo();
    }

    setInfo(info) {
        for (const prop of infoProps) {
            this.info[prop] = info?.[prop] ?? infoDefaults[prop];
        }
    }

    setData(data) {
        Object.defineProperty(this, "data", {
            configurable: true,
            value: data
        });
    }

    toJSON() {
        return this._data ?? this.data;
    }

    [util.inspect.custom](depth, options) {
        const obj = {
            data: this._data ?? this.data,
            info: this._info ?? this.info
        };

        Object.defineProperty(obj, Symbol.toStringTag, {
            get: _ => (this._obj ?? this).constructor.name
        });

        const inspectOptions = typeof depth === "number" ? { ...options, depth } : options;
        return util.inspect(obj, inspectOptions);
    }
}

export default ProxiedResult;
