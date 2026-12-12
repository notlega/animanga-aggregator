import { parseArgs } from "node:util";
import { crawl } from "@crawl/libs/crawl";
import { createAdapter } from "@crawl/providers";
import { CliError, fail } from "@libs/cli";
import { type Config, loadConfig } from "@libs/config";
import {
  MEDIA_TYPES,
  type MediaType,
  PROVIDERS,
  type ProviderId,
} from "@libs/consts";
import { ZodError } from "zod";

const helpMessage = `
USAGE: crawl [provider ...] [--option]
crawls specified providers for anime/manga data using providers enabled in config.json

  --type [anime|manga]                - specifies what type of data to crawl, leave blank for both
  --resume [existing jsonl file path] - resumes crawl from an existing jsonl file (single pair only)
  --archive                           - gzips a completed jsonl to <epoch>-<provider>-<type>.jsonl.gz before a fresh crawl
  --help                              - prints this help message

EXAMPLES:
  crawl                              - crawls both types from every provider enabled in config.json
  crawl anilist                      - crawls both types from anilist (where anilist is enabled)
  crawl --type manga                 - crawls manga from every manga provider enabled in config.json
  crawl anilist --type manga --archive - archives the finished manga jsonl and recrawls it fresh
  crawl mal --type anime --resume data/raw/mal-anime.jsonl - resumes the mal anime crawl
`;

interface CrawlPair {
  provider: ProviderId;
  type: MediaType;
}

function providersForType(
  config: Config,
  type: MediaType,
): readonly ProviderId[] {
  const section = config[type];

  return section.enabled ? section.providers : [];
}

function resolvePairs(
  config: Config,
  positionals: string[],
  types: MediaType[],
): CrawlPair[] {
  const requested = new Set(positionals);

  for (const provider of requested) {
    if (!PROVIDERS.includes(provider as ProviderId)) {
      fail(`invalid provider: ${provider}`, helpMessage);
    }
  }

  const pairs: CrawlPair[] = [];

  for (const type of types) {
    const enabled = providersForType(config, type);

    if (enabled.length === 0) {
      if (types.length === 1) {
        fail(`${type} is disabled in config.json`, helpMessage);
      }

      continue;
    }

    const selected =
      requested.size === 0
        ? new Set(enabled)
        : requested.intersection(new Set(enabled));

    for (const provider of requested) {
      if (!selected.has(provider as ProviderId)) {
        fail(
          `${provider} is not enabled for ${type} in config.json`,
          helpMessage,
        );
      }
    }

    for (const provider of selected) {
      if (provider === "mal" && !config.providers.mal?.clientId) {
        fail(`mal requires providers.mal.clientId in config.json`, helpMessage);
      }

      pairs.push({ provider, type });
    }
  }

  if (pairs.length === 0) {
    fail(
      "no crawlable provider/type pairs - check config.json enabled flags",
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
 * CLI entry, resolves config driven crawl pairs and runs them sequentially
 * config.json is the single source of truth for what may be crawled, CLI
 * arguments only narrow it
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
