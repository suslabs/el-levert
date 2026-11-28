import ObjectUtil from "../../util/ObjectUtil.js";

class AIRequest {
    static fromCommand(ctx, conversation = null) {
        return new AIRequest({
            author: ctx.author,
            member: ctx.msg.member,
            channel: ctx.channel,
            guild: ctx.guild,
            msg: ctx.msg,
            rootMsg: ctx.msg,
            replyMsg: ctx.previousContext === null ? ctx.replyMsg : (conversation?.rootRequest.replyMsg ?? null)
        });
    }

    static fromInteraction(interaction, commandContext = null, conversation = null) {
        return new AIRequest({
            author: interaction.user,
            member: interaction.member,
            channel: interaction.channel,
            guild: interaction.guild,
            rootMsg: conversation?.rootRequest.msg ?? commandContext?.msg ?? null,
            replyMsg: conversation?.rootRequest.replyMsg ?? null
        });
    }

    constructor(data) {
        data = ObjectUtil.guaranteeObject(data);

        this.author = data.author;
        this.member = data.member ?? null;

        this.channel = data.channel;
        this.guild = data.guild ?? null;

        this.msg = data.msg ?? null;
        this.rootMsg = data.rootMsg ?? this.msg;
        this.replyMsg = data.replyMsg ?? null;
    }

    get guildId() {
        return this.guild?.id ?? null;
    }

    get hasMessage() {
        return this.msg !== null;
    }

    get scriptValues() {
        return {
            msg: this.msg,
            replyMsg: this.replyMsg
        };
    }
}

export default AIRequest;
