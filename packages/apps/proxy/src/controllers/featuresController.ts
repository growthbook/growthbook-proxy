import express, { NextFunction, Request, Response } from "express";
import {
  evaluateFeatures,
  type FeatureApiResponse,
} from "@growthbook/proxy-eval";
import { getRemoteSavedGroups } from "@growthbook/growthbook";
import { z } from "zod";
import { getConditionRemoteGroupIds } from "../services/remoteSavedGroups/entries";
import readThroughCacheMiddleware from "../middleware/cache/readThroughCacheMiddleware";
import { featuresCache } from "../services/cache";
import { stickyBucketService } from "../services/stickyBucket";
import {
  prepareRemoteGroups,
  savedGroupResolver,
} from "../services/remoteSavedGroups";
import { registrar } from "../services/registrar";
import { apiKeyMiddleware } from "../middleware/apiKeyMiddleware";
import webhookVerificationMiddleware, {
  requireVerifiedSignature,
  verifyWebhookSignature,
  webhookSignatureErrorHandler,
} from "../middleware/webhookVerificationMiddleware";
import { stalePushMiddleware } from "../middleware/stalePushMiddleware";
import { reencryptionMiddleware } from "../middleware/reencryptionMiddleware";
import { broadcastEventStreamMiddleware } from "../middleware/eventStream/broadcastEventStreamMiddleware";
import { sseSupportMiddleware } from "../middleware/sseSupportMiddleware";
import logger from "../services/logger";
import { fetchFeatures } from "../services/features";
import { Context } from "../types";
import { MAX_PAYLOAD_SIZE, getMaxFeaturesPayloadSize } from "../init";

const getFeatures = async (req: Request, res: Response, next: NextFunction) => {
  if (!registrar?.growthbookApiHost) {
    return res.status(400).json({ message: "Missing GrowthBook API host" });
  }

  const connection = registrar.getConnection(res.locals.apiKey);

  // Block remote evaluation calls on this endpoint
  const remoteEvalEnabled = !!connection?.remoteEvalEnabled;
  if (remoteEvalEnabled) {
    res.removeHeader("x-sse-support");
    return res.status(400).json({
      status: 400,
      error: "Failed to get features (remote eval not supported)",
    });
  }

  // If the connection has not been used before, force a cache read-through so that the GB server may validate the connection.
  let forceReadThrough = false;
  if (connection && !connection.connected) {
    forceReadThrough = true;
    connection.connected = true;
    registrar.setConnection(res.locals.apiKey, connection);
  }

  const entry =
    !forceReadThrough && featuresCache
      ? await featuresCache.get(res.locals.apiKey)
      : undefined;
  const payload = entry?.payload;

  if (payload === undefined) {
    // expired or unset
    return (
      await readThroughCacheMiddleware({
        proxyTarget: registrar.growthbookApiHost,
      })
    )(req, res, next);
  }

  if (
    featuresCache?.allowStale &&
    featuresCache.cacheRefreshStrategy === "stale-while-revalidate" &&
    entry?.staleOn &&
    entry.staleOn < new Date()
  ) {
    // stale. refresh in background, return stale response
    fetchFeatures({
      apiKey: res.locals.apiKey,
      ctx: req.app.locals?.ctx,
    }).catch((e) => {
      logger.error({ err: e }, "Unable to refresh stale cache");
    });
  }

  if (featuresCache) logger.debug("cache HIT");
  return res.status(200).json(payload);
};

const filterValues = z.array(z.string()).max(1000).optional();
const scopeFilters = z.strictObject({
  projects: filterValues,
  tags: filterValues,
  customFields: z.record(z.string(), z.array(z.unknown()).max(1000)).optional(),
});

const bodySchema = z.object({
  scope: z
    .strictObject({
      include: scopeFilters.extend({ featureIds: filterValues }).optional(),
      exclude: scopeFilters.optional(),
      prerequisites: z.enum(["keep", "filter"]).optional(),
    })
    .optional(),
  attributes: z.record(z.string(), z.any()).optional(),
  forcedVariations: z.record(z.string(), z.number()).optional(),
  forcedFeatures: z.array(z.tuple([z.string(), z.any()])).optional(),
  url: z.string().optional(),
});

const getEvaluatedFeatures = async (
  req: Request,
  res: Response,
  failOnLookupError: boolean,
) => {
  if (!registrar?.growthbookApiHost) {
    return res.status(400).json({ message: "Missing GrowthBook API host" });
  }

  const connection = registrar.getConnection(res.locals.apiKey);

  // Block raw features calls on this endpoint
  const remoteEvalEnabled = !!connection?.remoteEvalEnabled;
  if (!remoteEvalEnabled) {
    res.removeHeader("x-sse-support");
    return res.status(400).json({
      status: 400,
      error: "Failed to get features (remote eval required)",
    });
  }

  // If the connection has not been used before, force seed the cache so that the GB server may validate the connection.
  let forceSeedCache = false;
  if (connection && !connection.connected) {
    forceSeedCache = true;
    connection.connected = true;
    registrar.setConnection(res.locals.apiKey, connection);
  }

  let oldEntry =
    !forceSeedCache && featuresCache
      ? await featuresCache.get(res.locals.apiKey)
      : undefined;
  let payload = (oldEntry?.payload ?? null) as FeatureApiResponse | null;

  if (!payload) {
    const resp = await fetchFeatures({
      apiKey: res.locals.apiKey,
      ctx: req.app.locals?.ctx,
      remoteEvalEnabled: true,
      organization: connection?.organization,
    });
    if (resp?.payload) {
      payload = resp?.payload;
      oldEntry = resp?.oldEntry;
    }
  }

  if (
    featuresCache?.allowStale &&
    featuresCache.cacheRefreshStrategy === "stale-while-revalidate" &&
    oldEntry?.staleOn &&
    oldEntry.staleOn < new Date()
  ) {
    // stale. refresh in background, return stale response
    fetchFeatures({
      apiKey: res.locals.apiKey,
      ctx: req.app.locals?.ctx,
      remoteEvalEnabled: true,
      organization: connection?.organization,
    }).catch((e) => {
      logger.error({ err: e }, "Unable to refresh stale cache");
    });
  }

  if (featuresCache) logger.debug("cache HIT");

  const parsedBody = bodySchema.safeParse(req.body);
  if (!parsedBody.success) {
    return res.status(400).json({
      status: 400,
      error: "Invalid input",
    });
  }
  const {
    attributes = {},
    forcedVariations = {},
    forcedFeatures = [],
    url = "",
  } = parsedBody.data;
  let forcedFeaturesMap: Map<string, unknown> = new Map();
  try {
    if (Object.keys(attributes).length > 1000) {
      throw new Error("Max attribute keys");
    }
    if (Object.keys(forcedVariations).length > 1000) {
      throw new Error("Max forcedVariations keys");
    }
    if (forcedFeatures.length > 1000) {
      throw new Error("Max forcedFeatures keys");
    }
    forcedFeaturesMap = new Map(forcedFeatures);
  } catch (e) {
    logger.error({ err: e }, "getEvaluatedFeatures input error");
    return res.status(400).json({
      status: 400,
      error: "Invalid input",
    });
  }

  const handleLookupError = () => {
    if (failOnLookupError) throw new RemoteSavedGroupLookupError();
  };

  try {
    if (savedGroupResolver) {
      payload = await prepareRemoteGroups(payload, handleLookupError);
    } else warnIfRemoteSavedGroupsOff(payload);

    payload = await evaluateFeatures({
      payload,
      scope: parsedBody.data.scope,
      attributes,
      forcedVariations,
      forcedFeatures: forcedFeaturesMap,
      url,
      stickyBucketService,
      savedGroupResolver: savedGroupResolver ?? undefined,
      onSavedGroupResolverError: (err) => {
        logger.warn({ err }, "Remote saved group lookup failed");
        // evaluateFeatures resolves groups before evaluating, so this stops it
        // before it reads or writes sticky bucket assignments.
        handleLookupError();
      },
      ctx: req.app.locals?.ctx,
    });
  } catch (e) {
    if (e instanceof RemoteSavedGroupLookupError) {
      return lookupFailedResponse(res);
    }
    throw e;
  }
  return res.status(200).json(payload);
};

class RemoteSavedGroupLookupError extends Error {}

function lookupFailedResponse(res: Response) {
  return res.status(500).json({
    status: 500,
    error: "Remote saved group lookup failed",
  });
}

let warnedRemoteSavedGroups = false;
const checkedPayloads = new WeakSet<object>();
/** Warns once when rules use remote saved groups but the setting is off. */
function warnIfRemoteSavedGroupsOff(payload: FeatureApiResponse | null) {
  if (warnedRemoteSavedGroups || !payload || checkedPayloads.has(payload)) {
    return;
  }
  checkedPayloads.add(payload);
  if (
    !getRemoteSavedGroups(payload.savedGroups).length &&
    !getConditionRemoteGroupIds([payload.features, payload.experiments]).length
  ) {
    return;
  }
  warnedRemoteSavedGroups = true;
  logger.warn(
    "Rules use remote saved groups, but ENABLE_REMOTE_SAVED_GROUPS is off, so users are in none of them",
  );
}

const postFeatures = async (req: Request, res: Response) => {
  let written;
  try {
    written = await featuresCache?.set(res.locals.apiKey, req.body);
  } catch (e) {
    logger.error({ err: e }, "Unable to update features");
    return res.status(500).json({ message: "Unable to update features" });
  }
  if (written === false) {
    logger.warn(
      { pushed: req.body?.dateUpdated },
      "Ignored a pushed payload older than the latest one",
    );
    return res
      .status(200)
      .json({ message: "Ignored: older than the latest payload" });
  }
  res.locals.publishFeatures?.();
  return res.status(200).json({ message: "Success" });
};

export const featuresRouter = (ctx: Context) => {
  const router = express.Router();

  // proxy clients' "get features" endpoint call to GrowthBook, with cache layer
  router.get(
    "/api/features/:apiKey",
    apiKeyMiddleware,
    sseSupportMiddleware,
    getFeatures,
  );

  // get evaluated features for user, with cache layer for raw feature definitions. Uses a POST to encode attributes
  if (ctx.enableRemoteEval) {
    const failOnLookupError =
      ctx.enableRemoteSavedGroups === true &&
      ctx.remoteSavedGroupsSettings?.failOnLookupError === true;
    router.post(
      "/api/eval/:apiKey",
      apiKeyMiddleware,
      express.json({
        limit: process.env.MAX_PAYLOAD_SIZE ?? MAX_PAYLOAD_SIZE,
      }),
      sseSupportMiddleware,
      (req, res) => getEvaluatedFeatures(req, res, failOnLookupError),
    );
  }

  // subscribe to GrowthBook's "post features" updates, refresh cache, publish to subscribed clients
  router.post(
    "/proxy/features",
    apiKeyMiddleware,
    // Unsigned requests are turned away before their body is read, and a bad
    // signature before it is parsed.
    webhookVerificationMiddleware,
    express.json({
      limit: getMaxFeaturesPayloadSize(),
      verify: verifyWebhookSignature,
    }),
    webhookSignatureErrorHandler,
    requireVerifiedSignature,
    stalePushMiddleware,
    reencryptionMiddleware,
    broadcastEventStreamMiddleware,
    postFeatures,
  );

  return router;
};
