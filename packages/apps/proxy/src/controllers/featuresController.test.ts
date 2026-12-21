import http from "http";
import { AddressInfo } from "net";
import express from "express";
import { Context } from "../types";
import { featuresRouter } from "./featuresController";

const payload = {
  features: {
    parent: { defaultValue: true, metadata: { tags: ["shared"] } },
    child: {
      defaultValue: "off",
      metadata: { tags: ["svc"] },
      rules: [
        {
          parentConditions: [{ id: "parent", condition: { value: true } }],
          force: "on",
        },
      ],
    },
    other: { defaultValue: 1, metadata: { tags: ["other"] } },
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
jest.mock("../services/logger", () => ({
  __esModule: true,
  default: { warn() {}, info() {}, error() {}, debug() {} },
}));

let server: http.Server;
beforeAll(() => {
  const app = express();
  app.use("/", featuresRouter({ enableRemoteEval: true } as Context));
  server = http.createServer(app).listen(0);
});
afterAll(() => server.close());

const evaluate = async (scope?: unknown) => {
  const res = await fetch(
    `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/eval/sdk-a`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ attributes: { id: "u1" }, scope }),
    },
  );
  const body = await res.json();
  return { status: res.status, ids: Object.keys(body.features ?? {}), body };
};

describe("POST /api/eval/:apiKey scope", () => {
  test("returns every feature without a scope", async () => {
    const { status, ids } = await evaluate();
    expect(status).toBe(200);
    expect(ids.sort()).toEqual(["child", "other", "parent"]);
  });

  test("returns what the scope matches, with prerequisites", async () => {
    const byId = await evaluate({ include: { featureIds: ["child"] } });
    expect(byId.ids.sort()).toEqual(["child", "parent"]);
    expect(byId.body.features.child.defaultValue).toBe("on");

    const byTag = await evaluate({
      include: { tags: ["svc"] },
      prerequisites: "filter",
    });
    expect(byTag.ids).toEqual(["child"]);
    expect(byTag.body.features.child.defaultValue).toBe("on");
  });

  test.each([
    ["an unknown key", { featureKeys: ["child"] }],
    ["an unknown prerequisites mode", { prerequisites: "drop" }],
    ["more than 1,000 IDs", { include: { featureIds: Array(1001).fill("a") } }],
  ])("rejects %s", async (_, scope) => {
    expect((await evaluate(scope)).status).toBe(400);
  });
});
