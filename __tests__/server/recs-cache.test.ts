import { getRecs, RECS_CACHE_LIMIT, setRecs } from "@server/context";
import { describe, expect, it } from "vitest";

describe("recs lru cache", () => {
  it("evicts the oldest entry past the limit", () => {
    const cache = new Map<string, never[]>();

    for (let i = 0; i < RECS_CACHE_LIMIT; i += 1) {
      setRecs(cache, `key-${i}`, []);
    }

    expect(cache.size).toBe(RECS_CACHE_LIMIT);

    // touching key-0 moves it to the back, so key-1 evicts first
    expect(getRecs(cache, "key-0")).toEqual([]);

    setRecs(cache, "key-new", []);

    expect(cache.has("key-1")).toBe(false);
    expect(cache.has("key-0")).toBe(true);
    expect(cache.size).toBe(RECS_CACHE_LIMIT);
  });
});
