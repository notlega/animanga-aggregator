export interface AniListMedia {
  id: number;
  idMal: number | null;
  title: {
    romaji: string | null;
    english: string | null;
    native: string | null;
  };
  genres: string[] | null;
  tags: { name: string; rank: number | null }[] | null;
  studios: { nodes: { name: string }[] } | null;
  staff: { edges: { role: string; node: { name: { full: string } } }[] } | null;
  averageScore: number | null;
  popularity: number | null;
  format: string | null;
  status: string | null;
  seasonYear: number | null;
  startDate: { year: number | null } | null;
  countryOfOrigin: string | null;
  isAdult: boolean | null;
  coverImage: {
    extraLarge: string | null;
    large: string | null;
  } | null;
  description: string | null;
  chapters?: number | null;
  volumes?: number | null;
}

export interface AniListPageResponse {
  data?: {
    Page?: {
      pageInfo?: { hasNextPage?: boolean | null };
      media?: AniListMedia[] | null;
    };
  };
  errors?: { message: string }[];
}
