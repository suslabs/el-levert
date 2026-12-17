import ObjectUtil from "../util/ObjectUtil.js";
import ArrayUtil from "../util/ArrayUtil.js";
import TypeTester from "../util/TypeTester.js";
import FunctionUtil from "../util/misc/FunctionUtil.js";

function makeFilter(props) {
    return props == null
        ? key => !key.startsWith("_") && key !== "getData" && key !== "clone"
        : key => props.includes(key);
}

class BaseStructure {
    static defaultValues = {};

    static dataProps = null;
    static nullableDataProps = [];

    static from(data, nullable = false, ...args) {
        if (nullable && data === null) {
            return null;
        }

        return data instanceof this ? data : new this(data, ...args);
    }

    constructor(data) {
        data = ObjectUtil.guaranteeObject(data);
        ObjectUtil.setValuesWithDefaults(this, data, this.constructor.defaultValues, this.constructor._dataFilter);

        delete this.getData;
        delete this.clone;
        delete this.shallowProps;

        delete this._childGetData;
        delete this._childClone;
        delete this._childShallowProps;

        const proto = Object.getPrototypeOf(this);

        FunctionUtil.wrapMethods(this, ["getData", "clone", "shallowProps"], name => proto[name]);
    }

    static _dataFilter = true;

    _getData(prefix = "", nullable = true, props = undefined) {
        if (typeof props === "undefined") {
            props = this.constructor.dataProps;
        }

        const filter = makeFilter(props);

        let data = ObjectUtil.filterObject(this, filter);

        data = FunctionUtil.apply(this._childGetData, this, [data, prefix, nullable, props]) ?? data;

        if (nullable) {
            const nullables = (this.constructor.nullableDataProps ?? []).filter(
                prop => props == null || props.includes(prop)
            );

            for (const prop of nullables) {
                const defaultValue = this.constructor.defaultValues[prop];

                if (data[prop] == null || data[prop] === defaultValue) {
                    data[prop] = null;
                }
            }
        }

        return Object.fromEntries(Object.entries(data).map(([key, val]) => [prefix + key, val]));
    }

    _shallowProps(options) {
        const shallow = FunctionUtil.applyOr(this._childShallowProps, this, [options], () => options.shallow);

        return ArrayUtil.guaranteeSet(shallow);
    }

    _clone(overrides = {}, options = {}) {
        overrides = ObjectUtil.guaranteeObject(overrides);
        options = ObjectUtil.guaranteeObject(options);

        const data = this.getData("", false),
            shallow = this.shallowProps(options);

        for (const [key, val] of Object.entries(data)) {
            if (shallow.has(key) || !TypeTester.isObject(val)) {
                continue;
            }

            try {
                data[key] = structuredClone(val);
            } catch (err) {}
        }

        const instance = new this.constructor({ ...data, ...overrides }, overrides);

        return FunctionUtil.apply(this._childClone, this, [instance, overrides, options]) ?? instance;
    }
}

export default BaseStructure;
