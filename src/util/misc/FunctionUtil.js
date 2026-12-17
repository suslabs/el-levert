import Util from "../Util.js";
import ArrayUtil from "../ArrayUtil.js";

const FunctionUtil = Object.freeze({
    guaranteeFunction: (fn, ...args) => {
        const fallback = Util.takeArgument(args, "fallback");
        return typeof fn === "function" ? fn : fallback;
    },

    requireFunction: (fn, errorClass, ...args) => {
        if (typeof fn === "function") {
            return fn;
        } else {
            throw new errorClass(...args);
        }
    },

    bindIfFunction: (value, receiver) => {
        return typeof value === "function" ? value.bind(receiver) : value;
    },

    bindArgs: (fn, boundArgs) => {
        boundArgs = ArrayUtil.guaranteeArray(boundArgs);

        return function (...args) {
            return fn.apply(this, boundArgs.concat(args));
        };
    },

    wrapMethods: (target, names, resolve) => {
        names = ArrayUtil.guaranteeArray(names, null, true);

        const hasResolver = typeof resolve === "function";

        for (const name of names) {
            const child = "_child" + Util.capitalize(name);

            target[child] = hasResolver ? resolve(name) : target[name];
            target[name] = target["_" + name].bind(target);
        }
    },

    _invoke: (fn, receiver, args, fallback) => {
        if (typeof fn !== "function") {
            if (typeof fallback !== "function") {
                return fallback;
            }

            fn = fallback;
        }

        args = ArrayUtil.guaranteeArray(args, null, true);
        return fn.apply(receiver, args);
    },

    call: (fn, ...args) => FunctionUtil._invoke(fn, undefined, args),

    callOr: (fn, ...args) => {
        const fallback = Util.takeArgument(args, "fallback");
        return FunctionUtil._invoke(fn, undefined, args, fallback);
    },

    apply: (fn, receiver, args = null) => FunctionUtil._invoke(fn, receiver, args),

    applyOr: (fn, receiver, args, ...rest) => {
        const fallback = Util.takeArgument(rest, "fallback");
        return FunctionUtil._invoke(fn, receiver, args, fallback);
    },

    _funcArgsRegex: /^[^(]*\(([^)]*)\)/,
    functionArgumentNames: func => {
        if (typeof func !== "function") {
            return [];
        }

        const code = func.toString(),
            match = code.match(FunctionUtil._funcArgsRegex);

        if (!match) {
            return [];
        }

        const args = match[1];
        return args
            .split(",")
            .map(arg => arg.trim())
            .filter(Boolean);
    },

    getArgumentPositions: (func, names) => {
        const argsNames = FunctionUtil.functionArgumentNames(func),
            positions = ArrayUtil.guaranteeArray(names).map(name => argsNames.indexOf(name));

        return positions.filter(pos => pos !== -1);
    }
});

export default FunctionUtil;
