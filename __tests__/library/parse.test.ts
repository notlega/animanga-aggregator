import { malProvider } from "@library/providers/mal/parse";
import { describe, expect, it } from "vitest";

const parseMalExport = malProvider.parse;

const ANIME_XML = `<?xml version="1.0" encoding="UTF-8"?>
<myanimelist>
  <anime>
    <series_animedb_id>1</series_animedb_id>
    <series_title>Cowboy Bebop</series_title>
    <series_type>TV</series_type>
    <my_watched_episodes>26</my_watched_episodes>
    <my_score>9</my_score>
    <my_status>Completed</my_status>
    <my_start_date>01-02-2021</my_start_date>
    <my_finish_date>0000-00-00</my_finish_date>
  </anime>
  <manga>
    <manga_mangadb_id>166182</manga_mangadb_id>
    <manga_title><![CDATA["Ano Toki Tasukete Itadaita Monster Musume desu."]]></manga_title>
    <my_read_chapters>49</my_read_chapters>
    <my_read_volumes>0</my_read_volumes>
    <my_start_date>2024-09-09</my_start_date>
    <my_finish_date>0000-00-00</my_finish_date>
    <my_score>0</my_score>
    <my_status>Reading</my_status>
  </manga>
</myanimelist>`;

describe("parseMalExport", () => {
  it("parses anime and manga blocks with normalised fields", () => {
    const entries = parseMalExport(ANIME_XML, "test.xml");

    expect(entries).toHaveLength(2);

    const [anime, manga] = entries;

    expect(anime.sourceRef).toBe("1");
    expect(anime.mediaType).toBe("anime");
    expect(anime.status).toBe("completed");
    expect(anime.score).toBe(9);
    expect(anime.progress).toBe(26);
    expect(anime.startDate).toBe("01-02-2021");
    expect(anime.finishDate).toBeNull();

    expect(manga.sourceRef).toBe("166182");
    expect(manga.mediaType).toBe("manga");
    expect(manga.status).toBe("reading");
    expect(manga.score).toBeNull();
    expect(manga.progress).toBe(49);
    expect(manga.startDate).toBe("2024-09-09");
    expect(manga.finishDate).toBeNull();
  });

  it("handles a single entry that fast-xml-parser does not wrap in an array", () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<myanimelist>
  <anime>
    <series_animedb_id>5</series_animedb_id>
    <series_title>Trigun</series_title>
    <my_score>10</my_score>
    <my_status>Plan to Watch</my_status>
  </anime>
</myanimelist>`;
    const entries = parseMalExport(xml, "test.xml");

    expect(entries).toHaveLength(1);
    expect(entries[0].status).toBe("planning");
    expect(entries[0].score).toBe(10);
    expect(entries[0].progress).toBe(0);
  });

  it("throws naming the file on a missing root", () => {
    expect(() => parseMalExport("<wrong/>", "bad.xml")).toThrow("bad.xml");
  });

  it("throws on an unknown status label", () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<myanimelist>
  <anime>
    <series_animedb_id>1</series_animedb_id>
    <series_title>X</series_title>
    <my_status>Someday</my_status>
  </anime>
</myanimelist>`;

    expect(() => parseMalExport(xml, "test.xml")).toThrow(
      'unknown mal status: "Someday"',
    );
  });

  it("throws on an entry missing its series id", () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<myanimelist>
  <anime>
    <series_title>X</series_title>
  </anime>
</myanimelist>`;

    expect(() => parseMalExport(xml, "test.xml")).toThrow("missing series id");
  });
});
