import { CacheRefreshStrategy } from "../../types";
import { MemoryCache } from "./MemoryCache";

const keys = (cache: MemoryCache) =>
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  [...(cache as any).store.keys()];

describe("MemoryCache.removeExpired", () => {
  it("drops expired entries and keeps live ones", async () => {
    const cache = new MemoryCache({
      expiresTTL: 1,
      cacheRefreshStrategy: "schedule" as CacheRefreshStrategy,
    });
    await cache.set("old", { a: 1 });

    cache.removeExpired(new Date(Date.now() + 500));
    expect(keys(cache)).toEqual(["old"]);

    cache.removeExpired(new Date(Date.now() + 2000));
    expect(keys(cache)).toEqual([]);
  });
});

describe("MemoryCache.set", () => {
  it("keeps a newer payload when an older one arrives late", async () => {
    const cache = new MemoryCache({
      cacheRefreshStrategy: "stale-while-revalidate" as CacheRefreshStrategy,
    });
    const NEW = { dateUpdated: "2026-01-03T00:00:00.000Z" };
    const OLD = { dateUpdated: "2026-01-01T00:00:00.000Z" };

    expect(await cache.set("k", NEW)).toBe(true);
    (await cache.get("k"))!.staleOn = new Date(Date.now() - 1000);
    expect(await cache.set("k", OLD)).toBe(false);
    const entry = await cache.get("k");
    expect(entry?.payload).toEqual(NEW);
    expect(entry!.staleOn > new Date()).toBe(true);
  });
});
