import RevisionManager from "./RevisionManager.js";

import RevisionTargetSpec from "../../../structures/revision/RevisionTargetSpec.js";
import Group from "../../../structures/permission/Group.js";
import User from "../../../structures/permission/User.js";

import PermissionRevisionTargets from "./PermissionRevisionTargets.js";

import Util from "../../../util/Util.js";
import ObjectUtil from "../../../util/ObjectUtil.js";

import PermissionError from "../../../errors/PermissionError.js";

class PermissionRevisionManager extends RevisionManager {
    static groupTarget = PermissionRevisionTargets.group;
    static userTarget = PermissionRevisionTargets.user;

    static messages = {
        disabled: "Permission revisions are disabled",
        noHistory: "Permission revision history doesn't exist",
        alreadyInState: "Permission is already in the requested state",
        selectedAlreadyInState: "Selected permissions are already in the requested state",
        changed: "Permission revision history changed. Request revert again",
        noChanges: "No permission changes to revert",
        duplicateSubject: "Duplicate permission subject in revert selection"
    };

    constructor(permissionManager) {
        const groupSpec = new RevisionTargetSpec({
            target: PermissionRevisionManager.groupTarget,
            key: ["name"],
            trackedFields: ["name", "level"],
            label: key => key.name
        });

        const userSpec = new RevisionTargetSpec({
            target: PermissionRevisionManager.userTarget,
            key: ["user", "group"],
            trackedFields: ["user", "group"],
            label: key => `${key.user} in ${key.group}`
        });

        super([groupSpec, userSpec], permissionManager, PermissionError);

        this.groupSpec = groupSpec;
        this.userSpec = userSpec;
    }

    async recordGroupCreate(group, tx = this.db, options) {
        return await super.recordCreate(
            PermissionRevisionManager._groupData(group),
            tx,
            options,
            this.groupSpec.target
        );
    }

    async recordGroupUpdate(before, after, tx = this.db, options) {
        return await super.recordUpdate(
            PermissionRevisionManager._groupData(before),
            PermissionRevisionManager._groupData(after),
            tx,
            options,
            this.groupSpec.target
        );
    }

    async recordGroupDelete(group, tx = this.db, options) {
        return await super.recordDelete(
            PermissionRevisionManager._groupData(group),
            tx,
            options,
            this.groupSpec.target
        );
    }

    async recordUserCreate(group, user, tx = this.db, options) {
        return await super.recordCreate(
            PermissionRevisionManager._userData(group, user),
            tx,
            options,
            this.userSpec.target
        );
    }

    async recordUserUpdate(before, after, tx = this.db, options) {
        return await super.recordUpdate(
            PermissionRevisionManager._userData(before.group, before),
            PermissionRevisionManager._userData(after.group, after),
            tx,
            options,
            this.userSpec.target
        );
    }

    async recordUserDelete(group, user, tx = this.db, options) {
        return await super.recordDelete(
            PermissionRevisionManager._userData(group, user),
            tx,
            options,
            this.userSpec.target
        );
    }

    async recordRevert(subject, data, changed, tx = this.db, options) {
        const snapshot = this.getSnapshot(data, subject.target);
        return await super.recordRevert(subject, snapshot, changed, tx, options);
    }

    async findSubject(data, tx = this.db) {
        const spec = this.getSpec(data.target),
            key = spec.getKey(data);

        return await super.findSubject(key, tx, spec.target);
    }

    makeGroup(subject, revision) {
        const data = this.restoreSnapshot(subject, revision, this.groupSpec.target);
        return Group.from(data, true);
    }

    makeUser(subject, revision) {
        const data = this.restoreSnapshot(subject, revision, this.userSpec.target);
        return User.from(data, true);
    }

    makeRevertedEntity(subject, targetRevision, previous) {
        const data = this.getRestoredSnapshot(subject, targetRevision, previous);

        switch (subject.target) {
            case PermissionRevisionManager.groupTarget:
                return Group.from(data, true);
            case PermissionRevisionManager.userTarget:
                return User.from(data, true);
            default:
                throw new PermissionError("Unknown permission revision target", subject.target);
        }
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

    async _buildListQuery(options, tx) {
        options = ObjectUtil.guaranteeObject(options);

        const query = {
            target: options.target ?? null,
            actor: options.actor ?? null,
            operation: options.operation ?? null,
            from: options.from ?? null,
            to: options.to ?? null
        };

        if (options.subject != null) {
            const subject = await this.findSubject(options.subject, tx);

            if (subject === null) {
                return null;
            }

            query.subjectId = subject.id;
        }

        return query;
    }

    async _buildRevertItem({ subject, latest, targetRevision, previous, matchedIds }, options, tx) {
        const target = targetRevision.target,
            restored = this.makeRevertedEntity(subject, targetRevision, previous);

        const state = await this._readRevertState(subject, target, restored, tx),
            changed = Object.keys(this.getDiff(state.before, state.after, target));

        return {
            subject,
            latest,
            targetRevision,
            previous,
            target,
            restored,
            currentGroup: state.currentGroup,
            targetGroup: state.targetGroup,
            state,
            changed,
            hasChanges: !Util.empty(changed),
            matchedIds
        };
    }

    _prepareRevertPlan(plan) {
        const restoredGroups = new Map();

        for (const item of plan.items) {
            if (item.target === PermissionRevisionManager.groupTarget && item.restored !== null) {
                restoredGroups.set(item.restored.name, item.restored);
            }
        }

        for (const item of plan.items) {
            if (item.target === PermissionRevisionManager.userTarget && item.targetGroup === null) {
                const groupName = item.restored?.group ?? item.subject.key.group;
                item.targetGroup = restoredGroups.get(groupName) ?? null;
            }
        }
    }

    _orderRevertItems(items) {
        const isGroup = item => item.target === PermissionRevisionManager.groupTarget;

        return [
            ...items.filter(item => isGroup(item) && item.restored !== null),
            ...items.filter(item => !isGroup(item)),
            ...items.filter(item => isGroup(item) && item.restored === null)
        ];
    }

    async _applyRevertItem(item, options, tx, recheckLive) {
        let state, changed;

        if (recheckLive) {
            state = await this._readRevertState(item.subject, item.target, item.restored, tx);
            changed = Object.keys(this.getDiff(state.before, state.after, item.target));

            if (Util.empty(changed)) {
                return null;
            }
        } else {
            state = item.state;
            changed = item.changed;
        }

        const revision = this._buildRevertOptions(item, options);

        switch (item.target) {
            case PermissionRevisionManager.groupTarget:
                await this.manager._writeGroup(state.currentGroup, item.restored, tx, revision);
                break;
            case PermissionRevisionManager.userTarget:
                await this._applyUserRevert(
                    item.subject,
                    item.restored,
                    state.currentMembership,
                    state.targetGroup,
                    tx
                );
                break;
            default:
                throw new PermissionError("Unknown permission revision target", item.target);
        }

        await this.recordRevert(item.subject, state.after, changed, tx, revision);

        return {
            subject: item.subject,
            target: item.target,
            restored: item.restored,
            label: this.getLabel(item.target, item.restored ?? item.subject.key),
            matchedIds: item.matchedIds
        };
    }

    _makeSkippedEntry(item) {
        return {
            ...super._makeSkippedEntry(item),
            target: item.subject.target
        };
    }

    async _readRevertState(subject, target, restored, tx) {
        if (target === PermissionRevisionManager.groupTarget) {
            const currentGroup = await tx.fetchGroup(subject.key.name);

            return {
                currentGroup,
                currentMembership: null,
                targetGroup: null,
                before: currentGroup?.getData() ?? null,
                after: restored?.getData() ?? null
            };
        } else {
            const { group, user } = subject.key,
                currentMembership = await tx.fetchMembership(group, user),
                targetGroup = await tx.fetchGroup(restored?.group ?? group);

            return {
                currentGroup: null,
                currentMembership,
                targetGroup,
                before: currentMembership?.getData() ?? null,
                after: restored?.getData() ?? null
            };
        }
    }

    async _applyUserRevert(subject, restored, current, targetGroup, tx) {
        if (restored !== null && targetGroup === null) {
            throw new PermissionError("Group doesn't exist", restored.group);
        }

        const { group } = subject.key;

        if (current?.group !== restored?.group) {
            if (current !== null) {
                await tx.remove({ name: group }, current);
            }

            if (restored !== null) {
                const existing = await tx.fetchMembership(targetGroup.name, restored.user);

                if (existing !== null) {
                    throw new PermissionError("User is already in group", existing);
                }

                await tx.add(targetGroup, restored);
            }
        }
    }
}

export default PermissionRevisionManager;
