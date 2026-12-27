import { randomUUID } from "node:crypto";

import Util from "../../util/Util.js";
import AbortContext from "../../util/misc/AbortContext.js";

import CommandError from "../../errors/CommandError.js";

class CommandOperation {
    constructor(userId) {
        this.id = randomUUID();
        this.userId = userId;

        this._aborter = new AbortController();

        this.active = false;
        this.timeoutDisabled = false;

        this._acceptsCancellation = true;
    }

    get canCancel() {
        return this.active && this._acceptsCancellation;
    }

    get signal() {
        return this._aborter.signal;
    }

    run(cb) {
        if (this.active || !this._acceptsCancellation) {
            throw new CommandError("This operation has already been started");
        }

        this.active = true;

        return Util.maybeAsyncFinally(
            () => AbortContext.run({ signal: this.signal }, () => cb(this)),
            () => this.finish()
        );
    }

    canCancelFor(userId) {
        return this.canCancel && this.userId === userId;
    }

    requestCancellation(userId) {
        if (!this.canCancelFor(userId)) {
            return false;
        }

        return this.abort();
    }

    abort() {
        if (!this.active) {
            return false;
        }

        this.closeCancellation();

        if (!this._aborter.signal.aborted) {
            this._aborter.abort();
        }

        return true;
    }

    disableTimeout() {
        this.timeoutDisabled = true;
    }

    closeCancellation() {
        this._acceptsCancellation = false;
    }

    finish() {
        this.active = this._acceptsCancellation = false;
    }
}

export default CommandOperation;
