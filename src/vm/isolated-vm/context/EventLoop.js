import ivm from "isolated-vm";

import VMUtil from "../../../util/vm/VMUtil.js";
import getEventLoopCode from "../../../util/vm/getEventLoopCode.js";

import VMError from "../../../errors/VMError.js";
import { VMErrors } from "../VMErrors.js";

class EventLoop {
    static maxTimers = 1000;

    constructor(evalContext) {
        this._evalContext = evalContext;
        this.context = evalContext.context;

        this._nextTimerId = 1;
        this._pendingTimers = new Map();
        this._disposed = false;
    }

    setup() {
        this._setupRegisterTimeout();
        this._setupRegisterInterval();
        this._setupClearTimer();

        this.context.evalSync(getEventLoopCode());
    }

    clearAll(clearGuest = true) {
        for (const handle of this._pendingTimers.values()) {
            clearTimeout(handle);
        }

        this._pendingTimers.clear();

        if (!clearGuest || this._evalContext.aborted) {
            return;
        }

        try {
            this.context.evalSync("__timers_clearCallbacks()");
        } catch {}
    }

    dispose(clearGuest = true) {
        this._disposed = true;
        this.clearAll(clearGuest);

        delete this._registerTimeoutCallback;
        delete this._registerIntervalCallback;
        delete this._clearTimerCallback;

        delete this.context;
        delete this._evalContext;
    }

    _checkTimerRegistration() {
        if (this._disposed) {
            return false;
        }

        if (this._pendingTimers.size >= EventLoop.maxTimers) {
            throw new VMError("Maximum number of active timers exceeded");
        }

        return true;
    }

    _getRemainingTimeout() {
        const remaining = this._evalContext.timeRemaining;

        if (!Number.isFinite(remaining)) {
            return undefined;
        }

        if (remaining <= 0) {
            this._evalContext.abort(new VMError(VMErrors.timeout.out));
            return null;
        }

        return Math.max(1, Math.ceil(remaining));
    }

    async _runTimer(id, code, isInterval) {
        if (this._disposed || this._evalContext.aborted || !this._pendingTimers.has(id)) {
            return;
        }

        if (!isInterval) {
            this._pendingTimers.delete(id);
        }

        const timeout = this._getRemainingTimeout();

        if (timeout === null) {
            return;
        }

        try {
            await this.context.eval(code, { timeout });
        } catch (err) {
            if (this._disposed) {
                return;
            }

            if (err?.message === VMErrors.timeout.in) {
                this._evalContext.abort(new VMError(VMErrors.timeout.out));
            } else if (isInterval) {
                this._clearTimer(id);
            }
        }
    }

    _clearTimer(id) {
        const handle = this._pendingTimers.get(id);

        if (handle) {
            clearTimeout(handle);
            this._pendingTimers.delete(id);
        }
    }

    _setupRegisterTimeout() {
        this._registerTimeoutCallback = new ivm.Callback(delay => {
            if (!this._checkTimerRegistration()) {
                return 0;
            }

            const id = this._nextTimerId++;
            delay = VMUtil.normalizeDelay(delay);

            const code = `try { __timers_execute(${id}); } finally { __timers_removeCallback(${id}); }`,
                handle = setTimeout(() => {
                    this._runTimer(id, code, false);
                }, delay);

            this._pendingTimers.set(id, handle);
            return id;
        });

        this.context.global.setSync("__timers_registerTimeout", this._registerTimeoutCallback);
    }

    _setupRegisterInterval() {
        this._registerIntervalCallback = new ivm.Callback(delay => {
            if (!this._checkTimerRegistration()) {
                return 0;
            }

            const id = this._nextTimerId++;
            delay = VMUtil.normalizeDelay(delay);

            const handle = setInterval(() => {
                this._runTimer(id, `__timers_execute(${id})`, true);
            }, delay);

            this._pendingTimers.set(id, handle);
            return id;
        });

        this.context.global.setSync("__timers_registerInterval", this._registerIntervalCallback);
    }

    _setupClearTimer() {
        this._clearTimerCallback = new ivm.Callback(id => {
            this._clearTimer(id);
        });

        this.context.global.setSync("__timers_clear", this._clearTimerCallback);
    }
}

export default EventLoop;
