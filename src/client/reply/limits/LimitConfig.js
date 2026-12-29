import MessageLimitTypes from "../MessageLimitTypes.js";

import ObjectUtil from "../../../util/ObjectUtil.js";
import DiscordUtil from "../../../util/DiscordUtil.js";

class LimitConfig {
    constructor(limits) {
        this.update(limits);
    }

    update(limits) {
        limits = ObjectUtil.guaranteeObject(limits);

        this.outCharLimit = limits.outCharLimit ?? this.outCharLimit ?? null;
        this.outLineLimit = limits.outLineLimit ?? this.outLineLimit ?? null;

        this.embedCharLimit = limits.embedCharLimit ?? this.embedCharLimit ?? null;
        this.embedLineLimit = limits.embedLineLimit ?? this.embedLineLimit ?? null;

        this.maxFileSize = limits.maxFileSize ?? this.maxFileSize ?? null;
    }

    resolve(useConfig = true, limitType = MessageLimitTypes.default) {
        const file = {
            maxBytes: this.maxFileSize
        };

        if (limitType === MessageLimitTypes.none) {
            return {
                content: {
                    chars: null,
                    lines: null
                },
                embed: {
                    chars: null,
                    lines: null
                },
                file
            };
        }

        const outChars = useConfig ? this.outCharLimit : DiscordUtil.msgCharLimit,
            outLines = useConfig ? this.outLineLimit : null;

        const embedChars = useConfig ? this.embedCharLimit : DiscordUtil.embedCharLimit,
            embedLines = useConfig ? this.embedLineLimit : null;

        return {
            content: {
                chars: outChars,
                lines: outLines
            },
            embed: {
                chars: embedChars,
                lines: embedLines
            },
            file
        };
    }
}

export default LimitConfig;
