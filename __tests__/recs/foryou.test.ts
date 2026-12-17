import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDb } from "@db/connection";
import { quantizeVector } from "@recs/embeddings";
import { loadTasteVector, memberWeight } from "@recs/foryou";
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
