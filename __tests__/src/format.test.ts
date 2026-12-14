import { describe, expect, it } from "vitest";

import {
  countLabel,
  countryLabel,
  scoreLabel,
  statusLabel,
  synopsisSegments,
} from "../../src/lib/format";

describe("countryLabel", () => {
  it("maps jp kr cn tw", () => {
    expect(countryLabel("JP")).toBe("manga");
    expect(countryLabel("KR")).toBe("manhwa");
    expect(countryLabel("CN")).toBe("manhua");
    expect(countryLabel("TW")).toBe("manhua");
  });

  it("falls back to other", () => {
    expect(countryLabel(null)).toBe("other");
    expect(countryLabel("FR")).toBe("other");
  });
});

describe("statusLabel", () => {
  it("renders the stored statuses", () => {
    expect(statusLabel("on_hold")).toBe("on hold");
    expect(statusLabel("planning")).toBe("planning");
  });
});

describe("scoreLabel", () => {
  it("renders one decimal or a dash", () => {
    expect(scoreLabel(null)).toBe("-");
    expect(scoreLabel(8.5)).toBe("8.5");
  });
});

describe("countLabel", () => {
  it("renders compact counts", () => {
    expect(countLabel(null)).toBe("-");
    expect(countLabel(999)).toBe("999");
    expect(countLabel(87_908)).toBe("87.9k");
    expect(countLabel(2_400_000)).toBe("2.4m");
  });
});

describe("synopsisSegments", () => {
  it("splits spoiler markers out and strips tags", () => {
    const segments = synopsisSegments(
      "A war begins. ~!the hero dies!~<br>Written by <b>somebody</b>",
    );

    expect(segments).toEqual([
      { text: "A war begins. ", spoiler: false },
      { text: "the hero dies", spoiler: true },
      { text: "\nWritten by somebody", spoiler: false },
    ]);
  });

  it("decodes named and numeric entities", () => {
    const segments = synopsisSegments("Guts &amp; Grif&#105;s&#8230;");

    expect(segments).toEqual([{ text: "Guts & Grifis…", spoiler: false }]);
  });

  it("drops unknown entities and empty segments", () => {
    const segments = synopsisSegments("plain &x; text");

    expect(segments).toEqual([{ text: "plain  text", spoiler: false }]);
  });
});
