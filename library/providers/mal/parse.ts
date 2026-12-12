import type { LibraryImportEntry, LibraryImportProvider } from "@library/types";
import type { MediaType } from "@libs/consts";
import { XMLParser } from "fast-xml-parser";

import {
  normaliseDate,
  normaliseProgress,
  normaliseScore,
  normaliseStatus,
} from "./normalise";
import type { MalAnimeEntry, MalMangaEntry } from "./types";

/**
 * parses tag values as text so ids and scores stay strings until normalise
 */
const parser = new XMLParser({
  ignoreAttributes: true,
  parseTagValue: false,
  trimValues: true,
});

/**
 * wraps a possibly-single element value in an array
 *
 * @param value - the parsed element, present zero one or many times
 * @returns the value as an array
 */
function ensureArray<T>(value: T | T[] | undefined): T[] {
  if (value === undefined) {
    return [];
  }

  return Array.isArray(value) ? value : [value];
}

/**
 * normalises one anime block
 *
 * @param raw - the upstream anime fields
 * @returns the normalised import entry
 * @throws when the entry has no series id
 */
function toAnimeEntry(raw: MalAnimeEntry): LibraryImportEntry {
  const sourceRef = String(raw.series_animedb_id ?? "").trim();
  const title = String(raw.series_title ?? "").trim();

  if (sourceRef.length === 0) {
    throw new Error(`mal anime entry missing series id: "${title}"`);
  }

  return {
    sourceRef,
    title,
    mediaType: "anime" satisfies MediaType,
    status: normaliseStatus(raw.my_status),
    score: normaliseScore(raw.my_score),
    progress: normaliseProgress(raw.my_watched_episodes),
    startDate: normaliseDate(raw.my_start_date),
    finishDate: normaliseDate(raw.my_finish_date),
  };
}

/**
 * normalises one manga block, chapters win over volumes for progress
 *
 * @param raw - the upstream manga fields
 * @returns the normalised import entry
 * @throws when the entry has no series id
 */
function toMangaEntry(raw: MalMangaEntry): LibraryImportEntry {
  const sourceRef = String(raw.manga_mangadb_id ?? "").trim();
  const title = String(raw.manga_title ?? "").trim();

  if (sourceRef.length === 0) {
    throw new Error(`mal manga entry missing series id: "${title}"`);
  }

  return {
    sourceRef,
    title,
    mediaType: "manga" satisfies MediaType,
    status: normaliseStatus(raw.my_status),
    score: normaliseScore(raw.my_score),
    progress: normaliseProgress(raw.my_read_chapters ?? raw.my_read_volumes),
    startDate: normaliseDate(raw.my_start_date),
    finishDate: normaliseDate(raw.my_finish_date),
  };
}

/**
 * parses a MAL export xml into normalised entries
 *
 * @param xml - the raw xml text of an unzipped MAL export
 * @param sourceFile - file path used in error messages
 * @returns one entry per anime and manga block
 * @throws when the root element or the entry blocks are missing or malformed
 */
function parseMalExport(xml: string, sourceFile: string): LibraryImportEntry[] {
  const root = parser.parse(xml) as {
    myanimelist?: {
      anime?: MalAnimeEntry | MalAnimeEntry[];
      manga?: MalMangaEntry | MalMangaEntry[];
    };
  };
  const node = root.myanimelist;

  if (!node || typeof node !== "object") {
    throw new Error(`${sourceFile}: no myanimelist root element`);
  }

  const entries = [
    ...ensureArray(node.anime).map(toAnimeEntry),
    ...ensureArray(node.manga).map(toMangaEntry),
  ];

  if (entries.length === 0) {
    throw new Error(`${sourceFile}: no anime or manga entries found`);
  }

  return entries;
}

/**
 * the mal library import provider
 */
export const malProvider: LibraryImportProvider = {
  id: "mal",
  parse: parseMalExport,
};
