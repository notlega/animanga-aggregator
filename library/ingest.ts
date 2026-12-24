import type { Database, LibraryStatus } from "@db/types";
import { createMatcher } from "@library/match";
import type { LibraryImportEntry, LibraryImportProvider } from "@library/types";
import type { Kysely, Transaction } from "kysely";

/**
 * import outcome counters
 */
export interface ImportStats {
  direct: number;

  fuzzy: number;

  /** queued for the review ui because no candidate was decisive */
  ambiguous: number;

  /** queued for the review ui because nothing resembled the title */
  unmatched: number;

  /** works whose sources disagree on status or score */
  divergent: number;

  /** entries whose media type is switched off in config */
  skipped: number;
}

/**
 * merged facts recomputed from every source row of one work
 */
interface MergedFacts {
  status: LibraryStatus | null;

  score: number | null;

  progress: number;

  needsReview: boolean;
}

/**
 * upserts one source row for a work, imported_at is insert-only
 *
 * @param trx - the import transaction
 * @param source - the provider namespace
 * @param internalId - the owning library row
 * @param entry - the normalised import entry
 * @param importedAt - iso timestamp of this import run
 */
async function upsertSourceRow(
  trx: Transaction<Database>,
  source: string,
  internalId: number,
  entry: LibraryImportEntry,
  importedAt: string,
): Promise<void> {
  const libraryRow = await trx
    .selectFrom("library")
    .select("internal_id")
    .where("internal_id", "=", internalId)
    .executeTakeFirst();

  if (!libraryRow) {
    await trx
      .insertInto("library")
      .values({
        internal_id: internalId,
        status: entry.status,
        score: entry.score,
        progress: entry.progress,
        updated_at: importedAt,
      })
      .execute();
  }

  const existing = await trx
    .selectFrom("library_sources")
    .select("id")
    .where("internal_id", "=", internalId)
    .where("source", "=", source)
    .where("source_ref", "=", entry.sourceRef)
    .executeTakeFirst();

  if (existing) {
    await trx
      .updateTable("library_sources")
      .set({
        status: entry.status,
        score: entry.score,
        progress: entry.progress,
      })
      .where("id", "=", existing.id)
      .execute();

    return;
  }

  await trx
    .insertInto("library_sources")
    .values({
      internal_id: internalId,
      source,
      source_ref: entry.sourceRef,
      status: entry.status,
      score: entry.score,
      progress: entry.progress,
      imported_at: importedAt,
    })
    .execute();
}

/**
 * recomputes merged facts from every source row of one work
 *
 * progress always takes the furthest value, status and score only merge
 * when every source agrees, disagreement sets needs_review for the ui
 *
 * @param rows - all library_sources rows of the work
 * @returns the merged facts
 */
function mergeFacts(
  rows: {
    status: LibraryStatus | null;
    score: number | null;
    progress: number | null;
  }[],
): MergedFacts {
  const statuses = new Set(
    rows.filter((row) => row.status !== null).map((row) => row.status),
  );
  const scores = new Set(
    rows.filter((row) => row.score !== null).map((row) => row.score),
  );
  const progress = Math.max(0, ...rows.map((row) => row.progress ?? 0));

  return {
    status:
      statuses.size === 1 ? (statuses.values().next().value ?? null) : null,
    score: scores.size === 1 ? (scores.values().next().value ?? null) : null,
    progress,
    needsReview: statuses.size > 1 || scores.size > 1,
  };
}

/**
 * queues an unresolved entry for the review ui, one row per source ref
 *
 * @param trx - the import transaction
 * @param source - the provider namespace
 * @param entry - the normalised import entry
 * @param candidates - candidate internal ids, best match first
 */
async function queueForReview(
  trx: Transaction<Database>,
  source: string,
  entry: LibraryImportEntry,
  candidates: number[],
): Promise<void> {
  const existing = await trx
    .selectFrom("review_queue")
    .select("id")
    .where("source", "=", source)
    .where("source_ref", "=", entry.sourceRef)
    .where("resolved", "=", 0)
    .executeTakeFirst();

  if (existing) {
    return;
  }

  await trx
    .insertInto("review_queue")
    .values({
      raw_title: entry.title,
      source,
      source_ref: entry.sourceRef,
      media_type: entry.mediaType,
      candidates: JSON.stringify(candidates),
      resolved_internal_id: null,
      resolved: 0,
    })
    .execute();
}

/**
 * imports parsed entries into the library
 *
 * resolved entries upsert the source row and recompute the merged view
 * from every source, progress takes the furthest value, status and score
 * disagreement flags needs_review. rows the user edited by hand are never
 * touched, only their source rows update. unresolved entries queue for the
 * review ui with their best candidates. idempotent, re-imports produce
 * identical stats
 *
 * @param db - the kysely handle
 * @param provider - the library import provider the entries came from
 * @param entries - parsed entries
 * @param enabledTypes - media types allowed to import, all types when omitted
 * @returns the import counters
 */
export async function importEntries(
  db: Kysely<Database>,
  provider: LibraryImportProvider,
  entries: LibraryImportEntry[],
  enabledTypes?: ReadonlySet<string>,
): Promise<ImportStats> {
  const stats: ImportStats = {
    direct: 0,
    fuzzy: 0,
    ambiguous: 0,
    unmatched: 0,
    divergent: 0,
    skipped: 0,
  };
  const importedAt = new Date().toISOString();

  await db.transaction().execute(async (trx) => {
    const matcher = createMatcher(trx, provider.id);

    for (const entry of entries) {
      if (enabledTypes !== undefined && !enabledTypes.has(entry.mediaType)) {
        stats.skipped += 1;

        continue;
      }

      const match = await matcher.resolve(entry);

      if (match.internalId === null) {
        if (match.kind === "ambiguous") {
          stats.ambiguous += 1;
        } else {
          stats.unmatched += 1;
        }

        await queueForReview(trx, provider.id, entry, match.candidates);

        continue;
      }

      stats[match.kind] += 1;
      const internalId = match.internalId;

      await upsertSourceRow(trx, provider.id, internalId, entry, importedAt);

      const sourceRows = await trx
        .selectFrom("library_sources")
        .select(["status", "score", "progress"])
        .where("internal_id", "=", internalId)
        .execute();
      const merged = mergeFacts(sourceRows);

      if (merged.needsReview) {
        stats.divergent += 1;
      }

      const libraryRow = await trx
        .selectFrom("library")
        .selectAll()
        .where("internal_id", "=", internalId)
        .executeTakeFirstOrThrow();

      if (libraryRow.user_modified_at) {
        continue;
      }

      await trx
        .updateTable("library")
        .set({
          status: merged.status ?? libraryRow.status,
          score: merged.score ?? libraryRow.score,
          progress: merged.progress,
          needs_review: merged.needsReview ? 1 : libraryRow.needs_review,
          updated_at: new Date().toISOString(),
        })
        .where("internal_id", "=", internalId)
        .execute();
    }
  });

  return stats;
}
