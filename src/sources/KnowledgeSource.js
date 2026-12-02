import BaseStructure from "../structures/BaseStructure.js";

import KnowledgeSourceTypes from "./KnowledgeSourceTypes.js";

import Util from "../util/Util.js";
import ObjectUtil from "../util/ObjectUtil.js";
import TypeTester from "../util/TypeTester.js";

import KnowledgeSourceError from "../errors/KnowledgeSourceError.js";

class KnowledgeSource extends BaseStructure {
    static defaultValues = {
        priority: 0
    };

    constructor(data) {
        super(data);

        if (!Util.nonemptyString(this.name)) {
            throw new KnowledgeSourceError("Knowledge source must have a name");
        } else if (!TypeTester.isClass(this.ref)) {
            throw new KnowledgeSourceError(`Knowledge source "${this.name}" must have a backend class`);
        }

        this.type = TypeTester.normalizeEnum(this.type, KnowledgeSourceTypes, "source type", KnowledgeSourceError);
        this.options = ObjectUtil.guaranteeObject(this.options);
    }

    async load(http, timeout) {
        const backend = new this.ref(http, this.options);

        if (typeof backend.load === "function") {
            await backend.load(timeout);
        }

        return backend;
    }
}

export default KnowledgeSource;
