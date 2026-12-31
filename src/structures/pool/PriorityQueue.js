import Util from "../../util/Util.js";

class PriorityQueue {
    constructor(size = 1) {
        this._size = Math.max(1, Math.trunc(size));

        this._slots = Array.from({ length: this._size }, () => new Set());
        this._itemSlots = new WeakMap();
        this._length = 0;
    }

    get length() {
        return this._length;
    }

    get head() {
        for (const slot of this._slots) {
            if (!Util.empty(slot)) {
                return slot.values().next().value;
            }
        }

        return undefined;
    }

    get tail() {
        for (let i = this._slots.length - 1; i >= 0; i--) {
            const slot = this._slots[i];

            if (!Util.empty(slot)) {
                let last;

                for (const item of slot) {
                    last = item;
                }

                return last;
            }
        }

        return undefined;
    }

    enqueue(item, priority = 0) {
        priority = Math.trunc(priority);

        if (priority < 0 || priority >= this._size) {
            priority = this._size - 1;
        }

        const slot = this._slots[priority];

        if (slot.has(item)) {
            return;
        }

        slot.add(item);
        this._itemSlots.set(item, slot);
        this._length++;
    }

    dequeue() {
        for (const slot of this._slots) {
            if (Util.empty(slot)) {
                continue;
            }

            const item = slot.values().next().value;

            slot.delete(item);
            this._itemSlots.delete(item);
            this._length--;

            return item;
        }

        return undefined;
    }

    remove(item) {
        const slot = this._itemSlots.get(item);

        if (typeof slot === "undefined" || !slot.delete(item)) {
            return false;
        }

        this._itemSlots.delete(item);
        this._length--;

        return true;
    }

    all() {
        const items = [];

        for (const slot of this._slots) {
            items.push(...slot);
        }

        return items;
    }
}

export default PriorityQueue;
