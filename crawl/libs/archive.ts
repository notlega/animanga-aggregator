import { createReadStream, createWriteStream } from "node:fs";
import { rename, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { pipeline } from "node:stream/promises";
import { createGzip } from "node:zlib";

/**
 * gzips a completed crawl output into a timestamped archive and removes the
 * original
 *
 * the archive is written to a tmp path first, so a failed gzip never
 * destroys the source file
 *
 * @param outPath - the jsonl file to archive
 * @param provider - provider namespace used in the archive name
 * @param type - media type used in the archive name
 * @returns the archive path
 */
export async function archiveOutput(
  outPath: string,
  provider: string,
  type: string,
): Promise<string> {
  const epoch = Math.floor(Date.now() / 1000);
  const archivePath = join(
    dirname(outPath),
    `${epoch}-${provider}-${type}.jsonl.gz`,
  );
  const tmpPath = `${archivePath}.tmp`;

  await pipeline(
    createReadStream(outPath),
    createGzip(),
    createWriteStream(tmpPath),
  );

  await rename(tmpPath, archivePath);
  await rm(outPath);

  return archivePath;
}
