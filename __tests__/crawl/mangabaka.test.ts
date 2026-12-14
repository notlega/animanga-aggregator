import { normaliseSeries } from "@crawl/providers/mangabaka/normalise";
import type { SeriesBundle } from "@crawl/providers/mangabaka/types";
import { describe, expect, it } from "vitest";

const dice: SeriesBundle = {
  series: {
    id: 1,
    description: "A webtoon about a dice that changes everything.",
    published_start_date: "2011-09-30",
    status: "releasing",
    content_rating: "safe",
    type: "manhwa",
    original_language: "ko",
    cover_url_template: "https://api.mangabaka.org/v1/cover/1/{width}.{format}",
    authors: '["Seolki Yun"]',
    artists: '["Seolki Yun"]',
  },
  titles: [
    {
      position: 0,
      language: "ko",
      traits: '["native"]',
      title: "다이스",
      is_primary: 1,
    },
    {
      position: 1,
      language: "en",
      traits: '["official"]',
      title: "DICE",
      is_primary: 1,
    },
    {
      position: 2,
      language: "ko-Latn",
      traits: '["native"]',
      title: "Daiseu",
      is_primary: 1,
    },
  ],
  tags: [
    { name: "Action", is_genre: 1, is_spoiler: 0, weight: "defining" },
    { name: "Time Manipulation", is_genre: 0, is_spoiler: 0, weight: "core" },
    { name: "Big Plot Twist", is_genre: 0, is_spoiler: 1, weight: "defining" },
  ],
  stats: { rating: 87.5, popularity_global_current: 42, rating_count: 3102 },
  sources: [
    { provider: "anilist", id: "80727" },
    { provider: "my_anime_list", id: "90929" },
    { provider: "manga_updates", id: "xy123" },
  ],
};

describe("normaliseSeries", () => {
  it("maps the dump series with refs and rekeys the type", () => {
    const entry = normaliseSeries(dice);

    expect(entry.provider).toBe("mangabaka");
    expect(entry.externalId).toBe("1");
    expect(entry.type).toBe("manga");
    expect(entry.format).toBe("Manhwa");
    expect(entry.refs).toEqual({ anilist: "80727", mal: "90929" });
  });

  it("maps titles from language and traits", () => {
    const entry = normaliseSeries(dice);

    expect(entry.titles.romaji).toBe("Daiseu");
    expect(entry.titles.english).toBe("DICE");
    expect(entry.titles.native).toBe("다이스");
  });

  it("maps the editorial adult verdict from content_rating", () => {
    expect(normaliseSeries(dice).isAdult).toBe(false);

    const erotic = normaliseSeries({
      ...dice,
      series: { ...dice.series, content_rating: "pornographic" },
    });

    expect(erotic.isAdult).toBe(true);
  });

  it("maps stats to a raw score block and a popularity rank", () => {
    const entry = normaliseSeries(dice);

    expect(entry.score).toBe(87.5);
    expect(entry.scoreRaw).toEqual({
      value: 87.5,
      scale: 100,
      votes: 3102,
      kind: "aggregate",
    });
    expect(entry.popularity).toBeNull();
    expect(entry.popularityRank).toBe(42);
  });

  it("drops spoiler tags and maps weights", () => {
    const entry = normaliseSeries(dice);

    expect(entry.genres).toEqual(["Action"]);
    expect(entry.tags).toEqual([{ name: "Time Manipulation", rank: 70 }]);
  });

  it("maps the country from the original language", () => {
    expect(normaliseSeries(dice).country).toBe("KR");

    const tw = normaliseSeries({
      ...dice,
      series: {
        ...dice.series,
        original_language: "zh-Hant-TW",
        type: "manhua",
      },
    });

    expect(tw.country).toBe("TW");
    expect(tw.format).toBe("Manhua");
  });

  it("maps status, start year and the cover template", () => {
    const entry = normaliseSeries(dice);

    expect(entry.status).toBe("Releasing");
    expect(entry.startYear).toBe(2011);
    expect(entry.coverUrl).toBe("https://api.mangabaka.org/v1/cover/1/480.jpg");
  });
});
