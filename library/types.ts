import type { LibraryStatus } from "@db/types";
import type { MediaType } from "@libs/consts";

/**
 * one parsed library import entry, provider agnostic
 */
export interface LibraryImportEntry {
  /** id in the provider namespace */
  sourceRef: string;

  title: string;

  mediaType: MediaType;

  status: LibraryStatus;

  /** user score 0-10, null when unrated */
  score: number | null;

  /** episodes or chapters consumed */
  progress: number;

  /** raw date string from the export, null when zeroed */
  startDate: string | null;

  /** raw date string from the export, null when zeroed */
  finishDate: string | null;
}

/**
 * one library import provider, parses one export file into entries
 */
export interface LibraryImportProvider {
  /** provider namespace, also the library_sources.source value */
  id: string;

  /**
   * parses an export file
   *
   * @param xml - the raw file text
   * @param sourceFile - file path used in error messages
   * @returns one entry per tracked work
   */
  parse(xml: string, sourceFile: string): LibraryImportEntry[];
}
