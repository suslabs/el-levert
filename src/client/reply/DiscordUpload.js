import { constants as bufferConstants } from "node:buffer";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { basename } from "node:path";

import Util from "../../util/Util.js";
import ArrayUtil from "../../util/ArrayUtil.js";

import HandlerError from "../../errors/HandlerError.js";

class DiscordUpload {
    static sizeOf(files) {
        return ArrayUtil.guaranteeArray(files, null, true).reduce(
            (size, file) => size + (DiscordUpload._source(file).byteLength ?? file.size ?? 0),
            0
        );
    }

    prepare(files, maxSize, signal) {
        if (Util.empty(files)) {
            return { files, size: 0 };
        }

        const uploads = files.map(file => DiscordUpload._describe(file)),
            size = uploads.reduce((total, file) => total + (file.attachment.byteLength ?? 0), 0);

        if (uploads.every(file => Buffer.isBuffer(file.attachment))) {
            return { files: uploads, size };
        }

        return this._resolve(uploads, size, maxSize, signal);
    }

    static _source(file) {
        return file.attachment ?? file;
    }

    static _describe(file) {
        let attachment = DiscordUpload._source(file);

        if (attachment instanceof URL) {
            attachment = attachment.href;
        } else if (ArrayBuffer.isView(attachment) || attachment instanceof ArrayBuffer) {
            attachment = ArrayUtil.toBuffer(attachment);
        }

        const name = file.name ?? DiscordUpload._name(attachment);
        return { attachment, name, description: file.description };
    }

    static _name(source) {
        if (typeof source === "string") {
            const path = DiscordUpload._isLink(source) ? new URL(source).pathname : source,
                name = basename(path);

            return Util.empty(name) ? "attachment" : name;
        }

        return typeof source.path === "string" ? basename(source.path) : "attachment";
    }

    static _isLink(source) {
        return /^https?:\/\//i.test(source);
    }

    async _resolve(files, size, maxSize, signal) {
        const cap = maxSize > 0 ? maxSize : Infinity;

        for (const file of files) {
            const source = file.attachment;

            if (Buffer.isBuffer(source)) {
                continue;
            }

            const remaining = cap - size,
                maxLength = Math.min(remaining, bufferConstants.MAX_LENGTH);

            signal?.throwIfAborted();

            if (remaining < 0) {
                return { files: null, size };
            }

            const { stream, length, name } = await this._open(source, maxLength, signal);

            if (length > remaining) {
                return { files: null, size: size + length };
            } else if (length > maxLength) {
                throw new HandlerError("Attachment exceeds maximum buffer size");
            }

            const result = await this._read(stream, remaining, maxLength, length, signal);
            size += result.size;

            if (size > cap) {
                return { files: null, size };
            }

            file.attachment = result.data;
            file.name = name ?? file.name;
        }

        return { files, size };
    }

    async _open(source, remaining, signal) {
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
        } else if (!DiscordUpload._isLink(source)) {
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
    }

    async _read(stream, remaining, maxLength, length, signal) {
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
}

export default DiscordUpload;
