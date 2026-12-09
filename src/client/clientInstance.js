import ClientError from "../errors/ClientError.js";

let client = null;

function setClient(instance) {
    if (client !== null) {
        throw new ClientError("The client can only be constructed once");
    }

    client = instance;
}

function getClient() {
    return client;
}

function getConfig() {
    return client?.config ?? null;
}

function getEmoji(name) {
    return getConfig()?.emoji[name] ?? "";
}

function getLogger() {
    return client?.logger ?? null;
}

export { setClient, getClient, getConfig, getEmoji, getLogger };
