import { rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createJikanClient } from "@crawl/providers/mal-enrich/jikan";
import { runEnrichment } from "@crawl/providers/mal-enrich/scheduler";
import { createTenraiClient } from "@crawl/providers/mal-enrich/tenrai";
import type {
  EnrichmentClient,
  EnrichmentRecord,
} from "@crawl/providers/mal-enrich/types";
import { openDb } from "@db/connection";
import { loadDoneSet, loadTargets } from "@scripts/enrich-mal";
import { describe, expect, it, vi } from "vitest";

function okRecord(malId: number): EnrichmentRecord {
  return {
    malId,
    type: "manga",
    score: 7.5,
    scoredBy: 1000,
    rank: 50,
    popularity: 30,
    members: 20_000,
    titleJapanese: "テスト",
    source: "tenrai",
    error: null,
  };
}

describe("runEnrichment", () => {
  it("fetches across lanes until the queue drains", async () => {
    const calls: number[] = [];

    const clients = [
      {
        id: "tenrai",
        fetchFull: async (malId: number) => {
          calls.push(malId);

          return okRecord(malId);
        },
      },
    ];

    const result = await runEnrichment({
      clients,
      targets: [
        { malId: 1, type: "manga" },
        { malId: 2, type: "manga" },
      ],
      onBatch: async () => {},
      budgetMs: 10_000,
    });

    expect(result.fetched).toBe(2);
    expect(result.remaining).toBe(0);
    expect(calls).toEqual([1, 2]);
  });

  it("records not_found as done instead of retrying forever", async () => {
    const batches: EnrichmentRecord[][] = [];

    const clients: EnrichmentClient[] = [
      {
        id: "tenrai",
        fetchFull: async () => {
          return {
            malId: 999,
            type: "manga",
            score: null,
            scoredBy: null,
            rank: null,
            popularity: null,
            members: null,
            titleJapanese: null,
            source: "tenrai",
            error: "not_found",
          };
        },
      },
    ];

    const result = await runEnrichment({
      clients,
      targets: [{ malId: 999, type: "manga" }],
      onBatch: async (records) => {
        batches.push(records);
      },
      budgetMs: 10_000,
    });

    expect(result.fetched).toBe(1);
    expect(result.remaining).toBe(0);
    expect(batches[0][0].error).toBe("not_found");
  });

  it("pauses a failing lane and lets it recover within the run", async () => {
    let attempts = 0;
    let clock = 0;

    const client = {
      id: "tenrai",
      fetchFull: async (malId: number) => {
        attempts += 1;

        if (attempts <= 2) {
          throw new Error("connection refused");
        }

        return okRecord(malId);
      },
    };

    const result = await runEnrichment({
      clients: [client],
      targets: [
        { malId: 1, type: "manga" },
        { malId: 2, type: "manga" },
        { malId: 3, type: "manga" },
        { malId: 4, type: "manga" },
      ],
      onBatch: async () => {},
      budgetMs: 10_000,
      cooldownMs: 1,
      lanePauseMs: 1_000,
      laneStrikes: 2,
      now: () => ++clock,
      sleep: async (ms) => {
        clock += ms;
      },
    });

    expect(attempts).toBe(4);
    expect(result.fetched).toBe(2);
    expect(result.remaining).toBe(2);
  });

  it("stops at the budget deadline", async () => {
    const clients = [
      {
        id: "tenrai",
        fetchFull: async (malId: number) => {
          return okRecord(malId);
        },
      },
    ];

    let clock = 0;

    const result = await runEnrichment({
      clients,
      targets: [
        { malId: 1, type: "manga" },
        { malId: 2, type: "manga" },
        { malId: 3, type: "manga" },
      ],
      onBatch: async () => {},
      budgetMs: 100,
      now: () => {
        clock += 50;

        return clock;
      },
      sleep: async () => {},
    });

    expect(result.fetched).toBe(1);
    expect(result.remaining).toBe(2);
  });

  it("the tenrai client maps jikan-v4 fields", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          data: {
            score: 9.46,
            scored_by: 408724,
            rank: 1,
            popularity: 1,
            members: 817237,
            title_japanese: "ベルセルク",
          },
        }),
        { status: 200 },
      ),
    );

    const client = createTenraiClient({ fetchImpl });
    const record = await client.fetchFull(2, "manga");

    expect(record?.score).toBe(9.46);
    expect(record?.scoredBy).toBe(408724);
    expect(record?.error).toBeNull();

    const missing = createTenraiClient({
      fetchImpl: vi.fn().mockResolvedValue(new Response("", { status: 404 })),
    });
    const dead = await missing.fetchFull(999999, "manga");

    expect(dead?.error).toBe("not_found");
  });

  it("the jikan client maps jikan-edge fields", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          data: {
            score: 9.16,
            scoredBy: 120742,
            rank: 6,
            popularity: 26,
            members: 298719,
            titleJapanese: "MONSTER",
          },
        }),
        { status: 200 },
      ),
    );

    const client = createJikanClient({ fetchImpl });
    const record = await client.fetchFull(1, "manga");

    expect(record?.score).toBe(9.16);
    expect(record?.scoredBy).toBe(120742);
    expect(record?.source).toBe("jikan");
    expect(record?.error).toBeNull();

    const missing = createJikanClient({
      fetchImpl: vi.fn().mockResolvedValue(new Response("", { status: 404 })),
    });
    const dead = await missing.fetchFull(999999, "manga");

    expect(dead?.error).toBe("not_found");
  });
});

describe("loadDoneSet", () => {
  it("keys entries by mal id and media type", async () => {
    const path = join(tmpdir(), `sidecar-${Date.now()}.jsonl`);

    await writeFile(
      path,
      `${JSON.stringify({ malId: 8769, type: "anime" })}\n${JSON.stringify({ malId: 8769, type: "manga" })}\n`,
    );

    const done = await loadDoneSet(path);

    expect(done.has("8769:anime")).toBe(true);
    expect(done.has("8769:manga")).toBe(true);

    await rm(path);
  });
});

describe("loadTargets", () => {
  it("keeps both sides of a mal id namespace collision", async () => {
    const db = await openDb(":memory:");

    const anime = await db
      .insertInto("media")
      .values({
        type: "anime",
        provider: "anilist",
        external_id: "1",
        updated_at: new Date().toISOString(),
      })
      .returning("internal_id")
      .executeTakeFirstOrThrow();
    const manga = await db
      .insertInto("media")
      .values({
        type: "manga",
        provider: "mangabaka",
        external_id: "2",
        updated_at: new Date().toISOString(),
      })
      .returning("internal_id")
      .executeTakeFirstOrThrow();

    await db
      .insertInto("media_ids")
      .values([
        {
          internal_id: anime.internal_id,
          provider: "mal",
          external_id: "8769",
        },
        {
          internal_id: manga.internal_id,
          provider: "mal",
          external_id: "8769",
        },
      ])
      .execute();

    const targets = await loadTargets(db);

    expect(targets).toHaveLength(2);
    expect(targets.map((target) => target.type).sort()).toEqual([
      "anime",
      "manga",
    ]);

    await db.destroy();
  });
});
