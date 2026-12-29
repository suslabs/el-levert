import FileLimiter from "./FileLimiter.js";
import ContentLimiter from "./ContentLimiter.js";
import EmbedLimiter from "./EmbedLimiter.js";

import MessageLimitTypes from "../MessageLimitTypes.js";

import Util from "../../../util/Util.js";
import ObjectUtil from "../../../util/ObjectUtil.js";
import VMUtil from "../../../util/vm/VMUtil.js";

import HandlerError from "../../../errors/HandlerError.js";

const MessageLimiter = Object.freeze({
    shouldThrow: options => {
        options = ObjectUtil.guaranteeObject(options);

        const throwOnFailure = options.throwOnFailure ?? false;
        return options.session != null || throwOnFailure;
    },

    limitWarning: (content, options) => {
        if (MessageLimiter.shouldThrow(options)) {
            throw new HandlerError(content);
        }

        return { content };
    },

    apply: (data, limits, options) => {
        options = ObjectUtil.guaranteeObject(options);

        const limitType = options.limitType ?? MessageLimitTypes.default,
            source = options.source ?? null,
            defaultContent = options.defaultContent ?? null;

        const { content: rawContent, embeds, ...out } = data,
            formatted = source === null ? VMUtil.formatOutput(rawContent)?.trim() : rawContent,
            content = formatted ?? defaultContent;

        const fileRes = FileLimiter.validate(out.files, limits.file);

        if (fileRes.files != null) {
            out.files = fileRes.files;
        }

        if (fileRes.error !== null) {
            return MessageLimiter.limitWarning(fileRes.error, options);
        }

        let files = fileRes.files,
            filesSize = fileRes.size;

        const contentRes = ContentLimiter.apply(content, limits.content, limitType, source);

        if (contentRes.error !== null) {
            return MessageLimiter.limitWarning(contentRes.error, options);
        }

        if (contentRes.overflow !== null) {
            const overflowRes = FileLimiter.append(files, filesSize, [contentRes.overflow], limits.file);

            if (overflowRes.error !== null) {
                return MessageLimiter.limitWarning(overflowRes.error, options);
            }

            files = overflowRes.files;
            filesSize = overflowRes.size;
            out.files = files;
        } else if (contentRes.content !== null || rawContent === null) {
            out.content = contentRes.content;
        }

        if (Util.empty(embeds)) {
            if (embeds != null) {
                out.embeds = embeds;
            }

            return out;
        }

        const embedsRes = EmbedLimiter.apply(embeds, limits.embed, limitType);

        if (embedsRes.error !== null) {
            return MessageLimiter.limitWarning(embedsRes.error, options);
        }

        if (!Util.empty(embedsRes.overflow)) {
            const overflowRes = FileLimiter.append(files, filesSize, embedsRes.overflow, limits.file);

            if (overflowRes.error !== null) {
                return MessageLimiter.limitWarning(overflowRes.error, options);
            }

            out.files = overflowRes.files;
        }

        out.embeds = embedsRes.embeds;
        return out;
    }
});

export default MessageLimiter;
