import {
  type FeatureBlocks,
  jaccard,
  scoreBreakdown,
  setOverlap,
  tagOverlap,
} from "@recs/score";
import { describe, expect, it } from "vitest";

const blocks = (partial: Partial<FeatureBlocks>): FeatureBlocks => ({
  genres: new Set(),
  tags: new Map(),
  studios: new Set(),
  staff: new Set(),
  ...partial,
});

const weights = { genres: 1, tags: 2, studios: 1.5, staff: 1.5, dense: 0 };

describe("jaccard", () => {
  it("returns 0 for two empty sets", () => {
    expect(jaccard(new Set(), new Set())).toBe(0);
  });

  it("returns 1 for identical sets", () => {
    expect(jaccard(new Set(["a", "b"]), new Set(["a", "b"]))).toBe(1);
  });

  it("returns 0 for disjoint sets", () => {
    expect(jaccard(new Set(["a"]), new Set(["b"]))).toBe(0);
  });

  it("scales with shared fraction", () => {
    expect(jaccard(new Set(["a", "b"]), new Set(["b", "c"]))).toBeCloseTo(
      1 / 3,
    );
  });
});

describe("tagOverlap", () => {
  it("returns 0 when nothing is shared", () => {
    const a = blocks({ tags: new Map([["x", 90]]) }).tags;
    const b = blocks({ tags: new Map([["y", 90]]) }).tags;

    expect(tagOverlap(a, b)).toBe(0);
  });

  it("weights by both ranks", () => {
    const a = blocks({ tags: new Map([["x", 100]]) }).tags;
    const b = blocks({ tags: new Map([["x", 50]]) }).tags;

    expect(tagOverlap(a, b)).toBeCloseTo(0.5);
  });

  it("treats null ranks as 50", () => {
    const a = blocks({ tags: new Map([["x", null]]) }).tags;
    const b = blocks({ tags: new Map([["x", null]]) }).tags;

    expect(tagOverlap(a, b)).toBeCloseTo(0.25);
  });

  it("normalises across shared tags", () => {
    const a = blocks({
      tags: new Map([
        ["x", 100],
        ["y", 100],
      ]),
    }).tags;
    const b = blocks({
      tags: new Map([
        ["x", 100],
        ["y", 100],
        ["z", 100],
      ]),
    }).tags;

    expect(tagOverlap(a, b)).toBe(1);
  });
});

describe("setOverlap", () => {
  it("returns 0 when either side is empty", () => {
    expect(setOverlap(new Set(["a"]), new Set())).toBe(0);
  });

  it("uses the smaller set as denominator", () => {
    expect(setOverlap(new Set(["a", "b"]), new Set(["a", "x", "y", "z"]))).toBe(
      0.5,
    );
  });
});

describe("scoreBreakdown", () => {
  it("weights blocks and sums the total", () => {
    const a = blocks({
      genres: new Set(["sci-fi"]),
      tags: new Map([["space", 100]]),
      studios: new Set(["sunrise"]),
      staff: new Set(["watanabe:Director"]),
    });

    const b = blocks({
      genres: new Set(["sci-fi"]),
      tags: new Map([["space", 100]]),
      studios: new Set(["sunrise"]),
      staff: new Set(["watanabe:Director"]),
    });

    const breakdown = scoreBreakdown(a, b, weights);

    expect(breakdown.genres).toBe(1);
    expect(breakdown.tags).toBe(1);
    expect(breakdown.studios).toBe(1);
    expect(breakdown.staff).toBe(1);
    expect(breakdown.total).toBe(1 + 2 + 1.5 + 1.5);
  });

  it("total is 0 for fully disjoint works", () => {
    const a = blocks({
      genres: new Set(["sci-fi"]),
      tags: new Map([["space", 80]]),
    });
    const b = blocks({
      genres: new Set(["romance"]),
      tags: new Map([["school", 80]]),
    });

    expect(scoreBreakdown(a, b, weights).total).toBe(0);
  });

  it("staff jaccard bounds thin-staff matches", () => {
    const a = blocks({ staff: new Set(["x:Director"]) });
    const b = blocks({
      staff: new Set(["x:Director", "y:Director", "z:Director", "w:Director"]),
    });

    // min-side ratio would give 1.0, jaccard gives 1/4
    expect(scoreBreakdown(a, b, weights).staff).toBe(0.25);
  });
});
