import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDb } from "@db/connection";
import type { Database } from "@db/types";
import { quantizeVector } from "@recs/embeddings";
import { similar } from "@recs/engine";
import type { Kysely } from "kysely";
import { afterAll, expect, it } from "vitest";

const dir = mkdtempSync(join(tmpdir(), "similar-"));

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

/** weights with a heavy dense term so one cosine can flip the sparse order */
const weights = { genres: 1, tags: 1, studios: 1, staff: 1, dense: 1.5 };

/**
 * one-hot vector on a single axis for cosine assertions
 *
 * @param axis - the axis to set, 0-383
 * @returns a unit float vector
 */
function unit(axis: number): Float32Array {
  const values = new Float32Array(384);

  values[axis] = 1;

  return values;
}

/**
 * seeds three manga sharing genre action
 *
 * candidate 2 carries comedy so the sparse jaccard ranks 3 first, and the
 * embeddings aim 2 at the source axis and 3 away, so the dense term must
 * reverse the order for the blend assertion to mean anything
 *
 * @param db - open catalog database
 */
async function seedWorks(db: Kysely<Database>): Promise<void> {
  await db
    .insertInto("media")
    .values([
      {
        internal_id: 1,
        provider: "anilist",
        external_id: "1",
        type: "manga",
        is_adult: 0,
        updated_at: "2026-12-24",
      },
      {
        internal_id: 2,
        provider: "anilist",
        external_id: "2",
        type: "manga",
        is_adult: 0,
        updated_at: "2026-12-24",
      },
      {
        internal_id: 3,
        provider: "anilist",
        external_id: "3",
        type: "manga",
        is_adult: 0,
        updated_at: "2026-12-24",
      },
    ])
    .execute();

  await db
    .insertInto("media_genres")
    .values([
      {
        internal_id: 1,
        canonical_id: "action",
        provider: "anilist",
        raw: "Action",
      },
      {
        internal_id: 1,
        canonical_id: "drama",
        provider: "anilist",
        raw: "Drama",
      },
      {
        internal_id: 2,
        canonical_id: "action",
        provider: "anilist",
        raw: "Action",
      },
      {
        internal_id: 2,
        canonical_id: "comedy",
        provider: "anilist",
        raw: "Comedy",
      },
      {
        internal_id: 2,
        canonical_id: "drama",
        provider: "anilist",
        raw: "Drama",
      },
      {
        internal_id: 3,
        canonical_id: "action",
        provider: "anilist",
        raw: "Action",
      },
      {
        internal_id: 3,
        canonical_id: "drama",
        provider: "anilist",
        raw: "Drama",
      },
    ])
    .execute();

  await db
    .insertInto("media_embeddings")
    .values([
      { internal_id: 1, vector: quantizeVector(unit(0)) },
      { internal_id: 2, vector: quantizeVector(unit(0)) },
      { internal_id: 3, vector: quantizeVector(unit(1)) },
    ])
    .execute();
}

it("blends the dense cosine into the sparse ranking", async () => {
  const db = await openDb(join(dir, "similar.db"));

  await seedWorks(db);

  const results = await similar(db, 1, { weights });

  expect(results).toHaveLength(2);

  const best = results[0];
  const runnerUp = results[1];

  if (best === undefined || runnerUp === undefined) {
    throw new Error("expected two ranked results");
  }

  expect(best.internalId).toBe(2);
  expect(best.dense).toBeGreaterThan(0.99);
  expect(runnerUp.internalId).toBe(3);
  expect(runnerUp.dense).toBeLessThan(0.01);

  // the sparse breakdown keeps its own totals, dense only moves the order
  expect(best.breakdown.total).toBeLessThan(runnerUp.breakdown.total);

  await db.destroy();
});

it("falls back to the sparse order without a source embedding", async () => {
  const db = await openDb(join(dir, "similar.db"));

  await db
    .deleteFrom("media_embeddings")
    .where("internal_id", "=", 1)
    .execute();

  const results = await similar(db, 1, { weights });

  expect(results).toHaveLength(2);

  const best = results[0];
  const runnerUp = results[1];

  if (best === undefined || runnerUp === undefined) {
    throw new Error("expected two ranked results");
  }

  expect(best.internalId).toBe(3);
  expect(best.dense).toBe(0);
  expect(runnerUp.internalId).toBe(2);
  expect(runnerUp.dense).toBe(0);

  await db.destroy();
});
