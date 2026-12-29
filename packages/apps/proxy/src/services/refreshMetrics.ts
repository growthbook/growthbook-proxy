export const REFRESH_KINDS = ["sdk_connections", "feature_cache"] as const;
export type RefreshKind = (typeof REFRESH_KINDS)[number];

type RefreshKindStats = {
  success: number;
  failure: number;
  lastSuccessMs: number | null;
};

const emptyKind = (): RefreshKindStats => ({
  success: 0,
  failure: 0,
  lastSuccessMs: null,
});

const stats: Record<RefreshKind, RefreshKindStats> = {
  sdk_connections: emptyKind(),
  feature_cache: emptyKind(),
};

export function recordRefresh(kind: RefreshKind, success: boolean): void {
  const kindStats = stats[kind];
  if (success) {
    kindStats.success += 1;
    kindStats.lastSuccessMs = Date.now();
    return;
  }
  kindStats.failure += 1;
}

export function renderPrometheusMetrics(nowMs: number = Date.now()): string {
  const lines: string[] = [
    "# HELP growthbook_proxy_refresh_total Number of GrowthBook Proxy refresh attempts.",
    "# TYPE growthbook_proxy_refresh_total counter",
  ];

  for (const kind of REFRESH_KINDS) {
    const { success, failure } = stats[kind];
    lines.push(
      `growthbook_proxy_refresh_total{kind="${kind}",result="success"} ${success}`,
    );
    lines.push(
      `growthbook_proxy_refresh_total{kind="${kind}",result="failure"} ${failure}`,
    );
  }

  lines.push(
    "# HELP growthbook_proxy_refresh_last_success_timestamp_seconds Unix time of the last successful refresh. 0 if never succeeded.",
    "# TYPE growthbook_proxy_refresh_last_success_timestamp_seconds gauge",
  );
  for (const kind of REFRESH_KINDS) {
    const ts =
      stats[kind].lastSuccessMs === null ? 0 : stats[kind].lastSuccessMs / 1000;
    lines.push(
      `growthbook_proxy_refresh_last_success_timestamp_seconds{kind="${kind}"} ${formatPromNumber(ts)}`,
    );
  }

  lines.push(
    "# HELP growthbook_proxy_refresh_seconds_since_success Seconds since the last successful refresh. -1 if never succeeded.",
    "# TYPE growthbook_proxy_refresh_seconds_since_success gauge",
  );
  for (const kind of REFRESH_KINDS) {
    const last = stats[kind].lastSuccessMs;
    const seconds = last === null ? -1 : Math.max(0, (nowMs - last) / 1000);
    lines.push(
      `growthbook_proxy_refresh_seconds_since_success{kind="${kind}"} ${formatPromNumber(seconds)}`,
    );
  }

  return lines.join("\n") + "\n";
}

export function resetRefreshMetricsForTests(): void {
  stats.sdk_connections = emptyKind();
  stats.feature_cache = emptyKind();
}

function formatPromNumber(value: number): string {
  if (Number.isInteger(value)) return String(value);
  return value.toFixed(3);
}
