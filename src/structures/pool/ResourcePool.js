import EventEmitter from "node:events";

import PoolOptions from "./PoolOptions.js";
import PooledResource from "./PooledResource.js";
import PoolRequest from "./PoolRequest.js";
import PoolLoan from "./PoolLoan.js";
import PriorityQueue from "./PriorityQueue.js";
import DefaultEvictor from "./DefaultEvictor.js";

import PoolEvents from "./PoolEvents.js";

import Util from "../../util/Util.js";
import ObjectUtil from "../../util/ObjectUtil.js";
import FunctionUtil from "../../util/misc/FunctionUtil.js";

import PoolError from "../../errors/PoolError.js";

class ResourcePool extends EventEmitter {
    constructor(factory, options) {
        super();

        factory = ObjectUtil.guaranteeObject(factory);

        FunctionUtil.requireFunction(factory.create, PoolError, "Factory create must be a function");
        FunctionUtil.requireFunction(factory.destroy, PoolError, "Factory destroy must be a function");

        if (typeof factory.validate !== "undefined") {
            FunctionUtil.requireFunction(factory.validate, PoolError, "Factory validate must be a function");
        }

        const config = new PoolOptions(options);

        if ((config.testOnBorrow || config.testOnReturn) && typeof factory.validate !== "function") {
            throw new PoolError("Factory validate is required when testOnBorrow or testOnReturn is enabled");
        }

        this._factory = factory;
        this._config = config;
        this._evictor = config.evictor ?? new DefaultEvictor();

        this._started = false;
        this._draining = false;

        this._waitingClients = new PriorityQueue(config.priorityRange);
        this._available = [];
        this._evictionIdx = 0;
        this._scheduledEviction = null;

        this._allObjects = new Set();
        this._resourceLoans = new Map();

        this._factoryCreateOperations = new Set();
        this._factoryDestroyOperations = new Set();
        this._testOnBorrowResources = new Set();
        this._testOnReturnResources = new Set();
        this._validationOperations = new Set();
        this._readyWaiters = new Set();

        if (this._config.autostart) {
            this.start();
        }
    }

    get size() {
        return this._count;
    }

    get available() {
        return this._available.length;
    }

    get borrowed() {
        return this._resourceLoans.size;
    }

    get pending() {
        return this._waitingClients.length;
    }

    get max() {
        return this._config.max;
    }

    get min() {
        return this._config.min;
    }

    get spareResourceCapacity() {
        return this._config.max - this._count;
    }

    get draining() {
        return this._draining;
    }

    get started() {
        return this._started;
    }

    start() {
        if (this._draining || this._started) {
            return;
        }

        this._started = true;

        this._scheduleEvictorRun();
        this._ensureMinimum();
    }

    acquire(priority = 0) {
        if (!this._started && !this._config.autostart) {
            this.start();
        }

        if (this._draining) {
            return Promise.reject(new PoolError("Pool is draining and cannot accept work"));
        }

        const atCapacity = this.spareResourceCapacity < 1 && Util.empty(this._available),
            maxWaiting = this._config.maxWaitingClients;

        if (atCapacity && maxWaiting !== null && this.pending >= maxWaiting) {
            return Promise.reject(new PoolError("Max waiting clients count exceeded"));
        }

        const request = new PoolRequest(this._config.acquireTimeoutMillis, req => this._waitingClients.remove(req));

        this._waitingClients.enqueue(request, priority);
        this._dispense();

        return request.promise;
    }

    async use(cb, priority = 0) {
        const resource = await this.acquire(priority);

        let result;

        try {
            result = await cb(resource);
        } catch (err) {
            await this.destroy(resource).catch(() => {});
            throw err;
        }

        await this.release(resource);
        return result;
    }

    isBorrowedResource(resource) {
        return this._resourceLoans.has(resource);
    }

    release(resource) {
        const loan = this._resourceLoans.get(resource);

        if (typeof loan === "undefined") {
            return Promise.reject(new PoolError("Resource not currently part of this pool"));
        }

        this._resourceLoans.delete(resource);
        loan.resolve();

        const pooledResource = loan.pooledResource;
        pooledResource.deallocate();

        if (this._config.testOnReturn) {
            this._testOnReturn(pooledResource);
        } else {
            this._addAvailable(pooledResource);
            this._dispense();
        }

        return Promise.resolve();
    }

    destroy(resource) {
        const loan = this._resourceLoans.get(resource);

        if (typeof loan === "undefined") {
            return Promise.reject(new PoolError("Resource not currently part of this pool"));
        }

        this._resourceLoans.delete(resource);
        loan.resolve();

        const pooledResource = loan.pooledResource;
        pooledResource.deallocate();

        this._destroy(pooledResource);
        this._dispense();

        return Promise.resolve();
    }

    async drain() {
        this._draining = true;

        while (this.pending > 0 || !Util.empty(this._resourceLoans) || !Util.empty(this._validationOperations)) {
            const pendingPromises = [
                ...this._waitingClients.all().map(req => req.promise),
                ...Array.from(this._resourceLoans.values(), loan => loan.promise),
                ...this._validationOperations
            ];

            await Promise.allSettled(pendingPromises);
        }

        this._descheduleEvictorRun();
        this._notifyReady();
    }

    async clear() {
        await Promise.allSettled([...this._factoryCreateOperations, ...this._validationOperations]);

        const idleResources = this._available.splice(0);
        this._evictionIdx = 0;

        for (const resource of idleResources) {
            this._destroy(resource);
        }

        await Promise.allSettled(this._factoryDestroyOperations);
    }

    ready() {
        if (this.available >= this.min || this._draining) {
            return Promise.resolve();
        }

        return new Promise((resolve, reject) => {
            this._readyWaiters.add({ resolve, reject });
        });
    }

    get _potentiallyAllocableCount() {
        return (
            this._available.length +
            this._testOnBorrowResources.size +
            this._testOnReturnResources.size +
            this._factoryCreateOperations.size
        );
    }

    get _count() {
        return this._allObjects.size + this._factoryCreateOperations.size;
    }

    _addAvailable(pooledResource) {
        pooledResource.idle();
        this._available.push(pooledResource);

        this._notifyReady();
    }

    _takeAvailable() {
        if (Util.empty(this._available)) {
            return undefined;
        }

        if (this._config.fifo) {
            const resource = this._available.shift();

            if (this._evictionIdx > 0) {
                this._evictionIdx--;
            }

            return resource;
        } else {
            const resource = this._available.pop();

            if (this._evictionIdx >= this._available.length) {
                this._evictionIdx = 0;
            }

            return resource;
        }
    }

    _notifyReady() {
        if (Util.empty(this._readyWaiters) || (this.available < this.min && !this._draining)) {
            return;
        }

        const waiters = Array.from(this._readyWaiters);
        this._readyWaiters.clear();

        for (const waiter of waiters) {
            waiter.resolve();
        }
    }

    _rejectReady(err) {
        if (Util.empty(this._readyWaiters)) {
            return;
        }

        const waiters = Array.from(this._readyWaiters);
        this._readyWaiters.clear();

        for (const waiter of waiters) {
            waiter.reject(err);
        }
    }

    _createResource() {
        let tracked;

        tracked = Promise.resolve()
            .then(() => this._factory.create())
            .then(
                resource => {
                    this._factoryCreateOperations.delete(tracked);

                    const pooledResource = new PooledResource(resource);

                    this._allObjects.add(pooledResource);
                    this._addAvailable(pooledResource);
                    this._dispense();
                },
                err => {
                    this._factoryCreateOperations.delete(tracked);

                    this.emit(PoolEvents.factoryCreateError, err);
                    this._rejectReady(err);
                    this._dispense();
                }
            );

        this._factoryCreateOperations.add(tracked);
    }

    _ensureMinimum() {
        if (this._draining) {
            return;
        }

        const shortfall = this._config.min - this._count;

        for (let i = 0; i < shortfall; i++) {
            this._createResource();
        }
    }

    _destroy(pooledResource) {
        pooledResource.invalidate();
        this._allObjects.delete(pooledResource);

        const destroyPromise = Promise.resolve().then(() => this._factory.destroy(pooledResource.obj)),
            wrappedDestroy =
                this._config.destroyTimeoutMillis === null ? destroyPromise : this._applyDestroyTimeout(destroyPromise);

        let tracked;

        tracked = wrappedDestroy
            .catch(err => {
                this.emit(PoolEvents.factoryDestroyError, err);
            })
            .finally(() => {
                this._factoryDestroyOperations.delete(tracked);
            });

        this._factoryDestroyOperations.add(tracked);
        this._ensureMinimum();
    }

    _applyDestroyTimeout(promise) {
        let timer;

        const timeoutPromise = new Promise((_, reject) => {
            timer = setTimeout(() => {
                reject(new PoolError("Destroy timed out"));
            }, this._config.destroyTimeoutMillis);

            timer.unref();
        });

        return Promise.race([timeoutPromise, promise]).finally(() => {
            clearTimeout(timer);
        });
    }

    _validateResource(pooledResource) {
        return Promise.resolve()
            .then(() => this._factory.validate(pooledResource.obj))
            .then(
                isValid => isValid !== false,
                () => false
            );
    }

    _testOnBorrow() {
        const pooledResource = this._takeAvailable();

        if (typeof pooledResource === "undefined") {
            return false;
        }

        pooledResource.test();
        this._testOnBorrowResources.add(pooledResource);

        let tracked;

        tracked = this._validateResource(pooledResource).then(isValid => {
            this._validationOperations.delete(tracked);
            this._testOnBorrowResources.delete(pooledResource);

            if (!isValid) {
                this._destroy(pooledResource);
                this._dispense();

                return;
            }

            this._dispatchResource(pooledResource);
        });

        this._validationOperations.add(tracked);
        return true;
    }

    _testOnReturn(pooledResource) {
        pooledResource.returning();
        this._testOnReturnResources.add(pooledResource);

        let tracked;

        tracked = this._validateResource(pooledResource).then(isValid => {
            this._validationOperations.delete(tracked);
            this._testOnReturnResources.delete(pooledResource);

            if (!isValid) {
                this._destroy(pooledResource);
                this._dispense();

                return;
            }

            this._addAvailable(pooledResource);
            this._dispense();
        });

        this._validationOperations.add(tracked);
    }

    _dispatchAvailable() {
        const pooledResource = this._takeAvailable();

        if (typeof pooledResource === "undefined") {
            return false;
        }

        return this._dispatchResource(pooledResource);
    }

    _dispatchResource(pooledResource) {
        const request = this._waitingClients.dequeue();

        if (typeof request === "undefined" || !request.pending) {
            this._addAvailable(pooledResource);
            return false;
        }

        const loan = new PoolLoan(pooledResource);

        this._resourceLoans.set(pooledResource.obj, loan);
        pooledResource.allocate();

        request.resolve(pooledResource.obj);

        return true;
    }

    _dispense() {
        const waiting = this._waitingClients.length;

        if (waiting < 1) {
            return;
        }

        const shortfall = waiting - this._potentiallyAllocableCount,
            toCreate = Math.min(this.spareResourceCapacity, shortfall);

        for (let i = 0; i < toCreate; i++) {
            this._createResource();
        }

        if (this._config.testOnBorrow) {
            const desired = waiting - this._testOnBorrowResources.size,
                toTest = Math.min(this._available.length, desired);

            for (let i = 0; i < toTest; i++) {
                this._testOnBorrow();
            }
        } else {
            const toDispatch = Math.min(this._available.length, waiting);

            for (let i = 0; i < toDispatch; i++) {
                this._dispatchAvailable();
            }
        }
    }

    _evict() {
        const testsToRun = Math.min(this._config.numTestsPerEvictionRun, this._available.length);

        const evictionConfig = {
            softIdleTimeoutMillis: this._config.softIdleTimeoutMillis,
            idleTimeoutMillis: this._config.idleTimeoutMillis,
            min: this._config.min
        };

        for (let i = 0; i < testsToRun; i++) {
            if (Util.empty(this._available)) {
                this._evictionIdx = 0;
                return;
            }

            if (this._evictionIdx >= this._available.length) {
                this._evictionIdx = 0;
            }

            const resource = this._available[this._evictionIdx];

            if (this._evictor.evict(evictionConfig, resource, this._available.length)) {
                this._available.splice(this._evictionIdx, 1);
                this._destroy(resource);
            } else {
                this._evictionIdx++;
            }
        }
    }

    _scheduleEvictorRun() {
        if (this._config.evictionRunIntervalMillis <= 0) {
            return;
        }

        this._scheduledEviction = setTimeout(() => {
            this._evict();
            this._scheduleEvictorRun();
        }, this._config.evictionRunIntervalMillis);

        this._scheduledEviction.unref();
    }

    _descheduleEvictorRun() {
        if (this._scheduledEviction === null) {
            return;
        }

        clearTimeout(this._scheduledEviction);
        this._scheduledEviction = null;
    }
}

export default ResourcePool;
