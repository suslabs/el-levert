import DBManager from "./DBManager.js";
import PermissionRevisionManager from "./revision/PermissionRevisionManager.js";
import PermissionDatabase from "../../database/PermissionDatabase.js";

import { DisabledGroup, OwnerGroup, OwnerUser } from "../../structures/permission/PermissionDefaults.js";
import Group from "../../structures/permission/Group.js";
import User from "../../structures/permission/User.js";

import RevisionOperationTypes from "../../structures/revision/RevisionOperationTypes.js";
import PermissionManageModes from "../../structures/permission/PermissionManageModes.js";

import { getClient, getConfig, getLogger } from "../../LevertClient.js";

import Util from "../../util/Util.js";
import TypeTester from "../../util/TypeTester.js";
import ObjectUtil from "../../util/ObjectUtil.js";
import ArrayUtil from "../../util/ArrayUtil.js";
import DatabaseUtil from "../../util/database/DatabaseUtil.js";

import PermissionError from "../../errors/PermissionError.js";

class PermissionManager extends DBManager {
    static $name = "permManager";
    static loadPriority = 1;

    static defaultGroupLimit = 10;

    constructor(enabled) {
        super(enabled, "permission", "perm_db", PermissionDatabase);

        const permConfig = getConfig().perm;

        this.maxGroupNameLength = permConfig.maxGroupNameLength;

        this.owner = getClient().owner;
        this.revisions = new PermissionRevisionManager(this);

        this.setLevels({
            disabledLevel: DisabledGroup.level,
            defaultLevel: Group.defaultValues.level,
            modLevel: permConfig.tagModeratorLevel,
            adminLevel: permConfig.permissionAdminLevel,
            ownerLevel: OwnerGroup.level
        });

        this.setManagePolicy({
            allowSameLevel: permConfig.allowSameLevelManage ?? false,
            allowSelf: permConfig.allowSelfManage ?? false
        });
    }

    get owner() {
        return this._owner;
    }

    set owner(id) {
        if (id !== OwnerUser.user) {
            id = this.checkUserId(id);
        }

        const owner = new User(OwnerUser);
        owner.setUserId(id);

        this._owner = owner;
    }

    get manageMode() {
        return this._manageMode;
    }

    get allowSelfManage() {
        return this._allowSelfManage;
    }

    isOwner(id) {
        if (typeof id !== "string") {
            return false;
        }

        id = id.trim();
        return !Util.empty(id) && id !== OwnerUser.user && id === this.owner.user;
    }

    isGroupName(name) {
        return PermissionManager._groupNameRegex.test(name);
    }

    checkName(name, throwErrors = true, allowOwner = true) {
        let msg, ref;
        name = String(name ?? "").trim();

        const ownerName = OwnerGroup.name;

        if (Util.empty(name)) {
            msg = "Invalid group name";
        } else if (name.length > this.maxGroupNameLength) {
            msg = `The group name can be at most ${this.maxGroupNameLength} characters long`;
            ref = {
                nameLength: name.length,
                maxLength: this.maxGroupNameLength
            };
        } else if (!this.isGroupName(name)) {
            msg = "The group name must consist of Latin characters, numbers, _ or -";
            ref = { name };
        } else if (!allowOwner && name === ownerName) {
            msg = "The group name can't be the same as the owner group's";
            ref = { name, ownerName };
        }

        return PermissionManager._resolveValidation(name, msg, ref, throwErrors);
    }

    checkUserId(id, throwErrors = true) {
        let msg, ref;

        if (typeof id !== "string") {
            msg = "Invalid user ID";
            ref = { user: id };
        } else {
            id = id.trim();

            if (Util.empty(id) || id === OwnerUser.user) {
                msg = "Invalid user ID";
                ref = { user: id };
            }
        }

        return PermissionManager._resolveValidation(id, msg, ref, throwErrors);
    }

    checkPerm(perm, throwErrors = true, clampDefault = false) {
        let msg, ref;

        if (!Number.isInteger(perm)) {
            msg = "Invalid permission level";
            ref = perm;
        } else if (clampDefault) {
            perm = Util.clamp(perm, this._defaultLevel);
        }

        return PermissionManager._resolveValidation(perm, msg, ref, throwErrors);
    }

    checkLevel(level, throwErrors = true, allowOwner = true) {
        const { default: defaultLevel, owner: ownerLevel } = this.getLevels();

        let msg, ref;

        if (!Number.isInteger(level) || level < 0) {
            msg = "Invalid group level";
            ref = { level };
        } else if (level <= defaultLevel) {
            msg = "Group level must be higher than the default level";
            ref = { level, defaultLevel };
        } else if (!allowOwner && level >= ownerLevel) {
            msg = "Group level can't be higher or equal than the owner group";
            ref = { level, ownerLevel };
        }

        return PermissionManager._resolveValidation(level, msg, ref, throwErrors);
    }

    getLevels() {
        return {
            disabled: this.disabledLevel,
            default: this.enabled ? this._defaultLevel : this.disabledLevel,

            owner: this._ownerLevel,

            mod: this._modLevel,
            admin: this._adminLevel
        };
    }

    getLevelName(level) {
        const matched = Object.entries(this.getLevels()).find(([, val]) => val === level);
        return matched ? Util.first(matched) : null;
    }

    resolveLevel(level, validate = true, clampDefault = false) {
        switch (typeof level) {
            case "string": {
                const name = level;
                level = this.getLevels()[name];

                if (validate && typeof level === "undefined") {
                    throw new PermissionError("Unknown level name: " + name, name);
                }

                return level;
            }
            case "number":
                if (validate && !Number.isInteger(level)) {
                    throw new PermissionError("Invalid level", level);
                }

                return clampDefault ? Util.clamp(level, this._defaultLevel) : level;
            default:
                throw new PermissionError("Invalid level");
        }
    }

    setLevels(levels) {
        this.disabledLevel = levels.disabledLevel ?? this.disabledLevel;
        this._defaultLevel = levels.defaultLevel ?? this._defaultLevel;

        this._ownerLevel = levels.ownerLevel ?? this._ownerLevel;

        this._modLevel = Util.clamp(levels.modLevel ?? this._modLevel, 0, this._ownerLevel);
        this._adminLevel = Util.clamp(levels.adminLevel ?? this._adminLevel, 0, this._ownerLevel);
    }

    setManagePolicy(policy) {
        policy = ObjectUtil.guaranteeObject(policy);

        const manageMode = PermissionManager._resolveManageMode(policy, this._manageMode),
            allowSelfManage = PermissionManager._resolveAllowSelfManage(policy, this._allowSelfManage);

        this._manageMode = manageMode;
        this._allowSelfManage = allowSelfManage;
    }

    allowed(perm, level, validate = true) {
        if (!this.enabled) {
            return true;
        }

        if (validate) {
            perm = this.checkPerm(perm, true, true);
        }

        level = this.resolveLevel(level, validate, validate);
        return perm >= level;
    }

    async hasLevel(id, level, validate = true) {
        level = this.resolveLevel(level, validate, validate);

        if (this.isOwner(id)) {
            return true;
        } else if (!this.enabled) {
            return false;
        }

        const perm = await this.maxLevel(id);
        return perm >= level;
    }

    async isMod(id) {
        return await this.hasLevel(id, "mod");
    }

    async isAdmin(id) {
        return await this.hasLevel(id, "admin");
    }

    canManageLevel(perm, level, validate = true) {
        if (!this.enabled) {
            return true;
        }

        if (validate) {
            perm = this.checkPerm(perm);
        }

        level = this.resolveLevel(level, validate);

        if (perm >= this._ownerLevel) {
            return true;
        }

        return PermissionManager._manageLevelPolicies[this._manageMode].allows(perm, level);
    }

    canManageUser(actorId, targetUserId, validate = true) {
        if (!this.enabled) {
            return true;
        }

        actorId = this._resolveManageUserId(actorId, validate);
        targetUserId = this._resolveManageUserId(targetUserId, validate);

        if (this.isOwner(actorId) || this._allowSelfManage) {
            return true;
        }

        return actorId !== targetUserId;
    }

    async canManageGroup(actorId, group, validate = true) {
        if (!this.enabled) {
            return true;
        }

        group = Group.from(group, true);

        if (group === null) {
            throw new PermissionError("Group doesn't exist");
        }

        actorId = this._resolveManageUserId(actorId, validate);

        if (validate) {
            this.checkName(group.name);
        }

        if (this.isOwner(actorId) || this._allowSelfManage) {
            return true;
        }

        return !(await this.isInGroup(group.name, actorId));
    }

    async fetch(id) {
        if (this.isOwner(id)) {
            return [OwnerGroup];
        } else if (!this.enabled) {
            return [DisabledGroup];
        }

        return await this.perm_db.fetch(id);
    }

    async userExists(id) {
        if (!this.enabled) {
            return Array.isArray(id) ? id.map(_ => false) : false;
        } else if (Array.isArray(id)) {
            return await ArrayUtil.mapBatch(
                id,
                userId => userId !== this.owner.user,
                ids => this.perm_db.userExists(ids),
                false
            );
        } else if (id === this.owner.user) {
            return false;
        } else {
            return await this.perm_db.userExists(id);
        }
    }

    async fetchByLevel(level, validate = false) {
        if (level === this._ownerLevel) {
            return [OwnerGroup];
        } else if (validate) {
            level = this.checkLevel(level);
        }

        return await this.perm_db.fetchByLevel(level);
    }

    async maxLevel(id) {
        const groups = Array.isArray(id) ? id : await this.fetch(id);

        if (groups === null || Util.empty(groups)) {
            return this.getLevels().default;
        }

        let maxLevel = 0;

        if (Util.single(groups)) {
            maxLevel = Util.first(groups).level;
        } else {
            const levels = groups.map(group => group.level);
            maxLevel = Math.max(...levels);
        }

        return maxLevel;
    }

    async isInGroup(name, id, validate = false) {
        if (!this.enabled) {
            return false;
        }

        if (validate) {
            name = this.checkName(name);
            id = this.checkUserId(id);
        }

        if (this.isOwner(id)) {
            return name === OwnerGroup.name;
        } else if (name === OwnerGroup.name) {
            return false;
        }

        return await this.perm_db.isInGroup(name, id);
    }

    async fetchMembership(name, id) {
        return await this.perm_db.fetchMembership(name, id);
    }

    async fetchGroup(name, validate = false) {
        if (!this.enabled) {
            return DisabledGroup;
        }

        if (name === OwnerGroup.name) {
            return OwnerGroup;
        } else if (validate) {
            name = this.checkName(name);
        }

        const group = await this.perm_db.fetchGroup(name);

        if (validate && group === null) {
            throw new PermissionError("Group doesn't exist");
        } else {
            return group;
        }
    }

    async groupExists(name, validate = false) {
        if (!this.enabled) {
            return Array.isArray(name) ? name.map(_ => false) : false;
        }

        if (Array.isArray(name)) {
            if (validate) {
                name = name.map(groupName => this.checkName(groupName));
            }

            return await ArrayUtil.mapBatch(
                name,
                groupName => groupName !== OwnerGroup.name,
                names => this.perm_db.groupExists(names),
                false
            );
        } else if (validate) {
            name = this.checkName(name);
        }

        if (name === OwnerGroup.name) {
            return false;
        }

        return await this.perm_db.groupExists(name);
    }

    async add(group, id, validate = false, options) {
        options = ObjectUtil.guaranteeObject(options);
        group = this._resolveEditableGroup(group, `Can't add a user to the "${OwnerGroup.name}" group`, validate);
        id = this.checkUserId(id);

        const user = new User({ user: id });

        await this.perm_db.transactionImmediate(async tx => {
            const current = await PermissionManager._requireStoredGroup(tx, group.name),
                res = await tx.add(current, user);

            if (res.changes > 0) {
                await this.revisions.recordUserCreate(current, user, tx, this._revisionOptions(options));
            }
        });

        getLogger().info(`Added user: ${id} to group: "${group}".`);
        return user;
    }

    async remove(group, id, validate = false, options) {
        options = ObjectUtil.guaranteeObject(options);
        group = this._resolveEditableGroup(group, `Can't remove a user from the "${OwnerGroup.name}" group`, validate);
        id = this.checkUserId(id);

        const user = new User({ user: id });

        const removed = await this.perm_db.transactionImmediate(async tx => {
            const current = await PermissionManager._requireStoredGroup(tx, group.name);

            if (typeof options.expectedMembership !== "undefined") {
                const membership = await tx.fetchMembership(current.name, id);

                if (
                    membership === null ||
                    membership.id !== options.expectedMembership ||
                    current.level !== group.level
                ) {
                    throw new PermissionError("Group membership changed. Request removal again");
                }
            }

            const res = await tx.remove(current, user),
                removed = res.changes > 0;

            if (removed) {
                await this.revisions.recordUserDelete(current, user, tx, this._revisionOptions(options));
            }

            return removed;
        });

        if (removed) {
            getLogger().info(`Removed user: ${id} from group: "${group}".`);
        } else if (validate) {
            throw new PermissionError("User wasn't a part of the provided group", {
                group,
                user: id
            });
        }

        return removed;
    }

    async removeAll(id, options) {
        options = ObjectUtil.guaranteeObject(options);
        id = this.checkUserId(id);

        const user = new User({ user: id });

        const removed = await this.perm_db.transactionImmediate(async tx => {
            const groups = await tx.fetchUsersByUser(user.user);

            const res = await tx.removeAll(user),
                removed = res.changes > 0;

            if (removed) {
                for (const groupUser of groups) {
                    const group = await tx.fetchGroup(groupUser.group);

                    await this.revisions.recordUserDelete(group, groupUser, tx, this._revisionOptions(options));
                }
            }

            return removed;
        });

        getLogger().info(`Removed permissions for user: ${id}`);
        return removed;
    }

    async addGroup(name, level, validate, options) {
        options = ObjectUtil.guaranteeObject(options);
        validate = ObjectUtil.getBooleanOptions(validate, false, {
            validateNew: true,
            checkExisting: true
        });

        if (validate.validateNew) {
            name = this.checkName(name);
            level = this.checkLevel(level, true, false);
        }

        if (name === OwnerGroup.name) {
            throw new PermissionError("The group name can't be the same as the owner group's", name);
        }

        const group = new Group({ name, level });

        await this.perm_db.transactionImmediate(async tx => {
            if (validate.checkExisting) {
                const existing = await tx.fetchGroup(group.name);

                if (existing !== null) {
                    throw new PermissionError("Group already exists", existing);
                }
            }

            const res = await tx.addGroup(group);

            if (res.changes > 0) {
                await this.revisions.recordGroupCreate(group, tx, this._revisionOptions(options));
            }
        });

        getLogger().info(`Added group: "${name}" with level: ${level}`);
        return group;
    }

    async removeGroup(group, validate = false, options) {
        options = ObjectUtil.guaranteeObject(options);
        group = this._resolveEditableGroup(group, `Can't remove the "${OwnerGroup.name}" group`, validate);

        const removed = await this.perm_db.transactionImmediate(async tx => {
            const current = await PermissionManager._requireStoredGroup(tx, group.name);

            const revisions = this._revisionOptions(options);

            await this._writeGroup(current, null, tx, revisions);
            await this.revisions.recordGroupDelete(current, tx, revisions);

            return current;
        });

        getLogger().info(`Removed group: "${removed.name}"`);
        return removed;
    }

    async updateGroup(group, newName, newLevel, validate, options) {
        options = ObjectUtil.guaranteeObject(options);
        group = this._resolveEditableGroup(group, `Can't update the "${OwnerGroup.name}" group`);

        validate = ObjectUtil.getBooleanOptions(validate, false, {
            validateProvided: false,
            validateNew: true,
            checkExisting: true
        });

        if (validate.validateProvided) {
            this.checkName(group.name);
        }

        newName ??= null;
        newLevel ??= null;

        if (newName === null && newLevel === null) {
            throw new PermissionError("No group changes provided");
        }

        if (validate.validateNew) {
            if (newName !== null) {
                newName = this.checkName(newName, true, false);
            }

            if (newLevel !== null) {
                newLevel = this.checkLevel(newLevel, true, false);
            }
        }

        if (newName === OwnerGroup.name) {
            throw new PermissionError("The group name can't be the same as the owner group's", newName);
        }

        const updated = await this.perm_db.transactionImmediate(async tx => {
            const current = await PermissionManager._requireStoredGroup(tx, group.name);

            if (newName !== null && newName === current.name) {
                throw new PermissionError("Can't update group with the same name", current.name);
            } else if (newLevel !== null && newLevel === current.level) {
                throw new PermissionError("Can't update group with the same level", current.level);
            }

            if (newName !== null && validate.checkExisting) {
                const existing = await tx.fetchGroup(newName);

                if (existing !== null) {
                    throw new PermissionError("Group already exists", existing);
                }
            }

            const next = new Group({ name: newName ?? current.name, level: newLevel ?? current.level });

            const revisions = this._revisionOptions(options);

            await this._writeGroup(current, next, tx, revisions);
            await this.revisions.recordGroupUpdate(current, next, tx, revisions);

            return next;
        });

        getLogger().info(`Updated group: "${group.name}" with name: "${updated.name}", level: ${updated.level}`);
        return updated;
    }

    async listUsers(fetchUsernames = false) {
        const userList = await this.perm_db.listUsers(),
            users = this.owner.user !== OwnerUser.user ? [this.owner, ...userList] : userList;

        if (!fetchUsernames) {
            return users;
        }

        for (const user of users) {
            let find = null;

            try {
                find = await getClient().findUserById(user.user);
            } catch (err) {
                getLogger().error("Error occured while fetching user:", err);
            }

            user.setUsername(find?.username);
        }

        return users;
    }

    async listGroups(options, pagination) {
        options = ObjectUtil.guaranteeObject(options, "fetchUsernames");
        pagination = ObjectUtil.guaranteeObject(pagination, "limit");

        const fetchUsernames = options.fetchUsernames ?? false;

        const hasOwner = this.owner.user !== OwnerUser.user,
            dbCount = await this.perm_db.countGroups(),
            totalCount = dbCount + (hasOwner ? 1 : 0);

        if (totalCount === 0) {
            return {
                items: [],
                totalCount: 0
            };
        }

        const { limit, offset } = DatabaseUtil.resolvePagination(pagination, PermissionManager.defaultGroupLimit),
            isAll = limit === -1;

        let groups = [];

        if (isAll) {
            if (hasOwner) {
                groups = [OwnerGroup];
            }

            const dbGroups = await this.perm_db.listGroups({ limit: -1, offset: 0 });
            groups = groups.concat(dbGroups);
        } else if (hasOwner) {
            if (offset === 0) {
                groups = [OwnerGroup];

                if (limit > 1) {
                    const dbGroups = await this.perm_db.listGroups({ limit: limit - 1, offset: 0 });
                    groups = groups.concat(dbGroups);
                }
            } else {
                const dbOffset = offset - 1,
                    dbGroups = await this.perm_db.listGroups({ limit, offset: dbOffset });

                groups = dbGroups;
            }
        } else {
            groups = await this.perm_db.listGroups({ limit, offset });
        }

        const users = await this.listUsers(fetchUsernames),
            usersByGroup = ArrayUtil.groupBy(users, "group");

        for (const group of groups) {
            group.setUsers(usersByGroup[group.name] ?? []);
        }

        return {
            items: groups,
            totalCount
        };
    }

    async audit(options, pagination) {
        options = ObjectUtil.guaranteeObject(options, "subject");
        pagination = ObjectUtil.guaranteeObject(pagination, "limit");

        return await this.revisions.list(options, pagination);
    }

    async auditDetail(id) {
        return await this.revisions.getDetail(id);
    }

    async clearAudit(options) {
        return await this.perm_db.transactionImmediate(async tx => await this.revisions.clear(options, tx));
    }

    async inspectRevert(targetData, revisionId) {
        return await this._resolveRevertPlan(targetData, revisionId, this.perm_db);
    }

    async revert(targetData, revisionId, actor, options) {
        if (!this.revisions.enabled) {
            throw new PermissionError("Permission revisions are disabled");
        }

        options = ObjectUtil.guaranteeObject(options);

        return await this.perm_db.transactionImmediate(async tx => {
            const { subject, targetRevision, previous, target, restored, currentGroup } = await this._resolveRevertPlan(
                targetData,
                revisionId,
                tx
            );

            const applied =
                target === PermissionRevisionManager.groupTarget
                    ? await this._revertGroup(
                          subject,
                          restored,
                          tx,
                          this._revisionOptions({ ...options, actor }),
                          currentGroup
                      )
                    : await this._revertUser(subject, restored, tx);

            const changed = Object.keys(this.revisions.getDiff(target, applied.before, applied.after, tx));

            if (Util.empty(changed)) {
                throw new PermissionError("Permission is already in the requested state");
            }

            await this.revisions.recordRevert(
                target,
                subject,
                restored?.getData() ?? null,
                changed,
                tx,
                this._revisionOptions({
                    ...options,
                    actor,
                    revertOf: targetRevision.id,
                    restores: restored === null ? null : (previous?.id ?? targetRevision.id)
                })
            );

            return restored;
        });
    }

    static _groupNameRegex = /^[A-Za-z0-9\-_]+$/;

    static _manageLevelPolicies = Object.freeze({
        [PermissionManageModes.strict]: {
            allows: (perm, level) => perm > level
        },
        [PermissionManageModes.sameLevel]: {
            allows: (perm, level) => perm >= level
        }
    });

    static _resolveValidation(value, msg, ref, throwErrors) {
        const errored = typeof msg !== "undefined";

        if (throwErrors) {
            return errored
                ? (() => {
                      throw new PermissionError(msg, ref);
                  })()
                : value;
        } else {
            return errored ? [null, msg] : [value, null];
        }
    }

    static _resolveManageMode(policy, current) {
        if (typeof policy.mode !== "undefined") {
            return TypeTester.normalizeEnum(
                policy.mode,
                PermissionManageModes,
                "permission manage mode",
                PermissionError
            );
        } else if (typeof policy.allowSameLevel !== "undefined") {
            if (typeof policy.allowSameLevel !== "boolean") {
                throw new PermissionError("Invalid same-level permission policy", policy.allowSameLevel);
            }

            return policy.allowSameLevel ? PermissionManageModes.sameLevel : PermissionManageModes.strict;
        }

        return current ?? PermissionManageModes.strict;
    }

    static _resolveAllowSelfManage(policy, current) {
        if (typeof policy.allowSelf !== "undefined") {
            if (typeof policy.allowSelf !== "boolean") {
                throw new PermissionError("Invalid self-administration permission policy", policy.allowSelf);
            }

            return policy.allowSelf;
        }

        return current ?? false;
    }

    static async _requireStoredGroup(tx, name) {
        const group = await tx.fetchGroup(name);

        if (group === null) {
            throw new PermissionError("Group doesn't exist", name);
        }

        return group;
    }

    _getRevertedEntity(subject, target, previous, tx) {
        if (target.operation === RevisionOperationTypes.create && previous === null) {
            return null;
        }

        const revision = previous ?? target;

        if (subject.target === PermissionRevisionManager.groupTarget) {
            return this.revisions.makeGroup(subject, revision, tx);
        } else {
            return this.revisions.makeUser(subject, revision, tx);
        }
    }

    _resolveManageUserId(id, validate) {
        if (validate) {
            return this.checkUserId(id);
        }

        return typeof id === "string" ? id.trim() : id;
    }

    _resolveEditableGroup(group, ownerErrorMsg, validate = false) {
        group = Group.from(group, true);

        if (group === null) {
            throw new PermissionError("Group doesn't exist");
        } else if (group.name === OwnerGroup.name) {
            throw new PermissionError(ownerErrorMsg, group.name);
        } else if (validate) {
            this.checkName(group.name);
        }

        return group;
    }

    _revisionOptions(options) {
        options = ObjectUtil.guaranteeObject(options);

        return ObjectUtil.removeUndefinedValues({
            actor: options.actor,
            revertOf: options.revertOf,
            restores: options.restores,
            reason: options.reason
        });
    }

    async _writeGroup(before, after, tx, options) {
        if (before === null) {
            if (after !== null) {
                await tx.addGroup(after);
            }

            return;
        }

        if (after === null) {
            const users = await tx.fetchUsersByGroup(before.name);
            await tx.removeGroup(before);

            for (const user of users) {
                await this.revisions.recordUserDelete(before, user, tx, options);
            }
        } else if (before.name !== after.name) {
            const users = await tx.fetchUsersByGroup(before.name);
            await tx.updateGroup(before, after);

            for (const user of users) {
                const renamed = new User({ ...user.getData(), group: after.name });
                await this.revisions.recordUserUpdate(user, renamed, tx, options);
            }
        } else {
            await tx.updateGroup(before, after);
        }
    }

    async _resolveRevertPlan(targetData, revisionId, tx) {
        if (!this.revisions.enabled) {
            throw new PermissionError("Permission revisions are disabled");
        }

        targetData = ObjectUtil.guaranteeObject(targetData);

        const subject =
            targetData.target === PermissionRevisionManager.userTarget
                ? await this.revisions.findUserSubject(targetData.user, targetData.group, tx)
                : await this.revisions.findGroupSubject(targetData.name, tx);

        if (subject === null) {
            throw new PermissionError("Permission revision history doesn't exist");
        }

        const latest = await this.revisions.fetchLatest(subject, tx);

        if (latest === null) {
            throw new PermissionError("Permission revision history doesn't exist");
        }

        let targetRevision;

        if (revisionId == null) {
            targetRevision = latest;
        } else {
            targetRevision = await this.revisions.fetchRevision(revisionId, tx);

            if (targetRevision === null || targetRevision.subjectId !== subject.id) {
                targetRevision = await this.revisions.fetchRevisionByIndex(subject, revisionId, tx);
            }
        }

        if (
            targetRevision === null ||
            targetRevision.subjectId !== subject.id ||
            targetRevision.target !== subject.target
        ) {
            throw new PermissionError("Revision doesn't exist", revisionId);
        }

        const previous = revisionId == null ? await this.revisions.fetchPrevious(targetRevision, tx) : targetRevision;

        const target = targetRevision.target,
            restored = this._getRevertedEntity(subject, targetRevision, previous, tx);

        const isGroupTarget = target === PermissionRevisionManager.groupTarget,
            currentGroup = isGroupTarget ? await tx.fetchGroup(subject.key.name) : null,
            targetGroup = isGroupTarget ? null : await tx.fetchGroup(restored?.group ?? subject.key.group);

        return {
            subject,
            targetRevision,
            previous,
            target,
            restored,
            currentGroup,
            targetGroup
        };
    }

    async _revertGroup(subject, restored, tx, options, current = undefined) {
        if (typeof current === "undefined") {
            current = await tx.fetchGroup(subject.key.name);
        }

        await this._writeGroup(current, restored, tx, options);

        return {
            before: current?.getData() ?? null,
            after: restored?.getData() ?? null
        };
    }

    async _revertUser(subject, restored, tx) {
        const current = await tx.fetchUsersByUser(subject.key.user),
            currentUser = current.find(user => user.group === subject.key.group);

        const group = await tx.fetchGroup(restored?.group ?? subject.key.group);

        if (restored === null) {
            if (typeof currentUser !== "undefined" && group !== null) {
                await tx.remove(group, currentUser);
            }

            return {
                before: currentUser?.getData() ?? null,
                after: null
            };
        }

        if (group === null) {
            throw new PermissionError("Group doesn't exist", restored.group);
        }

        if (typeof currentUser === "undefined") {
            await tx.add(group, restored);
        } else if (currentUser.group !== restored.group) {
            const currentGroup = await tx.fetchGroup(currentUser.group);

            if (currentGroup !== null) {
                await tx.remove(currentGroup, currentUser);
            }

            await tx.add(group, restored);
        }

        return {
            before: currentUser?.getData() ?? null,
            after: restored.getData()
        };
    }
}

export default PermissionManager;
