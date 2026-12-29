# GrowthBook Proxy

[GrowthBook](https://www.growthbook.io) is a modular Feature Flagging and Experimentation platform.

The GrowthBook Proxy server sits between your application and GrowthBook. It turbocharges your GrowthBook implementation by providing **speed**, **scalability**, **security**, and **real-time** feature rollouts.

### Features

- :zap: **Caching** - Significantly faster feature lookups!
  - In-memory cache plus an optional distributed layer (Redis or MongoDB)
  - Automatic cache invalidation when features change in GrowthBook (using webhooks)
- :satellite: **Streaming** - Updates your application in real-time as features are changed or toggled
- :lock: **Remote Evaluation** - Hide your features' business logic in insecure environments
- :key: **Secure** - Private-key authentication between GrowthBook and GrowthBook Proxy
- :left_right_arrow: **Horizontally Scalable** - Support millions of concurrent users

## About this Repository

The GrowthBook Proxy repository is a mono-repo containing the following packages:

| Package                       | link                                                | description                                                                                                                               |
| ----------------------------- | --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `@growthbook/proxy`           | [apps/proxy](packages/apps/proxy)                   | The GrowthBook Proxy server. The remainder of this document pertains to this package.                                                     |
| `@growthbook/proxy-eval`      | [lib/eval](packages/lib/eval)                       | The remote evaluation engine used by the GrowthBook Proxy server. This package may be included into other back ends, edge functions, etc. |
| `@growthbook/edge-utils`      | [lib/edge-utils](packages/lib/edge-utils)           | The base GrowthBook Edge App. Can be used standalone. Used in vendor-specific edge libs.                                                  |
| `@growthbook/edge-cloudflare` | [lib/edge-cloudflare](packages/lib/edge-cloudflare) | The Cloudflare Workers implementation of the GrowthBook Edge App.                                                                         |
| `@growthbook/edge-fastly`     | [lib/edge-fastly](packages/lib/edge-fastly)         | The Fastly Compute implementation of the GrowthBook Edge App.                                                                             |
| `@growthbook/edge-lambda`     | [lib/edge-lambda](packages/lib/edge-lambda)         | The AWS Lambda@Edge implementation of the GrowthBook Edge App.                                                                            |

### What's new

**Version 2.0.0**

- **Breaking:** the MongoDB cache (`CACHE_ENGINE=mongo`) now needs MongoDB 4.4 or later. Upgrade MongoDB before you update the Proxy. Other cache engines aren't affected
- Updated the MongoDB driver to 7.9.1, which fixes a security issue with `mongodb+srv://` URLs (CVE-2026-126837)

**Version 1.9.0**

- Added `REMOTE_SAVED_GROUPS_FAIL_ON_LOOKUP_ERROR` (off by default). Turn it on to make remote evaluation return HTTP 500 when a remote saved group lookup fails, instead of treating the user as in no remote groups (see **Remote Saved Groups** below)
- With Remote Saved Groups on, the Proxy no longer starts if `REMOTE_SAVED_GROUPS_TIMEOUT_MS` is invalid. Use a whole number of milliseconds, such as `1000`, not `1000ms`
- Security updates

**Version 1.8.1**

- Updated Node.js in the Docker image

**Version 1.8.0**

- Remote evaluation can return part of a connection's flags. Send a `scope` with `POST /api/eval/:clientKey` to filter by project, tag, custom field or feature ID (see **Remote Evaluation** below)

**Version 1.7.0**

- The Docker image runs on Node 26 without pm2. A crash now exits the container, so set a restart policy (see **Other common configuration options** below)
- Remote Saved Groups can load a different upload per environment with `REMOTE_SAVED_GROUPS_ENVIRONMENT`, and undo loads that fail
- Added `MAX_FEATURES_PAYLOAD_SIZE` (default `16mb`) for payloads pushed from GrowthBook
- Fixes for SSE across replicas, caching behind a CDN, and memory growth, plus security hardening and updates

**Version 1.6.0**

- Added Remote Saved Groups: the Proxy loads large ID lists from GrowthBook into Redis and looks up each user's groups during remote evaluation. Turn it on with `ENABLE_REMOTE_SAVED_GROUPS` (see **Remote Saved Groups** below). Needs GrowthBook 5.2 or later
- The loader can also run on its own, with `REMOTE_SAVED_GROUPS_LOADER_ONLY` or from the new `@growthbook/remote-saved-groups-redis-loader` package, to fill a Redis for backends and edge apps without a Proxy
- Updated the GrowthBook JS SDK to 2.0.0. Remote evaluation now uses its stricter targeting: an attribute only matches a condition of the same type. See [Updating to 2.0.0](https://docs.growthbook.io/lib/js#updating-to-2-0-0)

**Version 1.5.0**

- HTTP/1.1 keep-alive timeout now defaults to 90 seconds instead of Node's 5, so the proxy no longer closes pooled load balancer connections first and causes 502s. Configure it with `KEEP_ALIVE_TIMEOUT_MS`, and the header timeout with `HEADERS_TIMEOUT_MS`
- Added `SHUTDOWN_DELAY_MS` for graceful shutdown. On SIGTERM/SIGINT, `/healthcheck` returns `503` while the proxy keeps serving for the delay
- Security updates (including distruting eMudhra certificates + Node October security release)

**Version 1.4.0**

- Updated the GrowthBook JS SDK to 1.7.0; remote evaluation now supports contextual bandits
- Remote evaluation responses only include evaluated results (`features`, `experiments`, `dateUpdated`) — saved groups, bandit definitions, and encrypted fields are no longer passed through
- More durable sticky bucket writes: cluster-safe, concurrent-safe, and failed writes are retried
- Fixed startup on Node.js >= 23 (HTTP/2 via spdy still requires Node.js 22)

**Version 1.3.3**

- Fix Redis sticky bucket mget call when attributes are empty
- Improve logging context
- Minimum supported Node.js version is now 22.0.0

**Version 1.3.0**

- Added configurable cache refresh strategies, including a new background scheduled refresh option, for better control over when and how cache entries are refreshed
- Added support for disabling cache expiration
- Improved cache stampede protection by fixing race conditions in concurrent fetch operations

**Version 1.2.9**

- Additional support for hydrating SDK connections from environment variables

**Version 1.2.8**

- Fix bugs related to remote evaluation. Fixes prerequisite tracking calls, improperly omitted features with falsey results, and the result object's format.

**Version 1.2.7**

- Improve memory usage
- Support Redis Sentinel

**Version 1.2.5**

- Fix bugs parsing sticky bucket settings, allow for separate redis configs for proxy cache & sticky bucket service

**Version 1.2.4**

- Support expiring sticky buckets in Redis remote eval sticky bucket service

**Version 1.2.3**

- Update SDK version
- Minimum supported Node.js version is now 20.0.0.

**Version 1.2.1**

- Move detailed healthcheck statuses to new /healthcheck/checks endpoint
- Keep /healthcheck endpoint simple & synchronous
- Add Zod validation and sanitization to remote eval endpoint

**Version 1.2.0**

- ARM support (via Depot)
- More detailed /healthcheck status

**Version 1.1.11**

- Guard against crashes when API server is down

**Version 1.1.8**

- Auto-instrument OpenTelemetry when using `pnpm start:with-tracing`

**Version 1.1.4**

- Support Redis-based sticky bucketing for remote evaluation
- Update remote evaluation to allow for buffered sticky bucket writes
- Update SDK version to support sticky bucketing and prerequisite flags

**Version 1.1.2**

- Fix max payload size bug
- Deprecate `CLUSTER_ROOT_NODES` in favor of `CLUSTER_ROOT_NODES_JSON`

**Version 1.1.1**

- Multi organization support
- Support paginated SDK Connection polling

**Version 1.1.0**

- Remote evaluation support added
- Released `@growthbook/proxy-eval` package; reformatted codebase as a mono-repo
- Minimum supported Node.js version is now 18.0.0.

**Older versions**

- Redis cluster support
- Horizontal scaling support for proxy cluster using Redis pub/sub
- Streaming support (SSE)
- Graceful shutdown
- Stampede protection & debouncer for cache misses

---

## Installation

Install and run with Docker

```bash
docker pull growthbook/proxy:latest
docker run -d -p 3300:3300 \
  -e "GROWTHBOOK_API_HOST=https://growthbook-api.example.com" \
  -e "SECRET_API_KEY=key_abc123" \
  --name gbproxy growthbook/proxy
```

Then, simply point your GrowthBook SDKs to the GrowthBook Proxy instead of the GrowthBook API.

You will need to create a "readonly" secret API key in GrowthBook by going to **Settings -> API Keys** (you can also use a Personal Access Token if preferred). Or you can use a custom SECRET_API_KEY of your choosing<sup>✻</sup>. Whichever method you choose, this key will be used to authenticate your proxy server with the GrowthBook app.

### Self-hosted customers

You will also need to ensure that your self-hosted GrowthBook instance is configured to use the proxy server. This includes setting environment variables in your GrowthBook instance (back-end):

```
PROXY_ENABLED=1
PROXY_HOST_PUBLIC=https://proxy.example.com
```

When `PROXY_HOST_PUBLIC` is set, GrowthBook will automatically send feature definition updates to the proxy via built-in webhooks whenever features change, and will also poll for SDK Connection metadata changes.

✻ _If you are using a custom SECRET_API_KEY, you should also add an environment variable to your GrowthBook instance (ex: `SECRET_API_KEY=key_abc123`)._

### Cloud customers

There are many reasons to self-host the GrowthBook Proxy (ex: low-latency consistent cache within your infrastructure, ability to customize SSE streaming). Additionally, Remote Evaluation is only available on a privately-hosted endpoint, such as this proxy server.

You must enable your self-hosted GrowthBook Proxy by setting a custom proxy webhook URL for each SDK Connection via **SDK Configuration -> SDK Connections** in the GrowthBook app.

---

See GrowthBook's [Proxy documentation](https://docs.growthbook.io/self-host/proxy#standalone) for more information.

## Configuration

The GrowthBook Proxy supports a number of configuration options available via environment variables:

- `GROWTHBOOK_API_HOST` - Set this to the host and port of your GrowthBook API instance
- `SECRET_API_KEY` - Create a secret API key in GrowthBook by going to **Settings -> API Keys**
- `NODE_ENV` - Set to "production" to hide debug and informational log messages

### Running behind a load balancer with HTTP/1.1

These settings apply to HTTP/1.1 connections between the load balancer and the proxy, including HTTP/1.1 connections accepted when `USE_HTTP2=true`. They do not configure negotiated HTTP/2 sessions.

- `KEEP_ALIVE_TIMEOUT_MS` - How long the proxy holds an idle keep-alive connection open (default: `90000` = 90 seconds)
- `HEADERS_TIMEOUT_MS` - How long the proxy waits for complete HTTP/1.1 request headers.

If the load balancer connects to the proxy using HTTP/1.1, set `KEEP_ALIVE_TIMEOUT_MS` **higher than the load balancer's idle timeout**. Otherwise the proxy may close a pooled connection at the same moment the balancer dispatches a request onto it, and the balancer reports a 502 with no response from the target. The 90 second default clears common balancer idle timeouts (an AWS ALB idles at 60 seconds, nginx at 75), so only raise it when your balancer idles longer.

For a 120 second balancer idle timeout, `KEEP_ALIVE_TIMEOUT_MS=125000` leaves a comfortable margin. `HEADERS_TIMEOUT_MS` can remain at Node's default.

### Caching

By default, features are cached in memory in the GrowthBook Proxy; you may provide your own cache service via Redis or Mongo. To fully utilize the GrowthBook Proxy, we highly recommend using Redis, which is a prerequisite for real-time updates when your proxy is horizontally scaled (as proxy instances are kept in-sync using Redis pub/sub).

- `CACHE_ENGINE` - One of: `memory`, `redis`, or `mongo` (default: `memory`)
- `CACHE_CONNECTION_URL` - The URL of your Redis or Mongo Database
- `CACHE_REFRESH_STRATEGY` - Controls how and when the cache is refreshed:
  - `stale-while-revalidate` (default) - Serves stale cache while refreshing in the background when cache becomes stale. Background refreshes are triggered by user requests. Uses: `staleTTL` (staleness threshold), `expiresTTL` (hard expiration), `allowStale` (whether to return stale entries).
  - `schedule` - Automatically refreshes stale cache entries on a schedule based on `CACHE_STALE_TTL` with random jitter. In a pod, we recommend designating a single proxy as the scheduler and others as "none". Uses: `staleTTL` (refresh interval and staleness check), `expiresTTL` (hard expiration). Ignores: `allowStale` (stale entries always allowed).
  - `none` - Performs a single fetch on bootup if cache is stale, then never refreshes again. Cache entries persist indefinitely. Uses: `staleTTL` (staleness check on bootup only). Ignores: `expiresTTL` (no expiration), `allowStale` (stale entries always allowed).
- `CACHE_STALE_TTL` - Number of seconds until a cache entry is considered stale (default: `60` = 1 minute)
- `CACHE_EXPIRES_TTL` - Number of seconds until a cache entry is expired, or `"never"` to disable expiration (default: `3600` = 1 hour)
- `CACHE_ALLOW_STALE` - Whether to return stale entries when `CACHE_REFRESH_STRATEGY` is `stale-while-revalidate` (default: `true`)

#### Redis Cluster

Redis-specific options for cluster mode:<br />
_(Note that CACHE_CONNECTION_URL is ignored when using cluster mode)_

- `USE_CLUSTER` - "true" or "1" to enable (default: `false`)
- `CLUSTER_ROOT_NODES_JSON` - JSON array of ClusterNode objects (ioredis)
- `CLUSTER_OPTIONS_JSON` - JSON object of ClusterOptions (ioredis)

#### Redis Sentinel

Redis-specific options for sentinel mode:<br />
_(Note that CACHE_CONNECTION_URL is ignored when using sentinel mode)_
Sentinel mode is only available if `USE_CLUSTER` is `false`

- `USE_SENTINEL` - "true" or "1" to enable (default: `false`)
- `SENTINEL_CONNECTION_OPTIONS_JSON` - JSON object of SentinelConnectionOptions (ioredis)
  - Example: `{"sentinels": [{ "host": "localhost" , "port": 26379 }], "sentinelPassword": "password123", "password": "password123", "name": "mycache"}`

#### MongoDB

Requires MongoDB 4.4 or later.

Mongo-specific options:

- `CACHE_DATABASE_NAME` - Mongo database name (default: `proxy`)
- `CACHE_COLLECTION_NAME` - Mongo collection name (default: `cache`)

### Horizontally scaling

For horizontally scaled GrowthBook Proxy clusters, we provide a basic mechanism for keeping your proxy instances in sync, which uses Redis Pub/Sub. To use this feature, you must use Redis as your cache engine and set the following option:

- `PUBLISH_PAYLOAD_TO_CHANNEL` (Redis) - "true" or "1" to enable (default: `false`)

### SSL termination & HTTP2

Although we recommend terminating SSL using your load balancer, you can also configure the GrowthBook Proxy to handle SSL termination directly. It supports HTTP/2 by default, which is required for high performance streaming.

- `USE_HTTP2` - "true" or "1" to enable (default: `false`)
- `HTTPS_CERT` - The SSL certificate
- `HTTPS_KEY` - The SSL key

_Note: HTTP/2 uses Node.js's built-in `http2` module, and the same port still accepts HTTP/1.1 clients. The official Docker image runs Node.js 26._

If the GrowthBook app your proxy is connecting to is using a self-signed certificate, you can disable certificate verification by setting `NODE_TLS_REJECT_UNAUTHORIZED` to "0".

### Observability (OpenTelemetry)

The GrowthBook Proxy is instrumented with OpenTelemetry to publish observability metrics, traces, and logs.

To enable, you must change the Docker CMD from the default `pnpm start` to `pnpm start:with-tracing`.

The standard [OTEL\_\* Environment Variables](https://opentelemetry.io/docs/concepts/sdk-configuration/) are supported, such as `OTEL_SERVICE_NAME` and `OTEL_EXPORTER_OTLP_ENDPOINT`.

### Prometheus metrics

The proxy always serves Prometheus text at `GET /metrics`. Use it to alert when SDK connection-list polling or feature-cache refresh has been failing, without scraping logs.

| Metric                                                    | Type    | Labels           | Meaning                                                                                                                                                     |
| --------------------------------------------------------- | ------- | ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `growthbook_proxy_refresh_total`                          | counter | `kind`, `result` | Refresh attempts. `kind` is `sdk_connections` (polling `/api/v1/sdk-connections`) or `feature_cache` (payload refresh). `result` is `success` or `failure`. |
| `growthbook_proxy_refresh_last_success_timestamp_seconds` | gauge   | `kind`           | Unix time of the last success. `0` if that kind has never succeeded.                                                                                        |
| `growthbook_proxy_refresh_seconds_since_success`          | gauge   | `kind`           | Seconds since the last success. `-1` if that kind has never succeeded.                                                                                      |

Example alert: feature cache has been stale for 10 minutes:

```promql
growthbook_proxy_refresh_seconds_since_success{kind="feature_cache"} > 600
or
growthbook_proxy_refresh_seconds_since_success{kind="feature_cache"} == -1
```

Rate-limited connection polling shows up as `result="failure"` on `kind="sdk_connections"`.

### Other common configuration options

**Streaming**

- `ENABLE_EVENT_STREAM` - "true" or "1" to enable streaming (default: `true`)
- `EVENT_STREAM_MAX_DURATION_MS` - The maximum duration of a SSE connection before the client is forced to reconnect (default: `60000` = 1 minute)
- `EVENT_STREAM_PING_INTERVAL_MS` - The interval between SSE "ping" messages sent to the client (default: `30000` = 30 seconds)

**Remote Evaluation**

- `ENABLE_REMOTE_EVAL` - "true" or "1" to enable remote evaluation (default: `true`)
- `ENABLE_STICKY_BUCKETING` - "true" or "1" to enable sticky bucketing for remote evaluation. Requires a Redis connection (default: `false`)
  - `STICKY_BUCKET_ENGINE` - One of: `redis`, `none` (only Redis is supported) (default: `none`)
  - `STICKY_BUCKET_CONNECTION_URL` - The URL of your Redis Database
  - `STICKY_BUCKET_USE_CLUSTER` - "true" or "1" to enable Redis cluster mode (default: `false`)
  - `STICKY_BUCKET_CLUSTER_ROOT_NODES_JSON` - JSON array of ClusterNode objects (ioredis)
  - `STICKY_BUCKET_CLUSTER_OPTIONS_JSON` - JSON object of ClusterOptions (ioredis)
  - `STICKY_BUCKET_TTL` - Number of seconds before a sticky bucket document expires in Redis. Omit to never expire (default)

To evaluate only part of a connection's flags, add a `scope` to the body of `POST /api/eval/:clientKey`:

```json
{
  "attributes": { "id": "user-123" },
  "scope": { "include": { "tags": ["checkout"] } }
}
```

- `include` and `exclude` filter by `projects`, `tags` and `customFields`, which the SDK Connection must include in the payload. `include` also takes `featureIds`.
- An empty list matches nothing.
- Prerequisites of matching flags are returned too, unless the scope sets `"prerequisites": "filter"`.
- Standalone experiments are filtered the same way, and skipped when `featureIds` is set.

**Remote Saved Groups**

Remote saved groups keep their IDs out of the SDK payload. The Proxy loads uploaded groups into Redis and looks up each user's groups before remote evaluation.

Redis requirements:

- Redis 6.2 or later.
- `maxmemory-policy noeviction`. An evicted key silently removes users from a group, and "not in group" rules then match them. The Proxy logs a warning at startup if it can read a different policy.
- Enough memory for the largest group. Each ID needs a member set and an entry in its group's set. While a new version loads, the old and new group sets are both in Redis. If Redis runs out of memory, the loader removes what the failed load wrote, and retries that version later, with a longer wait after each failure. A load that stops, or whose undo fails, keeps its full ID set for up to 7 days after its last try, so a later load or clear can undo it. If Redis stays over its memory limit, the loader can't take its lock and nothing recovers until memory is freed.
- Its own Redis, separate from the feature cache and sticky buckets. Caches usually evict keys, the groups can use a lot of memory, and large loads can slow other reads.

Settings:

- `ENABLE_REMOTE_SAVED_GROUPS` - "true" or "1" to enable remote saved groups (default: `false`)
  - `REMOTE_SAVED_GROUPS_ENGINE` - Only `redis` is supported (default: `redis`)
  - `REMOTE_SAVED_GROUPS_CONNECTION_URL` - The URL of the Redis for remote saved groups. Required unless using Redis Cluster
  - `REMOTE_SAVED_GROUPS_USE_CLUSTER` - "true" or "1" to enable Redis cluster mode (default: `false`)
  - `REMOTE_SAVED_GROUPS_CLUSTER_ROOT_NODES_JSON` - JSON array of ClusterNode objects (ioredis). Required with cluster mode
  - `REMOTE_SAVED_GROUPS_CLUSTER_OPTIONS_JSON` - JSON object of ClusterOptions (ioredis), e.g. `redisOptions` with the TLS settings and credentials for the cluster's nodes
  - `REMOTE_SAVED_GROUPS_TIMEOUT_MS` - How long the Proxy waits for a remote group lookup, in whole milliseconds from 1 to 2147483647 (default: `1000`). An unset or blank value uses the default. An invalid value stops the Proxy from starting. Loader-only instances ignore this setting
  - `REMOTE_SAVED_GROUPS_FAIL_ON_LOOKUP_ERROR` - "true" or "1" to return HTTP 500 with `{"status":500,"error":"Remote saved group lookup failed"}` when a user's group lookup fails or times out, or when the Proxy can't read which groups are loaded (default: `false`)
  - `REMOTE_SAVED_GROUPS_UPDATE_CHECK_INTERVAL_MS` - How often this instance checks Redis for membership changes, to tell streaming (SSE) remote evaluation clients to refetch. `0` turns it off (default: `5000` = 5 seconds)
  - `REMOTE_SAVED_GROUPS_STORE_ID` - Identifies this Redis in GrowthBook's load reports, such as `redis-us-east` (1 to 100 characters). Required when this instance runs the loader. Use one ID per Redis: replicas sharing a Redis (or a Redis Cluster) use the same ID, and each Redis gets a different one
  - `REMOTE_SAVED_GROUPS_ENVIRONMENT` - The GrowthBook environment this Redis serves, such as `staging`. The loader loads each group's upload for that environment. Leave it unset to load the default uploads. Use one environment per Redis: the loader records the environment in the Redis's `gb:environment` key, and a loader set up for a different environment logs an error and loads nothing. A loader with a confirmed environment can take over a Redis recorded with no environment. Otherwise, to change a Redis's environment, update every loader that uses it, then delete that key
  - `REMOTE_SAVED_GROUPS_LOADER` - "true" or "1" to load uploaded groups into Redis from this instance. Instances sharing a Redis take turns (default: `true`)
  - `REMOTE_SAVED_GROUPS_POLL_INTERVAL_MS` - How often the loader checks for new uploads (default: `300000` = 5 minutes)
  - `REMOTE_SAVED_GROUPS_LOADER_ONLY` - "true" or "1" to only run the loader, with no proxying or evaluation, e.g. next to your Redis for backends and edge apps without a Proxy (default: `false`)

The loader calls GrowthBook's API with `SECRET_API_KEY`. To report load status back to GrowthBook, the key needs permission to publish saved groups.

By default, remote evaluation still returns HTTP 200 if a lookup fails. Rules in GrowthBook-generated payloads that require a remote group result are skipped. If the user's membership lookup fails, the response omits `dateUpdated` so SDKs can accept the next successful result. If the metadata read fails, the Proxy blocks the affected rules and keeps the payload's `dateUpdated`.

When `REMOTE_SAVED_GROUPS_FAIL_ON_LOOKUP_ERROR` is enabled, the 500 covers the entire response. A scoped request can fail even when only features outside the scope use remote groups. A failed initial fetch doesn't start streaming in the JavaScript SDK. If the stream is already open, the SDK doesn't retry a failed fetch triggered by an update event. It keeps its current values until a later fetch succeeds.

How changes reach users:

- A new upload takes effect after the loader's next poll and load. While a version loads, each user matches either the old or the new version.
- Rules that use a group not yet loaded into this Redis don't match anyone, so "not in group" can't match everyone before the group is loaded.
- Clients pick up membership changes on their next refresh. Remote evaluation reports a newer `dateUpdated` once a group changes, so SDKs don't keep stale results. Streaming (SSE) remote evaluation clients whose features use remote groups are told to refetch within a few seconds of a change, wherever the loader runs.

**Misc**

- `MAX_PAYLOAD_SIZE` - The maximum size of a request body for remote evaluation and the admin API (default: `"2mb"`)
- `MAX_FEATURES_PAYLOAD_SIZE` - The maximum size of an SDK payload pushed from GrowthBook (default: `"16mb"`). When unset, `MAX_PAYLOAD_SIZE` applies if it's set.
- `VERBOSE_DEBUGGING` - "true" or "1" to enable verbose debugging (default: `false`)
- `CONNECTION_POLLING_FREQUENCY` - How frequently to refresh SDK connections (default: `60000` = 1 minute)
- `MULTI_ORG` - "true" or "1" to enable multi-organization support (requires a compatible access token) (default: `false`)

**Graceful shutdown**

- `SHUTDOWN_DELAY_MS` - On SIGTERM/SIGINT, keep serving for this long while `/healthcheck` returns `503` so load balancers and Kubernetes stop routing traffic to the instance before it closes (default: `0` = close immediately)

The Docker image runs the proxy as the container's main process, so your orchestrator's stop timeout decides how long the drain can take before the process is force-killed: make sure it covers `SHUTDOWN_DELAY_MS` plus connection close time (`docker stop` waits 10s by default; raise it with `--time` or Compose's `stop_grace_period`, and on Kubernetes with `terminationGracePeriodSeconds`). On Kubernetes, also use a readiness probe against `/healthcheck` so the `503` takes the pod out of rotation.

The image doesn't restart the proxy inside the container if it crashes; the container exits instead, so set a restart policy (e.g. `--restart unless-stopped`, or Kubernetes' default `restartPolicy: Always`).
