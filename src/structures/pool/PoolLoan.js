class PoolLoan {
    constructor(pooledResource) {
        this.pooledResource = pooledResource;
        this.creationTime = Date.now();

        this._settled = false;
        this._promise = new Promise(resolve => {
            this._resolve = resolve;
        });
    }

    get promise() {
        return this._promise;
    }

    resolve() {
        if (this._settled) {
            return;
        }

        this._settled = true;
        this._resolve();
    }
}

export default PoolLoan;
