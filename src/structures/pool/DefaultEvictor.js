class DefaultEvictor {
    evict(config, pooledResource, availableCount) {
        const idleTime = Date.now() - pooledResource.lastIdleTime;

        if (
            config.softIdleTimeoutMillis > 0 &&
            config.softIdleTimeoutMillis < idleTime &&
            config.min < availableCount
        ) {
            return true;
        }

        return config.idleTimeoutMillis > 0 && config.idleTimeoutMillis < idleTime;
    }
}

export default DefaultEvictor;
