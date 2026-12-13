---
name: configuration
description: Config defaults and schema consistency
activation: always_on
version: 1.0.0
---

# Configuration

- Keep configuration schemas, loading, and defaults isolated inside their dedicated config layer; never absorb domain or runtime behavior into configuration classes, and never bypass config layering with centralized god helpers.
- Update the schema whenever a config option is added, changed, or removed.
- Real operational defaults belong in `config.json`, not `DefaultConfig`. `DefaultConfig` contains only neutral base values needed by `ConfigLoader.modify` to safely perform parsing or arithmetic on missing values. Remove unnecessary base values.
