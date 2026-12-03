import http2 from "node:http2";
import type {
  IncomingHttpHeaders,
  IncomingMessage,
  ServerResponse,
} from "node:http";
import type { Express } from "express";

// HTTP/2 forbids these; Node throws on them when the response is sent.
const HTTP1_ONLY_HEADERS = new Set([
  "connection",
  "keep-alive",
  "proxy-connection",
  "transfer-encoding",
  "upgrade",
]);

const http1Headers = Symbol("http1Headers");
type Http2Request = http2.Http2ServerRequest & {
  [http1Headers]?: IncomingHttpHeaders;
};
type OutgoingHeaders = Record<string, string | number | string[] | undefined>;

const nativeHeaders = Object.getOwnPropertyDescriptor(
  http2.Http2ServerRequest.prototype,
  "headers",
)?.get;

// The headers Express middleware expects from HTTP/1.1, as spdy presented them.
function toHttp1Headers(req: http2.Http2ServerRequest): IncomingHttpHeaders {
  const native: IncomingHttpHeaders = nativeHeaders?.call(req) ?? {};
  const headers: IncomingHttpHeaders = {};
  for (const [name, value] of Object.entries(native)) {
    if (!name.startsWith(":")) headers[name] = value;
  }
  headers.host ??= native[":authority"] as string | undefined;
  // HTTP/2 needn't declare a body's length, but body parsers and http-proxy ignore a body nobody declared.
  if (!req.stream.endAfterHeaders && headers["content-length"] === undefined) {
    headers["transfer-encoding"] = "chunked";
  }
  return headers;
}

function withoutHttp1OnlyHeaders(headers: OutgoingHeaders): OutgoingHeaders {
  return Object.fromEntries(
    Object.entries(headers).filter(
      ([name]) => !HTTP1_ONLY_HEADERS.has(name.toLowerCase()),
    ),
  );
}

// Copies Express's request or response methods onto a prototype based on the http2 class.
function rebase(expressProto: object, base: object): object {
  const proto = Object.create(base);
  for (const key of Reflect.ownKeys(expressProto)) {
    const descriptor = Object.getOwnPropertyDescriptor(expressProto, key);
    if (descriptor) Object.defineProperty(proto, key, descriptor);
  }
  return proto;
}

function http2RequestPrototype(expressRequest: object): object {
  const proto = rebase(expressRequest, http2.Http2ServerRequest.prototype);
  Object.defineProperty(proto, "headers", {
    configurable: true,
    get(this: Http2Request) {
      return (this[http1Headers] ??= toHttp1Headers(this));
    },
    set(this: Http2Request, value: IncomingHttpHeaders) {
      this[http1Headers] = value;
    },
  });
  return proto;
}

function http2ResponsePrototype(expressResponse: object): object {
  const proto = rebase(expressResponse, http2.Http2ServerResponse.prototype);
  const { setHeader, writeHead } = http2.Http2ServerResponse.prototype;
  Object.defineProperties(proto, {
    setHeader: {
      configurable: true,
      writable: true,
      value(
        this: http2.Http2ServerResponse,
        name: string,
        value: string | number | readonly string[],
      ) {
        if (HTTP1_ONLY_HEADERS.has(name.toLowerCase())) return this;
        return setHeader.call(this, name, value);
      },
    },
    writeHead: {
      configurable: true,
      writable: true,
      value(
        this: http2.Http2ServerResponse,
        statusCode: number,
        ...rest: unknown[]
      ) {
        const args = rest.map((arg) =>
          arg && typeof arg === "object" && !Array.isArray(arg)
            ? withoutHttp1OnlyHeaders(arg as OutgoingHeaders)
            : arg,
        );
        return (writeHead as (...a: unknown[]) => unknown).call(
          this,
          statusCode,
          ...args,
        );
      },
    },
    // HTTP/2 has no reason phrase; Node warns on every write.
    statusMessage: {
      configurable: true,
      get: () => "",
      set() {},
    },
  });
  return proto;
}

type ExpressInternals = Express & {
  handle: (req: unknown, res: unknown) => void;
};

// Express rebases requests onto HTTP/1 prototypes, so HTTP/2 ones go to a view of the same app built on the http2 classes.
export function http2RequestHandler(app: Express) {
  const h2App = Object.create(app) as ExpressInternals;
  const appProperty = {
    app: { configurable: true, enumerable: true, writable: true, value: app },
  };
  h2App.request = Object.create(
    http2RequestPrototype(Object.getPrototypeOf(app.request)),
    appProperty,
  );
  h2App.response = Object.create(
    http2ResponsePrototype(Object.getPrototypeOf(app.response)),
    appProperty,
  );

  return (
    req: http2.Http2ServerRequest | IncomingMessage,
    res: http2.Http2ServerResponse | ServerResponse,
  ) => {
    if (req.httpVersionMajor === 2) h2App.handle(req, res);
    else app(req as IncomingMessage, res as ServerResponse);
  };
}

export function createHttp2Server(
  app: Express,
  { key, cert }: { key?: string; cert?: string },
) {
  const server = http2.createSecureServer(
    { key, cert, allowHTTP1: true },
    http2RequestHandler(app),
  ) as http2.Http2SecureServer & { closeIdleConnections?: () => void };
  const sessions = new Set<http2.ServerHttp2Session>();
  server.on("session", (session) => {
    sessions.add(session);
    session.once("close", () => sessions.delete(session));
  });
  // Node 22's close() waits on open HTTP/2 sessions, so shutdown asks them to finish too.
  const closeIdleConnections = server.closeIdleConnections?.bind(server);
  server.closeIdleConnections = () => {
    closeIdleConnections?.();
    for (const session of sessions) session.close();
  };
  return server;
}
