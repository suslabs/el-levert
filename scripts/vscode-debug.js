import { readFileSync } from "node:fs";

import yargs from "yargs";
import { hideBin } from "yargs/helpers";

import GatewayClient from "./GatewayClient.js";

import Util from "../src/util/Util.js";
import TypeTester from "../src/util/TypeTester.js";
import ObjectUtil from "../src/util/ObjectUtil.js";
import FileUtil from "../src/util/misc/FileUtil.js";

const defaultConfig = {
    server: {
        host: "127.0.0.1",
        websocketPort: 8081
    }
};

let config = defaultConfig;

try {
    config = ObjectUtil.parseJson(readFileSync("./config/config.json", "utf-8"), defaultConfig);
} catch (err) {}

const host = config.server?.host ?? "127.0.0.1",
    port = config.server?.websocketPort ?? 8081,
    url = `ws://${host}:${port}`;

const argv = yargs(hideBin(process.argv))
    .usage("Usage: node ./scripts/vscode-debug.js <file> [payload]")
    .demandCommand(1, "Error: No file path specified.")
    .alias("help", "h")
    .help("help")
    .version(false)
    .parseSync();

const [filePathArg, payloadArg] = argv._.map(String),
    filePath = FileUtil.resolve(filePathArg);

let fileContent;

try {
    fileContent = readFileSync(filePath, "utf-8");
} catch (err) {
    console.error(`Error reading file "${filePath}":`, err.message);
    process.exit(1);
}

const sourceUrl = FileUtil.toFileUrl(filePath);

let extraData = {};

if (Util.nonemptyString(payloadArg)) {
    extraData = ObjectUtil.parseJson(payloadArg, err =>
        console.error(`Error parsing debug payload "${payloadArg}":`, err.message)
    );

    if (typeof extraData === "undefined") {
        process.exit(1);
    }
}

async function main() {
    const client = new GatewayClient(url, { clientId: `vscode_debug_${Math.floor(Math.random() * 10000)}` });

    client.on("inspector_ready", data => {
        console.log(`Inspector ready. Target URL: ${data}`);
    });

    try {
        await client.connect();

        const res = await client.sendRequest("vm_eval", {
            ...extraData,
            code: fileContent,
            debug: true,
            sourceUrl
        });

        console.log("\n--- Script Output ---");
        console.log(TypeTester.isObject(res.data.output) ? JSON.stringify(res.data.output, null, 2) : res.data.output);
        console.log("---------------------\n");

        client.close();
        process.exit(0);
    } catch (err) {
        console.error("\n--- Execution Error ---");
        console.error(err.message);
        console.error("-----------------------\n");

        client.close();
        process.exit(1);
    }
}

main();
