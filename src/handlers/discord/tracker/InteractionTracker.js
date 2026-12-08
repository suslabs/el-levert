import TimedTracker from "./TimedTracker.js";

import Util from "../../../util/Util.js";

class InteractionTracker extends TimedTracker {
    static itemName = "session";

    static {
        this._init();
    }

    constructor(sweepInterval = 30 * Util.durationMillis.second) {
        super(sweepInterval, { canExpire: session => !session.operation?.active });
    }
}

export default InteractionTracker;
