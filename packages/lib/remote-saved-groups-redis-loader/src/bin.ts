#!/usr/bin/env node
import { parseArgs } from "node:util";
import { createLoader, getStoreIdProblem } from "./loader";
import { createRedisClient, getRedisSettingsProblem } from "./client";
import { warnIfRedisCanEvict } from "./eviction";

// Runs the loader on its own, with the same settings as the GrowthBook Proxy.
const env = process.env;
const apiHost = env.GROWTHBOOK_API_HOST;
const apiKey = env.SECRET_API_KEY;
if (!apiHost || !apiKey) {
  console.error("GROWTHBOOK_API_HOST and SECRET_API_KEY are required");
  process.exit(1);
}
const storeId = env.REMOTE_SAVED_GROUPS_STORE_ID ?? "";
const storeIdProblem = getStoreIdProblem(storeId);
if (storeIdProblem) {
  console.error(`REMOTE_SAVED_GROUPS_STORE_ID: ${storeIdProblem}`);
  process.exit(1);
}

// --environment wins over REMOTE_SAVED_GROUPS_ENVIRONMENT
let environmentArg: string | undefined;
try {
  environmentArg = parseArgs({
    options: { environment: { type: "string" } },
  }).values.environment;
} catch (e) {
  console.error(e instanceof Error ? e.message : String(e));
  console.error(
    "Usage: remote-saved-groups-redis-loader [--environment <id>]. Other settings come from environment variables; see the README.",
  );
  process.exit(1);
}
if (environmentArg === "") {
  console.error("--environment needs a value");
  process.exit(1);
}
const environment =
  environmentArg ?? (env.REMOTE_SAVED_GROUPS_ENVIRONMENT || undefined);

const redisSettings = {
  connectionUrl: env.REMOTE_SAVED_GROUPS_CONNECTION_URL,
  useCluster: ["true", "1"].includes(
    (env.REMOTE_SAVED_GROUPS_USE_CLUSTER ?? "").toLowerCase(),
  ),
  clusterRootNodes: env.REMOTE_SAVED_GROUPS_CLUSTER_ROOT_NODES_JSON
    ? JSON.parse(env.REMOTE_SAVED_GROUPS_CLUSTER_ROOT_NODES_JSON)
    : undefined,
  clusterOptions: env.REMOTE_SAVED_GROUPS_CLUSTER_OPTIONS_JSON
    ? JSON.parse(env.REMOTE_SAVED_GROUPS_CLUSTER_OPTIONS_JSON)
    : undefined,
};
const redisProblem = getRedisSettingsProblem(redisSettings);
if (redisProblem) {
  console.error(redisProblem);
  process.exit(1);
}
const redis = createRedisClient(redisSettings);
const loader = createLoader({
  apiHost,
  apiKey,
  redis,
  storeId,
  environment,
  pollIntervalMs: env.REMOTE_SAVED_GROUPS_POLL_INTERVAL_MS
    ? parseInt(env.REMOTE_SAVED_GROUPS_POLL_INTERVAL_MS)
    : undefined,
});
void warnIfRedisCanEvict(redis, {
  info: (obj, msg) => console.info(msg, obj),
  warn: (obj, msg) => console.warn(msg, obj),
  error: (obj, msg) => console.error(msg, obj),
});
loader.start();

const shutdown = async () => {
  await loader.stop();
  redis.disconnect();
  process.exit(0);
};
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
