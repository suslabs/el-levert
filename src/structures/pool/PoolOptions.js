import Util from "../../util/Util.js";
import ObjectUtil from "../../util/ObjectUtil.js";

class PoolOptions {
    static defaultValues = {
        max: 1,
        min: 0,
        maxWaitingClients: null,

        fifo: true,
        priorityRange: 1,

        testOnBorrow: false,
        testOnReturn: false,
        autostart: true,

        acquireTimeoutMillis: null,
        destroyTimeoutMillis: null,

        evictionRunIntervalMillis: 0,
        numTestsPerEvictionRun: 3,
        softIdleTimeoutMillis: -1,
        idleTimeoutMillis: 30 * Util.durationMillis.second,

        evictor: null
    };

    constructor(options) {
        options = ObjectUtil.guaranteeObject(options);

        ObjectUtil.setValuesWithDefaults(
            this,
            options,
            PoolOptions.defaultValues,
            key => key in PoolOptions.defaultValues
        );

        this.max = Math.max(1, Math.trunc(this.max));
        this.min = Util.clamp(Math.trunc(this.min), 0, this.max);

        this.priorityRange = Math.max(1, Math.trunc(this.priorityRange));
        this.evictionRunIntervalMillis = Math.max(0, Math.trunc(this.evictionRunIntervalMillis));
        this.numTestsPerEvictionRun = Math.max(1, Math.trunc(this.numTestsPerEvictionRun));

        if (this.maxWaitingClients !== null) {
            this.maxWaitingClients = Math.max(0, Math.trunc(this.maxWaitingClients));
        }

        if (this.acquireTimeoutMillis !== null) {
            this.acquireTimeoutMillis = this.acquireTimeoutMillis > 0 ? Math.trunc(this.acquireTimeoutMillis) : null;
        }

        if (this.destroyTimeoutMillis !== null) {
            this.destroyTimeoutMillis = this.destroyTimeoutMillis > 0 ? Math.trunc(this.destroyTimeoutMillis) : null;
        }
    }
}

export default PoolOptions;
