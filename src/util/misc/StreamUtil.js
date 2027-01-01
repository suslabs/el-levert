import { Buffer } from "node:buffer";

import UtilError from "../../errors/UtilError.js";

const StreamUtil = Object.freeze({
    bindAbort: (stream, signal) => {
        if (signal == null) {
            return () => {};
        }

        const abort = () => {
            const err =
                signal.reason instanceof Error ? signal.reason : new DOMException("Stream aborted", "AbortError");
            stream.destroy?.(err);
        };

        if (signal.aborted) {
            abort();
            return () => {};
        }

        signal.addEventListener("abort", abort, { once: true });
        return () => signal.removeEventListener("abort", abort);
    },

    readChunks: async (stream, maxSize = Infinity, signal = null) => {
        signal?.throwIfAborted();

        const unbind = StreamUtil.bindAbort(stream, signal);

        let chunks = [],
            size = 0;

        try {
            for await (const chunk of stream) {
                const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
                size += data.length;

                if (size > maxSize) {
                    throw new UtilError("Stream exceeds maximum size");
                }

                chunks.push(data);
            }

            return { chunks, size };
        } finally {
            unbind();
            stream.destroy?.();
        }
    },

    read: async (stream, maxSize = Infinity, signal = null) => {
        const { chunks, size } = await StreamUtil.readChunks(stream, maxSize, signal);
        return Buffer.concat(chunks, size);
    }
});

export default StreamUtil;
