import ObjectUtil from "../../util/ObjectUtil.js";

class AIRequest {
    static fromContext(ctx, replyMsg) {
        const interaction = ctx.interaction;

        if (interaction !== null) {
            return new AIRequest({
                author: interaction.user,
                member: interaction.member,
                channel: interaction.channel,
                guild: interaction.guild,
                guildId: interaction.guildId,
                replyMsg
            });
        }

        return new AIRequest({
            author: ctx.author,
            member: ctx.msg.member,
            channel: ctx.channel,
            guild: ctx.guild,
            guildId: ctx.guildId,
            msg: ctx.msg,
            replyMsg
        });
    }

    constructor(data) {
        data = ObjectUtil.guaranteeObject(data);

        this.author = data.author;
        this.member = data.member ?? null;

        this.channel = data.channel;
        this.guild = data.guild ?? null;
        this.guildId = data.guildId ?? this.guild?.id ?? null;

        this.msg = data.msg ?? null;
        this.replyMsg = data.replyMsg ?? null;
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
