---
name: configuration
description: Config defaults and schema consistency
activation: always_on
version: 1.0.0
---

# Configuration

- Keep configuration schemas, loading, and defaults isolated inside their dedicated config layer; never absorb domain or runtime behavior into configuration classes, and never bypass config layering with centralized god helpers.
- Update the schema whenever a config option is added, changed, or removed.
- Put real defaults in `config.json`. In `ConfigLoader.modify`, use `??` with a neutral base such as zero from `DefaultConfig` only when parsing, unit conversion, clamping or arithmetic would otherwise fail on undefined. Remove unnecessary base values and check configurations that omit the option.
