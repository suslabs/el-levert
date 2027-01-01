const abortErrorNames = new Set(["CanceledError", "AbortError"]);

const transientNetworkCodes = new Set([
    "ECONNRESET",
    "ETIMEDOUT",
    "EPIPE",
    "ECONNABORTED",
    "ENOTFOUND",
    "EAI_AGAIN",
    "ECONNREFUSED",
    "ERR_STREAM_PREMATURE_CLOSE",
    "UND_ERR_CONNECT_TIMEOUT"
]);

function isAbortError(err) {
    if (err == null) {
        return false;
    }

    return abortErrorNames.has(err.name);
}

function isTransientNetworkError(err) {
    if (err == null) {
        return false;
    }

    if (transientNetworkCodes.has(err.code)) {
        return true;
    }

    return err.name === "AxiosError" && typeof err.response === "undefined";
}

export { abortErrorNames, transientNetworkCodes, isAbortError, isTransientNetworkError };
