import Util from "../../util/Util.js";

class AIReplyHistory {
    static maxNodes = 20;
    static maxFileBytes = 8 * Util.dataBytes.megabyte;

    constructor() {
        this.nodes = new Map();
        this.rootId = null;
        this.activeId = null;

        this._nextId = 1;
    }

    get active() {
        return this.activeId === null ? null : (this.nodes.get(this.activeId) ?? null);
    }

    get size() {
        return this.nodes.size;
    }

    get canGoBack() {
        return this.active?.parentId != null;
    }

    get canGoForward() {
        const node = this.active;
        return node !== null && !Util.empty(node.childIds);
    }

    get canCycleSibling() {
        const node = this.active;

        if (node === null || node.parentId === null) {
            return false;
        }

        const parent = this.nodes.get(node.parentId);
        return typeof parent !== "undefined" && Util.multiple(parent.childIds);
    }

    addRoot(data) {
        this.nodes.clear();

        const node = this._createNode(null, data);
        this.nodes.set(node.id, node);

        this.rootId = node.id;
        this.activeId = node.id;

        return node;
    }

    addChild(parentId, data) {
        const parent = this.nodes.get(parentId);

        if (typeof parent === "undefined") {
            return null;
        }

        const node = this._createNode(parentId, data);
        this.nodes.set(node.id, node);

        parent.childIds.push(node.id);
        parent.lastChildIdx = parent.childIds.length - 1;

        this.activeId = node.id;

        this._evictNodes();
        this._evictFiles();

        return node;
    }

    setActive(id) {
        const node = this.nodes.get(id);

        if (typeof node === "undefined") {
            return null;
        }

        this.activeId = id;
        return node;
    }

    goBack() {
        const current = this.active;

        if (current === null || current.parentId === null) {
            return null;
        }

        const parent = this.nodes.get(current.parentId),
            idx = parent.childIds.indexOf(current.id);

        if (idx !== -1) {
            parent.lastChildIdx = idx;
        }

        this.activeId = parent.id;
        return parent;
    }

    goForward() {
        const current = this.active;

        if (current === null || Util.empty(current.childIds)) {
            return null;
        }

        const idx = Util.clamp(current.lastChildIdx, 0, current.childIds.length - 1),
            next = this.nodes.get(current.childIds[idx]);

        this.activeId = next.id;
        return next;
    }

    cycleSibling() {
        const current = this.active;

        if (current === null || current.parentId === null) {
            return null;
        }

        const parent = this.nodes.get(current.parentId);

        if (!Util.multiple(parent.childIds)) {
            return null;
        }

        const idx = parent.childIds.indexOf(current.id),
            nextIdx = (idx + 1) % parent.childIds.length;

        parent.lastChildIdx = nextIdx;
        this.activeId = parent.childIds[nextIdx];

        return this.active;
    }

    getBranchInfo() {
        const current = this.active;

        if (current === null || current.parentId === null) {
            return null;
        }

        const parent = this.nodes.get(current.parentId);

        if (!Util.multiple(parent.childIds)) {
            return null;
        }

        return {
            index: parent.childIds.indexOf(current.id) + 1,
            count: parent.childIds.length
        };
    }

    static _getFileBytes(node) {
        const files = node.result?.files;

        if (Util.empty(files)) {
            return 0;
        }

        return files.reduce((sum, file) => {
            const bytes = typeof file.content === "string" ? Util.getByteLength(file.content) : file.content.byteLength;
            return sum + bytes;
        }, 0);
    }

    _createNode(parentId, data) {
        return {
            id: String(this._nextId++),
            question: data.question,
            followUp: data.followUp ?? null,
            result: data.result,
            conversation: data.conversation,
            parentId,
            childIds: [],
            lastChildIdx: 0,
            filesOmitted: false,
            createdAt: Date.now()
        };
    }

    _getActivePath() {
        const path = new Set();

        let current = this.active;

        while (current !== null) {
            path.add(current.id);
            current = current.parentId === null ? null : (this.nodes.get(current.parentId) ?? null);
        }

        return path;
    }

    _evictNodes() {
        const activePath = this._getActivePath();

        while (this.nodes.size > AIReplyHistory.maxNodes) {
            let victim = null;

            for (const node of this.nodes.values()) {
                if (activePath.has(node.id) || !Util.empty(node.childIds)) {
                    continue;
                }

                if (victim === null || node.createdAt < victim.createdAt) {
                    victim = node;
                }
            }

            if (victim !== null) {
                const parent = this.nodes.get(victim.parentId),
                    idx = parent.childIds.indexOf(victim.id);

                if (idx !== -1) {
                    parent.childIds.splice(idx, 1);
                    parent.lastChildIdx = Math.max(0, Math.min(parent.lastChildIdx, parent.childIds.length - 1));
                }

                this.nodes.delete(victim.id);

                continue;
            }

            const root = this.nodes.get(this.rootId),
                nextRootId = Util.first(root.childIds),
                nextRoot = this.nodes.get(nextRootId);

            nextRoot.parentId = null;
            this.rootId = nextRoot.id;
            this.nodes.delete(root.id);
        }
    }

    _evictFiles() {
        let candidates = [],
            totalBytes = 0;

        for (const node of this.nodes.values()) {
            if (node.id === this.activeId) {
                continue;
            }

            const bytes = AIReplyHistory._getFileBytes(node);

            if (bytes > 0) {
                candidates.push({ node, bytes });
                totalBytes += bytes;
            }
        }

        if (totalBytes <= AIReplyHistory.maxFileBytes) {
            return;
        }

        candidates.sort((a, b) => a.node.createdAt - b.node.createdAt);

        for (const { node, bytes } of candidates) {
            if (totalBytes <= AIReplyHistory.maxFileBytes) {
                break;
            }

            const evictedNames = new Set(node.result.files.map(file => `attachment://${file.name}`));

            node.result = {
                ...node.result,
                files: [],
                images: (node.result.images ?? []).filter(url => !evictedNames.has(url))
            };
            node.filesOmitted = true;

            totalBytes -= bytes;
        }
    }
}

export default AIReplyHistory;
