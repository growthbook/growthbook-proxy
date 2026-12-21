import http from "http";
import { AddressInfo } from "net";
import express from "express";
import { Context } from "../types";

const hash: Record<string, string> = {
  grp_1: "id",
  __updatedAt: "2026-01-01T00:00:00.000Z",
};
const redis = {
  on: jest.fn(),
  hget: jest.fn(async () => null),
  hgetall: jest.fn(async () => ({ ...hash })),
  smembers: jest.fn(async (key: string) =>
    key === "gb:member:id:member" ? ["grp_1"] : [],
  ),
};
jest.mock("@growthbook/remote-saved-groups-redis-loader", () => ({
  ...jest.requireActual("@growthbook/remote-saved-groups-redis-loader"),
  createRedisClient: () => redis,
  warnIfRedisCanEvict: async () => {},
}));

const payload = {
  dateUpdated: "2026-01-01T00:00:00.000Z",
  features: {
    plain: { defaultValue: "plain" },
    promo: {
      defaultValue: false,
      rules: [
        {
          key: "promo",
          variations: [false, true],
          hashAttribute: "id",
        },
      ],
    },
    inGroup: {
      defaultValue: "out",
      rules: [
        {
          condition: {
            __gb_remoteGroupIds: { $in: ["grp_1"], $exists: true },
          },
          force: "in",
        },
      ],
    },
    notInGroup: {
      defaultValue: "default",
      rules: [
        {
          condition: {
            __gb_remoteGroupIds: { $nin: ["grp_1"], $exists: true },
          },
          force: "out",
        },
      ],
    },
  },
};
jest.mock("../services/cache", () => ({
  featuresCache: { get: async () => ({ payload }) },
}));
jest.mock("../services/registrar", () => ({
  registrar: {
    growthbookApiHost: "http://growthbook.test",
    getConnection: () => ({ remoteEvalEnabled: true, connected: true }),
  },
}));
const mockStickyBuckets = {
  getAllAssignments: jest.fn(async () => ({})),
  getAssignments: jest.fn(async () => null),
  saveAssignments: jest.fn(async () => {}),
};
jest.mock("../services/stickyBucket", () => ({
  stickyBucketService: mockStickyBuckets,
}));
jest.mock("../services/logger", () => ({
  __esModule: true,
  default: { warn() {}, info() {}, error() {}, debug() {} },
}));

import { initializeRemoteSavedGroups } from "../services/remoteSavedGroups";
import { featuresRouter } from "./featuresController";

const makeContext = (failOnLookupError?: boolean): Context =>
  ({
    enableRemoteEval: true,
    enableRemoteSavedGroups: true,
    remoteSavedGroupsSettings: {
      engine: "redis",
      connectionUrl: "redis://localhost:6379",
      runLoader: false,
      timeoutMs: 50,
      updateCheckIntervalMs: 0,
      failOnLookupError,
    },
  }) as Context;

let server: http.Server;
beforeAll(() => {
  const app = express();
  const defaults = makeContext();
  initializeRemoteSavedGroups(defaults);
  app.use("/default", featuresRouter(defaults));

  const failOnError = makeContext(true);
  initializeRemoteSavedGroups(failOnError);
  app.use("/", featuresRouter(failOnError));
  server = http.createServer(app).listen(0);
});
afterAll(() => server.close());

const evaluate = async (id: string, scope?: object, path = "") => {
  const res = await fetch(
    `http://127.0.0.1:${(server.address() as AddressInfo).port}${path}/api/eval/sdk-a`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ attributes: { id }, scope }),
    },
  );
  const body = await res.json();
  return {
    status: res.status,
    body,
    value: body.features?.inGroup?.defaultValue,
  };
};
const failed = { status: 500, error: "Remote saved group lookup failed" };

const expectNoStickyBucketAccess = () => {
  expect(mockStickyBuckets.getAllAssignments).not.toHaveBeenCalled();
  expect(mockStickyBuckets.saveAssignments).not.toHaveBeenCalled();
};

// Each test starts past the previous test's 30-second cache lifetime.
let clockOffset = 0;
beforeEach(() => {
  jest.clearAllMocks();
  clockOffset += 120_000;
  jest.spyOn(Date, "now").mockReturnValue(Date.now() + clockOffset);
});
afterEach(() => jest.restoreAllMocks());

describe("POST /api/eval/:apiKey with failOnLookupError", () => {
  test("answers 500 when the read of loaded groups fails", async () => {
    redis.hgetall.mockRejectedValueOnce(new Error("connection lost"));
    const { status, body } = await evaluate("member");
    expect(status).toBe(500);
    expect(body).toEqual(failed);
    expectNoStickyBucketAccess();
  });

  test("answers 500 when a lookup fails or times out", async () => {
    redis.smembers.mockRejectedValueOnce(new Error("connection lost"));
    expect((await evaluate("member")).body).toEqual(failed);

    redis.smembers.mockReturnValueOnce(new Promise<never>(() => {}));
    expect((await evaluate("member")).body).toEqual(failed);
    expectNoStickyBucketAccess();
  });

  test("answers 500 while a read of the loaded groups hangs, and 200 once it's replaced", async () => {
    const start = Date.now();
    redis.hgetall.mockReturnValueOnce(new Promise<never>(() => {}));
    expect((await evaluate("member")).body).toEqual(failed);
    // The read is still pending, so this waits on it instead of reading again.
    expect((await evaluate("member")).body).toEqual(failed);
    expect(redis.hgetall).toHaveBeenCalledTimes(1);
    // A read pending for over 30 seconds is replaced.
    jest.mocked(Date.now).mockReturnValue(start + 31_000);
    expect(await evaluate("member")).toMatchObject({
      status: 200,
      value: "in",
    });
  });

  // The Proxy reads the groups the whole payload uses, and the evaluator
  // looks up groups that features outside the scope use.
  test("answers 500 to a scoped request when only features outside the scope use remote groups", async () => {
    const scope = { include: { featureIds: ["plain"] } };
    redis.hgetall.mockRejectedValueOnce(new Error("connection lost"));
    expect((await evaluate("member", scope)).body).toEqual(failed);
    expect(redis.hgetall).toHaveBeenCalledTimes(1);

    redis.smembers.mockRejectedValueOnce(new Error("connection lost"));
    expect((await evaluate("member", scope)).body).toEqual(failed);
    expect(redis.smembers).toHaveBeenCalledTimes(1);

    const { status, body } = await evaluate("member", scope);
    expect(status).toBe(200);
    expect(Object.keys(body.features)).toEqual(["plain"]);
  });

  test("evaluates members and non-members as before", async () => {
    expect(await evaluate("member")).toMatchObject({
      status: 200,
      value: "in",
      body: { features: { notInGroup: { defaultValue: "default" } } },
    });
    expect(await evaluate("other")).toMatchObject({
      status: 200,
      value: "out",
      body: { features: { notInGroup: { defaultValue: "out" } } },
    });
    expect(mockStickyBuckets.getAllAssignments).toHaveBeenCalled();
    expect(mockStickyBuckets.saveAssignments).toHaveBeenCalled();
  });

  test("answers 200 and skips the rules for a group that hasn't loaded", async () => {
    redis.hgetall.mockResolvedValueOnce({ __updatedAt: hash.__updatedAt });
    expect(await evaluate("member")).toMatchObject({
      status: 200,
      value: "out",
      body: { features: { notInGroup: { defaultValue: "default" } } },
    });
    expect(redis.smembers).not.toHaveBeenCalled();
  });
});

describe("POST /api/eval/:apiKey without failOnLookupError", () => {
  test("skips remote group rules after a failed lookup and reserves 500 for the opted-in route", async () => {
    redis.smembers.mockRejectedValueOnce(new Error("connection lost"));
    const defaultResponse = await evaluate("member", undefined, "/default");
    expect(defaultResponse).toMatchObject({
      status: 200,
      value: "out",
      body: { features: { notInGroup: { defaultValue: "default" } } },
    });
    expect(defaultResponse.body).not.toHaveProperty("dateUpdated");

    redis.smembers.mockRejectedValueOnce(new Error("connection lost"));
    expect(await evaluate("member")).toMatchObject({
      status: 500,
      body: failed,
    });
  });

  test("blocks remote group rules and keeps the payload date when the metadata read fails", async () => {
    redis.hgetall.mockRejectedValueOnce(new Error("connection lost"));
    expect(await evaluate("member", undefined, "/default")).toMatchObject({
      status: 200,
      value: "out",
      body: {
        dateUpdated: payload.dateUpdated,
        features: { notInGroup: { defaultValue: "default" } },
      },
    });
  });
});
