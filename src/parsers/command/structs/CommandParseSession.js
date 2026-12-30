import RegexUtil from "../../../util/misc/RegexUtil.js";

class CommandParseSession {
    constructor(context) {
        this.context = context;
        this.argsText = String(context.argsText ?? "");

        this.syntaxValid = true;
        this.results = new Map();
        this.issues = [];

        this._sources = new Map();
        this._occurrences = new Map();
        this._matches = new Map();
    }

    get valid() {
        if (!this.syntaxValid) {
            return false;
        }

        for (const result of this.results.values()) {
            if (!result.valid) {
                return false;
            }
        }

        return true;
    }

    get hasPending() {
        for (const result of this.results.values()) {
            if (result.pending) {
                return true;
            }
        }

        return false;
    }

    isPending(name) {
        return this.results.get(name)?.pending === true;
    }

    failSyntax(issue) {
        this.syntaxValid = false;

        if (typeof issue !== "undefined") {
            this.issues.push(issue);
        }
    }

    addResult(result) {
        this.results.set(result.name, result);
    }

    abortPending() {
        for (const [name, result] of this.results) {
            if (result.pending) {
                this.results.delete(name);
            }
        }
    }

    getSourceValue(from = "args") {
        if (this._occurrences.has(from)) {
            return this._sources.get(from).text;
        } else if (from === "args") {
            return this._sources.get(from)?.text ?? this.argsText.trim();
        } else if (this.results.has(from)) {
            return this.results.get(from).value;
        }

        return this.context[from];
    }

    getSourceText(from = "args") {
        if (from === "args") {
            return this.argsText;
        } else if (this.results.has(from)) {
            return String(this.results.get(from).value ?? "");
        }

        return String(this.context[from] ?? "");
    }

    openTextSource(from, text, occurrences) {
        const source = { text, offset: 0 };
        this._sources.set(from, source);

        if (typeof occurrences !== "undefined") {
            this._occurrences.set(from, occurrences);
        }

        return source;
    }

    hasTextSource(from) {
        return this._sources.has(from);
    }

    getTextSource(from = "args") {
        const source = this._sources.get(from);

        if (typeof source !== "undefined") {
            return source;
        }

        const text = this.getSourceText(from);
        return this.openTextSource(from, from === "args" ? text.trim() : text);
    }

    getOptionOccurrences(from = "args", reader) {
        return this._occurrences.get(from)?.get(reader);
    }

    getPatternMatch(pattern, from = "args") {
        let cache = this._matches.get(from);

        if (typeof cache === "undefined") {
            cache = new WeakMap();
            this._matches.set(from, cache);
        }

        const text = this.getTextSource(from).text,
            cached = cache.get(pattern);

        if (cached?.text === text) {
            return cached.match;
        }

        const match = RegexUtil.execFromStart(pattern, text);
        cache.set(pattern, { text, match });
        return match;
    }
}

export default CommandParseSession;
