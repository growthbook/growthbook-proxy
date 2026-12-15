/* eslint-disable @typescript-eslint/no-explicit-any */
import {
  GrowthBook,
  GrowthBookClient,
  Context as GBContext,
  StickyBucketService,
  FeatureDefinition,
  FeatureRule,
  AutoExperiment,
  FeatureApiResponse,
  SavedGroupResolver,
  PayloadFilters,
  ReducePayloadOptions,
  REMOTE_GROUP_IDS_ATTRIBUTE,
  resolveRemoteGroupIds,
  getRemoteSavedGroups,
} from "@growthbook/growthbook";

// Re-export so consumers can type payloads and author sticky bucket services
// without depending on @growthbook/growthbook directly
export { StickyBucketService } from "@growthbook/growthbook";
export type {
  FeatureApiResponse,
  FeatureDefinition,
  FeatureRule,
  AutoExperiment,
  Attributes,
  StickyAssignmentsDocument,
  StickyAttributeKey,
  SavedGroupResolver,
  RemoteSavedGroup,
  PayloadFilters,
} from "@growthbook/growthbook";

// The SDK's `reducePayload` options, plus `featureIds` until it filters by ID
export type EvaluationScope = {
  include?: PayloadFilters & { featureIds?: string[] };
  exclude?: PayloadFilters;
  /**
   * "keep" (default) also returns the prerequisites of what matches. "filter"
   * returns only what matches. Prerequisites are evaluated either way.
   */
  prerequisites?: ReducePayloadOptions["prerequisites"];
};

export async function evaluateFeatures({
  payload,
  scope,
  attributes,
  forcedVariations,
  forcedFeatures,
  url,
  stickyBucketService = null,
  savedGroupResolver,
  onSavedGroupResolverError,
  ctx,
}: {
  payload: FeatureApiResponse | null;
  /** Evaluate and return only what matches. A filter left out doesn't restrict. */
  scope?: EvaluationScope;
  attributes: Record<string, any>;
  forcedVariations?: Record<string, number>;
  forcedFeatures?: Map<string, any>;
  url?: string;
  stickyBucketService?:
    | (StickyBucketService & {
        connect: () => Promise<void>;
        onEvaluate?: () => Promise<void>;
      })
    | null;
  /** Looks up the user's remote saved groups before evaluating. */
  savedGroupResolver?: SavedGroupResolver;
  /**
   * Called when `savedGroupResolver` throws. The user is then in no remote
   * groups, and the result has no `dateUpdated`.
   */
  onSavedGroupResolverError?: (err: unknown) => void;
  ctx?: any;
}) {
  const evaluatedFeatures: Record<string, FeatureDefinition> = {};
  const evaluatedExperiments: AutoExperiment[] = [];

  // TODO: remove this filter if it's ever supported directly in the SDK's reducePayload
  const { featureIds, ...include } = scope?.include ?? {};
  const exclude = scope?.exclude ?? {};
  const keepPrerequisites = scope?.prerequisites !== "filter";
  // The features to return, when that isn't every feature in the payload
  let ids: string[] | undefined;
  if (payload && Object.keys({ ...include, ...exclude }).length) {
    const client = new GrowthBookClient().initSync({ payload });
    // What the filters match on their own
    if (featureIds || !keepPrerequisites) {
      ids = Object.keys(
        client.reducePayload({ include, exclude, prerequisites: "filter" })
          .features ?? {},
      );
    }
    // Prerequisites stay in the definitions, so the scope never changes a value
    payload = client.reducePayload({ include, exclude });
  }

  const features = payload?.features ?? {};
  if (featureIds) {
    const matched = ids && new Set(ids);
    ids = [...new Set(featureIds)].filter(
      (id) => hasOwn(features, id) && (!matched || matched.has(id)),
    );
  }
  if (ids && keepPrerequisites) ids = withPrerequisites(ids, features);
  // Standalone experiments have no feature ID to match
  const experiments = featureIds ? undefined : payload?.experiments;
  const savedGroups = payload?.savedGroups;
  const contextualBandits = payload?.contextualBandits;
  const context: GBContext = { attributes };
  if (payload?.features) {
    context.features = features;
  }
  if (experiments) {
    context.experiments = experiments;
  }
  if (savedGroups) {
    context.savedGroups = savedGroups;
  }
  if (contextualBandits) {
    context.contextualBandits = contextualBandits;
  }
  if (forcedVariations) {
    context.forcedVariations = forcedVariations;
  }
  if (url !== undefined) {
    context.url = url;
  }
  if (stickyBucketService) {
    context.stickyBucketService = stickyBucketService;
  }
  let lookupFailed = false;
  if (savedGroupResolver) {
    // With a resolver, remote groups come only from it, never the request.
    const userAttributes = { ...attributes };
    delete userAttributes[REMOTE_GROUP_IDS_ATTRIBUTE];
    context.attributes = userAttributes;
    // Payloads for SDK versions without remote group lookups have no remote
    // entries to look up. Leaving the IDs unset keeps their rules failing,
    // where `[]` would match every "not in group" rule.
    if (getRemoteSavedGroups(savedGroups).length) {
      try {
        context.remoteGroupIds = await resolveRemoteGroupIds(
          userAttributes,
          savedGroups,
          savedGroupResolver,
        );
      } catch (e) {
        lookupFailed = true;
        onSavedGroupResolverError?.(e);
      }
    }
  }

  if (payload?.features || experiments) {
    const gb = new GrowthBook(context);
    if (forcedFeatures) {
      gb.setForcedFeatures(forcedFeatures);
    }
    if (ctx?.verboseDebugging) {
      gb.debug = true;
    }
    if (stickyBucketService) {
      await gb.refreshStickyBuckets();
    }

    for (const key of ids ?? Object.keys(gb.getFeatures())) {
      const featureResult = gb.evalFeature(key);

      // Check if we have any deferred tracking calls (including prerequisite experiments)
      const deferredCalls = gb.getDeferredTrackingCalls();
      const hasDeferredCalls = deferredCalls && deferredCalls.length > 0;
      const hasValue = featureResult.value !== undefined;

      // legacy check (if deferred calls are missing)
      const hasExperiment =
        featureResult.source === "experiment" &&
        featureResult.experimentResult !== undefined;

      if (hasValue || hasDeferredCalls) {
        // reduced feature definition
        evaluatedFeatures[key] = {
          defaultValue: featureResult.value,
        };

        if (hasDeferredCalls) {
          // Process all experiment exposures (including prerequisites)
          const tracks: FeatureRule["tracks"] = deferredCalls
            .filter((call) => call.experiment && call.result) // Defensive: ensure call has required properties
            .map((call) => ({
              experiment: scrubExperiment(
                call.experiment,
                call.result.variationId,
              ),
              result: call.result,
            }));

          evaluatedFeatures[key].rules = [
            {
              force: featureResult.value,
              tracks,
            },
          ];
          gb.setDeferredTrackingCalls([]);
        } else if (hasExperiment) {
          // Fallback for direct experiments when no deferred calls
          const scrubbedResultExperiment =
            featureResult?.experimentResult?.variationId !== undefined
              ? scrubExperiment(
                  featureResult.experiment,
                  featureResult.experimentResult.variationId,
                )
              : featureResult.experiment;

          evaluatedFeatures[key].rules = [
            {
              force: featureResult.value,
              tracks: [
                {
                  experiment: scrubbedResultExperiment,
                  result: featureResult.experimentResult!,
                },
              ],
            },
          ];
        }
      }
    }

    const gbExperiments = gb.getExperiments();
    for (const experiment of gbExperiments) {
      const result = gb.run(experiment);
      if (result.inExperiment) {
        // reduced experiment definition
        const evaluatedExperiment = scrubExperiment(
          experiment,
          result.variationId,
        );
        evaluatedExperiments.push(evaluatedExperiment);
      }
    }
  }

  stickyBucketService?.onEvaluate?.();

  // Only features and experiments needed. Everything else is evaluated and,
  // in the case of contextual bandits, baked into the experiment.
  const evaluatedPayload: FeatureApiResponse = {
    features: evaluatedFeatures,
    experiments: evaluatedExperiments,
  };
  // Without a dateUpdated after a failed lookup, SDKs accept the next
  // correct response instead of skipping it as unchanged.
  if (payload?.dateUpdated && !lookupFailed) {
    evaluatedPayload.dateUpdated = payload.dateUpdated;
  }

  return evaluatedPayload;
}

const hasOwn = (obj: object, key: string) =>
  Object.prototype.hasOwnProperty.call(obj, key);

// Adds the features that `ids` need as prerequisites, at any depth
function withPrerequisites(
  ids: string[],
  features: Record<string, FeatureDefinition>,
) {
  const all = new Set<string>();
  const add = (id: string) => {
    if (all.has(id) || !hasOwn(features, id)) return;
    all.add(id);
    features[id].rules?.forEach((rule) =>
      rule.parentConditions?.forEach((parent) => add(parent.id)),
    );
  };
  ids.forEach(add);
  return [...all];
}

function scrubExperiment(experiment: any, allowedVariation: number) {
  const scrubbedExperiment = {
    ...experiment,
    variations: experiment.variations.map((v: any, i: number) =>
      allowedVariation === i ? v : {},
    ),
  };
  delete scrubbedExperiment.condition;
  return scrubbedExperiment;
}
