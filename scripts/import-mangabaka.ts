import { mkdir, rename, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { archiveOutput } from "@crawl/libs/archive";
import { appendEntries } from "@crawl/libs/jsonl";
import { ensureDump } from "@crawl/providers/mangabaka/dump";
import { normaliseSeries } from "@crawl/providers/mangabaka/normalise";
import type {
  MangaBakaSeries,
  MangaBakaSource,
  MangaBakaStats,
  MangaBakaTag,
  MangaBakaTitle,
  SeriesBundle,
} from "@crawl/providers/mangabaka/types";
import { runCli } from "@libs/cli";
import { loadConfig } from "@libs/config";

/** series converted per append batch, jsonl page batches sit near this */
const BATCH = 1000;

/** conversion progress tick, batch length divides it evenly */
const TICK = 50000;

const helpMessage = `
USAGE: import:mangabaka [--help]
fetches the latest mangabaka v2 dump and writes data/raw/mangabaka-manga.jsonl

  an existing jsonl is gzipped to <epoch>-mangabaka-manga.jsonl.gz first
  the dump lands in data/dumps/mangabaka and is reused while current

EXAMPLES:
  import:mangabaka
`;

/**
 * converts the newest mangabaka dump into the provider jsonl
 *
 * fetches and verifies the dump, archives an existing jsonl, then writes a
 * .new file that replaces the old jsonl only after the full pass verified
 * its line count, so a crash never leaves a half-written source of truth
 *
 * @param argv - process.argv.slice(2)
 * @returns the process exit code
 */
async function main(argv: string[]): Promise<number> {
  if (argv.includes("--help")) {
    console.info(helpMessage);

    return 0;
  }

  const config = loadConfig();
  const outPath = join(config.dataDir, "raw", "mangabaka-manga.jsonl");
  const tmpPath = `${outPath}.new`;
  const dumpDir = join(config.dataDir, "dumps", "mangabaka");

  await mkdir(dumpDir, { recursive: true });

  await mkdir(dirname(outPath), { recursive: true });

  const dump = await ensureDump(dumpDir);

  let count = 0;
  let linked = 0;

  try {
    const expected = (
      dump.prepare("select count(*) as n from series").get() as { n: number }
    ).n;

    let exists = false;

    try {
      await stat(outPath);

      exists = true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        throw error;
      }
    }

    if (exists) {
      const archivePath = await archiveOutput(outPath, "mangabaka", "manga");

      console.info(`archived ${outPath} to ${archivePath}`);
    }

    const series = dump.prepare(
      "select id, description, published_start_date, status, content_rating, type, original_language, cover_url_template, authors, artists from series order by id",
    );
    const titlesOf = dump.prepare(
      "select position, language, traits, title, is_primary from series_titles where series_id = ? order by position",
    );
    const tagsOf = dump.prepare(
      "select t.name, t.is_genre, st.is_spoiler, st.weight from series_tags st join tags t on t.id = st.tag_id where st.series_id = ?",
    );
    const statsOf = dump.prepare(
      "select rating, popularity_global_current, rating_count from series_stats where series_id = ?",
    );
    const sourcesOf = dump.prepare(
      "select provider, id from series_sources where series_id = ?",
    );

    const batch: SeriesBundle[] = [];

    for (const row of series.iterate() as IterableIterator<MangaBakaSeries>) {
      const sources = sourcesOf.all(row.id) as MangaBakaSource[];

      if (sources.some((source) => source.provider === "anilist")) {
        linked += 1;
      }

      batch.push({
        series: row,
        titles: titlesOf.all(row.id) as MangaBakaTitle[],
        tags: tagsOf.all(row.id) as MangaBakaTag[],
        stats: (statsOf.get(row.id) as MangaBakaStats | undefined) ?? null,
        sources,
      });

      if (batch.length === BATCH) {
        await appendEntries(tmpPath, batch.map(normaliseSeries));
        count += batch.length;
        batch.length = 0;

        if (count % TICK === 0) {
          console.info(`converted ${count}`);
        }
      }
    }

    await appendEntries(tmpPath, batch.map(normaliseSeries));
    count += batch.length;

    if (count !== expected) {
      throw new Error(
        `converted ${count} of ${expected} series, refusing the swap`,
      );
    }
  } finally {
    dump.close();
  }

  await rename(tmpPath, outPath);

  console.info(`converted ${count} series (${linked} linked to anilist)`);
  console.info(`wrote ${outPath}`);

  return 0;
}

runCli(() => main(process.argv.slice(2)));
