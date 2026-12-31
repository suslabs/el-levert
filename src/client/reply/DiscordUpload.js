import { constants as bufferConstants } from "node:buffer";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { basename } from "node:path";

import TextAttachment from "./TextAttachment.js";

import FormattedText from "../../structures/text/FormattedText.js";

import Util from "../../util/Util.js";
import ArrayUtil from "../../util/ArrayUtil.js";

import HandlerError from "../../errors/HandlerError.js";

const DiscordUpload = Object.freeze({
    isReady: source => {
        return Buffer.isBuffer(source) || source instanceof TextAttachment;
    },

    isLink: source => {
        return typeof source === "string" && /^https?:\/\//i.test(source);
    },

    resolveData: data => {
        if (data instanceof TextAttachment) {
            return data;
        } else if (data instanceof FormattedText) {
            return new TextAttachment(data.render(false));
        }

        return typeof data === "string" ? new TextAttachment(data) : ArrayUtil.toBuffer(data);
    },

    resolveSource: source => {
        if (source instanceof URL) {
            return source.href;
        } else if (ArrayBuffer.isView(source) || source instanceof ArrayBuffer) {
            return ArrayUtil.toBuffer(source);
        }

        return source;
    },

    sizeOf: files => {
        files = ArrayUtil.guaranteeArray(files, null, true);

        let size = 0;

        for (const file of files) {
            const source = file.attachment ?? file;
            size += source.byteLength ?? file.size ?? 0;
        }

        return size;
    },

    prepare: (files, maxSize, signal) => {
        if (Util.empty(files)) {
            return { files, size: 0 };
        }

        const uploads = files.map(file => DiscordUpload._describe(file)),
            size = DiscordUpload.sizeOf(uploads);

        if (maxSize > 0 && size > maxSize) {
            return { files: null, size };
        } else if (uploads.every(file => DiscordUpload.isReady(file.attachment))) {
            return { files: uploads, size };
        }

        return DiscordUpload._resolve(uploads, size, maxSize, signal);
    },

    _name: source => {
        if (typeof source === "string") {
            const path = DiscordUpload.isLink(source) ? new URL(source).pathname : source,
                name = basename(path);

            return Util.empty(name) ? "attachment" : name;
        }

        return typeof source.path === "string" ? basename(source.path) : "attachment";
    },

    _describe: file => {
        const attachment = DiscordUpload.resolveSource(file.attachment ?? file),
            name = file.name ?? DiscordUpload._name(attachment);

        return { attachment, name, description: file.description };
    },

    _resolve: async (files, size, maxSize, signal) => {
        const cap = maxSize > 0 ? maxSize : Infinity;

        for (const file of files) {
            if (DiscordUpload.isReady(file.attachment)) {
                continue;
            }

            const remaining = cap - size,
                maxLength = Math.min(remaining, bufferConstants.MAX_LENGTH);

            signal?.throwIfAborted();

            const { stream, length, name } = await DiscordUpload._open(file.attachment, maxLength, signal);

            if (length > remaining) {
                return { files: null, size: size + length };
            } else if (length > maxLength) {
                throw new HandlerError("Attachment exceeds maximum buffer size");
            }

            const result = await DiscordUpload._read(stream, remaining, maxLength, length, signal);
            size += result.size;

            if (size > cap) {
                return { files: null, size };
            }

            file.attachment = result.data;
            file.name = name ?? file.name;
        }

        return { files, size };
    },

    _open: async (source, remaining, signal) => {
        if (typeof source === "function") {
            const result = await source(signal),
                stream = result?.stream;

            if (typeof stream?.[Symbol.asyncIterator] !== "function") {
                throw new HandlerError("Invalid attachment source");
            }

            return { stream, name: result.name, length: 0 };
        } else if (typeof source !== "string") {
            if (typeof source?.[Symbol.asyncIterator] !== "function") {
                throw new HandlerError("Invalid attachment source");
            }

            return { stream: source, length: 0 };
        } else if (!DiscordUpload.isLink(source)) {
            const size = (await stat(source)).size,
                stream = size <= remaining ? createReadStream(source, { signal }) : null;

            return { stream, length: size };
        }

        const response = await fetch(source, { signal });

        const size = Number(response.headers.get("content-length")),
            encoded = response.headers.get("content-encoding");

        const length =
            (encoded === null || encoded === "identity") && Number.isSafeInteger(size) && size >= 0 ? size : 0;

        if (!response.ok || length > remaining) {
            await response.body?.cancel();
        }

        if (!response.ok) {
            throw new HandlerError("Attachment download failed", response.status);
        }

        return { stream: response.body, length };
    },

    _read: async (stream, remaining, maxLength, length, signal) => {
        if (stream === null) {
            return { data: Buffer.alloc(0), size: 0 };
        }

        const buffer = new ArrayBuffer(length, { maxByteLength: maxLength }),
            view = new Uint8Array(buffer);

        let size = 0;

        for await (const chunk of stream) {
            signal?.throwIfAborted();

            const data = typeof chunk === "string" ? chunk : ArrayUtil.toBuffer(chunk),
                nextSize = size + Util.getByteLength(data);

            if (nextSize > remaining) {
                return { size: nextSize };
            }

            if (nextSize > maxLength) {
                throw new HandlerError("Attachment exceeds maximum buffer size");
            }

            if (nextSize > buffer.byteLength) {
                const nextCapacity = Math.min(maxLength, Math.max(nextSize, buffer.byteLength * 2));
                buffer.resize(nextCapacity);
            }

            if (typeof data === "string") {
                Buffer.from(buffer).write(data, size, nextSize - size);
            } else {
                view.set(data, size);
            }

            size = nextSize;
        }

        if (size !== buffer.byteLength) {
            buffer.resize(size);
        }

        return { data: Buffer.from(buffer), size };
    }
});

export default DiscordUpload;
