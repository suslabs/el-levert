import BaseStructure from "../BaseStructure.js";

import { fmt, bold, indent, list, variant, TextFormats } from "../text/format.js";

import Util from "../../util/Util.js";

class Group extends BaseStructure {
    static defaultValues = {
        name: "",
        level: 0,
        users: []
    };

    static dataProps = ["name", "level"];

    constructor(data) {
        super(data);
    }

    setName(name) {
        this.name = name;
        return true;
    }

    setLevel(level) {
        this.level = level;
        return true;
    }

    setUsers(users) {
        const groupUsers = users.filter(user => user.group === this.name);

        this.users = groupUsers;
        return true;
    }

    formatUsers(full = false) {
        let title = this.format(full);

        if (full) {
            const s = Util.single(this.users) ? "" : "s";
            title = fmt`${title} - User${s}:`;
        }

        let users;

        if (Util.empty(this.users)) {
            users = variant({ [TextFormats.discord]: list(["None"]) }, indent("None"));
        } else {
            const members = this.users.map(user => user.format());
            users = variant({ [TextFormats.discord]: list(members) }, indent(list(members, { ordered: true })));
        }

        return fmt`${title}\n${users}`;
    }

    format(full = false) {
        const name = variant({ [TextFormats.discord]: bold(this.name) }, fmt`"${this.name}"`),
            level = bold(this.level);

        if (full) {
            return fmt`Group ${name} - Level ${level}`;
        } else {
            return fmt`${name} - ${level}`;
        }
    }
}

export default Group;
