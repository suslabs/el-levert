import FormattedText from "../../structures/text/FormattedText.js";

import Util from "../../util/Util.js";
import ArrayUtil from "../../util/ArrayUtil.js";
import ObjectUtil from "../../util/ObjectUtil.js";

class EmbedDescription {
    static join(body, suffix, separator = "\n\n", fallback = "") {
        const parts = ArrayUtil.compactStrings([body, suffix]);
        return Util.empty(parts) ? fallback : parts.join(separator);
    }

    constructor(body, suffix = null, options) {
        options = ObjectUtil.guaranteeObject(options);

        this.body = body ?? null;
        this.suffix = suffix ?? null;

        this.separator = options.separator ?? "\n\n";
        this.fallback = options.fallback ?? "";

        Object.freeze(this);
    }

    normalize(transform) {
        const body = this.body === null ? null : transform(this.body),
            suffix = this.suffix === null ? null : transform(this.suffix);

        return new EmbedDescription(body, suffix, {
            separator: this.separator,
            fallback: this.fallback
        });
    }

    trim(charLimit, lineLimit, options) {
        options = ObjectUtil.guaranteeObject(options);

        const body = FormattedText.materialize(this.body, true),
            suffix = FormattedText.materialize(this.suffix, true);

        return Util.trimWithSuffix(body, suffix, charLimit, lineLimit, {
            ...options,
            tight: true,
            oversized: undefined,
            separator: this.separator,
            fallback: this.fallback
        });
    }

    render(mode = true) {
        const body = FormattedText.materialize(this.body, mode),
            suffix = FormattedText.materialize(this.suffix, mode);

        return EmbedDescription.join(body, suffix, this.separator, this.fallback);
    }

    toString() {
        return this.render(true);
    }

    toJSON() {
        return this.render(false);
    }
}

export default EmbedDescription;
