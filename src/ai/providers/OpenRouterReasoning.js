import Util from "../../util/Util.js";

class OpenRouterReasoning {
    constructor() {
        this._details = null;
        this._text = "";
    }

    append(delta) {
        const { reasoning, reasoning_details: details } = delta;

        const hasText = Util.nonemptyString(reasoning),
            hasDetails = Array.isArray(details) && !Util.empty(details);

        if (hasDetails) {
            this._details ??= [];

            for (const detail of details) {
                this._appendDetail(detail);
            }
        }

        if (hasText) {
            this._text += reasoning;
        }

        return hasText || hasDetails;
    }

    getData() {
        if (this._details !== null) {
            return { reasoning_details: this._details };
        } else if (Util.nonemptyString(this._text)) {
            return { reasoning: this._text };
        }
    }

    static _deltaFields = new Map([
        ["reasoning.text", "text"],
        ["reasoning.summary", "summary"]
    ]);

    static _continuesBlock(prev, detail) {
        return (
            prev?.type === detail.type &&
            !Util.nonemptyString(prev.signature) &&
            ["id", "index"].every(key => prev[key] == null || detail[key] == null || prev[key] === detail[key])
        );
    }

    _appendDetail(detail) {
        const prev = Util.last(this._details),
            field = OpenRouterReasoning._deltaFields.get(detail.type);

        if (typeof field === "undefined" || !OpenRouterReasoning._continuesBlock(prev, detail)) {
            this._details.push({ ...detail });
            return;
        }

        prev[field] = (prev[field] ?? "") + (detail[field] ?? "");

        for (const key of ["id", "index", "format", "signature"]) {
            if (prev[key] == null && detail[key] != null) {
                prev[key] = detail[key];
            }
        }
    }
}

export default OpenRouterReasoning;
