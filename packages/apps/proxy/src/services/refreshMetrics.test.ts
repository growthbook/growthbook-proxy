import {
  recordRefresh,
  renderPrometheusMetrics,
  resetRefreshMetricsForTests,
} from "./refreshMetrics";

describe("refreshMetrics", () => {
  beforeEach(() => {
    resetRefreshMetricsForTests();
  });

  it("starts at zero with never-succeeded sentinels", () => {
    const text = renderPrometheusMetrics(1_700_000_000_000);
    expect(text).toContain(
      'growthbook_proxy_refresh_total{kind="sdk_connections",result="success"} 0',
    );
    expect(text).toContain(
      'growthbook_proxy_refresh_total{kind="feature_cache",result="failure"} 0',
    );
    expect(text).toContain(
      'growthbook_proxy_refresh_last_success_timestamp_seconds{kind="sdk_connections"} 0',
    );
    expect(text).toContain(
      'growthbook_proxy_refresh_seconds_since_success{kind="feature_cache"} -1',
    );
  });

  it("counts success and failure separately per kind", () => {
    recordRefresh("sdk_connections", true);
    recordRefresh("sdk_connections", true);
    recordRefresh("sdk_connections", false);
    recordRefresh("feature_cache", false);

    const text = renderPrometheusMetrics();
    expect(text).toContain(
      'growthbook_proxy_refresh_total{kind="sdk_connections",result="success"} 2',
    );
    expect(text).toContain(
      'growthbook_proxy_refresh_total{kind="sdk_connections",result="failure"} 1',
    );
    expect(text).toContain(
      'growthbook_proxy_refresh_total{kind="feature_cache",result="success"} 0',
    );
    expect(text).toContain(
      'growthbook_proxy_refresh_total{kind="feature_cache",result="failure"} 1',
    );
  });

  it("exposes last success time and seconds since success", () => {
    const successAt = 1_700_000_010_000;
    jest.spyOn(Date, "now").mockReturnValue(successAt);
    recordRefresh("feature_cache", true);
    jest.spyOn(Date, "now").mockReturnValue(successAt + 12_500);

    const text = renderPrometheusMetrics(successAt + 12_500);
    expect(text).toContain(
      'growthbook_proxy_refresh_last_success_timestamp_seconds{kind="feature_cache"} 1700000010',
    );
    expect(text).toContain(
      'growthbook_proxy_refresh_seconds_since_success{kind="feature_cache"} 12.500',
    );
    expect(text).toContain(
      'growthbook_proxy_refresh_seconds_since_success{kind="sdk_connections"} -1',
    );

    jest.restoreAllMocks();
  });
});
