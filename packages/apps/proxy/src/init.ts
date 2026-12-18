import express from "express";
import dotenv from "dotenv";
import { createHttp2Server } from "./http2";
import { parseMilliseconds } from "./services/remoteSavedGroups/settings";
import {
  CacheEngine,
  Context,
  StickyBucketEngine,
  CacheRefreshStrategy,
  RemoteSavedGroupsEngine,
} from "./types";
dotenv.config({ path: "./.env.local" });

export const MAX_PAYLOAD_SIZE = "2mb";
// Matches GrowthBook's 16 MB SDK payload limit. Only for pushes from
// GrowthBook, which are signed; other routes keep the smaller limit.
export const MAX_FEATURES_PAYLOAD_SIZE = "16mb";

// MAX_PAYLOAD_SIZE used to cover pushes too, so it still applies to them when
// MAX_FEATURES_PAYLOAD_SIZE isn't set
export const getMaxFeaturesPayloadSize = () =>
  process.env.MAX_FEATURES_PAYLOAD_SIZE ??
  process.env.MAX_PAYLOAD_SIZE ??
  MAX_FEATURES_PAYLOAD_SIZE;

// "true"/"1" (case-insensitive) = true; unset/empty = defaultVal; anything else = false
const envBool = (val: string | undefined, defaultVal = false): boolean =>
  val === undefined || val === ""
    ? defaultVal
    : ["true", "1"].includes(val.toLowerCase());

export default async () => {
  const context: Partial<Context> = {
    growthbookApiHost: (process.env.GROWTHBOOK_API_HOST ?? "").replace(
      /\/*$/,
      "",
    ),
    secretApiKey: process.env.SECRET_API_KEY,
    environment: process.env.NODE_ENV as Context["environment"],
    enableAdmin: envBool(process.env.ENABLE_ADMIN),
    adminKey: process.env.ADMIN_KEY,
    multiOrg: envBool(process.env.MULTI_ORG),
    verboseDebugging: envBool(process.env.VERBOSE_DEBUGGING),
    maxPayloadSize: process.env.MAX_PAYLOAD_SIZE ?? MAX_PAYLOAD_SIZE,
    shutdownDelayMs: parseInt(process.env.SHUTDOWN_DELAY_MS ?? "0") || 0,
    // SDK Connections settings:
    createConnectionsFromEnv: envBool(
      process.env.CREATE_CONNECTIONS_FROM_ENV,
      true,
    ),
    pollForConnections: envBool(process.env.POLL_FOR_CONNECTIONS, true),
    connectionPollingFrequency: parseInt(
      process.env.CONNECTION_POLLING_FREQUENCY ?? "60000",
    ),
    // Cache settings:
    cacheSettings: {
      cacheEngine: (process.env.CACHE_ENGINE || "memory") as CacheEngine,
      staleTTL: parseInt(process.env.CACHE_STALE_TTL || "60"),
      expiresTTL:
        process.env.CACHE_EXPIRES_TTL === "never"
          ? "never"
          : parseInt(process.env.CACHE_EXPIRES_TTL || "3600"),
      allowStale: envBool(process.env.CACHE_ALLOW_STALE, true),
      cacheRefreshStrategy: (process.env.CACHE_REFRESH_STRATEGY ||
        "schedule") as CacheRefreshStrategy,
      connectionUrl: process.env.CACHE_CONNECTION_URL,
      useAdditionalMemoryCache: true,
      // Mongo only:
      databaseName: process.env.CACHE_DATABASE_NAME || undefined,
      collectionName: process.env.CACHE_COLLECTION_NAME || undefined,
      // Redis only - pub/sub:
      publishPayloadToChannel: envBool(process.env.PUBLISH_PAYLOAD_TO_CHANNEL),
      // Redis only - cluster:
      useCluster: envBool(process.env.USE_CLUSTER),
      clusterRootNodesJSON: process.env.CLUSTER_ROOT_NODES_JSON
        ? JSON.parse(process.env.CLUSTER_ROOT_NODES_JSON)
        : undefined,
      clusterOptionsJSON: process.env.CLUSTER_OPTIONS_JSON
        ? JSON.parse(process.env.CLUSTER_OPTIONS_JSON)
        : undefined,
      // Redis only - sentinel:
      useSentinel: envBool(process.env.USE_SENTINEL),
      sentinelConnectionOptionsJSON: process.env
        .SENTINEL_CONNECTION_OPTIONS_JSON
        ? JSON.parse(process.env.SENTINEL_CONNECTION_OPTIONS_JSON)
        : undefined,
    },
    // SSE settings:
    enableEventStream: envBool(process.env.ENABLE_EVENT_STREAM, true),
    enableEventStreamHeaders: envBool(
      process.env.ENABLE_EVENT_STREAM_HEADERS,
      true,
    ),
    eventStreamMaxDurationMs: parseInt(
      process.env.EVENT_STREAM_MAX_DURATION_MS ?? "60000",
    ),
    eventStreamPingIntervalMs: parseInt(
      process.env.EVENT_STREAM_PING_INTERVAL_MS ?? "30000",
    ),
    // Remote eval settings:
    enableRemoteEval: envBool(process.env.ENABLE_REMOTE_EVAL, true),
    // Sticky Bucket settings (for remote eval):
    enableStickyBucketing: envBool(process.env.ENABLE_STICKY_BUCKETING),
    stickyBucketSettings: {
      engine: (process.env.STICKY_BUCKET_ENGINE ||
        "none") as StickyBucketEngine,
      connectionUrl: process.env.STICKY_BUCKET_CONNECTION_URL,
      // Redis only - cluster:
      useCluster: envBool(process.env.STICKY_BUCKET_USE_CLUSTER),
      clusterRootNodesJSON: process.env.STICKY_BUCKET_CLUSTER_ROOT_NODES_JSON
        ? JSON.parse(process.env.STICKY_BUCKET_CLUSTER_ROOT_NODES_JSON)
        : undefined,
      clusterOptionsJSON: process.env.STICKY_BUCKET_CLUSTER_OPTIONS_JSON
        ? JSON.parse(process.env.STICKY_BUCKET_CLUSTER_OPTIONS_JSON)
        : undefined,
      ttl: process.env.STICKY_BUCKET_TTL
        ? parseInt(process.env.STICKY_BUCKET_TTL)
        : undefined,
    },
    // Remote saved group settings (lookups for remote eval, and the loader):
    enableRemoteSavedGroups: envBool(process.env.ENABLE_REMOTE_SAVED_GROUPS),
    remoteSavedGroupsSettings: {
      engine: (process.env.REMOTE_SAVED_GROUPS_ENGINE ||
        "redis") as RemoteSavedGroupsEngine,
      // No default: remote saved groups need their own Redis, not a cache's.
      connectionUrl: process.env.REMOTE_SAVED_GROUPS_CONNECTION_URL,
      useCluster: envBool(process.env.REMOTE_SAVED_GROUPS_USE_CLUSTER),
      clusterRootNodesJSON: process.env
        .REMOTE_SAVED_GROUPS_CLUSTER_ROOT_NODES_JSON
        ? JSON.parse(process.env.REMOTE_SAVED_GROUPS_CLUSTER_ROOT_NODES_JSON)
        : undefined,
      clusterOptionsJSON: process.env.REMOTE_SAVED_GROUPS_CLUSTER_OPTIONS_JSON
        ? JSON.parse(process.env.REMOTE_SAVED_GROUPS_CLUSTER_OPTIONS_JSON)
        : undefined,
      timeoutMs: parseMilliseconds(process.env.REMOTE_SAVED_GROUPS_TIMEOUT_MS),
      failOnLookupError: envBool(
        process.env.REMOTE_SAVED_GROUPS_FAIL_ON_LOOKUP_ERROR,
      ),
      runLoader: envBool(process.env.REMOTE_SAVED_GROUPS_LOADER, true),
      pollIntervalMs: parseInt(
        process.env.REMOTE_SAVED_GROUPS_POLL_INTERVAL_MS ?? "300000",
      ),
      updateCheckIntervalMs: parseInt(
        process.env.REMOTE_SAVED_GROUPS_UPDATE_CHECK_INTERVAL_MS ?? "5000",
      ),
      loaderOnly: envBool(process.env.REMOTE_SAVED_GROUPS_LOADER_ONLY),
      storeId: process.env.REMOTE_SAVED_GROUPS_STORE_ID,
      environment: process.env.REMOTE_SAVED_GROUPS_ENVIRONMENT || undefined,
    },
  };

  // Express configuration consts:
  const USE_HTTP2 = envBool(process.env.USE_HTTP2);
  const HTTPS_CERT = process.env.HTTPS_CERT;
  const HTTPS_KEY = process.env.HTTPS_KEY;

  // Must exceed the fronting LB's idle timeout (ALB defaults to 60s, nginx defaults to 75s) or the LB
  // reuses connections we already closed, causing spurious 502s.
  const KEEP_ALIVE_TIMEOUT_MS = process.env.KEEP_ALIVE_TIMEOUT_MS
    ? parseInt(process.env.KEEP_ALIVE_TIMEOUT_MS)
    : 90_000;
  const HEADERS_TIMEOUT_MS = process.env.HEADERS_TIMEOUT_MS
    ? parseInt(process.env.HEADERS_TIMEOUT_MS)
    : undefined;

  function getPort() {
    if (process.env.PORT) {
      const port = parseInt(process.env.PORT);
      if (!isNaN(port) && port > 0) {
        return port;
      }
    }
    return 3300;
  }
  const PROXY_PORT = getPort();

  // Start Express
  const app = express();
  /* eslint-disable @typescript-eslint/no-explicit-any */
  let server: any = null;

  // Start app
  if (USE_HTTP2) {
    server = createHttp2Server(app, { key: HTTPS_KEY, cert: HTTPS_CERT });
    server.listen(PROXY_PORT, () => {
      console.info(`GrowthBook proxy running over HTTP2, port ${PROXY_PORT}`);
    });
  } else {
    server = app.listen(PROXY_PORT, () => {
      console.info(`GrowthBook proxy running over HTTP1.1, port ${PROXY_PORT}`);
    });
  }

  // Configure HTTP/1.1 timeouts, including HTTP/1.1 connections accepted by the
  // HTTP/2-enabled listener. These properties do not control HTTP/2 sessions.
  // Behind a load balancer, keep the proxy's HTTP/1.1 idle keep-alive timeout
  // longer than the balancer's to avoid closing a pooled connection while the
  // balancer dispatches a request onto it, which can cause a 502.
  if (KEEP_ALIVE_TIMEOUT_MS && KEEP_ALIVE_TIMEOUT_MS > 0) {
    server.keepAliveTimeout = KEEP_ALIVE_TIMEOUT_MS;
  }
  if (HEADERS_TIMEOUT_MS && HEADERS_TIMEOUT_MS > 0) {
    server.headersTimeout = HEADERS_TIMEOUT_MS;
  }

  return { app, server, context };
};
