import BaseCommandReader from "./BaseCommandReader.js";

import CommandReaderKinds from "./CommandReaderKinds.js";

import ObjectUtil from "../../../util/ObjectUtil.js";

class GroupCommandReader extends BaseCommandReader {
    static kind = CommandReaderKinds.group;

    constructor(options) {
        super(options);

        this.properties = ObjectUtil.guaranteeObject(this.options.properties);
        this._dependencies = Object.values(this.properties).map(property => property.name);
    }

    getDependencies() {
        return this._dependencies;
    }

    read(session) {
        const value = {};

        let issues = [],
            valid = true;

        for (const [key, property] of Object.entries(this.properties)) {
            const result = session.results.get(property.name);

            if (typeof result !== "undefined") {
                value[key] = result.value;
                valid &&= result.valid;
                issues.push(...result.issues);
            }
        }

        return valid ? this._createSuccess(value) : this._createInvalid(value, issues);
    }
}

export default GroupCommandReader;
