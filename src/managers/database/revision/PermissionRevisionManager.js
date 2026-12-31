import RevisionManager from "./RevisionManager.js";

import RevisionTargetSpec from "../../../structures/revision/RevisionTargetSpec.js";
import Group from "../../../structures/permission/Group.js";
import User from "../../../structures/permission/User.js";

import PermissionRevisionTargets from "./PermissionRevisionTargets.js";

import { getConfig } from "../../../LevertClient.js";

import ObjectUtil from "../../../util/ObjectUtil.js";
import RevisionUtil from "../../../util/RevisionUtil.js";
import DatabaseUtil from "../../../util/database/DatabaseUtil.js";

import PermissionError from "../../../errors/PermissionError.js";

class PermissionRevisionManager {
    static groupTarget = PermissionRevisionTargets.group;
    static userTarget = PermissionRevisionTargets.user;
    static defaultListLimit = 10;

    constructor(permissionManager) {
        this.permissionManager = permissionManager;

        this.groupSpec = new RevisionTargetSpec({
            target: this.constructor.groupTarget,
            key: ["name"],
            trackedFields: ["name", "level"],
            label: key => key.name
        });

        this.userSpec = new RevisionTargetSpec({
            target: this.constructor.userTarget,
            key: ["user", "group"],
            trackedFields: ["user", "group"],
            label: key => `${key.user} in ${key.group}`
        });

        this.specs = new Map([
            [this.constructor.groupTarget, this.groupSpec],
            [this.constructor.userTarget, this.userSpec]
        ]);
    }

    get enabled() {
        return getConfig().enableAuditLog;
    }

    getLabel(target, key) {
        return this._getSpec(target).getLabel(key);
    }

    async getDetail(id, data, tx = this.permissionManager.perm_db) {
        const subject = await this.findSubject(data, tx);

        if (subject === null) {
            throw new PermissionError("Permission revision history doesn't exist");
        }

        let revision = await this.fetchRevisionByIndex(subject, id, tx);

        if (revision === null) {
            revision = await this.fetchRevision(id, tx);
        }

        if (revision === null || revision.subjectId !== subject.id) {
            throw new PermissionError("Revision doesn't exist", id);
        }

        const previous = await this.fetchPrevious(revision, tx);

        const spec = this._getSpec(subject.target),
            manager = this._manager(spec, tx);

        const before = manager.restoreSnapshot(subject, previous),
            after = manager.restoreSnapshot(subject, revision);

        return {
            subject,
            revision,
            previous,
            before,
            after,
            diff: manager.diff(before, after),
            label: spec.getLabel(revision.key)
        };
    }

    getDiff(target, before, after, tx = this.permissionManager.perm_db) {
        const manager = this._manager(this._getSpec(target), tx),
            beforeSnapshot = manager.getSnapshot(before),
            afterSnapshot = manager.getSnapshot(after);

        return manager.diff(beforeSnapshot, afterSnapshot);
    }

    async recordGroupCreate(group, tx, options) {
        return await this._manager(this.groupSpec, tx).recordCreate(
            PermissionRevisionManager._groupData(group),
            RevisionUtil.pickOptions(options)
        );
    }

    async recordGroupUpdate(before, after, tx, options) {
        return await this._manager(this.groupSpec, tx).recordUpdate(
            PermissionRevisionManager._groupData(before),
            PermissionRevisionManager._groupData(after),
            RevisionUtil.pickOptions(options)
        );
    }

    async recordGroupDelete(group, tx, options) {
        return await this._manager(this.groupSpec, tx).recordDelete(
            PermissionRevisionManager._groupData(group),
            RevisionUtil.pickOptions(options)
        );
    }

    async recordUserCreate(group, user, tx, options) {
        return await this._manager(this.userSpec, tx).recordCreate(
            PermissionRevisionManager._userData(group, user),
            RevisionUtil.pickOptions(options)
        );
    }

    async recordUserUpdate(before, after, tx, options) {
        return await this._manager(this.userSpec, tx).recordUpdate(
            PermissionRevisionManager._userData(before.group, before),
            PermissionRevisionManager._userData(after.group, after),
            RevisionUtil.pickOptions(options)
        );
    }

    async recordUserDelete(group, user, tx, options) {
        return await this._manager(this.userSpec, tx).recordDelete(
            PermissionRevisionManager._userData(group, user),
            RevisionUtil.pickOptions(options)
        );
    }

    async recordRevert(target, subject, data, changed, tx, options) {
        const spec = this._getSpec(target),
            manager = this._manager(spec, tx),
            snapshot = manager.getSnapshot(data);

        return await manager.recordRevert(subject, snapshot, changed, RevisionUtil.pickOptions(options));
    }

    async findSubject(data, tx = this.permissionManager.perm_db) {
        const spec = this._getSpec(data.target),
            key = spec.getKey(data);

        return await this._manager(spec, tx).findSubject(key);
    }

    async fetchRevision(id, tx = this.permissionManager.perm_db) {
        return await tx.fetchRevision(id);
    }

    async fetchRevisionByIndex(subject, subjectIndex, tx = this.permissionManager.perm_db) {
        return await tx.fetchRevisionBySubjectIndex(subject.target, subject.id, subjectIndex);
    }

    async fetchLatest(subject, tx = this.permissionManager.perm_db) {
        return await tx.fetchLatest(subject.target, subject.id);
    }

    async fetchPrevious(revision, tx = this.permissionManager.perm_db) {
        return await tx.fetchPrevious(revision);
    }

    async list(options, pagination, tx = this.permissionManager.perm_db) {
        options = ObjectUtil.guaranteeObject(options);

        const queryOpts = {
            target: options.target ?? null,
            actor: options.actor ?? null,
            operation: options.operation ?? null,
            from: options.from ?? null,
            to: options.to ?? null
        };

        if (options.subject != null) {
            const subject = await this.findSubject(options.subject, tx);

            if (subject === null) {
                return { items: [], totalCount: 0 };
            }

            queryOpts.subjectId = subject.id;
        }

        const totalCount = await tx.countRevisions(queryOpts);

        if (totalCount === 0) {
            return { items: [], totalCount };
        }

        const { limit, offset } = DatabaseUtil.resolvePagination(
            pagination,
            PermissionRevisionManager.defaultListLimit
        );

        const items = await tx.listRevisions({
            ...queryOpts,
            limit,
            offset
        });

        return { items, totalCount };
    }

    async clear(options, tx = this.permissionManager.perm_db) {
        options = ObjectUtil.guaranteeObject(options);

        if (options.subject != null) {
            const subject = await this.findSubject(options.subject, tx);

            if (subject === null) {
                return 0;
            }

            const spec = this._getSpec(subject.target),
                manager = this._manager(spec, tx),
                result = await manager.clear({ ...options, subjectId: subject.id });

            return result.changes;
        }

        const groupResult = await this._manager(this.groupSpec, tx).clear(options),
            userResult = await this._manager(this.userSpec, tx).clear(options);

        return groupResult.changes + userResult.changes;
    }

    makeGroup(subject, revision, tx = this.permissionManager.perm_db) {
        const data = this._manager(this.groupSpec, tx).restoreSnapshot(subject, revision);
        return Group.from(data, true);
    }

    makeUser(subject, revision, tx = this.permissionManager.perm_db) {
        const data = this._manager(this.userSpec, tx).restoreSnapshot(subject, revision);
        return User.from(data, true);
    }

    static _groupData(group) {
        group = Group.from(group);
        return group.getData();
    }

    static _userData(group, user) {
        user = User.from(user);

        return {
            user: user.user,
            group: typeof group === "string" ? group : Group.from(group).name
        };
    }

    _getSpec(target) {
        const spec = this.specs.get(target);

        if (typeof spec === "undefined") {
            throw new PermissionError("Unknown revision target", target);
        }

        return spec;
    }

    _manager(spec, tx) {
        return new RevisionManager(spec, tx);
    }
}

export default PermissionRevisionManager;
