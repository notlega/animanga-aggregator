import type { Database, LibraryStatus } from "@db/types";
import type { Kysely } from "kysely";

export interface LibraryEdit {
  status?: LibraryStatus;
  score?: number | null;
  progress?: number;
}

/**
 * applies a manual edit to one library row and protects it from re-imports
 *
 * @param db - open catalog database
 * @param internalId - the library work
 * @param edit - fields to overwrite, absent fields keep their value
 * @throws when no library row exists for the id
 */
export async function applyLibraryEdit(
  db: Kysely<Database>,
  internalId: number,
  edit: LibraryEdit,
): Promise<void> {
  await db.transaction().execute(async (trx) => {
    const result = await trx
      .updateTable("library")
      .set({
        ...(edit.status !== undefined ? { status: edit.status } : {}),
        ...(edit.score !== undefined ? { score: edit.score } : {}),
        ...(edit.progress !== undefined ? { progress: edit.progress } : {}),
        user_modified_at: new Date().toISOString(),
        needs_review: 0,
      })
      .where("internal_id", "=", internalId)
      .executeTakeFirst();

    if (Number(result.numUpdatedRows) === 0) {
      throw new Error(`no library row for internal_id ${internalId}`);
    }
  });
}

/**
 * resolves one review queue entry, linking it to a confirmed work or rejecting it
 *
 * @param db - open catalog database
 * @param entryId - the review queue row
 * @param internalId - confirmed catalog work, null rejects the entry
 * @throws when no review queue entry exists for the id
 */
export async function resolveReviewEntry(
  db: Kysely<Database>,
  entryId: number,
  internalId: number | null,
): Promise<void> {
  await db.transaction().execute(async (trx) => {
    const entry = await trx
      .selectFrom("review_queue")
      .select(["source", "source_ref"])
      .where("id", "=", entryId)
      .executeTakeFirst();

    if (entry === undefined) {
      throw new Error(`no review queue entry ${entryId}`);
    }

    if (internalId !== null) {
      const existing = await trx
        .selectFrom("library")
        .select(["internal_id"])
        .where("internal_id", "=", internalId)
        .executeTakeFirst();

      if (existing === undefined) {
        await trx
          .insertInto("library")
          .values({
            internal_id: internalId,
            status: "planning",
            updated_at: new Date().toISOString(),
          })
          .execute();
      }

      const alreadyLinked =
        entry.source_ref !== null
          ? await trx
              .selectFrom("library_sources")
              .select(["id"])
              .where("internal_id", "=", internalId)
              .where("source", "=", entry.source)
              .where("source_ref", "=", entry.source_ref)
              .executeTakeFirst()
          : undefined;

      if (alreadyLinked === undefined && entry.source_ref !== null) {
        await trx
          .insertInto("library_sources")
          .values({
            internal_id: internalId,
            source: entry.source,
            source_ref: entry.source_ref,
            imported_at: new Date().toISOString(),
          })
          .execute();
      }
    }

    await trx
      .updateTable("review_queue")
      .set({ resolved: 1, resolved_internal_id: internalId })
      .where("id", "=", entryId)
      .execute();
  });
}
