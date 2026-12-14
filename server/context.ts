import { openDb } from "@db/connection";
import type { Database } from "@db/types";
import { loadConfig } from "@libs/config";
import { loadTaxonomy } from "@libs/taxonomy";
import type { Weights } from "@recs/score";
import { loadSearchIndex, type SearchIndex } from "@server/search";
import type { Kysely } from "kysely";

export interface ServerContext {
  db: Kysely<Database>;
  search: SearchIndex;
  weights: Weights;

  /** canonical ids of adult-flagged taxonomy entries */
  adultIds: ReadonlySet<string>;
}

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

async function boot(): Promise<ServerContext> {
  const config = loadConfig();
  const db = await openDb("data/animanga.db");
  const search = await loadSearchIndex(db);
  const taxonomy = await loadTaxonomy("data/taxonomy.json");

  return {
    db,
    search,
    weights: config.weights,
    adultIds: new Set(
      taxonomy.entries.filter((entry) => entry.adult).map((entry) => entry.id),
    ),
  };
}

/** test seam, resets the memoised singleton */
export function resetContext(): void {
  booting = undefined;
}
