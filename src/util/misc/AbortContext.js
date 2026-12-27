import CallContext from "./CallContext.js";

import ObjectUtil from "../ObjectUtil.js";

class AbortContext extends CallContext {
    static getSignal(signal = null) {
        return signal ?? this.get()?.signal ?? null;
    }

    static getTimeout(timeout) {
        return timeout ?? this.get()?.timeout;
    }

    static resolve(options) {
        options = ObjectUtil.guaranteeObject(options);
        const current = this.get();

        return {
            timeout: options.timeout ?? current?.timeout,
            signal: options.signal ?? current?.signal ?? null
        };
    }
}

export default AbortContext;
