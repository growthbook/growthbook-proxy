# @growthbook/remote-saved-groups-redis-loader

Loads GrowthBook [Remote Saved Groups](https://docs.growthbook.io/features/remote-saved-groups) into Redis. It polls GrowthBook for each group's current file, loads its IDs into Redis, and reports each load back to GrowthBook. The GrowthBook Proxy runs it for you; use this package to run it on its own, such as next to the Redis your servers or edge workers read.

The JS SDK's `redisResolver` reads the keys it writes, so SDKs can look up a user's groups from the same Redis.

```bash
npm install @growthbook/remote-saved-groups-redis-loader
```

## Requirements

- Redis 6.2 or later, single node or Cluster
- `maxmemory-policy noeviction`. If Redis evicts a key, users silently drop out of groups. The command logs a warning when it can see another policy; in your own service, call `warnIfRedisCanEvict`
- Enough memory for the largest group. Each ID needs a member set and an entry in its group's set. While a new version loads, the old and new group sets are both in Redis. If Redis runs out of memory, the loader removes what the failed load wrote, and retries that version later, with a longer wait after each failure. A load that stops, or whose undo fails, keeps its full ID set for up to 7 days after its last try, so a later load or clear can undo it. If Redis stays over its memory limit, the loader can't take its lock and nothing recovers until memory is freed
- A GrowthBook secret API key with publish access, to report loads

## Running it

The `remote-saved-groups-redis-loader` command uses the same settings as the GrowthBook Proxy:

```bash
GROWTHBOOK_API_HOST=https://api.growthbook.io \
SECRET_API_KEY=secret_... \
REMOTE_SAVED_GROUPS_STORE_ID=redis-us-east \
REMOTE_SAVED_GROUPS_CONNECTION_URL=redis://localhost:6379 \
npx remote-saved-groups-redis-loader
```

- `GROWTHBOOK_API_HOST` and `SECRET_API_KEY` (required)
- `REMOTE_SAVED_GROUPS_STORE_ID` (required): identifies this Redis in GrowthBook's load reports, such as `redis-us-east`. Loaders sharing a Redis (or a Redis Cluster) use the same ID, and each Redis gets a different one
- `REMOTE_SAVED_GROUPS_CONNECTION_URL`: the Redis URL. Required unless using Redis Cluster
- `REMOTE_SAVED_GROUPS_USE_CLUSTER` and `REMOTE_SAVED_GROUPS_CLUSTER_ROOT_NODES_JSON`: for Redis Cluster
- `REMOTE_SAVED_GROUPS_CLUSTER_OPTIONS_JSON`: ioredis ClusterOptions for Redis Cluster, such as `redisOptions` with TLS settings and credentials
- `REMOTE_SAVED_GROUPS_POLL_INTERVAL_MS`: how often to check for new files (default: 5 minutes)
- `REMOTE_SAVED_GROUPS_ENVIRONMENT` (or `--environment`): the GrowthBook environment ID this Redis serves, such as `staging`. See [Environments](#environments)

Several loaders can share a Redis. They take turns loading each group.

## Environments

A Remote Saved Group has a default file, and each environment can use its own file or no IDs instead. Set the environment a Redis serves, and the loader loads that environment's file for each group, or the default when it has none. Without it, the loader loads the default file of every group. The loader checks the environment against GrowthBook, and logs an error on each poll while GrowthBook has no environment with that ID. It still loads the default files, so a typo shows up in your logs without stopping the loader, and it doesn't record an environment GrowthBook doesn't have.

Redis holds one version of each group, so each Redis serves one environment. Use a different Redis and store ID for each environment that has its own files. The first loader to use a Redis records its environment, or that it has none, in the `gb:environment` key. A loader only records an environment once GrowthBook confirms it exists, or when GrowthBook is too old to list environments. A loader set up for a different environment logs an error on each poll and loads nothing. The exception is a Redis recorded with no environment: a loader with a confirmed environment takes it over, so you can set an environment after upgrading. To change the environment of a Redis in any other case, update every loader that uses it, then delete that key. If you delete it first, a loader that still has the old setting records the old environment again.

With GrowthBook versions that don't support environment files, the loader loads the default file and leaves the environment out of its load reports.

## Using it in your own service

```ts
import {
  createLoader,
  createRedisClient,
} from "@growthbook/remote-saved-groups-redis-loader";

const redis = createRedisClient({ connectionUrl: "redis://localhost:6379" });
const loader = createLoader({
  apiHost: "https://api.growthbook.io",
  apiKey: "secret_...",
  redis,
  storeId: "redis-us-east",
  environment: "production",
});

loader.start();

// On shutdown
await loader.stop();
redis.disconnect();
```
