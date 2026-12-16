import ReplyUpdater from "./ReplyUpdater.js";
import ReplyView from "./ReplyView.js";

import ObjectUtil from "../../util/ObjectUtil.js";

import HandlerError from "../../errors/HandlerError.js";

class LiveReply {
    constructor(ctx, view, options) {
        if (view == null) {
            throw new HandlerError("A live reply requires a view");
        }

        options = ObjectUtil.guaranteeObject(options);

        this.ctx = ctx;
        this.view = view;

        this.updater = new ReplyUpdater(ctx, {
            replace: options.replace,
            minInterval: options.minInterval,
            label: options.label
        });

        this._finalReply = null;

        this.view.setCancelHandler(clickCtx => this._cancel(clickCtx));
    }

    get signal() {
        return this.ctx.operation?.signal ?? null;
    }

    async run(work, options) {
        if (typeof work !== "function") {
            throw new HandlerError("A live reply requires work to execute");
        }

        options = ObjectUtil.guaranteeObject(options);

        const ownerId = options.ownerId ?? this.ctx.author.id;

        const { onPublish, onError, onComplete } = options;

        const operation = this.ctx.operation,
            signal = operation?.signal ?? null;

        const msgStart = await this.updater.start(() =>
            this.view.publish(this.ctx, () => this.view.renderInitial(), { sessionOptions: { ownerId, operation } })
        );

        if (msgStart == null) {
            this.updater.close();
            this.view.closeSession();

            return null;
        }

        const onAbort = () => {
            queueMicrotask(() => {
                if (this._finalReply === null) {
                    this.updater.close();
                    this.view.closeSession();
                }
            });
        };

        signal?.addEventListener("abort", onAbort, { once: true });

        let keepSession = false;

        try {
            let result;

            try {
                if (typeof onPublish === "function") {
                    await onPublish();
                }

                result = await work(this);
            } catch (err) {
                if (signal?.aborted) {
                    return null;
                }

                const mappedErr = typeof onError === "function" ? onError(err) : err;
                return await this.finish(this.view.renderError(mappedErr));
            }

            if (signal?.aborted) {
                return null;
            }

            const msg = await this.finish(this.view.renderResult(result));

            if (msg !== null && typeof onComplete === "function") {
                keepSession = (await onComplete(result, msg, this.view.session)) === true;

                if (keepSession) {
                    this.view.session.setMessage(msg);
                    this.view.session.releaseOperation();
                }
            }

            return msg;
        } finally {
            signal?.removeEventListener("abort", onAbort);

            if (!keepSession) {
                if (signal?.aborted && this._finalReply !== null) {
                    await this._finalReply.catch(() => {});
                } else {
                    this.updater.close();
                }

                this.view.closeSession();
            }
        }
    }

    update(source) {
        if (typeof source === "function" || source instanceof ReplyView) {
            this.updater.update(source);
        } else {
            this.updater.update(() => this.view.renderProgress(source));
        }
    }

    finish(data, ctx = this.ctx) {
        this.ctx.operation?.closeCancellation();

        const payload = ReplyView.clear(data);
        this._finalReply ??= this.updater.finish(payload, ctx);

        return this._finalReply;
    }

    async _cancel(clickCtx) {
        await this.finish(this.view.renderCancelled(), clickCtx);
        return true;
    }
}

export default LiveReply;
