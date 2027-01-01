import BaseStructure from "../BaseStructure.js";

import RevisionActors from "./RevisionActors.js";

import ObjectUtil from "../../util/ObjectUtil.js";

class Revision extends BaseStructure {
    static defaultValues = {
        id: 0,
        target: "",
        subjectId: 0,
        subjectIndex: 1,
        operation: "",
        actor: RevisionActors.unknown,
        created: 0,
        key: {},
        changed: [],
        snapshot: null,
        revertOf: null,
        restores: null,
        reason: null
    };

    static dataProps = [
        "id",
        "target",
        "subjectId",
        "subjectIndex",
        "operation",
        "actor",
        "created",
        "key",
        "changed",
        "snapshot",
        "revertOf",
        "restores",
        "reason"
    ];

    static nullableDataProps = ["snapshot", "revertOf", "restores", "reason"];

    constructor(data) {
        data = ObjectUtil.guaranteeObject(data);

        const snapshot = data.snapshot ?? Revision.defaultValues.snapshot;
        delete data.snapshot;

        super(data);

        this.key = ObjectUtil.parseJson(this.key, {});
        this.changed = ObjectUtil.parseJson(this.changed, []);

        this._snapshot = snapshot;
        this._parsedSnapshot = undefined;
    }

    get snapshot() {
        if (typeof this._parsedSnapshot !== "undefined") {
            return this._parsedSnapshot;
        } else if (this._snapshot === null) {
            this._parsedSnapshot = null;
            return null;
        } else {
            this._parsedSnapshot = ObjectUtil.parseJson(this._snapshot, {});
            return this._parsedSnapshot;
        }
    }

    getData(data, prefix = "", nullable = true, props = this.constructor.dataProps) {
        if (props == null || props.includes("snapshot")) {
            data.snapshot = this.snapshot;
        }

        return data;
    }
}

export default Revision;
