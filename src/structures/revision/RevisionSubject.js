import BaseStructure from "../BaseStructure.js";

import ObjectUtil from "../../util/ObjectUtil.js";

class RevisionSubject extends BaseStructure {
    static defaultValues = {
        id: 0,
        target: "",
        key: {},
        staticSnapshot: {},
        active: 1,
        deleted: null,
        created: 0
    };

    static dataProps = ["id", "target", "key", "staticSnapshot", "active", "deleted", "created"];
    static nullableDataProps = ["deleted"];

    constructor(data) {
        super(data);

        this.key = ObjectUtil.parseJson(this.key, {});
        this.staticSnapshot = ObjectUtil.parseJson(this.staticSnapshot, {});
    }

    get deletedState() {
        return this.deleted !== null;
    }
}

export default RevisionSubject;
