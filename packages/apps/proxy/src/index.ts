import "./distrustRoots";
import init from "./init";
import { GrowthBookProxy, growthBookProxy } from "./app";
import logger from "./services/logger";
import { startDraining } from "./controllers/healthController";

// As PID 1 the default signal action is ignored, so exit on stop signals until the drain handlers below take over.
const exitDuringStartup = () => process.exit(0);
process.on("SIGTERM", exitDuringStartup);
process.on("SIGINT", exitDuringStartup);

// Sample implementation for the GrowthBookProxy
(async () => {
  const { app, server, context } = await init();

  // creating and starting the proxy is a one-liner
  const proxy = await growthBookProxy(app, context);

  process.off("SIGTERM", exitDuringStartup);
  process.off("SIGINT", exitDuringStartup);

  // `docker stop`/Kubernetes send SIGTERM and Ctrl-C sends SIGINT, so both drain.
  process.on("SIGTERM", () => {
    console.info("SIGTERM signal received: closing HTTP server");
    onClose(server, proxy, context.shutdownDelayMs);
  });
  process.on("SIGINT", () => {
    console.info("SIGINT signal received: closing HTTP server");
    onClose(server, proxy, context.shutdownDelayMs);
  });
  // A rejected promise with no .catch() (e.g. a transient Mongo/Redis error in
  // a timer callback) crashes the whole process on modern Node unless handled
  // here — log it and keep serving instead of taking the instance down.
  process.on("unhandledRejection", (reason) => {
    logger.error({ err: reason }, "Unhandled promise rejection");
  });
  process.on("uncaughtException", (err) => {
    logger.error({ err }, "Uncaught exception: closing HTTP server");
    // Nonzero so restart policies like `on-failure` bring the container back.
    process.exitCode = 1;
    onClose(server, proxy);
  });
})().catch((err) => {
  // startup failure; the process guards above are not registered yet
  console.error("Fatal error during startup", err);
  process.exit(1);
});

const LOADER_STOP_TIMEOUT_MS = 5000;

let closing = false;
/* eslint-disable @typescript-eslint/no-explicit-any */
function onClose(server: any, proxy: GrowthBookProxy, delayMs = 0) {
  if (closing) return;
  closing = true;
  startDraining();
  if (delayMs > 0) {
    console.info(`Draining: /healthcheck returns 503 for ${delayMs}ms`);
  }
  // Keep serving while load balancers notice the 503 and stop routing traffic here.
  setTimeout(() => {
    proxy.services.remoteGroupUpdateWatcher?.stop();
    proxy.services.eventStreamManager?.closeAll();
    proxy.services.cacheRefreshScheduler?.stop();
    // The loader stops at its next batch, except that it finishes undoing a
    // failed load, and releases its locks; wait for that, up to a limit, so
    // a replacement doesn't find groups locked.
    const loaderStopped = Promise.race([
      proxy.services.remoteGroupsLoader?.stop(),
      new Promise((resolve) => setTimeout(resolve, LOADER_STOP_TIMEOUT_MS)),
    ]);
    server.close(() => {
      console.info("HTTP server closed");
      loaderStopped.finally(() => process.exit());
    });
    server.closeIdleConnections();
  }, delayMs);
}
