import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pruneUnseen } from "@db/build-db";
import { openDb } from "@db/connection";
import type { Database } from "@db/types";
import { type Kysely, sql } from "kysely";
import { afterAll, expect, it } from "vitest";

const dir = mkdtempSync(join(tmpdir(), "prune-"));

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

/**
 * creates the seen temp table holding two of three seeded ids
 *
 * @param db - open catalog database
 */
async function seedSeen(db: Kysely<Database>): Promise<void> {
  await sql`create temp table build_seen (provider text not null, type text not null, external_id text not null, primary key (provider, type, external_id))`.execute(
    db,
  );
  await sql`insert into build_seen values ('anilist', 'manga', '1'), ('anilist', 'manga', '2')`.execute(
    db,
  );
}

/**
 * seeds one media row
 *
 * @param db - open catalog database
 * @param internalId - the row id
 * @param externalId - provider external id
 */
async function seedMedia(
  db: Kysely<Database>,
  internalId: number,
  externalId: string,
): Promise<void> {
  await db
    .insertInto("media")
    .values({
      internal_id: internalId,
      provider: "anilist",
      external_id: externalId,
      type: "manga",
      is_adult: 0,
      updated_at: "2026-12-18",
    })
    .execute();
}

it("prunes unseen rows and their embeddings", async () => {
  const db = await openDb(join(dir, "prune.db"));

  await seedMedia(db, 1, "1");
  await seedMedia(db, 2, "2");
  await seedMedia(db, 3, "3");

  await db
    .insertInto("media_embeddings")
    .values({ internal_id: 3, vector: Buffer.alloc(388) })
    .execute();

  await seedSeen(db);

  const counts = await pruneUnseen(db);

  expect(counts.pruned).toBe(1);
  expect(counts.tombstoned).toBe(0);

  const remaining = await db
    .selectFrom("media")
    .select("internal_id")
    .execute();

  expect(remaining.map((row) => row.internal_id).sort()).toEqual([1, 2]);

  const embeddings = await db
    .selectFrom("media_embeddings")
    .select("internal_id")
    .execute();

  expect(embeddings).toHaveLength(0);

  await db.destroy();
});

it("keeps stale rows the library still references", async () => {
  const db = await openDb(join(dir, "tombstone.db"));

  await seedMedia(db, 1, "1");
  await seedMedia(db, 3, "3");

  await db
    .insertInto("library")
    .values({
      internal_id: 3,
      status: "completed",
      score: 8,
      progress: 1,
      updated_at: "2026-12-18",
    })
    .execute();

  await seedSeen(db);

  const counts = await pruneUnseen(db);

  expect(counts.pruned).toBe(0);
  expect(counts.tombstoned).toBe(1);

  const remaining = await db
    .selectFrom("media")
    .select("internal_id")
    .execute();

  expect(remaining.map((row) => row.internal_id).sort()).toEqual([1, 3]);

  await db.destroy();
});
