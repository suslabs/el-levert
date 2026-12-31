import crypto from "node:crypto";

import sqlite from "sqlite3";

import Util from "../Util.js";
import ObjectUtil from "../ObjectUtil.js";

import DatabaseError from "../../errors/DatabaseError.js";

const eventValuesCache = new WeakMap(),
    registeredListeners = new WeakMap();

const DatabaseUtil = Object.freeze({
    rowEntity: (row, _class, keyProp = null) => {
        if (Array.isArray(row)) {
            return row.map(r => DatabaseUtil.rowEntity(r, _class, keyProp));
        } else if (row == null || Object.values(row).every(val => val == null)) {
            return null;
        } else if (keyProp !== null && row[keyProp] === null) {
            return null;
        } else {
            return new _class(row);
        }
    },

    resolvePagination: (pagination = {}, defaultLimit = 10) => {
        pagination = ObjectUtil.guaranteeObject(pagination, "limit");

        if (pagination.all) {
            return {
                limit: -1,
                offset: 0
            };
        }

        const limit = pagination.limit ?? defaultLimit,
            page = pagination.page != null ? Math.max(1, pagination.page) : 1;

        const defaultOffset = limit < 0 ? 0 : (page - 1) * limit,
            offset = Math.max(0, pagination.offset ?? defaultOffset);

        return { limit, offset };
    },

    getEventValues: events => {
        let values = eventValuesCache.get(events);

        if (typeof values === "undefined") {
            values = Object.freeze(Object.values(events));
            eventValuesCache.set(events, values);
        }

        return values;
    },

    escapeLike: (str, escapeChar = "\\") => {
        return String(str)
            .replaceAll(escapeChar, escapeChar + escapeChar)
            .replaceAll("%", escapeChar + "%")
            .replaceAll("_", escapeChar + "_");
    },

    _storeListener: (source, target, event, targetEvent, listener) => {
        const key = `${event}\0${targetEvent}`;

        let targets = registeredListeners.get(source);

        if (typeof targets === "undefined") {
            targets = new WeakMap();
            registeredListeners.set(source, targets);
        }

        let events = targets.get(target);

        if (typeof events === "undefined") {
            events = new Map();
            targets.set(target, events);
        }

        let listeners = events.get(key);

        if (typeof listeners === "undefined") {
            listeners = [];
            events.set(key, listeners);
        }

        listeners.push(listener);
    },

    _takeListeners: (source, target, event, targetEvent) => {
        const key = `${event}\0${targetEvent}`;

        const events = registeredListeners.get(source)?.get(target),
            listeners = events?.get(key);

        if (typeof listeners === "undefined") {
            return [];
        }

        events.delete(key);
        return listeners;
    },

    registerEvent: (source, target, event, targetEvent = event) => {
        const listener = (...args) => target.emit(targetEvent, ...args);

        DatabaseUtil._storeListener(source, target, event, targetEvent, listener);
        source.on(event, listener);
    },

    removeEvent: (source, target, event, targetEvent = event) => {
        for (const listener of DatabaseUtil._takeListeners(source, target, event, targetEvent)) {
            source.removeListener(event, listener);
        }
    },

    registerEvents: (source, target, events) => {
        for (const event of DatabaseUtil.getEventValues(events)) {
            if (event !== "promiseError") {
                DatabaseUtil.registerEvent(source, target, event);
            }
        }
    },

    removeEvents: (source, target, events) => {
        for (const event of DatabaseUtil.getEventValues(events)) {
            DatabaseUtil.removeEvent(source, target, event);
        }
    },

    registerPrefixedEvents: (source, target, prefix, events) => {
        for (const event of DatabaseUtil.getEventValues(events)) {
            DatabaseUtil.registerEvent(source, target, event, `${prefix}_${event}`);
        }
    },

    removePrefixedEvents: (source, target, prefix, events) => {
        for (const event of DatabaseUtil.getEventValues(events)) {
            DatabaseUtil.removeEvent(source, target, event, `${prefix}_${event}`);
        }
    },

    wrapError(err) {
        return err?.name === "DatabaseError" ? err : new DatabaseError(err);
    },

    checkSync(target, eventName, throwErrors, res) {
        if (typeof res === "boolean") {
            return res;
        }

        target.emit(eventName, res);

        if (throwErrors) {
            throw res;
        }

        return false;
    },

    checkAsync(target, eventName, throwErrors, resolve, reject, res, resolveValue) {
        if (typeof res === "boolean") {
            return res;
        }

        target.emit(eventName, res);

        if (throwErrors) {
            reject(res);
        } else {
            resolve(resolveValue);
        }

        return false;
    },

    // eslint-disable-next-line require-await
    async checkPromise(target, eventName, throwErrors, res, resolveValue) {
        if (typeof res === "boolean") {
            return res;
        }

        target.emit(eventName, res);

        if (throwErrors) {
            throw res;
        }

        return resolveValue;
    },

    throwSync(target, eventName, throwErrors, err) {
        if (!err) {
            return false;
        }

        err = DatabaseUtil.wrapError(err);
        target.emit(eventName, err);

        if (throwErrors) {
            throw err;
        }

        return false;
    },

    throwAsync(target, eventName, throwErrors, resolve, reject, err, resolveValue) {
        if (!err) {
            return false;
        }

        err = DatabaseUtil.wrapError(err);
        target.emit(eventName, err);

        if (throwErrors) {
            reject(err);
        } else {
            resolve(resolveValue);
        }

        return true;
    },

    // eslint-disable-next-line require-await
    async throwPromise(target, eventName, throwErrors, err, resolveValue) {
        if (!err) {
            return false;
        }

        err = DatabaseUtil.wrapError(err);
        target.emit(eventName, err);

        if (throwErrors) {
            throw err;
        }

        return resolveValue;
    },

    settleSyncError(target, resolve, reject, err, resolveValue) {
        try {
            target._throwErrorSync(err);
            resolve(resolveValue);
        } catch (thrown) {
            reject(thrown);
        }
    },

    sanitize(value, type = "string") {
        try {
            return sqlite.sanitize(value, type);
        } catch (err) {
            throw DatabaseUtil.wrapError(err);
        }
    },

    quoteIdentifier(name, label = "Identifier") {
        if (!Util.nonemptyString(name)) {
            throw new DatabaseError(`${label} must be a non-empty string`);
        }

        return DatabaseUtil.sanitize(name, "identifier");
    },

    getEventId() {
        return Util.bytesToHex(crypto.randomBytes(4));
    },

    async exists(value, query, multiQuery, paramName, fieldName = paramName) {
        if (Array.isArray(value)) {
            if (Util.empty(value)) {
                return [];
            }

            const rows = await multiQuery.all({
                [`$${paramName}s`]: JSON.stringify(value)
            });

            const existing = new Set(rows.map(row => row[fieldName]));
            return value.map(item => existing.has(item));
        }

        const row = await query.get({
            [`$${paramName}`]: value
        });

        return typeof row._data !== "undefined";
    }
});

export default DatabaseUtil;
