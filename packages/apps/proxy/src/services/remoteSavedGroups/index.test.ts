import type { FeatureApiResponse } from "@growthbook/growthbook";
import { Context } from "../../types";

const hash: Record<string, string> = {};
const redis = {
  on: jest.fn(),
  hget: jest.fn(async (_key: string, field: string) => hash[field] ?? null),
  hgetall: jest.fn(async () => ({ ...hash })),
  smembers: jest.fn(async () => []),
};
jest.mock("@growthbook/remote-saved-groups-redis-loader", () => ({
  ...jest.requireActual("@growthbook/remote-saved-groups-redis-loader"),
  createRedisClient: () => redis,
  warnIfRedisCanEvict: async () => {},
}));

const payloads: Record<string, FeatureApiResponse> = {};
const getCached = jest.fn(async (apiKey: string) =>
  payloads[apiKey] ? { payload: payloads[apiKey] } : undefined,
);
jest.mock("../cache", () => ({
  featuresCache: { get: (apiKey: string) => getCached(apiKey) },
}));
const publishBeacon = jest.fn();
jest.mock("../eventStreamManager", () => ({
  eventStreamManager: {
    getSubscribedApiKeys: () => ["withGroups", "withoutGroups", "notCached"],
    publishBeacon: (apiKey: string) => publishBeacon(apiKey),
  },
}));
jest.mock("../registrar", () => ({
  registrar: {
    getAllConnections: () => ({
      withGroups: { remoteEvalEnabled: true },
      withoutGroups: { remoteEvalEnabled: true },
      notCached: { remoteEvalEnabled: true },
      unsubscribed: { remoteEvalEnabled: true },
    }),
  },
}));

import {
  initializeRemoteSavedGroups,
  prepareRemoteGroups,
  remoteGroupUpdateWatcher,
} from "./index";

function getWatcher() {
  if (!remoteGroupUpdateWatcher) throw new Error("No watcher");
  return remoteGroupUpdateWatcher;
}

describe("remote group change beacons", () => {
  beforeAll(() => {
    Object.assign(hash, {
      grp_1: "id",
      __updatedAt: "2026-01-01T00:00:00.000Z",
    });
    const withGroups = {
      features: {
        a: {
          rules: [{ condition: { __gb_remoteGroupIds: { $in: ["grp_1"] } } }],
        },
      },
      dateUpdated: "2025-01-01T00:00:00.000Z",
    };
    payloads.withGroups = withGroups;
    payloads.unsubscribed = withGroups;
    payloads.withoutGroups = { features: { b: { defaultValue: 1 } } };
    initializeRemoteSavedGroups({
      remoteSavedGroupsSettings: {
        engine: "redis",
        connectionUrl: "redis://localhost:6379",
        runLoader: false,
        timeoutMs: 50,
        updateCheckIntervalMs: 60000,
      },
    } as Context);
  });
  afterAll(() => remoteGroupUpdateWatcher?.stop());
  beforeEach(() => {
    publishBeacon.mockReset();
    getCached.mockClear();
  });

  it("refreshes the group state, then notifies subscribed clients", async () => {
    await getWatcher().check();
    const before = await prepareRemoteGroups(payloads.withGroups);
    expect(before?.dateUpdated?.startsWith("2026-01-01")).toBe(true);

    hash.__updatedAt = "2026-02-01T00:00:00.000Z";
    publishBeacon.mockClear();
    // What a client refetching right after the beacon would get
    const seen: (string | undefined)[] = [];
    publishBeacon.mockImplementation(async (apiKey: string) => {
      if (apiKey !== "withGroups") return;
      seen.push((await prepareRemoteGroups(payloads.withGroups))?.dateUpdated);
    });
    await getWatcher().check();
    expect(publishBeacon.mock.calls).toEqual([["withGroups"], ["notCached"]]);
    expect(getCached).not.toHaveBeenCalledWith("unsubscribed");
    await new Promise((resolve) => setImmediate(resolve));
    expect(seen[0]?.startsWith("2026-02-01")).toBe(true);
  });

  it("times out a read that never settles, and checks again next time", async () => {
    redis.hget.mockReturnValueOnce(new Promise<never>(() => {}));
    await getWatcher().check();
    expect(publishBeacon).not.toHaveBeenCalled();

    hash.__updatedAt = "2026-03-01T00:00:00.000Z";
    await getWatcher().check();
    expect(publishBeacon).toHaveBeenCalledWith("withGroups");
  });

  it("times out a cache read that never settles, and still sends the beacon", async () => {
    getCached.mockImplementation(async (apiKey: string) => {
      if (apiKey === "withGroups") return new Promise<never>(() => {});
      return payloads[apiKey] ? { payload: payloads[apiKey] } : undefined;
    });
    hash.__updatedAt = "2026-04-01T00:00:00.000Z";
    await getWatcher().check();
    expect(publishBeacon.mock.calls).toEqual([["withGroups"], ["notCached"]]);

    getCached.mockImplementation(async (apiKey: string) =>
      payloads[apiKey] ? { payload: payloads[apiKey] } : undefined,
    );
    publishBeacon.mockReset();
    hash.__updatedAt = "2026-05-01T00:00:00.000Z";
    await getWatcher().check();
    expect(publishBeacon.mock.calls).toEqual([["withGroups"], ["notCached"]]);
  });

  it("uses the new change time before this instance's watcher sees it", async () => {
    await getWatcher().check();
    await prepareRemoteGroups(payloads.withGroups);

    // Another instance's watcher sent the beacon; this one hasn't checked yet.
    hash.__updatedAt = "2026-06-01T00:00:00.000Z";
    const after = await prepareRemoteGroups(payloads.withGroups);
    expect(after?.dateUpdated?.startsWith("2026-06-01")).toBe(true);
  });

  describe("reads of the group state", () => {
    // Each test starts past the previous one's cached state.
    let offset = 0;
    let now: jest.SpyInstance<number, []> | undefined;
    const mockNow = () => {
      offset += 120_000;
      const start = Date.now() + offset;
      now = jest.spyOn(Date, "now").mockReturnValue(start);
      return { start, now };
    };
    beforeEach(() => redis.hgetall.mockClear());
    afterEach(() => now?.mockRestore());

    it("keeps a newer read when an older one fails", async () => {
      const { start, now } = mockNow();
      let fail: (err: Error) => void = () => {};
      redis.hgetall.mockReturnValueOnce(
        new Promise((_, reject) => (fail = reject)),
      );
      await prepareRemoteGroups(payloads.withGroups);
      // Read A's state expires, so read B starts, and Redis answers it.
      now.mockReturnValue(start + 31_000);
      await prepareRemoteGroups(payloads.withGroups);
      fail(new Error("connection lost"));
      await new Promise((resolve) => setImmediate(resolve));
      // Read A failing leaves read B cached, so this doesn't read Redis.
      await prepareRemoteGroups(payloads.withGroups);
      expect(redis.hgetall).toHaveBeenCalledTimes(2);
    });

    it("waits on the same Redis read after a timeout, and uses it once Redis answers", async () => {
      mockNow();
      let answer: (hash: Record<string, string>) => void = () => {};
      redis.hgetall.mockReturnValueOnce(
        new Promise((resolve) => (answer = resolve)),
      );
      const failed = jest.fn();
      await prepareRemoteGroups(payloads.withGroups, failed);
      expect(failed).toHaveBeenCalledTimes(1);

      const next = prepareRemoteGroups(payloads.withGroups, failed);
      answer({ ...hash, __updatedAt: "2026-06-01T00:00:00.000Z" });
      expect((await next)?.dateUpdated?.startsWith("2026-06-01")).toBe(true);
      expect(failed).toHaveBeenCalledTimes(1);
      expect(redis.hgetall).toHaveBeenCalledTimes(1);
    });

    it("gives each request its own timeout", async () => {
      mockNow();
      jest.useFakeTimers({ doNotFake: ["Date"] });
      try {
        let answer: (hash: Record<string, string>) => void = () => {};
        redis.hgetall.mockReturnValueOnce(
          new Promise((resolve) => (answer = resolve)),
        );
        const failed = jest.fn();
        const first = prepareRemoteGroups(payloads.withGroups, failed);
        await jest.advanceTimersByTimeAsync(30);
        const second = prepareRemoteGroups(payloads.withGroups, failed);
        // The first request times out at 50 ms. The second has until 80 ms.
        await jest.advanceTimersByTimeAsync(30);
        await first;
        expect(failed).toHaveBeenCalledTimes(1);
        answer({ ...hash });
        await second;
        expect(failed).toHaveBeenCalledTimes(1);
        expect(redis.hgetall).toHaveBeenCalledTimes(1);
      } finally {
        jest.useRealTimers();
      }
    });

    it("replaces a read that never settles after 30 seconds", async () => {
      const { start, now } = mockNow();
      redis.hgetall.mockReturnValueOnce(new Promise<never>(() => {}));
      const failed = jest.fn();
      await prepareRemoteGroups(payloads.withGroups, failed);
      now.mockReturnValue(start + 29_000);
      await prepareRemoteGroups(payloads.withGroups, failed);
      expect(failed).toHaveBeenCalledTimes(2);
      expect(redis.hgetall).toHaveBeenCalledTimes(1);

      now.mockReturnValue(start + 31_000);
      await prepareRemoteGroups(payloads.withGroups, failed);
      expect(failed).toHaveBeenCalledTimes(2);
      expect(redis.hgetall).toHaveBeenCalledTimes(2);
    });

    it("reads again after a change, even while an older read is pending", async () => {
      mockNow();
      redis.hgetall.mockReturnValueOnce(new Promise<never>(() => {}));
      await prepareRemoteGroups(payloads.withGroups);

      // The pending read may be from before the change, so it isn't reused.
      const updatedAt = hash.__updatedAt;
      hash.__updatedAt = "2026-07-01T00:00:00.000Z";
      await getWatcher().check();
      expect(redis.hgetall).toHaveBeenCalledTimes(2);
      expect(publishBeacon).toHaveBeenCalledWith("withGroups");
      const after = await prepareRemoteGroups(payloads.withGroups);
      expect(after?.dateUpdated?.startsWith("2026-07-01")).toBe(true);
      hash.__updatedAt = updatedAt;
    });
  });
});
