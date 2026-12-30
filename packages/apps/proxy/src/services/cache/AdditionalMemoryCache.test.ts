import { MongoCache } from "./MongoCache";
import { RedisCache } from "./RedisCache";

jest.mock("../logger", () => ({}));
jest.mock("../eventStreamManager", () => ({}));
jest.mock("../registrar", () => ({}));

describe.each([RedisCache, MongoCache])(
  "%p additional memory cache",
  (Cache) => {
    afterEach(() => {
      jest.useRealTimers();
    });

    it.each(["none", "schedule"] as const)(
      "does not extend the local TTL on reads with %s",
      async (cacheRefreshStrategy) => {
        jest.useFakeTimers();
        const cache = new Cache({
          cacheRefreshStrategy,
          useAdditionalMemoryCache: true,
        });
        const read = jest.fn().mockResolvedValueOnce(null);
        Object.assign(cache, {
          client: { get: read },
          collection: { findOne: read },
        });
        expect(await cache.get("key")).toBeUndefined();

        const staleOn = new Date(Date.now() + 60000);
        for (const payload of ["old", "new"]) {
          read.mockResolvedValueOnce(
            cache instanceof RedisCache
              ? JSON.stringify({ payload, staleOn })
              : { entry: { payload: JSON.stringify(payload), staleOn } },
          );
        }

        expect((await cache.get("key"))?.payload).toBe("old");
        jest.advanceTimersByTime(600);
        expect((await cache.get("key"))?.payload).toBe("old");
        jest.advanceTimersByTime(600);
        expect((await cache.get("key"))?.payload).toBe("new");
      },
    );
  },
);
