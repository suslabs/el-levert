import DiscordUpload from "../DiscordUpload.js";

import { fmt, bold, configEmoji, size } from "../../../structures/text/format.js";

import Util from "../../../util/Util.js";
import ArrayUtil from "../../../util/ArrayUtil.js";
import DiscordUtil from "../../../util/DiscordUtil.js";

const FileLimiter = Object.freeze({
    formatSizeOversized: (bytes, limit) => {
        const limitText = size(limit, { short: true }),
            sizeText = size(bytes, { short: true });

        const warning = fmt`${configEmoji("warn")} Cannot send response over ${bold(limitText)}. (${sizeText} / ${limitText})`;
        return warning.render(true);
    },

    formatCountOversized: (maxFiles = DiscordUtil.msgFileLimit) => {
        return fmt(true)`${configEmoji("warn")} A message can attach at most ${maxFiles} files.`;
    },

    validate: (files, limits) => {
        if (files != null) {
            files = ArrayUtil.guaranteeArray(files);

            if (files.length > DiscordUtil.msgFileLimit) {
                return {
                    files,
                    size: 0,
                    error: FileLimiter.formatCountOversized(DiscordUtil.msgFileLimit)
                };
            }
        }

        const totalSize = DiscordUpload.sizeOf(files);

        if (limits.maxBytes > 0 && totalSize > limits.maxBytes) {
            return {
                files,
                size: totalSize,
                error: FileLimiter.formatSizeOversized(totalSize, limits.maxBytes)
            };
        }

        return {
            files,
            size: totalSize,
            error: null
        };
    },

    append: (files, currentSize, overflow, limits) => {
        if (Util.empty(overflow)) {
            return { files, size: currentSize, error: null };
        }

        const nextFiles = files == null ? [] : files.slice();

        let nextSize = currentSize;

        for (const item of overflow) {
            if (nextFiles.length >= DiscordUtil.msgFileLimit) {
                return {
                    files,
                    size: currentSize,
                    error: FileLimiter.formatCountOversized(DiscordUtil.msgFileLimit)
                };
            }

            const attach = DiscordUtil.getFileAttach(item.data, item.name).files;
            nextSize += DiscordUpload.sizeOf(attach);

            if (limits.maxBytes > 0 && nextSize > limits.maxBytes) {
                return {
                    files,
                    size: currentSize,
                    error: FileLimiter.formatSizeOversized(nextSize, limits.maxBytes)
                };
            }

            nextFiles.push(...attach);
        }

        return {
            files: nextFiles,
            size: nextSize,
            error: null
        };
    }
});

export default FileLimiter;
