import { AsyncLocalStorage } from "node:async_hooks";

import ObjectUtil from "../ObjectUtil.js";

class CallContext {
    static run(context, cb) {
        context = ObjectUtil.guaranteeObject(context);
        return this._getStore().run(context, cb);
    }

    static get() {
        return this._getStore().getStore() ?? null;
    }

    static _getStore() {
        if (!Object.hasOwn(this, "_store")) {
            this._store = new AsyncLocalStorage();
        }

        return this._store;
    }
}

export default CallContext;
