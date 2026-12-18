import { ClusterNode, ClusterOptions } from "ioredis";
import {
  getRedisSettingsProblem,
  getStoreIdProblem,
} from "@growthbook/remote-saved-groups-redis-loader";

export interface RemoteSavedGroupsSettings {
  connectionUrl?: string;
  useCluster?: boolean;
  clusterRootNodesJSON?: ClusterNode[];
  clusterOptionsJSON?: ClusterOptions;
  /**
   * How long a lookup may take before it counts as failed: a whole number of
   * milliseconds from 1 to 2147483647.
   */
  timeoutMs?: number;
  /**
   * Answer remote evaluation with a 500 when a lookup fails or times out,
   * instead of evaluating the user as in no remote groups.
   */
  failOnLookupError?: boolean;
  /** Whether this instance runs the loader. */
  runLoader?: boolean;
  pollIntervalMs?: number;
  /**
   * How often to check Redis for member changes, to tell streaming
   * remote-eval clients to refetch. 0 turns the check off.
   */
  updateCheckIntervalMs?: number;
  /** Only run the loader: no proxying or evaluation. */
  loaderOnly?: boolean;
  /**
   * The data store's ID in load reports, such as `redis-us-east`. One per
   * Redis. Required when this instance runs the loader.
   */
  storeId?: string;
  /**
   * The GrowthBook environment this Redis serves, such as `staging`. The
   * loader loads each group's upload for it. Unset loads the default uploads.
   */
  environment?: string;
}

/** Whether this instance runs the loader. */
export function runsLoader(settings: RemoteSavedGroupsSettings): boolean {
  return !!(settings.runLoader || settings.loaderOnly);
}

// The longest delay Node's timers support. Node runs a longer one after 1 ms.
const MAX_TIMEOUT_MS = 2 ** 31 - 1;

/**
 * Reads a whole number of milliseconds from an environment variable.
 * Unset or empty gives undefined, for the default. Anything else that isn't
 * only digits gives NaN, so the settings check rejects it, instead of
 * parseInt reading "1e3" as 1.
 */
export function parseMilliseconds(
  value: string | undefined,
): number | undefined {
  const trimmed = value?.trim();
  if (!trimmed) return undefined;
  return /^\d+$/.test(trimmed) ? Number(trimmed) : NaN;
}

function getTimeoutProblem(settings: RemoteSavedGroupsSettings): string | null {
  const timeout = settings.timeoutMs;
  // Loader-only instances don't look groups up, so they don't use it.
  if (timeout === undefined || settings.loaderOnly) return null;
  if (Number.isInteger(timeout) && timeout >= 1 && timeout <= MAX_TIMEOUT_MS) {
    return null;
  }
  return `REMOTE_SAVED_GROUPS_TIMEOUT_MS: expected a whole number of milliseconds from 1 to ${MAX_TIMEOUT_MS}`;
}

/**
 * Throws at startup when settings are missing or invalid: the Redis to use,
 * the lookup timeout, and the store ID when this instance runs the loader.
 */
export function checkRemoteSavedGroupsSettings(
  settings: RemoteSavedGroupsSettings,
): void {
  const redisProblem = getRedisSettingsProblem({
    connectionUrl: settings.connectionUrl,
    useCluster: settings.useCluster,
    clusterRootNodes: settings.clusterRootNodesJSON,
  });
  if (redisProblem) throw new Error(redisProblem);
  const timeoutProblem = getTimeoutProblem(settings);
  if (timeoutProblem) throw new Error(timeoutProblem);
  const interval = settings.updateCheckIntervalMs;
  if (interval !== undefined && !(interval >= 0)) {
    throw new Error(
      "REMOTE_SAVED_GROUPS_UPDATE_CHECK_INTERVAL_MS: expected milliseconds, or 0 to turn it off",
    );
  }
  if (!runsLoader(settings)) return;
  const problem = getStoreIdProblem(settings.storeId);
  if (problem) {
    throw new Error(
      `REMOTE_SAVED_GROUPS_STORE_ID: ${problem}. The remote saved groups loader needs one ID per Redis; set REMOTE_SAVED_GROUPS_LOADER=false on instances that don't load.`,
    );
  }
}
