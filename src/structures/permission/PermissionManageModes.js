import createEnum from "../../util/createEnum.js";
import TypeTester from "../../util/TypeTester.js";

import PermissionError from "../../errors/PermissionError.js";

const PermissionManageModes = createEnum({
    strict: "strict",
    sameLevel: "same_level"
});

const permissionManagePolicies = Object.freeze({
    [PermissionManageModes.strict]: {
        allows: (perm, level) => perm > level
    },
    [PermissionManageModes.sameLevel]: {
        allows: (perm, level) => perm >= level
    }
});

function canManagePermissionLevel(mode, perm, level) {
    return permissionManagePolicies[mode].allows(perm, level);
}

function resolvePermissionManageMode(policy, current) {
    if (typeof policy.mode !== "undefined") {
        return TypeTester.normalizeEnum(policy.mode, PermissionManageModes, "permission manage mode", PermissionError);
    } else if (typeof policy.allowSameLevel !== "undefined") {
        if (typeof policy.allowSameLevel !== "boolean") {
            throw new PermissionError("Invalid same-level permission policy", policy.allowSameLevel);
        }

        return policy.allowSameLevel ? PermissionManageModes.sameLevel : PermissionManageModes.strict;
    }

    return current ?? PermissionManageModes.strict;
}

function resolveAllowSelfManage(policy, current) {
    if (typeof policy.allowSelf !== "undefined") {
        if (typeof policy.allowSelf !== "boolean") {
            throw new PermissionError("Invalid self-administration permission policy", policy.allowSelf);
        }

        return policy.allowSelf;
    }

    return current ?? false;
}

export {
    PermissionManageModes,
    permissionManagePolicies,
    canManagePermissionLevel,
    resolvePermissionManageMode,
    resolveAllowSelfManage
};
