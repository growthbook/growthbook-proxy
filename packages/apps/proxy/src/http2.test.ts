import http from "node:http";
import http2 from "node:http2";
import { AddressInfo } from "node:net";
import express from "express";
import { http2RequestHandler } from "./http2";

type Reply = {
  status: number;
  headers: Record<string, unknown>;
  body: string;
};

function buildApp() {
  const app = express();
  const router = express.Router();
  router.get("/echo/:id", (req, res) => {
    res.json({
      method: req.method,
      url: req.url,
      originalUrl: req.originalUrl,
      id: req.params.id,
      host: req.get("host"),
      hostname: req.hostname,
      pseudoHeaders: Object.keys(req.headers).filter((h) => h.startsWith(":")),
    });
  });
  router.post("/body", express.json({ limit: "1kb" }), (req, res) => {
    res.json({ body: req.body ?? null });
  });
  router.get("/sse", (req, res) => {
    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    });
    res.flushHeaders();
    res.write("data: one\n\n");
    setTimeout(() => {
      res.write("data: two\n\n");
      res.end();
    }, 20);
  });
  router.get("/http1-headers", (req, res) => {
    res.setHeader("Connection", "keep-alive");
    res.setHeader("Keep-Alive", "timeout=5");
    res.setHeader("Transfer-Encoding", "chunked");
    res.statusMessage = "OK";
    res.set("x-kept", "yes").status(201).send("done");
  });
  app.use("/mounted", router);
  app.use((req, res) => {
    res.status(404).json({ message: "Not found" });
  });
  return app;
}

let h2Server: http2.Http2Server;
let h1Server: http.Server;
let client: http2.ClientHttp2Session;
const warnings: string[] = [];
const onWarning = (w: Error) => warnings.push(w.message);

beforeAll(async () => {
  const handler = http2RequestHandler(buildApp());
  h2Server = http2.createServer(handler);
  h1Server = http.createServer(handler);
  await new Promise<void>((r) => h2Server.listen(0, r));
  await new Promise<void>((r) => h1Server.listen(0, r));
  client = http2.connect(
    `http://localhost:${(h2Server.address() as AddressInfo).port}`,
  );
  process.on("warning", onWarning);
});

afterAll(async () => {
  process.off("warning", onWarning);
  client.close();
  await new Promise((r) => h2Server.close(r));
  await new Promise((r) => h1Server.close(r));
});

beforeEach(() => {
  warnings.length = 0;
});

function h2Request(
  path: string,
  {
    method = "GET",
    headers = {},
    chunks,
  }: {
    method?: string;
    headers?: Record<string, string>;
    chunks?: string[];
  } = {},
): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const stream = client.request(
      { ":method": method, ":path": path, ...headers },
      { endStream: !chunks },
    );
    let status = 0;
    let responseHeaders: Record<string, unknown> = {};
    let body = "";
    stream.on("response", (h) => {
      status = Number(h[":status"]);
      responseHeaders = h;
    });
    stream.on("data", (d) => (body += d));
    stream.on("end", () => resolve({ status, headers: responseHeaders, body }));
    stream.on("error", reject);
    stream.setTimeout(2000, () => reject(new Error(`${path} timed out`)));
    if (chunks) {
      for (const chunk of chunks) stream.write(chunk);
      stream.end();
    }
  });
}

describe("http2RequestHandler over HTTP/2", () => {
  test("routes mounted paths and presents HTTP/1-style headers", async () => {
    const res = await h2Request("/mounted/echo/42?x=1");
    expect(res.status).toBe(200);
    const port = (h2Server.address() as AddressInfo).port;
    expect(JSON.parse(res.body)).toEqual({
      method: "GET",
      url: "/echo/42?x=1",
      originalUrl: "/mounted/echo/42?x=1",
      id: "42",
      host: `localhost:${port}`,
      hostname: "localhost",
      pseudoHeaders: [],
    });
  });

  test("parses a JSON body sent without content-length", async () => {
    const res = await h2Request("/mounted/body", {
      method: "POST",
      headers: { "content-type": "application/json" },
      chunks: ['{"attributes":', '{"id":"u1"}}'],
    });
    expect(JSON.parse(res.body)).toEqual({
      body: { attributes: { id: "u1" } },
    });
  });

  test("parses a JSON body sent with content-length", async () => {
    const payload = '{"attributes":{"id":"u2"}}';
    const res = await h2Request("/mounted/body", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "content-length": String(payload.length),
      },
      chunks: [payload],
    });
    expect(JSON.parse(res.body)).toEqual({
      body: { attributes: { id: "u2" } },
    });
  });

  test("rejects a body over the limit without a content-length", async () => {
    const res = await h2Request("/mounted/body", {
      method: "POST",
      headers: { "content-type": "application/json" },
      chunks: [`{"pad":"${"x".repeat(2000)}"}`],
    });
    expect(res.status).toBe(413);
  });

  test("streams SSE and drops the Connection header", async () => {
    const res = await h2Request("/mounted/sse");
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toBe("text/event-stream");
    expect(res.headers.connection).toBeUndefined();
    expect(res.body).toBe("data: one\n\ndata: two\n\n");
  });

  test("drops HTTP/1-only response headers instead of failing the response", async () => {
    const res = await h2Request("/mounted/http1-headers");
    expect(res.status).toBe(201);
    expect(res.body).toBe("done");
    expect(res.headers["x-kept"]).toBe("yes");
    expect(res.headers["keep-alive"]).toBeUndefined();
    expect(res.headers["transfer-encoding"]).toBeUndefined();
  });

  test("falls through to the app's 404 handler", async () => {
    const res = await h2Request("/nope");
    expect(res.status).toBe(404);
    expect(JSON.parse(res.body)).toEqual({ message: "Not found" });
  });

  test("emits no Node warnings", async () => {
    await h2Request("/mounted/sse");
    await h2Request("/mounted/http1-headers");
    expect(warnings).toEqual([]);
  });
});

describe("http2RequestHandler over HTTP/1.1", () => {
  test("serves the same app unchanged", async () => {
    const port = (h1Server.address() as AddressInfo).port;
    const echo = await fetch(`http://127.0.0.1:${port}/mounted/echo/7`);
    expect((await echo.json()).url).toBe("/echo/7");

    const body = await fetch(`http://127.0.0.1:${port}/mounted/body`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: '{"a":1}',
    });
    expect(await body.json()).toEqual({ body: { a: 1 } });

    const sse = await fetch(`http://127.0.0.1:${port}/mounted/sse`);
    expect(await sse.text()).toBe("data: one\n\ndata: two\n\n");
  });
});
