import ReplyComponent from "../../structures/components/ReplyComponent.js";

class PreparedDiscordPart extends ReplyComponent {
    constructor(payload, source) {
        super();

        this._payload = payload;
        this.source = source;
    }

    render() {
        return this._payload;
    }
}

export default PreparedDiscordPart;
