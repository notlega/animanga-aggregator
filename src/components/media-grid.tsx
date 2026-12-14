import { countLabel, scoreLabel } from "@lib/format";
import { Link } from "@tanstack/react-router";

export interface MediaGridRow {
  /** catalog row id */
  internal_id: number;

  /** display title */
  title: string;

  /** remote cover image url, null means no cover */
  cover_url: string | null;

  /** anime or manga */
  type: string;

  /** 0-100 provider score or null */
  score: number | null;

  /** absolute popularity count or null */
  popularity: number | null;

  /** derived adult flag, 1 means adult content */
  is_adult: number;
}

export interface MediaGridProps {
  /** the rows to render */
  rows: MediaGridRow[];
}

/**
 * poster grid shared by the search results, the popular landing and browse
 *
 * covers render lazy, the type label fills the frame when no cover exists
 *
 * @param props - the flattened row data
 * @returns the grid
 */
export function MediaGrid({ rows }: MediaGridProps) {
  return (
    <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
      {rows.map((row) => (
        <Link
          key={row.internal_id}
          to="/media/$id"
          params={{ id: String(row.internal_id) }}
          className="group block"
        >
          <div className="relative overflow-hidden rounded-md border border-border/60 bg-surface group-hover:border-accent-soft">
            {row.cover_url !== null ? (
              <img
                src={row.cover_url}
                alt=""
                loading="lazy"
                decoding="async"
                className="aspect-2/3 w-full object-cover"
              />
            ) : (
              <div className="flex aspect-2/3 w-full items-center justify-center text-xs text-muted">
                {row.type}
              </div>
            )}

            {row.is_adult === 1 && (
              <span className="absolute left-1 top-1 rounded bg-page/80 px-1 py-0.5 text-xs text-danger">
                nsfw
              </span>
            )}
          </div>

          <p className="mt-1.5 line-clamp-2 text-xs leading-snug group-hover:text-accent">
            {row.title}
          </p>
          <p className="flex items-baseline gap-1.5 text-xs">
            {row.score !== null && (
              <span className="text-text">{scoreLabel(row.score)}</span>
            )}
            {row.score !== null && row.popularity !== null && (
              <span className="text-muted">·</span>
            )}
            {row.popularity !== null && (
              <span className="text-muted">{countLabel(row.popularity)}</span>
            )}
          </p>
        </Link>
      ))}
    </div>
  );
}
