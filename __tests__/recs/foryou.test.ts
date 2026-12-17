import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDb } from "@db/connection";
import { quantizeVector } from "@recs/embeddings";
import { loadTasteVector, memberWeight, rankForYou } from "@recs/foryou";
import { afterAll, expect, it } from "vitest";

const dir = mkdtempSync(join(tmpdir(), "foryou-"));

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

it("weights statuses and scores per the table", () => {
  expect(memberWeight("watching", null)).toBe(1);
  expect(memberWeight("completed", 10)).toBeCloseTo(1);
  expect(memberWeight("completed", 5)).toBeCloseTo(0.75);
  expect(memberWeight("on_hold", null)).toBe(0.6);
  expect(memberWeight("planning", 10)).toBeCloseTo(0.3);
  expect(memberWeight("dropped", 10)).toBe(0);
});

it("builds a taste vector from library rows and embeddings", async () => {
  const db = await openDb(join(dir, "animanga.db"));

  await db
    .insertInto("media")
    .values([
      {
        internal_id: 1,
        provider: "anilist",
        external_id: "1",
        type: "manga",
        is_adult: 0,
        updated_at: "2026-12-18",
      },
      {
        internal_id: 2,
        provider: "anilist",
        external_id: "2",
        type: "manga",
        is_adult: 0,
        updated_at: "2026-12-18",
      },
      {
        internal_id: 3,
        provider: "anilist",
        external_id: "3",
        type: "manga",
        is_adult: 0,
        updated_at: "2026-12-18",
      },
    ])
    .execute();

  await db
    .insertInto("library")
    .values([
      {
        internal_id: 1,
        status: "completed",
        score: 10,
        progress: 1,
        updated_at: "2026-12-18",
      },
      {
        internal_id: 2,
        status: "dropped",
        score: 2,
        progress: 1,
        updated_at: "2026-12-18",
      },
    ])
    .execute();

  const unit = new Float32Array(384);

  unit[0] = 1;

  await db
    .insertInto("media_embeddings")
    .values({ internal_id: 1, vector: quantizeVector(unit) })
    .execute();

  const taste = await loadTasteVector(db, "manga");

  expect(taste).not.toBeNull();
  expect(taste?.members).toBe(1);
  expect(taste?.dense[0]).toBeCloseTo(1);
  expect(taste?.weight).toBeCloseTo(1);

  await db.destroy();
});

it("returns null when no member carries an embedding", async () => {
  const db = await openDb(join(dir, "empty.db"));

  await db
    .insertInto("media")
    .values([
      {
        internal_id: 1,
        provider: "anilist",
        external_id: "1",
        type: "anime",
        is_adult: 0,
        updated_at: "2026-12-18",
      },
    ])
    .execute();

  await db
    .insertInto("library")
    .values([
      {
        internal_id: 1,
        status: "watching",
        score: null,
        progress: 0,
        updated_at: "2026-12-18",
      },
    ])
    .execute();

  expect(await loadTasteVector(db, "anime")).toBeNull();

  await db.destroy();
});

/**
 * one-hot vector on a single axis for prefilter assertions
 *
 * @param axis - the axis to set, 0-383
 * @returns a unit float vector
 */
function unit(axis: number): Float32Array {
  const values = new Float32Array(384);

  values[axis] = 1;

  return values;
}

it("ranks by dense prefilter and excludes the library", async () => {
  const db = await openDb(join(dir, "rank.db"));

  await db
    .insertInto("media")
    .values([
      {
        internal_id: 1,
        provider: "anilist",
        external_id: "1",
        type: "manga",
        is_adult: 0,
        updated_at: "2026-12-18",
      },
      {
        internal_id: 2,
        provider: "anilist",
        external_id: "2",
        type: "manga",
        is_adult: 0,
        updated_at: "2026-12-18",
      },
      {
        internal_id: 3,
        provider: "anilist",
        external_id: "3",
        type: "manga",
        is_adult: 0,
        updated_at: "2026-12-18",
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

  await db
    .insertInto("library")
    .values([
      {
        internal_id: 1,
        status: "completed",
        score: 10,
        progress: 1,
        updated_at: "2026-12-18",
      },
    ])
    .execute();

  const taste = await loadTasteVector(db, "manga");

  if (taste === null) {
    throw new Error("taste vector was expected");
  }

  const results = await rankForYou(db, taste, {
    weights: { genres: 1.5, tags: 2, studios: 1, staff: 1, dense: 1.5 },
  });

  expect(results.some((row) => row.internalId === 1)).toBe(false);

  const best = results[0];

  expect(best?.internalId).toBe(2);
  expect(best?.dense).toBeGreaterThan(0.99);
  expect(best?.type).toBe("manga");

  await db.destroy();
});
