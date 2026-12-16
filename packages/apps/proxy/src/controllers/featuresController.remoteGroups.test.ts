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
  features: {
    promo: {
      defaultValue: false,
      rules: [
        {
          key: "promo",
          variations: [false, true],
          hashAttribute: "id",
          condition: { __gb_remoteGroupIds: { $nin: ["grp_1"] } },
        },
      ],
    },
    inGroup: {
      defaultValue: "out",
      rules: [
        {
          condition: { __gb_remoteGroupIds: { $in: ["grp_1"] } },
          force: "in",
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

const initialize = (failOnLookupError: boolean) =>
  initializeRemoteSavedGroups({
    remoteSavedGroupsSettings: {
      engine: "redis",
      connectionUrl: "redis://localhost:6379",
      runLoader: false,
      timeoutMs: 50,
      updateCheckIntervalMs: 0,
      failOnLookupError,
    },
  } as Context);

let server: http.Server;
beforeAll(() => {
  const app = express();
  app.use("/", featuresRouter({ enableRemoteEval: true } as Context));
  server = http.createServer(app).listen(0);
});
afterAll(() => server.close());

const evaluate = async (id: string) => {
  const res = await fetch(
    `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/eval/sdk-a`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ attributes: { id } }),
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

describe("POST /api/eval/:apiKey with failOnLookupError", () => {
  beforeAll(() => initialize(true));
  beforeEach(() => jest.clearAllMocks());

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

  test("reads the loaded groups again after a read times out", async () => {
    // Past the cached group state's 30-second lifetime, so this reads Redis.
    const now = jest.spyOn(Date, "now").mockReturnValue(Date.now() + 60_000);
    redis.hgetall.mockReturnValueOnce(new Promise<never>(() => {}));
    expect((await evaluate("member")).body).toEqual(failed);
    expect(await evaluate("member")).toMatchObject({
      status: 200,
      value: "in",
    });
    now.mockRestore();
  });

  test("evaluates members and non-members as before", async () => {
    expect(await evaluate("member")).toMatchObject({
      status: 200,
      value: "in",
    });
    expect(await evaluate("other")).toMatchObject({
      status: 200,
      value: "out",
    });
    expect(mockStickyBuckets.getAllAssignments).toHaveBeenCalled();
    expect(mockStickyBuckets.saveAssignments).toHaveBeenCalled();
  });
});

describe("POST /api/eval/:apiKey without failOnLookupError", () => {
  beforeAll(() => initialize(false));

  test("evaluates the user as in no remote groups when a lookup fails", async () => {
    redis.smembers.mockRejectedValueOnce(new Error("connection lost"));
    expect(await evaluate("member")).toMatchObject({
      status: 200,
      value: "out",
    });
  });
});
