import DiscordUtil from "../../util/DiscordUtil.js";
import ObjectUtil from "../../util/ObjectUtil.js";

class AIConversation {
    static userTurn(text, msg) {
        const attachments =
            msg === null
                ? []
                : DiscordUtil.getAttachments(msg).map(({ name, contentType, url }) => ({ name, contentType, url }));

        return { role: "user", text, attachments };
    }

    constructor(options) {
        options = ObjectUtil.guaranteeObject(options);

        this.replyMsg = options.replyMsg ?? null;
        this.turns = Array.isArray(options.turns) ? [...options.turns] : [];
    }

    get expert() {
        return this.turns.some(turn => turn.expert === true);
    }

    addTurn(question, result, msg) {
        return new AIConversation({
            replyMsg: this.replyMsg,
            turns: [
                ...this.turns,
                AIConversation.userTurn(question, msg),
                { role: "model", text: result.answer, expert: result.expert }
            ]
        });
    }
}

export default AIConversation;
