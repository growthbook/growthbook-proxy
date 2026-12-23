import { NextFunction, Request, RequestHandler, Response } from "express";
import { eventStreamManager } from "../../services/eventStreamManager";
import { featuresCache } from "../../services/cache";
import { payloadDate } from "../../services/cache/MemoryCache";
import { Context } from "../../types";
import logger from "../../services/logger";
import { registrar } from "../../services/registrar";

// dateUpdated of the latest pushed payload published for each key
const lastPublished = new Map<string, number>();

export const broadcastEventStreamMiddleware: RequestHandler = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  const ctx = req.app.locals?.ctx as Context;
  if (ctx?.verboseDebugging) logger.info("broadcastEventStreamMiddleware");

  if (ctx?.enableEventStream && eventStreamManager) {
    const apiKey = res.locals.apiKey;

    const oldEntry = featuresCache
      ? await featuresCache.get(apiKey)
      : undefined;

    const remoteEvalEnabled =
      !!registrar.getConnection(apiKey)?.remoteEvalEnabled;

    // published by the route only once the cache write went through
    res.locals.publishFeatures = () => {
      // concurrent pushes can finish out of order: skip an older one
      const version = payloadDate(req.body);
      if ((lastPublished.get(apiKey) ?? -Infinity) > version) return;
      if (!isNaN(version)) lastPublished.set(apiKey, version);
      eventStreamManager?.publish({
        apiKey,
        event: remoteEvalEnabled ? "features-updated" : "features",
        payload: req.body,
        oldPayload: oldEntry?.payload,
      });
    };
  }
  next();
};
