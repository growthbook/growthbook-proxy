import { checkRemoteSavedGroupsSettings, parseMilliseconds } from "./settings";

const redis = { connectionUrl: "redis://groups.internal:6379" };

describe("checkRemoteSavedGroupsSettings", () => {
  it("requires a Redis URL, with no fallback to the cache's", () => {
    expect(() => checkRemoteSavedGroupsSettings({ runLoader: false })).toThrow(
      "REMOTE_SAVED_GROUPS_CONNECTION_URL is required",
    );
  });

  it("requires root nodes for Redis Cluster", () => {
    expect(() =>
      checkRemoteSavedGroupsSettings({ useCluster: true, runLoader: false }),
    ).toThrow("REMOTE_SAVED_GROUPS_CLUSTER_ROOT_NODES_JSON is required");
    expect(() =>
      checkRemoteSavedGroupsSettings({
        useCluster: true,
        clusterRootNodesJSON: [{ host: "node-1", port: 7000 }],
        runLoader: false,
      }),
    ).not.toThrow();
  });

  it("requires a store ID when the loader runs", () => {
    expect(() =>
      checkRemoteSavedGroupsSettings({ ...redis, runLoader: true }),
    ).toThrow("REMOTE_SAVED_GROUPS_STORE_ID: it's required");
    expect(() =>
      checkRemoteSavedGroupsSettings({
        ...redis,
        loaderOnly: true,
        storeId: "",
      }),
    ).toThrow("REMOTE_SAVED_GROUPS_STORE_ID: it's required");
  });

  it("rejects store IDs over 100 characters", () => {
    expect(() =>
      checkRemoteSavedGroupsSettings({
        ...redis,
        runLoader: true,
        storeId: "x".repeat(101),
      }),
    ).toThrow("longer than 100 characters");
  });

  it("accepts a store ID when the loader runs", () => {
    expect(() =>
      checkRemoteSavedGroupsSettings({
        ...redis,
        runLoader: true,
        storeId: "redis-us-east",
      }),
    ).not.toThrow();
  });

  it("doesn't need a store ID without the loader", () => {
    expect(() =>
      checkRemoteSavedGroupsSettings({ ...redis, runLoader: false }),
    ).not.toThrow();
  });

  it("accepts a whole number of milliseconds from 1 to 2147483647 as the timeout", () => {
    for (const timeoutMs of [undefined, 1, 1000, 2147483647]) {
      expect(() =>
        checkRemoteSavedGroupsSettings({ ...redis, timeoutMs }),
      ).not.toThrow();
    }
  });

  it("rejects other timeouts", () => {
    for (const timeoutMs of [NaN, 0, -1, 1.5, 2147483648, Infinity]) {
      expect(() =>
        checkRemoteSavedGroupsSettings({ ...redis, timeoutMs }),
      ).toThrow(
        "REMOTE_SAVED_GROUPS_TIMEOUT_MS: expected a whole number of milliseconds from 1 to 2147483647",
      );
    }
  });

  it("ignores the timeout in loader-only mode, which doesn't look groups up", () => {
    for (const timeoutMs of [NaN, 0]) {
      expect(() =>
        checkRemoteSavedGroupsSettings({
          ...redis,
          loaderOnly: true,
          storeId: "redis-us-east",
          timeoutMs,
        }),
      ).not.toThrow();
    }
  });

  it("rejects an update check interval that isn't a number", () => {
    expect(() =>
      checkRemoteSavedGroupsSettings({ ...redis, updateCheckIntervalMs: NaN }),
    ).toThrow("REMOTE_SAVED_GROUPS_UPDATE_CHECK_INTERVAL_MS");
    expect(() =>
      checkRemoteSavedGroupsSettings({ ...redis, updateCheckIntervalMs: 0 }),
    ).not.toThrow();
  });
});

describe("parseMilliseconds", () => {
  it("gives undefined when unset or empty, for the default", () => {
    expect(parseMilliseconds(undefined)).toBeUndefined();
    expect(parseMilliseconds("")).toBeUndefined();
    expect(parseMilliseconds("  ")).toBeUndefined();
  });

  it("reads whole numbers of milliseconds", () => {
    expect(parseMilliseconds("1000")).toBe(1000);
    expect(parseMilliseconds(" 250 ")).toBe(250);
    expect(parseMilliseconds("2147483648")).toBe(2147483648);
  });

  it("gives NaN for anything else, so the settings check rejects it", () => {
    for (const value of ["1e3", "1000ms", "-1", "1.5", "0x10", "abc"]) {
      expect(parseMilliseconds(value)).toBeNaN();
    }
  });
});
