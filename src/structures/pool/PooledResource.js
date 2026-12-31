import PooledResourceStates from "./PooledResourceStates.js";

class PooledResource {
    constructor(obj) {
        const now = Date.now();

        this.obj = obj;
        this.state = PooledResourceStates.idle;

        this.creationTime = now;
        this.lastBorrowTime = null;
        this.lastReturnTime = null;
        this.lastIdleTime = now;
    }

    allocate() {
        this.lastBorrowTime = Date.now();
        this.state = PooledResourceStates.allocated;
    }

    deallocate() {
        this.lastReturnTime = Date.now();
        this.state = PooledResourceStates.idle;
    }

    invalidate() {
        this.state = PooledResourceStates.invalid;
    }

    test() {
        this.state = PooledResourceStates.validation;
    }

    idle() {
        this.lastIdleTime = Date.now();
        this.state = PooledResourceStates.idle;
    }

    returning() {
        this.state = PooledResourceStates.returning;
    }
}

export default PooledResource;
