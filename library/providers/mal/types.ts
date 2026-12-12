/**
 * one anime block from a MAL export, upstream field names. field names
 * taken from the historical anime export format, unverified until a real
 * anime export is checked
 */
export interface MalAnimeEntry {
  series_animedb_id?: string;
  series_title?: string;
  series_type?: string;
  my_watched_episodes?: string;
  my_score?: string;
  my_status?: string;
  my_start_date?: string;
  my_finish_date?: string;
  my_times_watched?: string;
}

/**
 * one manga block from a MAL export v1.1.0, upstream field names, verified
 * against a real export
 */
export interface MalMangaEntry {
  manga_mangadb_id?: string;
  manga_title?: string;
  manga_volumes?: string;
  manga_chapters?: string;
  my_read_volumes?: string;
  my_read_chapters?: string;
  my_start_date?: string;
  my_finish_date?: string;
  my_score?: string;
  my_status?: string;
  my_times_read?: string;
}
