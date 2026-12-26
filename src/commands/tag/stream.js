import StreamOperatorRegistry from "../../util/commands/stream/StreamOperatorRegistry.js";
import StreamPipeline from "../../util/commands/stream/StreamPipeline.js";

function formatOperatorHelp() {
    return StreamOperatorRegistry.getAll()
        .map(op => `- ${op.usage}: ${op.description}`)
        .join("\n");
}

class TagStreamCommand {
    static info = {
        name: "stream",
        aliases: ["pipe"],
        parent: "tag",
        subcommand: true,
        args: "<tag1 > tag2 > ... > tagN>",
        description: `Execute a pipeline of tags and stream operators separated by > or |.
Steps can be tag names or stream operators. Use $ in arguments to substitute piped input.

Operators:
${formatOperatorHelp()}`,
        usage: "- <pipeline>: Chain of tag names and stream operators separated by '>' or '|'.",
        parser: {
            requireArgs: true
        },
        arguments: [
            {
                name: "pipeline",
                kind: "rest"
            }
        ]
    };

    async handler(ctx) {
        let out;

        try {
            const pipeline = StreamPipeline.parse(ctx.arg("pipeline"));

            out = await pipeline.execute("", {
                values: {
                    msg: ctx.msg
                },
                options: {
                    commandContext: ctx
                }
            });
        } catch (err) {
            return this.parentCmd.formatError(err);
        }

        return await this.parentCmd.formatReply(out, ctx.msg);
    }
}

export default TagStreamCommand;
