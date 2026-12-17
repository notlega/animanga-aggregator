import { readFile, writeFile } from "node:fs/promises";
import { openDb } from "@db/connection";
import { runCli } from "@libs/cli";
import { loadConfig } from "@libs/config";

const helpMessage = `
USAGE: curate:taxonomy [--help]
writes data/taxonomy.proposals.md from the unmapped tag raws in the catalog db

  --help - prints this message

every unmapped raw gets a proposal: an alias target when the dice
coefficient over folded names clears 0.85 against a non-demographic entry,
otherwise a new entry. adult flags propose from a marker word list
`;

/** chars folded away before the exact-hit comparison */
const FOLD = /[\s_:'’,.-]+/g;

/** raws containing any of these propose adult true */
const ADULT_MARKERS = [
  "intercourse",
  "sexual",
  "nude",
  "nudity",
  "porn",
  "hentai",
  "erotic",
  "penetrat",
  "paizuri",
  "incest",
  "futanari",
  "nipple",
  "bdsm",
  "orgy",
  "blowjob",
  "creampie",
  "gangbang",
  "twincest",
  "masturbat",
  "semen",
  "glory hole",
  "smut",
  "bara",
  "uncensored",
] as const;

/** dice bigram threshold for proposing an existing entry as alias target */
const SIMILARITY = 0.85;

/** folded names shorter than this never propose an alias target */
const MIN_FOLD_LENGTH = 6;

/** path of the hand-edited taxonomy, read only */
const TAXONOMY_PATH = "data/taxonomy.json";

/** report destination */
const PROPOSALS_PATH = "data/taxonomy.proposals.md";

interface TaxonomyEntry {
  id: string;
  name: string;
  kind: string;
  adult: boolean;
  note: string;
  aliases: Record<string, string[]>;
}

interface TaxonomyFile {
  version: string;
  entries: TaxonomyEntry[];
}

interface Proposal {
  raw: string;
  count: number;
  adult: boolean;
  target: string | null;
}

/**
 * normalises a tag name for comparison
 *
 * @param raw - the raw provider label
 * @returns the folded form
 */
function fold(raw: string): string {
  return raw.toLowerCase().replace(FOLD, " ").trim();
}

/**
 * slugifies a raw label into a candidate entry id
 *
 * @param raw - the raw provider label
 * @returns the slug
 */
function slugify(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/**
 * dice coefficient over character bigrams
 *
 * @param left - first folded string
 * @param right - second folded string
 * @returns the similarity 0 to 1
 */
function dice(left: string, right: string): number {
  if (left === right) {
    return 1;
  }

  const grams = (value: string): Set<string> => {
    const set = new Set<string>();

    for (let i = 0; i < value.length - 1; i += 1) {
      set.add(value.slice(i, i + 2));
    }

    return set;
  };

  const leftGrams = grams(left);
  const rightGrams = grams(right);

  let shared = 0;

  for (const gram of leftGrams) {
    if (rightGrams.has(gram)) {
      shared += 1;
    }
  }

  return (2 * shared) / (leftGrams.size + rightGrams.size);
}

/**
 * builds the folded name surface of the taxonomy
 *
 * @param entries - the taxonomy entries
 * @returns folded name to owning entry
 */
function buildSurface(entries: TaxonomyEntry[]): Map<string, TaxonomyEntry> {
  const surface = new Map<string, TaxonomyEntry>();

  for (const entry of entries) {
    surface.set(fold(entry.id), entry);
    surface.set(fold(entry.name), entry);

    for (const aliases of Object.values(entry.aliases)) {
      for (const alias of aliases) {
        surface.set(fold(alias), entry);
      }
    }
  }

  return surface;
}

/**
 * finds the closest taxonomy entry for a folded raw name
 * demographic entries and short names never become alias targets: the dice
 * coefficient over 4 to 5 character folds turns any 0.85 hit into a false
 * pairing like scars to cars
 *
 * @param folded - the folded raw name
 * @param surface - the folded name surface
 * @returns the entry id and score, or null under the threshold
 */
function nearest(
  folded: string,
  surface: Map<string, TaxonomyEntry>,
): { id: string; score: number } | null {
  if (folded.length < MIN_FOLD_LENGTH) {
    return null;
  }

  let best: { id: string; score: number } | null = null;

  for (const [name, entry] of surface) {
    if (entry.kind === "demographic") {
      continue;
    }

    const score = dice(folded, name);

    if (score >= SIMILARITY && (best === null || score > best.score)) {
      best = { id: entry.id, score };
    }
  }

  return best;
}

/**
 * renders one proposal line
 *
 * @param proposal - the proposal to render
 * @returns the markdown line
 */
function describe(proposal: Proposal): string {
  const adult = proposal.adult ? ", adult true" : "";
  const rows = proposal.count === 1 ? "1 row" : `${proposal.count} rows`;

  const target = proposal.target
    ? `proposed alias of \`${proposal.target}\`${adult}`
    : `new entry \`id: ${slugify(proposal.raw)}\`${adult}`;

  return `\`${proposal.raw}\` (${rows}) - ${target}`;
}

/**
 * writes the proposals report
 *
 * @param proposals - the proposals, sorted by row count
 * @returns the process exit code
 */
async function writeReport(proposals: Proposal[]): Promise<number> {
  const longTail = proposals.filter((proposal) => proposal.count <= 2);
  const bulk = proposals.filter((proposal) => proposal.count > 2);

  const lines: string[] = [
    "# taxonomy curation proposals",
    "",
    `proposals: ${proposals.length} (${bulk.length} above 2 rows, ${longTail.length} long tail)`,
    "",
    "## proposals above 2 rows",
    "",
  ];

  for (const proposal of bulk) {
    lines.push(`- ${describe(proposal)}`);
  }

  lines.push("", "## long tail - 2 rows or fewer", "");

  for (const proposal of longTail) {
    lines.push(`- ${describe(proposal)}`);
  }

  await writeFile(PROPOSALS_PATH, `${lines.join("\n")}\n`);

  console.info(
    `wrote ${PROPOSALS_PATH}: ${proposals.length} proposals, ${longTail.length} long tail`,
  );

  return 0;
}

/**
 * runs the curation pass
 *
 * @returns the process exit code
 */
async function main(): Promise<number> {
  if (process.argv.includes("--help")) {
    console.info(helpMessage);

    return 0;
  }

  const file = JSON.parse(
    await readFile(TAXONOMY_PATH, "utf8"),
  ) as TaxonomyFile;
  const surface = buildSurface(file.entries);
  const config = loadConfig();
  const db = await openDb(`${config.dataDir}/animanga.db`);

  const rows = await db
    .selectFrom("media_tags")
    .select(["provider", "raw"])
    .execute();

  const freq = new Map<string, number>();

  for (const row of rows) {
    if (row.provider !== "mangabaka") {
      continue;
    }

    if (!surface.has(fold(row.raw))) {
      freq.set(row.raw, (freq.get(row.raw) ?? 0) + 1);
    }
  }

  const sorted = [...freq.entries()].sort((left, right) => right[1] - left[1]);

  const proposals: Proposal[] = [];

  for (const [raw, count] of sorted) {
    const folded = fold(raw);
    const hit = nearest(folded, surface);
    const adult = ADULT_MARKERS.some((marker) => folded.includes(marker));

    proposals.push({ raw, count, adult, target: hit?.id ?? null });
  }

  await db.destroy();

  return writeReport(proposals);
}

runCli(() => main());
