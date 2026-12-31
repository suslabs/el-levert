import fs from "node:fs/promises";
import path from "node:path";

import { vi } from "vitest";

import ReplyResult from "../../src/structures/command/ReplyResult.js";

import Util from "../../src/util/Util.js";

import { createDiscordMessage, createDiscordInteraction, createDiscordUser } from "./discordStubs.js";
import { cleanupRuntime, createRuntime } from "./runtimeHarness.js";

async function createCommandRuntime(options = {}) {
    const runtime = await createRuntime({
        loadManagers: true,
        loadVMs: options.loadVMs ?? false,
        loadHandlers: options.loadHandlers ?? false,
        config: options.config,
        reactions: options.reactions,
        modpacks: options.modpacks,
        auth: options.auth,
        discordOverrides: options.discordOverrides,
        clientOverrides: options.clientOverrides
    });

    const users = runtime.client.client.users.cache;
    for (const username of ["alice", "alex", "bob", "boss", "carol", "newowner", "nobody", "owner", "peer"]) {
        const id = `${username}-id`;
        users.set(id, createDiscordUser({ id, username, globalName: id }));
    }

    users.set("admin-user", createDiscordUser({ id: "admin-user", username: "admin" }));
    users.set("user-1", createDiscordUser({ id: "user-1", username: "name-user-1" }));

    if (!options.discordOverrides?.fetchUser && !options.clientOverrides?.fetchUser) {
        runtime.client.fetchUser = async id => users.get(id) ?? null;
    }

    return runtime;
}

function getCommand(runtime, name) {
    const command = runtime.client.commandManager.searchCommands(name);

    if (command == null) {
        throw new Error(`Command "${name}" was not loaded`);
    }

    return command;
}

function getCliCommand(runtime, name) {
    const command = runtime.client.cliCommandManager.searchCommands(name);

    if (command == null) {
        throw new Error(`CLI command "${name}" was not loaded`);
    }

    return command;
}

function createCommandMessage(content, overrides = {}) {
    return createDiscordMessage(content, overrides);
}

function createInteractionCommandContext(runtime, name, overrides) {
    const command = getCommand(runtime, name),
        msg = createCommandMessage(command.prefix + name, overrides);

    const handler = runtime.client.commandHandler,
        reply = vi.spyOn(msg, "reply");

    async function send(text) {
        reply.mockClear();
        const result = await executeCommand(command, text, { msg, handler });

        if (Util.empty(reply.mock.results)) {
            const response = ReplyResult.from(result);
            return runtime.client.replyDelivery.renderer.render(response.data, response.options);
        }

        return await Util.last(reply.mock.results).value;
    }

    function click(message, id, options = {}) {
        const interaction = createDiscordInteraction(id, { user: msg.author, message, ...options });

        return Object.assign(interaction, {
            client: runtime.client.client,
            id: "100000000000000031",
            channelId: msg.channel.id,
            channel: msg.channel,
            guildId: msg.guildId,
            guild: msg.guild,
            member: msg.member
        });
    }

    return { msg, command, user: msg.author.id, send, click, reply };
}

function getButton(message, action) {
    const buttons = message.components.flatMap(row => row.components);
    return buttons.find(button => button.data.custom_id.includes(`:${action}:`)).data.custom_id;
}

function createDiscordCommandContext(command, argsText = "", options = {}) {
    const msg = options.msg ?? createCommandMessage("");

    return command.createContext({
        commandName: command.name,
        raw: msg.content,
        argsText,
        message: msg,
        replyMsg: options.replyMsg ?? msg.replyMsg ?? null,
        author: options.author ?? msg.author,
        channel: options.channel ?? msg.channel,
        perm: options.perm,
        handler: options.handler,
        isEdit: options.isEdit ?? false,
        parseResult: options.parseResult ?? {
            raw: msg.content,
            content: argsText,
            name: command.name,
            argsText
        }
    });
}

function createCliCommandContext(command, argsText = "", options = {}) {
    return command.createContext({
        commandName: command.name,
        raw: argsText,
        argsText,
        line: options.line ?? argsText,
        handler: options.handler,
        parseResult: options.parseResult ?? {
            raw: argsText,
            content: argsText,
            name: command.name,
            argsText
        }
    });
}

async function executeCommand(command, argsText = "", options = {}) {
    return await command.execute(createDiscordCommandContext(command, argsText, options), options.executeOptions);
}

async function renderCommandReply(runtime, command, argsText, options) {
    const result = await executeCommand(command, argsText, options),
        reply = ReplyResult.from(result);

    return runtime.client.replyDelivery.renderer.render(reply.data, reply.options);
}

async function renderCommandContent(runtime, command, argsText, options) {
    const payload = await renderCommandReply(runtime, command, argsText, options);
    return payload.content;
}

async function executeCliCommand(command, argsText = "", options = {}) {
    return await command.execute(createCliCommandContext(command, argsText, options), options.executeOptions);
}

async function addAdmin(runtime, userId = "admin-user", groupName = "admins", level = 8) {
    const permManager = runtime.client.permManager;
    const group = await permManager.addGroup(groupName, level, true);

    await permManager.add(group, userId, true);
    return group;
}

function addTag(runtime, name, body, owner = "user-1", meta = { type: "text" }, options = undefined) {
    return runtime.client.tagManager.add(name, body, owner, meta, false, options);
}

async function createInputDirectory(runtime, dirName, files) {
    const fullDir = path.join(runtime.tempDir, dirName);
    await fs.mkdir(fullDir, { recursive: true });

    for (const [name, body] of Object.entries(files)) {
        const fullPath = path.join(fullDir, name);
        await fs.writeFile(fullPath, body);
    }

    return fullDir;
}

export {
    addAdmin,
    addTag,
    cleanupRuntime,
    createCommandMessage,
    createCliCommandContext,
    createCommandRuntime,
    createDiscordCommandContext,
    createInteractionCommandContext,
    executeCliCommand,
    executeCommand,
    createInputDirectory,
    getCliCommand,
    getCommand,
    getButton,
    renderCommandContent,
    renderCommandReply
};
