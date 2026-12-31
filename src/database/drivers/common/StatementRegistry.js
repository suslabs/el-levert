import Util from "../../../util/Util.js";

class StatementRegistry {
    constructor() {
        this._statements = new Map();
    }

    get size() {
        return this._statements.size;
    }

    get(key) {
        return this._statements.get(key);
    }

    has(key) {
        return this._statements.has(key);
    }

    add(st) {
        this._statements.set(st, st);
    }

    set(key, st) {
        this._statements.set(key, st);
    }

    delete(key, expected) {
        if (typeof expected !== "undefined" && this._statements.get(key) !== expected) {
            return false;
        }

        return this._statements.delete(key);
    }

    clear() {
        this._statements.clear();
    }

    values() {
        return this._statements.values();
    }

    entries() {
        return this._statements.entries();
    }

    [Symbol.iterator]() {
        return this._statements.values();
    }

    async finalizeAll() {
        const statements = Array.from(this._statements.values());
        this._statements.clear();

        const failures = [];

        for (const st of statements) {
            if (st.finalized) {
                continue;
            }

            try {
                await st.finalize();
            } catch (err) {
                failures.push(err);
            }
        }

        if (Util.empty(failures)) {
            return;
        }

        throw Util.single(failures)
            ? Util.first(failures)
            : new AggregateError(failures, "Statement finalization failed");
    }
}

export default StatementRegistry;
