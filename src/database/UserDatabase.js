import SqlDatabase from "./SqlDatabase.js";

import UserRecord from "../structures/user/UserRecord.js";

import Util from "../util/Util.js";
import DatabaseUtil from "../util/database/DatabaseUtil.js";

class UserDatabase extends SqlDatabase {
    async fetchMany(ids) {
        if (Util.empty(ids)) {
            return [];
        }

        const rows = await this.queries.fetchMany.all({ $ids: JSON.stringify(ids) });
        return UserDatabase._records(rows);
    }

    async findByName(query) {
        const name = UserRecord.nameKey(query),
            rows = await this.queries.findByName.all({ $name: name });

        return UserDatabase._records(rows);
    }

    async listNames(after, limit) {
        return await this.queries.listNames.all({ $after: after, $limit: limit });
    }

    async upsertMany(records, interval = Util.durationMillis.hour) {
        if (Util.empty(records)) {
            return { changes: 0 };
        }

        const data = records.map(record => {
            const row = record.getData();

            row.usernameKey = UserRecord.nameKey(row.username);
            row.globalNameKey = UserRecord.nameKey(row.globalName);

            return row;
        });

        const params = { $records: JSON.stringify(data), $interval: interval };
        return await this.queries.upsertMany.run(params);
    }

    static _records(rows) {
        for (const row of rows) {
            row.bot = Boolean(row.bot);
        }

        return DatabaseUtil.rowEntity(rows, UserRecord);
    }
}

export default UserDatabase;
