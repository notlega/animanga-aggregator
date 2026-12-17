import { parseArgs } from "node:util";
import { crawl } from "@crawl/libs/crawl";
import { createAdapter } from "@crawl/providers";
import { CliError, fail } from "@libs/cli";
import { type Config, loadConfig } from "@libs/config";
import {
  CRAWLABLE_PROVIDERS,
  type CrawlableProviderId,
  MEDIA_TYPES,
  type MediaType,
} from "@libs/consts";
import { ZodError } from "zod";

const helpMessage = `
USAGE: crawl [provider ...] [--option]
crawls anime/manga data for the given providers, each type toggles on/off in config.json

  --type [anime|manga]                - specifies what type of data to crawl, leave blank for both
  --resume [existing jsonl file path] - resumes crawl from an existing jsonl file (single pair only)
  --archive                           - gzips a completed jsonl to <epoch>-<provider>-<type>.jsonl.gz before a fresh crawl
  --help                              - prints this help message

EXAMPLES:
  crawl                              - crawls both types from every crawlable provider
  crawl anilist                      - crawls both types from anilist
  crawl --type manga                 - crawls manga from every crawlable provider
  crawl anilist --type manga --archive - archives the finished manga jsonl and recrawls it fresh
  crawl anilist --type manga --resume data/raw/anilist-manga.jsonl - resumes the manga crawl
`;

interface CrawlPair {
  provider: CrawlableProviderId;
  type: MediaType;
}

function resolvePairs(
  config: Config,
  positionals: string[],
  types: MediaType[],
): CrawlPair[] {
  const requested = new Set(positionals);

  for (const provider of requested) {
    if (!CRAWLABLE_PROVIDERS.includes(provider as CrawlableProviderId)) {
      fail(`no crawl adapter for provider: ${provider}`, helpMessage);
    }
  }

  const pairs: CrawlPair[] = [];

  for (const type of types) {
    if (!config[type]) {
      if (types.length === 1) {
        fail(`${type} is disabled in config.json`, helpMessage);
      }

      continue;
    }

    for (const provider of requested.size > 0
      ? requested
      : CRAWLABLE_PROVIDERS) {
      pairs.push({ provider: provider as CrawlableProviderId, type });
    }
  }

  if (pairs.length === 0) {
    fail(
      "no crawlable provider/type pairs - enable anime or manga in config.json",
      helpMessage,
    );
  }

  return pairs;
}

function checkResume(pairs: CrawlPair[], resume: string | undefined): void {
  if (resume === undefined) {
    return;
  }

  if (pairs.length !== 1) {
    fail(
      "--resume requires exactly one provider/type pair (narrow with arguments)",
      helpMessage,
    );
  }

  const { provider, type } = pairs[0];

  if (resume !== `data/raw/${provider}-${type}.jsonl`) {
    fail(
      `--resume path must be data/raw/${provider}-${type}.jsonl for this pair`,
      helpMessage,
    );
  }
}

/**
 * CLI entry, resolves crawl pairs from the config type toggles and the
 * registered crawlable providers, CLI arguments narrow the selection
 *
 * @param argv - process.argv.slice(2)
 * @returns process exit code
 */
async function main(argv: string[]): Promise<number> {
  try {
    const { positionals, values } = parseArgs({
      args: argv,
      allowPositionals: true,
      strict: true,
      options: {
        resume: {
          type: "string",
        },
        type: {
          type: "string",
        },
        archive: {
          type: "boolean",
        },
        help: {
          type: "boolean",
        },
      },
    });

    if (values.help) {
      console.info(helpMessage);

      return 0;
    }

    if (values.archive && values.resume !== undefined) {
      fail("--archive cannot be combined with --resume", helpMessage);
    }

    const config = loadConfig();

    const types =
      values.type === undefined
        ? [...MEDIA_TYPES]
        : MEDIA_TYPES.includes(values.type as MediaType)
          ? [values.type as MediaType]
          : fail(`invalid type: ${values.type}`, helpMessage);

    const pairs = resolvePairs(config, positionals, types);

    checkResume(pairs, values.resume);

    for (const pair of pairs) {
      const startedAt = Date.now();

      console.info(`crawling ${pair.provider}/${pair.type}`);

      const result = await crawl(
        pair,
        createAdapter(pair.provider, pair.type),
        {
          resumePath: values.resume,
          archive: values.archive === true,
          dataDir: config.dataDir,
        },
      );

      console.info(
        `done ${pair.provider}/${pair.type}: ${result.totalEntries} entries, ` +
          `${result.pagesCrawled} pages in ${Math.round((Date.now() - startedAt) / 1000)}s`,
      );
    }

    return 0;
  } catch (error) {
    if (error instanceof CliError) {
      console.error(error.message);

      return 1;
    }

    if (error instanceof SyntaxError) {
      console.error(`config.json is not valid JSON: ${error.message}`);

      return 1;
    }

    if (error instanceof ZodError) {
      const fields = error.issues
        .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
        .join("\n  ");

      console.error(`invalid config.json:\n  ${fields}`);

      return 1;
    }

    console.error(error instanceof Error ? error.message : "unknown error");

    return 1;
  }
}

const exitCode = await main(process.argv.slice(2));
process.exit(exitCode);
