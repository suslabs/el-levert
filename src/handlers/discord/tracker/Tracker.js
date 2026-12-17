import Util from "../../../util/Util.js";
import TypeTester from "../../../util/TypeTester.js";
import ArrayUtil from "../../../util/ArrayUtil.js";
import ObjectUtil from "../../../util/ObjectUtil.js";
import FunctionUtil from "../../../util/misc/FunctionUtil.js";

import HandlerError from "../../../errors/HandlerError.js";

class Tracker {
    static itemName = "";
    static listNames = {};

    constructor(enabled = true, store = new Map()) {
        if (!this.constructor._ready) {
            throw new HandlerError("Tracker static initializer hasn't been run");
        }

        this.enableTracking = enabled;
        this._store = store;
    }

    get size() {
        return this._store.size;
    }

    entries() {
        return this._store.entries();
    }

    keys() {
        return this._store.keys();
    }

    has(item) {
        return this.enableTracking && this._store.has(this.constructor._getId(item));
    }

    findItem(item) {
        if (!this.enableTracking) {
            return null;
        }

        return this._store.get(this.constructor._getId(item)) ?? null;
    }

    addItem(item) {
        const id = this.constructor._getId(item);
        return this._insertItem(id, item) !== null;
    }

    removeItem(item) {
        if (!this.enableTracking) {
            return null;
        }

        const id = this.constructor._getId(item),
            stored = this._store.get(id);

        if (typeof stored === "undefined") {
            return null;
        }

        return this._store.delete(id) ? stored : null;
    }

    clear() {
        if (!this.enableTracking) {
            return false;
        }

        this._store.clear();
        return true;
    }

    withItem(item, callback, onBusy) {
        FunctionUtil.requireFunction(callback, HandlerError, "Callback function required");

        const id = this.constructor._getId(item);

        if (this.enableTracking && this._store.has(id)) {
            return FunctionUtil.callOr(onBusy, () => {
                const itemName = this.constructor.itemName || "item";
                throw new HandlerError(`${Util.capitalize(itemName)} already exists`, item);
            });
        }

        const entry = this._insertItem(id, item);

        if (entry === null) {
            return;
        }

        const release = () => {
            if (this._store.get(id) === entry) {
                this._store.delete(id);
            }
        };

        return Util.maybeAsyncFinally(callback, release);
    }

    getData(triggerMsg) {
        const triggerId = this.constructor._getId(triggerMsg),
            data = this._getData(triggerId);

        return data ?? this.constructor._emptyData;
    }

    findTriggerId(listItemName, item) {
        if (!this.enableTracking) {
            return null;
        }

        const listName = this.constructor.listNames[listItemName];

        if (typeof listName === "undefined") {
            throw new HandlerError(`Invalid tracked list item: ${listItemName}`, listItemName);
        }

        const itemId = this.constructor._getId(item);

        if (itemId == null) {
            return null;
        }

        for (const [triggerId, data] of this.entries()) {
            if (data[listName].some(trackedItem => this.constructor._getId(trackedItem) === itemId)) {
                return triggerId;
            }
        }

        return null;
    }

    deleteData(triggerMsg) {
        if (!this.enableTracking) {
            return false;
        }

        return this.removeItem(triggerMsg) !== null;
    }

    static _ready = false;

    static _getId(item) {
        return TypeTester.isObject(item) ? (item.id ?? item) : item;
    }

    static _createData(triggerId) {
        return {
            trigger: triggerId,
            ...Object.fromEntries((this._listProps ?? []).map(prop => [prop, []]))
        };
    }

    static _dataEmpty(data) {
        if (data == null) {
            return true;
        }

        return data.trigger === null || (this._listProps ?? []).every(prop => Util.empty(data[prop]));
    }

    static _findFunc(itemName) {
        const cap = Util.capitalize(itemName),
            func = function findItem(id) {
                return this.findItem(id);
            };

        return [
            {
                propName: `find${cap}`,
                desc: { value: func }
            },
            {
                propName: `get${cap}`,
                desc: { value: func }
            }
        ];
    }

    static _hasFunc(itemName) {
        const cap = Util.capitalize(itemName),
            func = function hasItem(id) {
                return this.has(id);
            };

        return {
            propName: `has${cap}`,
            desc: { value: func }
        };
    }

    static _addFunc(itemName) {
        const cap = Util.capitalize(itemName),
            func = function addItem(item) {
                return this.addItem(item);
            };

        return {
            propName: `add${cap}`,
            desc: { value: func }
        };
    }

    static _removeFunc(itemName) {
        const cap = Util.capitalize(itemName),
            func = function removeItem(id) {
                return this.removeItem(id);
            };

        return {
            propName: `remove${cap}`,
            desc: { value: func }
        };
    }

    static _clearFunc(itemName) {
        const cap = Util.capitalize(itemName),
            func = function clearItems() {
                return this.clear();
            };

        return {
            propName: `clear${cap}s`,
            desc: { value: func }
        };
    }

    static _withFunc(itemName) {
        const cap = Util.capitalize(itemName),
            func = function withItem(item, callback, onBusy) {
                return this.withItem(item, callback, onBusy);
            };

        return {
            propName: `with${cap}`,
            desc: { value: func }
        };
    }

    static _addItemFunc(listName, itemName) {
        const funcName = `add${Util.capitalize(itemName)}`,
            func = function addItem(triggerMsg, item) {
                const triggerId = this.constructor._getId(triggerMsg);

                if (!this.enableTracking || triggerId == null) {
                    return false;
                }

                this._addItem(triggerId, listName, item);
                return true;
            };

        return {
            propName: funcName,
            desc: { value: func }
        };
    }

    static _editItemFunc(listName, itemName) {
        const funcName = `edit${Util.capitalize(itemName)}`,
            func = function editItem(triggerMsg, oldItem, newItem) {
                const triggerId = this.constructor._getId(triggerMsg);

                if (!this.enableTracking || triggerId == null) {
                    return null;
                }

                const res = this._editItem(triggerId, listName, oldItem, newItem);

                if (res === null) {
                    return null;
                }

                if (Array.isArray(res)) {
                    let data;
                    [oldItem, data] = res;

                    if (this.constructor._dataEmpty(data)) {
                        this.removeItem(triggerId);
                    }
                } else {
                    oldItem = res;
                }

                return oldItem ?? null;
            };

        return {
            propName: funcName,
            desc: { value: func }
        };
    }

    static _deleteItemFunc(listName, itemName) {
        const funcName = `delete${Util.capitalize(itemName)}`,
            func = function deleteItem(triggerMsg, item) {
                const triggerId = this.constructor._getId(triggerMsg);

                if (!this.enableTracking || triggerId == null) {
                    return null;
                }

                const res = this._deleteItem(triggerId, listName, item);

                if (res === null) {
                    return null;
                }

                let data;
                [item, data] = res;

                if (this.constructor._dataEmpty(data)) {
                    this.removeItem(triggerId);
                }

                return item ?? null;
            };

        return {
            propName: funcName,
            desc: { value: func }
        };
    }

    static _registerFunc(factory, ...args) {
        ObjectUtil.defineProperty(this.prototype, factory, ...args);
    }

    static _registerItemFuncs() {
        if (!Util.nonemptyString(this.itemName)) {
            return;
        }

        this._registerFunc(this._findFunc, this.itemName);
        this._registerFunc(this._hasFunc, this.itemName);
        this._registerFunc(this._addFunc, this.itemName);
        this._registerFunc(this._removeFunc, this.itemName);
        this._registerFunc(this._clearFunc, this.itemName);
        this._registerFunc(this._withFunc, this.itemName);
    }

    static _registerListFuncs() {
        if (!TypeTester.isObject(this.listNames)) {
            return;
        }

        for (const [itemName, listName] of Object.entries(this.listNames)) {
            this._registerFunc(this._addItemFunc, listName, itemName);
            this._registerFunc(this._editItemFunc, listName, itemName);
            this._registerFunc(this._deleteItemFunc, listName, itemName);
        }
    }

    static _init() {
        if (TypeTester.isObject(this.listNames)) {
            this._listProps = Object.values(this.listNames);
            this._emptyData = Object.freeze(this._createData(null));

            this._registerListFuncs();
        }

        this._registerItemFuncs();

        this._ready = true;
    }

    _getData(triggerId) {
        if (this.enableTracking && triggerId != null) {
            return this.findItem(triggerId);
        }

        return null;
    }

    _insertItem(id, item) {
        if (!this.enableTracking || id == null) {
            return null;
        }

        item = TypeTester.isObject(item) ? item : { id };
        this._storeItem(id, item);
        return item;
    }

    _storeItem(id, item) {
        this._store.set(id, item);
    }

    _getOrCreate(triggerId) {
        let data = this._getData(triggerId);

        if (data !== null) {
            return data;
        }

        data = this.constructor._createData(triggerId);
        this._storeItem(triggerId, data);

        return data;
    }

    _addItem(triggerId, listName, item) {
        const data = this._getOrCreate(triggerId),
            list = data[listName];

        if (Array.isArray(item)) {
            const items = item;
            list.push(...items);
        } else {
            list.push(item);
        }
    }

    _editItem(triggerId, listName, oldItem, newItem) {
        const data = this._getData(triggerId);

        if (data === null) {
            return null;
        }

        const list = data[listName];

        if (Array.isArray(newItem)) {
            const newItems = newItem,
                oldItems = list;

            data[listName] = newItems;
            return [oldItems, data];
        } else {
            const idx = ArrayUtil._indexFunc(list, oldItem);

            if (idx < 0 || idx >= list.length) {
                return null;
            }

            oldItem = list[idx];
            list[idx] = newItem;

            return oldItem;
        }
    }

    _deleteItem(triggerId, listName, item) {
        const data = this._getData(triggerId);

        if (data === null) {
            return null;
        }

        const list = data[listName];

        if (item == null) {
            const oldList = list;
            data[listName] = [];

            return [oldList, data];
        } else {
            [, item] = ArrayUtil.removeItem(list, item);
            return [item, data];
        }
    }
}

export default Tracker;
