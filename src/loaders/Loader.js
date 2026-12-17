import Util from "../util/Util.js";
import TypeTester from "../util/TypeTester.js";
import ObjectUtil from "../util/ObjectUtil.js";
import CaseUtil from "../util/misc/CaseUtil.js";
import FunctionUtil from "../util/misc/FunctionUtil.js";

import { LoadStatus } from "./LoadStatus.js";

import LoaderError from "../errors/LoaderError.js";

class Loader {
    constructor(name, logger, options) {
        FunctionUtil.requireFunction(this.load, LoaderError, "Child class must have a load function");

        this.name = name ?? "";
        this.logger = logger;

        options = ObjectUtil.guaranteeObject(options);
        this.options = options;

        this.type = options.type ?? "";
        this.pluralName = options.pluralName ?? "";

        this.throwOnFailure = options.throwOnFailure ?? true;
        this.dataField = options.dataField ?? "data";
        this.parentLoader = options.parent ?? null;

        this.data = null;
        this.loaded = false;
        this.result = {};

        FunctionUtil.wrapMethods(this, ["load", "write", "dispose"]);
    }

    getName(capitalized = false) {
        const type = CaseUtil.toWords(this.type),
            name = [this.name, type].filter(str => !Util.empty(str)).join(" ");

        return capitalized ? Util.capitalize(name) : name;
    }

    getPluralName(capitalized = false) {
        if (Util.empty(this.pluralName)) {
            return Util.empty(this.name) ? "" : `${this.name}s`;
        }

        return capitalized ? Util.capitalize(this.pluralName) : this.pluralName;
    }

    getData(errorIfNotFound = true) {
        const data = this[this.dataField];

        if (typeof data === "undefined") {
            return errorIfNotFound
                ? (() => {
                      throw new LoaderError("Data field not found", this.dataField);
                  })()
                : null;
        }

        return data;
    }

    failure(err, loggerMsg, logLevel = "error") {
        if (typeof err === "string") {
            const msg = err.endsWith(".") ? Util.before(err, -1) : err;
            err = new LoaderError(msg);
        }

        if (this.throwOnFailure) {
            throw err;
        }

        if (typeof loggerMsg === "undefined") {
            this.logger?.log(logLevel, err);
        } else {
            this.logger?.log(logLevel, loggerMsg, err);
        }

        return LoadStatus.failed;
    }

    _logStart(getMessage, fallback) {
        const msg = FunctionUtil.applyOr(getMessage, this, null, fallback);

        if (!Util.empty(msg)) {
            this.logger?.debug(msg);
        }
    }

    _logStatus(status, getMessage, fallback) {
        const ignored = status === LoadStatus.ignore;

        const msg = ignored
            ? FunctionUtil.applyOr(this.getIgnoredMessage, this, null, "")
            : FunctionUtil.applyOr(getMessage, this, null, fallback);

        if (!Util.empty(msg)) {
            this.logger?.log(ignored ? "debug" : "info", msg);
        }
    }

    _loadSync(status) {
        if (status === LoadStatus.failed) {
            return [null, status];
        }

        this._logStatus(status, this.getLoadedMessage, () => `Loaded ${this.getName()} successfully.`);

        this.loaded = true;
        return [this.getData(), status ?? LoadStatus.successful];
    }

    async _loadAsync(promise) {
        const status = await promise;
        return this._loadSync(status);
    }

    _writeSync(status, data) {
        if (status === LoadStatus.failed) {
            return status;
        }

        this._logStatus(status, this.getWrittenMessage, () => `Wrote ${this.getName()} successfully.`);

        this.data = data;
        return status ?? LoadStatus.successful;
    }

    async _writeAsync(promise, data) {
        const status = await promise;
        return this._writeSync(status, data);
    }

    _load(...args) {
        this._logStart(this.getLoadingMessage, () => `Loading ${this.getName()}...`);

        this._resetResult();

        const res = this._childLoad.apply(this, args),
            loadFunc = TypeTester.isPromise(res) ? this._loadAsync : this._loadSync;

        return loadFunc.call(this, res);
    }

    _write(data, ...args) {
        if (typeof this._childWrite !== "function") {
            return LoadStatus.successful;
        }

        this._logStart(this.getWritingMessage, () => `Writing ${this.getName()}...`);

        data ??= this.data;

        if (data === null) {
            return this.failure(`Can't write ${this.getName()}, no data provided.`);
        }

        this._resetResult();

        const res = this._childWrite.apply(this, [data].concat(args)),
            writeFunc = TypeTester.isPromise(res) ? this._writeAsync : this._writeSync;

        return writeFunc.call(this, res);
    }

    _dispose() {
        return FunctionUtil.apply(this._childDispose, this);
    }

    _resetResult() {
        this.result = {};
    }
}

export default Loader;
