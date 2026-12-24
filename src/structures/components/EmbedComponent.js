import ReplyComponent from "./ReplyComponent.js";

class EmbedComponent extends ReplyComponent {
    constructor(embed) {
        super();

        this.embed = embed;
    }

    render() {
        return { embeds: [this.embed] };
    }
}

export default EmbedComponent;
