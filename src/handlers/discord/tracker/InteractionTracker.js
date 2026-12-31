import TimedTracker from "./TimedTracker.js";

import Util from "../../../util/Util.js";
import ObjectUtil from "../../../util/ObjectUtil.js";

class InteractionTracker extends TimedTracker {
    static itemName = "session";

    static {
        this._init();
    }

    constructor(sweepInterval = 30 * Util.durationMillis.second, options) {
        options = ObjectUtil.guaranteeObject(options);

        super(sweepInterval, {
            ...options,
            canExpire: options.canExpire ?? (session => !session.operation?.active)
        });
    }
}

export default InteractionTracker;
