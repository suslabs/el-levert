import fs from "node:fs/promises";
import path from "node:path";

import { getClient, getEmoji, getLogger } from "../../LevertClient.js";

import { fmt, join } from "../../structures/text/format.js";

import FileUtil from "../../util/misc/FileUtil.js";

class TagMassAddCommand {
    static info = {
        name: "massadd",
        parent: "tag",
        subcommand: true,
        ownerOnly: true,
        args: "<tag_prefix> <owner> <input_dir>",
        description:
            "Batch import tags from files within a directory on the local host under a given prefix and owner. Bot owner only.",
        usage: "- <tag_prefix>: Common prefix prepended to created tag names.\n- <owner>: User ID or mention to assign tag ownership to.\n- <input_dir>: Host filesystem directory containing files to import.",
        parser: {
            requireArgs: true
        },
        arguments: [
            {
                name: "tagPrefix",
                kind: "positional",
                index: 0
            },
            {
                name: "rest",
                kind: "positional",
                index: 1
            },
            {
                name: "owner",
                from: "rest",
                kind: "positional",
                index: 0
            },
            {
                name: "inputDir",
                from: "rest",
                kind: "positional",
                index: 1
            }
        ]
    };

    async handler(ctx) {
        let tagPrefix = ctx.arg("tagPrefix"),
            owner = ctx.arg("owner"),
            inputDir = ctx.arg("inputDir");

        {
            let err;
            [tagPrefix, err] = getClient().tagManager.checkNew(tagPrefix, false);

            if (err !== null) {
                return `${getEmoji("warn")} ${err}.`;
            }
        }

        inputDir = FileUtil.resolve(inputDir);

        let files = await fs.readdir(inputDir, { withFileTypes: true });
        files = files.filter(item => item.isFile());
        files.sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true }));

        const out = [];

        for (const [i, file] of files.entries()) {
            try {
                const filePath = path.join(inputDir, file.name),
                    tagName = `${tagPrefix}${i + 1}`,
                    contents = await fs.readFile(filePath, "utf8");

                getClient().tagManager.checkBody(contents);

                await getClient().tagManager.add(
                    tagName,
                    contents,
                    owner,
                    {
                        type: "text"
                    },
                    {
                        checkNew: false
                    },
                    {
                        actor: ctx.msg.author.id
                    }
                );

                out.push(fmt`Added file: ${file.name} as tag: ${tagName}`);
            } catch (err) {
                getLogger().error(`Error occured while adding file ${file.name}`);
                out.push(fmt`Failed adding file: ${file.name} error: ${err.message}`);
            }
        }

        return join(out, "\n").render(true);
    }
}

export default TagMassAddCommand;
