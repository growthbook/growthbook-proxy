/**
 * The Redis commands the loader uses. An ioredis `Redis` or `Cluster` client
 * fits. Commands run one key at a time, so they work on Redis Cluster.
 * `SMISMEMBER` needs Redis 6.2 or later.
 */
export interface LoaderRedis {
  set(
    key: string,
    value: string,
    px: "PX",
    milliseconds: number,
    nx: "NX",
  ): Promise<"OK" | null>;
  eval(
    script: string,
    numKeys: number,
    ...args: (string | number)[]
  ): Promise<unknown>;
  hgetall(key: string): Promise<Record<string, string>>;
  hset(key: string, ...fieldsAndValues: string[]): Promise<number>;
  hdel(key: string, field: string): Promise<number>;
  sadd(key: string, ...members: string[]): Promise<number>;
  srem(key: string, ...members: string[]): Promise<number>;
  sscan(
    key: string,
    cursor: string,
    countToken: "COUNT",
    count: number,
  ): Promise<[cursor: string, elements: string[]]>;
  smismember(key: string, ...members: string[]): Promise<number[]>;
  scard(key: string): Promise<number>;
  expire(key: string, seconds: number): Promise<number>;
  persist(key: string): Promise<number>;
  rename(key: string, newKey: string): Promise<"OK">;
  unlink(key: string): Promise<number>;
}

/** Each loaded group's version. */
export const GROUPS_KEY = "gb:groups";
/**
 * Each loaded group's attribute, to find its member sets when it changes.
 * Lookups treat a group without one as not loaded.
 */
export const GROUP_ATTRIBUTES_KEY = "gb:group-attributes";
/**
 * A field in `GROUP_ATTRIBUTES_KEY`: when any group's members last changed
 * (ISO date). It's written in the same command as the group's attribute, so
 * a group never changes without it. Group IDs never start with `__`.
 */
export const UPDATED_AT_FIELD = "__updatedAt";

// `{id}` is a hash tag, so a group's sets and lock share a Cluster slot.
export const groupKey = (id: string, version: number) =>
  `gb:group:{${id}}:${version}`;
export const stagingKey = (id: string, version: number) =>
  `${groupKey(id, version)}:loading`;
/**
 * All of a version's IDs while its load changes member sets. Unlike the
 * staging set, it's never partly written, so a stopped load can be undone
 * from it.
 */
export const applyingKey = (id: string, version: number) =>
  `${groupKey(id, version)}:applying`;
/**
 * The attribute whose load built the applying set, as a one-member set. A
 * file's first line is a header only for the attribute it names, so a
 * retry reuses the applying set only when its own attribute built it.
 */
export const applyingAttributeKey = (id: string, version: number) =>
  `${applyingKey(id, version)}:attribute`;
export const lockKey = (id: string) => `gb:lock:{${id}}`;
/**
 * Loads of the group that started changing member sets but didn't finish,
 * as `<version>:<1 if numeric else 0>:<attribute>`. A later load or clear
 * of the group reads each one's IDs (from its applying or final set, else
 * from its upload) to undo its changes. Expires, so nothing is left behind
 * if no load ever comes.
 */
export const pendingKey = (id: string) => `gb:group-pending:{${id}}`;
/**
 * Set while the recorded version's set may list members that are gone: from
 * before an update removes members, or after a stopped load is undone, until
 * a load records its version. Loads add every ID instead of skipping ones
 * the recorded version has while it's set.
 */
export const repairKey = (id: string) => `gb:group-repair:{${id}}`;
/**
 * IDs of groups with a `pendingKey`, so a poll finds stopped loads of
 * groups that were never loaded, and undoes them once the group is gone.
 */
export const PENDING_GROUPS_KEY = "gb:groups-pending";
/**
 * Each group whose current version failed because Redis was out of memory,
 * as `<version>:<failures>:<retry time in ms>`. Loaders sharing the Redis
 * wait until the retry time before they load that version again.
 */
export const RETRIES_KEY = "gb:group-retries";
/**
 * The environment this Redis serves, recorded by the first loader that uses
 * it, once GrowthBook confirms the environment exists. An empty value means
 * no environment (default uploads). A Redis holds one version of each group,
 * so loaders for different environments would keep reloading each other's
 * versions; a loader for another environment refuses to load. To change the
 * Redis's environment, update every loader that uses it, then delete the key.
 */
export const ENVIRONMENT_KEY = "gb:environment";
export const memberKey = (attributeKey: string, id: string) =>
  `gb:member:${attributeKey}:${id}`;
