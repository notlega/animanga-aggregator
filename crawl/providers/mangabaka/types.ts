/** the mangabaka v2 dump schema, sqlite columns as read */
export interface MangaBakaSeries {
  id: number;
  description: string | null;
  published_start_date: string | null;
  status: string;
  content_rating: string;
  type: string;
  original_language: string | null;
  cover_url_template: string | null;
  authors: string | null;
  artists: string | null;
}

export interface MangaBakaTitle {
  position: number;
  language: string;

  /** json array of native | official | alternative */
  traits: string;
  title: string;
  is_primary: number;
}

export interface MangaBakaTag {
  name: string;
  is_genre: number;
  is_spoiler: number | null;

  /** text enum, defining | core | recurrent | incidental | unweighted */
  weight: string;
}

export interface MangaBakaStats {
  rating: number | null;
  popularity_global_current: number | null;
  rating_count: number | null;
}

export interface MangaBakaSource {
  provider: string;
  id: string | null;
}

export interface SeriesBundle {
  series: MangaBakaSeries;
  titles: MangaBakaTitle[];
  tags: MangaBakaTag[];
  stats: MangaBakaStats | null;
  sources: MangaBakaSource[];
}

/** manifest.json entry, one dated snapshot */
export interface ManifestDay {
  date: string;
  schema_version: string;
  series_count: number;
  files: ManifestFile[];
}

export interface ManifestFile {
  format: string;
  file: string;
  size: number;
  sha256: string;
}

export interface Manifest {
  days: ManifestDay[];
}

/** the newest manifest day with its zip file */
export interface LatestDump {
  /** manifest day metadata, schema version and series count */
  day: ManifestDay;

  /** zip filename on the dump base url */
  file: string;

  /** expected sha256 of the zip */
  sha256: string;

  /** expected zip size in bytes */
  size: number;
}

/** marker persisted beside the dump so repeat imports skip the download */
export interface DumpMarker {
  date: string;
  sha256: string;
}
