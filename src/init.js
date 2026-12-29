import createLogger from "./logger/createLogger.js";
import getDefaultLoggerConfig from "./logger/DefaultLoggerConfig.js";

import { loadBotConfig } from "./config/loadConfig.js";
import { LevertClient } from "./LevertClient.js";

const loggerName = "init",
    logLevel = "info";

const shutdownHandlers = {};

async function shutdownClient(client) {
    if (client.started) {
        await client.stop();
    }
}

function getShutdownExitCode(signal) {
    switch (signal) {
        case "SIGINT":
            return 130;
        case "SIGTERM":
            return 143;
        default:
            return 0;
    }
}

async function shutdownWithCleanup(client, signal = null) {
    removeShutdownHandlers();

    try {
        await shutdownClient(client);
    } catch (err) {
        client.logger?.error("Error occurred while shutting down:", err);
        process.exit(1);
    }

    process.exit(getShutdownExitCode(signal));
}

async function handleShutdownMessage(client, msg) {
    if (msg !== "shutdown") {
        return;
    }

    await shutdownWithCleanup(client);
}

function setupShutdownHandlers(client) {
    removeShutdownHandlers();

    shutdownHandlers.sigint = shutdownWithCleanup.bind(undefined, client, "SIGINT");
    shutdownHandlers.sigterm = shutdownWithCleanup.bind(undefined, client, "SIGTERM");
    shutdownHandlers.message = handleShutdownMessage.bind(undefined, client);

    process.on("SIGINT", shutdownHandlers.sigint);
    process.on("SIGTERM", shutdownHandlers.sigterm);
    process.on("message", shutdownHandlers.message);
}

function removeShutdownHandlers() {
    if (typeof shutdownHandlers.sigint !== "function") {
        return;
    }

    process.removeListener("SIGINT", shutdownHandlers.sigint);
    process.removeListener("SIGTERM", shutdownHandlers.sigterm);
    process.removeListener("message", shutdownHandlers.message);

    delete shutdownHandlers.sigint;
    delete shutdownHandlers.sigterm;
    delete shutdownHandlers.message;
}

function setupLogger() {
    const config = getDefaultLoggerConfig(loggerName, null, true, logLevel);
    return createLogger(config);
}

async function init() {
    const logger = setupLogger();

    const loaded = await loadBotConfig(logger);

    if (loaded === null) {
        logger.end();
        process.exit(1);
    }

    const { configs, auth } = loaded,
        client = new LevertClient(auth, configs);

    setupShutdownHandlers(client);

    logger.info("Initialized client.");
    logger.end();

    await client.start();
}

export default init;
