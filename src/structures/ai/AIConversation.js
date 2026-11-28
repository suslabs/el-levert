import ObjectUtil from "../../util/ObjectUtil.js";

class AIConversation {
    constructor(options) {
        options = ObjectUtil.guaranteeObject(options);

        this.rootRequest = {
            msg: options.rootRequest?.msg ?? options.msg ?? null,
            replyMsg: options.rootRequest?.replyMsg ?? options.replyMsg ?? null
        };

        this.turns = Array.isArray(options.turns) ? [...options.turns] : [];
    }

    get expert() {
        return this.turns.some(turn => turn.expert === true);
    }

    addTurn(question, result) {
        return new AIConversation({
            rootRequest: this.rootRequest,
            turns: [
                ...this.turns,
                { role: "user", text: question },
                { role: "model", text: result.answer, expert: result.expert }
            ]
        });
    }
}

export default AIConversation;
