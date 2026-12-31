import SqliteConnection from "./SqliteConnection.js";

class SqlitePoolConnection extends SqliteConnection {
    constructor(pool, db) {
        super(pool._getConnectionConfig(), db);

        this.pool = pool;
    }

    release() {
        if (this._released) {
            return;
        }

        this._released = true;
        return this.pool.releaseConnection(this);
    }
}

export default SqlitePoolConnection;
