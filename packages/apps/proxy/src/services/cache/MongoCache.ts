import { Collection, Db, Document, Filter, MongoClient } from "mongodb";
import logger from "../logger";
import { CacheRefreshStrategy } from "../../types";
import { MemoryCache, payloadDate } from "./MemoryCache";
import { CacheEntry, CacheSettings } from "./index";

export class MongoCache {
  private client: MongoClient | undefined;
  private db: Db | undefined;
  private collection: Collection | undefined;
  private readonly memoryCacheClient: MemoryCache | undefined;
  private readonly connectionUrl: string | undefined;
  private readonly databaseName: string | undefined;
  private readonly collectionName: string | undefined;
  private readonly staleTTL: number;
  private readonly expiresTTL: number | "never";
  public readonly allowStale: boolean;
  public readonly cacheRefreshStrategy: CacheRefreshStrategy;

  public constructor({
    staleTTL = 60, //         1 minute
    expiresTTL = 10 * 60, //  10 minutes
    allowStale = true,
    cacheRefreshStrategy,
    connectionUrl,
    databaseName = "proxy",
    collectionName = "cache",
    useAdditionalMemoryCache,
  }: CacheSettings = {}) {
    this.connectionUrl = connectionUrl;
    this.databaseName = databaseName;
    this.collectionName = collectionName;
    this.staleTTL = staleTTL * 1000;
    this.expiresTTL = expiresTTL === "never" ? "never" : expiresTTL * 1000;
    this.allowStale = allowStale;
    this.cacheRefreshStrategy = cacheRefreshStrategy!;

    // wrap the RedisCache in a MemoryCache to avoid hitting Redis on every request
    if (useAdditionalMemoryCache) {
      this.memoryCacheClient = new MemoryCache({
        expiresTTL: 1, //  1 second,
        allowStale: false,
        cacheRefreshStrategy: this.cacheRefreshStrategy,
      });
    }
  }

  public async connect() {
    if (!this.databaseName || !this.collectionName) {
      throw new Error("No database or collection name");
    }
    // Driver 7 rejects these options, which have done nothing since driver 4
    const url = (this.connectionUrl ?? "").replace(
      /(?<=\?(.*&)?)(useNewUrlParser|useUnifiedTopology)=[^&]*&?/gi,
      "",
    );
    this.client = new MongoClient(url);
    if (this.client) {
      this.client.on("error", (e: Error) => {
        logger.error({ err: e }, "Error connecting to mongo client");
      });
      await this.client.connect();
      this.db = this.client.db(this.databaseName);
      this.collection = this.db.collection(this.collectionName);
      await this.collection.createIndex({ key: 1 }, { unique: true });
      if (this.expiresTTL !== "never") {
        await this.collection.createIndex(
          { "entry.expiresOn": 1 },
          { expireAfterSeconds: this.expiresTTL / 1000 },
        );
      }
    }
  }

  public async get(key: string): Promise<CacheEntry | undefined> {
    if (!this.collection) {
      throw new Error("No mongo collection");
    }
    let entry = undefined;

    // try fetching from MemoryCache first
    if (this.memoryCacheClient) {
      const memoryCacheEntry = await this.memoryCacheClient.get(key);
      if (
        memoryCacheEntry &&
        (!memoryCacheEntry.expiresOn || memoryCacheEntry.expiresOn > new Date())
      ) {
        entry = memoryCacheEntry.payload as CacheEntry;
      }
    }

    // if cache miss from MemoryCache, fetch from Mongo
    if (!entry) {
      let doc;
      try {
        doc = await this.collection.findOne({ key });
      } catch (e) {
        logger.error({ err: e }, "MongoCache: unable to fetch doc");
        return undefined;
      }
      if (!doc) {
        return undefined;
      }
      if (!doc.entry) {
        logger.error({ key, hasDoc: !!doc }, "MongoCache: unable to parse doc");
        return undefined;
      }
      try {
        const docEntry = doc.entry;
        docEntry.payload = JSON.parse(docEntry.payload as string);
        entry = docEntry;
      } catch (e) {
        logger.error(
          { err: e },
          "MongoCache: unable to parse doc entry payload",
        );
      }
    }

    if (!entry) {
      return undefined;
    }
    entry.staleOn = new Date(entry.staleOn);
    if (entry.expiresOn) {
      entry.expiresOn = new Date(entry.expiresOn);
    }

    // With "none" strategy, never eject based on staleness or expiration
    if (this.cacheRefreshStrategy === "none") {
      // refresh MemoryCache
      if (this.memoryCacheClient) {
        await this.memoryCacheClient.set(key, entry);
      }
      return entry;
    }

    // With "stale-while-revalidate" strategy, allowStale controls whether we return stale but not-yet-expired entries
    if (
      this.cacheRefreshStrategy === "stale-while-revalidate" &&
      !this.allowStale &&
      entry.staleOn < new Date()
    ) {
      return undefined;
    }
    if (entry.expiresOn && entry.expiresOn < new Date()) {
      return undefined;
    }

    // refresh MemoryCache
    if (this.memoryCacheClient) {
      await this.memoryCacheClient.set(key, entry);
    }
    return entry;
  }

  public async set(key: string, payload: unknown): Promise<boolean> {
    if (!this.collection) {
      throw new Error("No mongo client");
    }
    const entry: CacheEntry = {
      payload,
      staleOn: new Date(Date.now() + this.staleTTL),
      expiresOn:
        this.expiresTTL === "never"
          ? undefined
          : new Date(Date.now() + this.expiresTTL),
    };
    const docEntry = { ...entry };
    docEntry.payload = JSON.stringify(docEntry.payload) as string;
    const dateUpdated = payloadDate(payload);
    const doc = isNaN(dateUpdated)
      ? { key, entry: docEntry }
      : { key, dateUpdated, entry: docEntry };
    // only replace a doc that is not newer than this payload
    const notNewer: Filter<Document>[] = [
      { dateUpdated: { $exists: false } },
      { dateUpdated: { $lte: dateUpdated } },
    ];
    if (this.cacheRefreshStrategy !== "none") {
      notNewer.push({ "entry.expiresOn": { $lt: new Date() } });
    }
    const filter = isNaN(dateUpdated) ? { key } : { key, $or: notNewer };
    // a newer doc makes the upsert insert a duplicate key; retry once in
    // case that came from a concurrent first insert
    for (let attempt = 0; ; attempt++) {
      try {
        await this.collection.replaceOne(filter, doc, {
          upsert: true,
        });
        break;
      } catch (e) {
        if ((e as { code?: number })?.code !== 11000) throw e;
        if (attempt > 0) {
          // still counts as a refresh, so the newer doc isn't refetched at once
          await this.collection.updateOne(
            { key, dateUpdated: { $gt: dateUpdated } },
            { $set: { "entry.staleOn": entry.staleOn } },
          );
          // the local copy may be older than the newer stored doc
          if (this.memoryCacheClient) {
            const stored = await this.collection.findOne({ key });
            if (stored?.entry) {
              await this.memoryCacheClient.set(key, {
                ...stored.entry,
                payload: JSON.parse(stored.entry.payload),
              });
            }
          }
          return false;
        }
      }
    }

    // refresh MemoryCache
    if (this.memoryCacheClient) {
      await this.memoryCacheClient.set(key, entry);
    }
    return true;
  }

  public getClient() {
    return this.client;
  }

  public async getStatus() {
    if (!this.db) {
      return "down";
    }
    try {
      const stats = await this.db.stats({ maxTimeMS: 1000 });
      return stats?.ok === 1 ? "up" : "down";
    } catch (e) {
      logger.error({ err: e }, "Mongo getStatus");
      return "down";
    }
  }
}
