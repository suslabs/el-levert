import ReplyComponent from "./ReplyComponent.js";

class ContentComponent extends ReplyComponent {
    constructor(content) {
        super();

        this.content = content;
    }

    render() {
        return { content: this.content };
    }
}

export default ContentComponent;
