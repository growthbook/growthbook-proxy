# Changelog

## **0.3.0** - Dec 9, 2026

- Loads each environment's own file: set `REMOTE_SAVED_GROUPS_ENVIRONMENT` (or `--environment`, or the `environment` option) to the environment the Redis serves. Load reports include the environment when GrowthBook supports it
- Records the environment a Redis serves in `gb:environment` once GrowthBook confirms it exists (or can't list environments), and refuses to load into a Redis recorded for a different environment. A confirmed environment can take over a Redis recorded with no environment
- Logs an error when GrowthBook has no environment with the configured ID, and loads the default files
- The command now stops with an error on unknown arguments

## **0.2.0** - Nov 24, 2026

- Undoes a load that fails, such as when Redis runs out of memory, and waits before retrying a version that ran out of memory (#151)
- Clears groups deleted before their first load finished (#151)
- The command reads `REMOTE_SAVED_GROUPS_CLUSTER_OPTIONS_JSON` for Redis Cluster options, such as TLS and credentials (#153)

## **0.1.0** - Oct 30, 2026

- Initial release: loads GrowthBook Remote Saved Groups into Redis and reports loads to GrowthBook, as a library (`createLoader`) or a command (`remote-saved-groups-redis-loader`)
