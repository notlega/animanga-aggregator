import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDb } from "@db/connection";
import { cosine, dequantizeVector, quantizeVector } from "@recs/embeddings";
import { afterAll, expect, it } from "vitest";

const dir = mkdtempSync(join(tmpdir(), "embeddings-"));

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

it("roundtrips a unit vector within quantisation error", () => {
  const values = new Float32Array(384);

  for (let i = 0; i < 384; i += 1) {
    values[i] = Math.sin(i * 0.1) / 19.596;
  }

  const blob = quantizeVector(values);
  const out = new Float32Array(384);

  dequantizeVector(blob, out);

  expect(blob.length).toBe(388);

  let worst = 0;

  for (let i = 0; i < 384; i += 1) {
    worst = Math.max(worst, Math.abs(values[i] - out[i]));
  }

  expect(worst).toBeLessThan(0.004);
});

it("scores cosine against known vectors", () => {
  const left = new Float32Array(384);
  const right = new Float32Array(384);

  left[0] = 1;
  right[0] = 1;

  expect(cosine(left, right)).toBeCloseTo(1);
  expect(cosine(left, left)).toBeCloseTo(1);

  right[0] = 0;
  right[1] = 1;

  expect(cosine(left, right)).toBeCloseTo(0);
});

it("stores and reads a blob through the table", async () => {
  const db = await openDb(join(dir, "animanga.db"));

  const values = new Float32Array(384);

  values[3] = 1;

  await db
    .insertInto("media_embeddings")
    .values({ internal_id: 7, vector: quantizeVector(values) })
    .execute();

  const row = await db
    .selectFrom("media_embeddings")
    .select("vector")
    .where("internal_id", "=", 7)
    .executeTakeFirstOrThrow();

  const out = new Float32Array(384);

  dequantizeVector(row.vector, out);

  expect(out[3]).toBeGreaterThan(0.99);
  expect(out[0]).toBe(0);

  await db.destroy();
});
