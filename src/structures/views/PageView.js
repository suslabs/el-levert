import InteractiveView from "./InteractiveView.js";
import Paginator from "../components/Paginator.js";

import ObjectUtil from "../../util/ObjectUtil.js";

class PageView extends InteractiveView {
    static customIdPrefix = Paginator.customIdPrefix;

    constructor(spec) {
        spec = ObjectUtil.guaranteeObject(spec);

        super(spec);

        this.paginator = new Paginator(spec);
    }

    async send(ctx, options) {
        return await this.paginator.send(this, ctx, options);
    }

    async handleInteraction(ctx) {
        return await this.paginator.handleInteraction(this, ctx);
    }

    _cloneView(options) {
        return new PageView(this.paginator.forkSpec(options.page));
    }
}

export default PageView;
