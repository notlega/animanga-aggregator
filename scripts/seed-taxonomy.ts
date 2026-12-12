import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { TaxonomyProvider } from "@libs/taxonomy";
import { TAXONOMY_PROVIDERS } from "@libs/taxonomy";
import { normaliseText } from "@libs/text";

const helpMessage = `
USAGE: seed:taxonomy [--help]
fetches genre and tag enums from anilist and mangabaka and writes the seed file

  --help - prints this help message

EXAMPLES:
  seed:taxonomy
`;

const UA = "animanga-aggregator-dev (local personal tool)";
const DATA_DIR = "data";
const RAW_DIR = join(DATA_DIR, "raw");
const SEED_PATH = join(DATA_DIR, "taxonomy.seed.json");
const HAND_PATH = join(DATA_DIR, "taxonomy.json");

type Aliases = Record<TaxonomyProvider, string[]>;

interface SeedEntry {
  id: string;
  name: string;
  kind: "genre" | "tag" | "demographic" | "format";
  adult: boolean;
  note: string;
  aliases: Aliases;
}

interface AniListTag {
  name: string;
  isAdult: boolean;
}

interface AniListGraphQLResponse {
  data?: { GenreCollection?: string[]; MediaTagCollection?: AniListTag[] };
  errors?: { message: string }[];
}

interface MangaBakaGenre {
  label: string;
  value: string;
}

interface MangaBakaAPIResponse {
  status: number;
  data?: MangaBakaGenre[];
  message?: string;
}

const emptyAliases = (): Aliases =>
  Object.fromEntries(
    TAXONOMY_PROVIDERS.map((p) => [p, []]),
  ) as unknown as Aliases;

function slugify(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: { "User-Agent": UA, ...(init?.headers ?? {}) },
  });

  if (!response.ok) {
    throw new Error(`${response.status} ${response.statusText} for ${url}`);
  }

  return response.json() as T;
}

async function fetchAniList(): Promise<{
  genres: string[];
  tags: AniListTag[];
}> {
  const body = {
    query: "query { GenreCollection MediaTagCollection { name isAdult } }",
  };
  const json = await fetchJson<AniListGraphQLResponse>(
    "https://graphql.anilist.co",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    },
  );

  if (json.errors?.length) {
    throw new Error(`AniList GraphQL errors: ${JSON.stringify(json.errors)}`);
  }

  return {
    genres: json.data?.GenreCollection ?? [],
    tags: json.data?.MediaTagCollection ?? [],
  };
}

async function fetchMangaBaka(): Promise<MangaBakaGenre[]> {
  const json = await fetchJson<MangaBakaAPIResponse>(
    "https://api.mangabaka.org/v1/genres",
  );

  if (json.status !== 200) {
    throw new Error(
      `MangaBaka API errors: ${JSON.stringify(json.message || "unknown error")}`,
    );
  }

  return json.data ?? [];
}

const MAL_GENRES = [
  "Action",
  "Adventure",
  "Avant Garde",
  "Award Winning",
  "Boys Love",
  "Comedy",
  "Drama",
  "Fantasy",
  "Gourmet",
  "Horror",
  "Mystery",
  "Romance",
  "Sci-Fi",
  "Slice of Life",
  "Sports",
  "Supernatural",
  "Suspense",
  "Ecchi",
  "Erotica",
  "Hentai",
] as const;
const MAL_DEMOGRAPHICS = [
  "Shounen",
  "Shoujo",
  "Seinen",
  "Josei",
  "Kids",
] as const;

const MANGABAKA_DEMOGRAPHICS = new Set([
  "Seinen",
  "Shoujo",
  "Shounen",
  "Josei",
  "Lolicon",
  "Shotacon",
]);
const MANGABAKA_FORMATS = new Set(["Doujinshi"]);
const MANGABAKA_ADULT = new Set([
  "Adult",
  "Ecchi",
  "Erotica",
  "Hentai",
  "Lolicon",
  "Shotacon",
  "Smut",
  "Boys Love",
  "Girls Love",
  "Yaoi",
  "Yuri",
]);

const ANILIST_ADULT_GENRES = new Set(["Ecchi", "Hentai"]);

const DEMOGRAPHICS = new Set(["Shounen", "Shoujo", "Seinen", "Josei", "Kids"]);

function slugFor(entries: SeedEntry[], name: string): string {
  const id = slugify(name);
  const existing = entries.find((e) => e.id === id);

  if (existing && existing.name !== name) {
    throw new Error(
      `taxonomy id collision: "${id}" already used by "${existing.name}", refusing "${name}" — resolve by hand`,
    );
  }

  return id;
}

function findByLabel(
  entries: SeedEntry[],
  provider: TaxonomyProvider,
  label: string,
): SeedEntry | undefined {
  const key = normaliseText(label);

  return entries.find((e) => {
    if (normaliseText(e.name) === key) {
      return true;
    }

    return e.aliases[provider].some((a) => normaliseText(a) === key);
  });
}

function addAlias(entry: SeedEntry, provider: TaxonomyProvider, label: string) {
  if (!entry.aliases[provider].includes(label)) {
    entry.aliases[provider].push(label);
    entry.aliases[provider].sort((a, b) => a.localeCompare(b));
  }
}

async function main() {
  if (process.argv.includes("--help")) {
    console.info(helpMessage);

    process.exit(0);
  }

  await mkdir(RAW_DIR, { recursive: true });

  const anilist = await fetchAniList();
  await writeFile(
    join(RAW_DIR, "taxonomy-seed-anilist.json"),
    JSON.stringify(anilist, null, 2),
  );

  const mangabaka = await fetchMangaBaka();
  await writeFile(
    join(RAW_DIR, "taxonomy-seed-mangabaka.json"),
    JSON.stringify(mangabaka, null, 2),
  );

  const entries: SeedEntry[] = [];

  for (const genre of [...anilist.genres].sort((a, b) => a.localeCompare(b))) {
    entries.push({
      id: slugFor(entries, genre),
      name: genre,
      kind: "genre",
      adult: ANILIST_ADULT_GENRES.has(genre),
      note: "",
      aliases: emptyAliases(),
    });

    addAlias(entries[entries.length - 1], "anilist", genre);
  }

  for (const tag of [...anilist.tags].sort((a, b) =>
    a.name.localeCompare(b.name),
  )) {
    const hit = findByLabel(entries, "anilist", tag.name);

    if (hit) {
      addAlias(hit, "anilist", tag.name);
      continue;
    }

    entries.push({
      id: slugFor(entries, tag.name),
      name: tag.name,
      kind: DEMOGRAPHICS.has(tag.name) ? "demographic" : "tag",
      adult: tag.isAdult,
      note: "",
      aliases: emptyAliases(),
    });

    addAlias(entries[entries.length - 1], "anilist", tag.name);
  }

  for (const genre of [...mangabaka].sort((a, b) =>
    a.label.localeCompare(b.label),
  )) {
    const hit = findByLabel(entries, "mangabaka", genre.label);

    if (hit) {
      addAlias(hit, "mangabaka", genre.label);
      continue;
    }

    const kind = MANGABAKA_DEMOGRAPHICS.has(genre.label)
      ? "demographic"
      : MANGABAKA_FORMATS.has(genre.label)
        ? "format"
        : "tag";

    entries.push({
      id: slugFor(entries, genre.label),
      name: genre.label,
      kind,
      adult: MANGABAKA_ADULT.has(genre.label),
      note: "",
      aliases: emptyAliases(),
    });

    addAlias(entries[entries.length - 1], "mangabaka", genre.label);
  }

  for (const genre of MAL_GENRES) {
    const hit = findByLabel(entries, "mal", genre);

    if (hit) {
      addAlias(hit, "mal", genre);
      continue;
    }

    entries.push({
      id: slugFor(entries, genre),
      name: genre,
      kind: "tag",
      adult: ["Ecchi", "Erotica", "Hentai"].includes(genre),
      note: "mal-only genre label",
      aliases: emptyAliases(),
    });

    addAlias(entries[entries.length - 1], "mal", genre);
  }

  for (const demo of MAL_DEMOGRAPHICS) {
    const hit = findByLabel(entries, "mal", demo);

    if (hit) {
      addAlias(hit, "mal", demo);
      continue;
    }

    entries.push({
      id: slugFor(entries, demo),
      name: demo,
      kind: "demographic",
      adult: false,
      note: "",
      aliases: emptyAliases(),
    });

    addAlias(entries[entries.length - 1], "mal", demo);
  }

  entries.sort((a, b) => a.id.localeCompare(b.id));

  const file = { version: 1, entries };
  await writeFile(SEED_PATH, `${JSON.stringify(file, null, 2)}\n`);

  // only on first run
  let bootstrapped = false;
  try {
    await readFile(HAND_PATH, "utf8");
  } catch {
    await writeFile(HAND_PATH, `${JSON.stringify(file, null, 2)}\n`);
    bootstrapped = true;
  }

  const count = (kind: string) => entries.filter((e) => e.kind === kind).length;

  console.log(
    `taxonomy seed: ${entries.length} entries ` +
      `(genre ${count("genre")}, tag ${count("tag")}, ` +
      `demographic ${count("demographic")}, format ${count("format")})`,
  );
  console.log(
    `adult: ${entries.filter((e) => e.adult).length}, ` +
      `seed → ${SEED_PATH}${bootstrapped ? `, bootstrapped ${HAND_PATH}` : ""}`,
  );
}

await main();
