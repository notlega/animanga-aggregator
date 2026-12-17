import { openDb } from "@db/connection";
import type { Database } from "@db/types";
import { loadConfig } from "@libs/config";
import { MEDIA_TYPES } from "@libs/consts";
import { loadTaxonomy } from "@libs/taxonomy";
import type { RecResult } from "@recs/engine";
import type { Weights } from "@recs/score";
import { loadSearchIndex, type SearchIndex } from "@server/search";
import type { Kysely } from "kysely";

export interface ServerContext {
  db: Kysely<Database>;
  search: SearchIndex;
  weights: Weights;

  /** media types switched on in config.json, drives catalog scoping */
  enabledTypes: ReadonlySet<string>;

  /** canonical ids of adult-flagged taxonomy entries */
  adultIds: ReadonlySet<string>;

  /** lru cache of recs results, process lifetime */
  recsCache: Map<string, RecResult[]>;
}

/** entries kept in the recs lru cache */
export const RECS_CACHE_LIMIT = 256;

let booting: Promise<ServerContext> | undefined;

/**
 * boots config, catalog db and search index once per process
 *
 * @returns the shared server context
 */
export function getContext(): Promise<ServerContext> {
  booting ??= boot();
  return booting;
}

/**
 * reads a recs result from the lru cache, touching it to the front
 *
 * @param cache - the context recs cache
 * @param key - the cache key
 * @returns the cached recs, undefined on miss
 */
export function getRecs(
  cache: Map<string, RecResult[]>,
  key: string,
): RecResult[] | undefined {
  const hit = cache.get(key);

  if (hit === undefined) {
    return undefined;
  }

  cache.delete(key);
  cache.set(key, hit);

  return hit;
}

/**
 * writes a recs result into the lru cache, evicting the oldest entry past the
 * limit
 *
 * @param cache - the context recs cache
 * @param key - the cache key
 * @param recs - the recs result to store
 */
export function setRecs(
  cache: Map<string, RecResult[]>,
  key: string,
  recs: RecResult[],
): void {
  cache.set(key, recs);

  if (cache.size > RECS_CACHE_LIMIT) {
    const oldest = cache.keys().next().value;

    if (oldest !== undefined) {
      cache.delete(oldest);
    }
  }
}

async function boot(): Promise<ServerContext> {
  const config = loadConfig();
  const db = await openDb("data/animanga.db");
  const search = await loadSearchIndex(db);
  const taxonomy = await loadTaxonomy("data/taxonomy.json");

  return {
    db,
    search,
    weights: config.weights,
    enabledTypes: new Set(MEDIA_TYPES.filter((type) => config[type])),
    adultIds: new Set(
      taxonomy.entries.filter((entry) => entry.adult).map((entry) => entry.id),
    ),
    recsCache: new Map(),
  };
}

/** test seam, resets the memoised singleton */
export function resetContext(): void {
  booting = undefined;
}
