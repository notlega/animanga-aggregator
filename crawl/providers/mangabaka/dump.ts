import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import Database from "better-sqlite3";

import type { DumpMarker, LatestDump, Manifest, ManifestDay } from "./types";

const MANIFEST_URL = "https://api.mangabaka.org/v2/database/manifest.json";

const DUMP_BASE_URL = "https://api.mangabaka.org/v2/database";

const SQLITE_PATH = "series.sqlite";

const execFileAsync = promisify(execFile);

/**
 * picks the newest manifest day that ships a zip
 *
 * @param manifest - the parsed manifest.json
 * @returns the newest day with a zip file
 * @throws {Error} when the manifest carries no zip
 */
function latestDay(manifest: Manifest): LatestDump {
  for (const day of manifest.days) {
    const file = day.files.find((entry) => entry.format === "zip");

    if (file !== undefined) {
      return { day, file: file.file, sha256: file.sha256, size: file.size };
    }
  }

  throw new Error("manifest carries no zip dump");
}

/**
 * verifies the download url before any bytes are fetched
 *
 * a HEAD request must return 200 with a content-length matching the manifest
 * size, so a wrong or throttled url fails before the 260 mb download
 *
 * @param url - the dated dump zip url
 * @param size - the expected content length in bytes
 * @throws {Error} when the url fails verification
 */
async function verifyUrl(url: string, size: number): Promise<void> {
  const head = await fetch(url, { method: "HEAD" });

  if (!head.ok) {
    throw new Error(
      `dump url failed verification: ${url} returned ${head.status}`,
    );
  }

  const length = Number(head.headers.get("content-length") ?? "0");

  if (length !== size) {
    throw new Error(
      `dump url failed verification: expected ${size} bytes, server reports ${length}`,
    );
  }
}

/**
 * downloads the dump zip and verifies it against the manifest sha256
 *
 * the stream is hashed while it lands, a mismatch deletes the file instead
 * of leaving a corrupt archive behind
 *
 * @param url - the dated dump zip url
 * @param zipPath - where the zip is written
 * @param sha256 - the expected digest from the manifest
 */
async function downloadDump(
  url: string,
  zipPath: string,
  sha256: string,
): Promise<void> {
  const response = await fetch(url);

  if (!response.ok || response.body === null) {
    throw new Error(`dump download failed: ${url} returned ${response.status}`);
  }

  const hash = createHash("sha256");

  const hasher = new Transform({
    transform(chunk, _encoding, callback) {
      hash.update(chunk);
      callback(null, chunk);
    },
  });

  try {
    await pipeline(
      Readable.fromWeb(response.body as never),
      hasher,
      createWriteStream(zipPath),
    );
  } catch (error) {
    await rm(zipPath, { force: true });

    throw error;
  }

  if (hash.digest("hex") !== sha256) {
    await rm(zipPath, { force: true });

    throw new Error(`dump checksum mismatch: expected ${sha256}`);
  }
}

/**
 * unpacks the verified zip with the system unzip binary
 *
 * @param zipPath - the verified zip
 * @param dumpDir - the directory holding the dump
 * @throws {Error} when no unzip binary exists
 */
async function unpackDump(zipPath: string, dumpDir: string): Promise<void> {
  try {
    await execFileAsync("unzip", ["-o", "-q", zipPath, "-d", dumpDir]);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      throw new Error(
        "the unzip binary is required to unpack the mangabaka dump",
      );
    }

    throw error;
  }
}

/**
 * opens the unpacked dump and validates it against the manifest day
 *
 * @param sqlitePath - the unpacked dump database
 * @param day - the manifest day the dump came from
 * @returns the readonly dump handle
 * @throws {Error} on wrong schema version or series count
 */
function validateDump(sqlitePath: string, day: ManifestDay): Database.Database {
  const dump = new Database(sqlitePath, { readonly: true });

  const schemaVersion = dump
    .prepare("select value from meta where key = 'schema_version'")
    .get() as { value: string } | undefined;

  const count = (
    dump.prepare("select count(*) as n from series").get() as { n: number }
  ).n;

  if (schemaVersion === undefined || !schemaVersion.value.startsWith("2.")) {
    dump.close();

    throw new Error(
      `dump schema_version is not 2.x: ${String(schemaVersion?.value)}`,
    );
  }

  if (count !== day.series_count) {
    dump.close();

    throw new Error(
      `dump holds ${count} series, manifest declares ${day.series_count}`,
    );
  }

  return dump;
}

/**
 * fetches the newest dump into the dump directory
 *
 * the manifest names the latest dated zip, the url is verified with a HEAD
 * request, the download is checksummed and unpacked, the sqlite is validated
 * against the manifest counts. an up-to-date valid dump is reused untouched
 *
 * @param dumpDir - the directory holding the dump and its marker
 * @returns the open readonly dump handle
 */
export async function ensureDump(dumpDir: string): Promise<Database.Database> {
  const response = await fetch(MANIFEST_URL);

  if (!response.ok) {
    throw new Error(`manifest fetch failed: ${response.status}`);
  }

  const manifest = (await response.json()) as Manifest;
  const { day, file, sha256, size } = latestDay(manifest);

  console.info(`dump: ${day.date}, ${day.series_count} series`);

  const sqlitePath = join(dumpDir, SQLITE_PATH);
  const markerPath = join(dumpDir, "dump.json");

  let marker: DumpMarker | undefined;

  try {
    marker = JSON.parse(await readFile(markerPath, "utf-8")) as DumpMarker;
  } catch {
    marker = undefined;
  }

  if (marker?.date === day.date && marker.sha256 === sha256) {
    console.info(`reusing dump from ${day.date}`);

    return validateDump(sqlitePath, day);
  }

  await mkdir(dumpDir, { recursive: true });

  const url = `${DUMP_BASE_URL}/${file}`;

  await verifyUrl(url, size);

  console.info(`downloading ${file} (${Math.round(size / 1024 / 1024)} mb)`);

  const zipPath = join(dumpDir, file);

  await downloadDump(url, zipPath, sha256);
  await unpackDump(zipPath, dumpDir);
  await rm(zipPath, { force: true });

  const nextMarker: DumpMarker = { date: day.date, sha256 };

  await writeFile(markerPath, JSON.stringify(nextMarker), "utf-8");

  return validateDump(sqlitePath, day);
}
