import ReplyUpdater from "./ReplyUpdater.js";
import ReplyView from "./ReplyView.js";

import ObjectUtil from "../../util/ObjectUtil.js";
import FunctionUtil from "../../util/misc/FunctionUtil.js";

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
        this._viewCancel = view.onCancel;
        this._onCancel = null;

        this.view.setCancelHandler(clickCtx => this._cancel(clickCtx));
    }

    get signal() {
        return this.ctx.operation?.signal ?? null;
    }

    async run(work, options) {
        FunctionUtil.requireFunction(work, HandlerError, "A live reply requires work to execute");

        options = ObjectUtil.guaranteeObject(options);

        const ownerId = options.ownerId ?? this.ctx.author.id;

        const { onPublish, onError, onComplete, onCancel } = options;

        const operation = this.ctx.operation,
            signal = operation?.signal ?? null;

        if (signal?.aborted) {
            return null;
        }

        this._finalReply = null;
        this._onCancel = onCancel ?? this._viewCancel;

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
            const buildInitial = () => {
                const initial = this.view.renderInitial();
                return this.updater.replace ? ReplyView.clear(initial) : initial;
            };

            const msgStart = await this.updater.start(() =>
                this.view.publish(this.ctx, buildInitial, {
                    sessionOptions: { ownerId, operation }
                })
            );

            if (msgStart == null || signal?.aborted) {
                return null;
            }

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

                const mappedErr = FunctionUtil.callOr(onError, err, err);
                return await this.finish(this.view.renderError(mappedErr));
            }

            if (signal?.aborted) {
                return null;
            }

            const msg = await this.finish(this.view.renderResult(result));

            if (signal?.aborted) {
                return null;
            }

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
            this._onCancel = null;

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
        let render;

        if (typeof source === "function") {
            render = source;
        } else if (source instanceof ReplyView) {
            render = () => source;
        } else {
            render = () => this.view.renderProgress(source);
        }

        this.updater.update(() => ReplyView.clear(render()));
    }

    finish(data, ctx = this.ctx) {
        this.ctx.operation?.closeCancellation();

        const payload = ReplyView.clear(data);
        this._finalReply ??= this.updater.finish(payload, ctx);

        return this._finalReply;
    }

    async _cancel(clickCtx) {
        await this.finish(this.view.renderCancelled(clickCtx), clickCtx);

        if (typeof this._onCancel === "function") {
            await this._onCancel(clickCtx);
        }

        return true;
    }
}

export default LiveReply;
