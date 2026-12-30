import http from "http";
import http2 from "http2";
import { AddressInfo } from "net";
import express from "express";
import { http2RequestHandler } from "../../http2";
import { featuresCache } from "../../services/cache";
import { eventStreamManager } from "../../services/eventStreamManager";
import readThroughCacheMiddleware from "./readThroughCacheMiddleware";

const store = new Map<string, unknown>();
jest.mock("../../services/cache", () => ({
  featuresCache: {
    get: async (k: string) =>
      store.has(k) ? { payload: store.get(k) } : undefined,
    set: async (k: string, v: unknown) => void store.set(k, v),
  },
}));
jest.mock("../../services/eventStreamManager", () => ({
  eventStreamManager: { publish: () => {} },
}));
jest.mock("../../services/registrar", () => ({
  registrar: { getConnection: () => undefined },
}));

test("a conditional cache miss still fills the cache", async () => {
  const upstreamIfNoneMatch: (string | undefined)[] = [];
  const upstream = http
    .createServer((req, res) => {
      upstreamIfNoneMatch.push(req.headers["if-none-match"]);
      if (req.headers["if-none-match"] === 'W/"v1"') {
        return res.writeHead(304).end();
      }
      res
        .writeHead(200, { "content-type": "application/json", etag: 'W/"v1"' })
        .end('{"features":{}}');
    })
    .listen(0);
  const app = express();
  app.get("/api/features/:key", async (req, res, next) => {
    res.locals.apiKey = req.params.key;
    const middleware = await readThroughCacheMiddleware({
      proxyTarget: `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`,
    });
    middleware(req, res, next);
  });
  const proxy = app.listen(0);

  try {
    const res = await fetch(
      `http://127.0.0.1:${(proxy.address() as AddressInfo).port}/api/features/sdk-x`,
      { headers: { "If-None-Match": 'W/"v1"' } },
    );

    expect(upstreamIfNoneMatch).toEqual([undefined]);
    expect(res.status).toBe(200);
    expect(store.get("sdk-x")).toEqual({ features: {} });
  } finally {
    upstream.close();
    proxy.close();
  }
});

test("a payload the cache failed to store is not published", async () => {
  const upstream = http
    .createServer((req, res) => {
      res
        .writeHead(200, { "content-type": "application/json" })
        .end('{"features":{"g":{}}}');
    })
    .listen(0);
  const app = express();
  app.get("/api/features/:key", async (req, res, next) => {
    res.locals.apiKey = req.params.key;
    const middleware = await readThroughCacheMiddleware({
      proxyTarget: `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`,
    });
    middleware(req, res, next);
  });
  const proxy = app.listen(0);
  jest
    .spyOn(featuresCache!, "set")
    .mockRejectedValueOnce(new Error("write rejected"));
  const publish = jest.spyOn(eventStreamManager!, "publish");

  try {
    const res = await fetch(
      `http://127.0.0.1:${(proxy.address() as AddressInfo).port}/api/features/sdk-fail`,
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ features: { g: {} } });
    expect(store.has("sdk-fail")).toBe(false);
    expect(publish).not.toHaveBeenCalled();
  } finally {
    publish.mockRestore();
    upstream.close();
    proxy.close();
  }
});

test("a cache miss over HTTP/2 is forwarded and answered", async () => {
  const upstreamHeaders: http.IncomingHttpHeaders[] = [];
  // Node's HTTP/1.1 server sends connection and keep-alive headers, which HTTP/2 forbids.
  const upstream = http
    .createServer((req, res) => {
      upstreamHeaders.push(req.headers);
      res
        .writeHead(200, { "content-type": "application/json" })
        .end('{"features":{"f":{}}}');
    })
    .listen(0);
  const app = express();
  app.get("/api/features/:key", async (req, res, next) => {
    res.locals.apiKey = req.params.key;
    const middleware = await readThroughCacheMiddleware({
      proxyTarget: `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`,
    });
    middleware(req, res, next);
  });
  const proxy = http2.createServer(http2RequestHandler(app)).listen(0);
  await new Promise((r) => proxy.once("listening", r));
  const client = http2.connect(
    `http://localhost:${(proxy.address() as AddressInfo).port}`,
  );

  try {
    const { status, body } = await new Promise<{
      status: number;
      body: string;
    }>((resolve, reject) => {
      const stream = client.request({ ":path": "/api/features/sdk-h2" });
      let status = 0;
      let body = "";
      stream.on("response", (h) => (status = Number(h[":status"])));
      stream.on("data", (d) => (body += d));
      stream.on("end", () => resolve({ status, body }));
      stream.on("error", reject);
      stream.setTimeout(2000, () => reject(new Error("timed out")));
    });

    expect(status).toBe(200);
    expect(JSON.parse(body)).toEqual({ features: { f: {} } });
    expect(store.get("sdk-h2")).toEqual({ features: { f: {} } });
    expect(
      Object.keys(upstreamHeaders[0]).filter((h) => h.startsWith(":")),
    ).toEqual([]);
  } finally {
    client.close();
    upstream.close();
    proxy.close();
  }
});
