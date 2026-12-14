const GRID_CARDS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];

const TABLE_ROWS = [1, 2, 3, 4, 5, 6, 7, 8];

const DETAIL_BADGES = [1, 2, 3];

const DETAIL_RECS = [1, 2, 3, 4];

/**
 * poster grid skeleton matching the media grid layout
 *
 * @returns the grid skeleton
 */
export function GridSkeleton() {
  return (
    <div
      role="status"
      aria-label="loading"
      className="grid animate-pulse grid-cols-2 gap-4 motion-reduce:animate-none sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6"
    >
      {GRID_CARDS.map((card) => (
        <div key={card} className="space-y-1.5">
          <div className="aspect-2/3 rounded-md bg-hover" />

          <div className="h-3 w-3/4 rounded bg-hover" />

          <div className="h-3 w-1/4 rounded bg-hover" />
        </div>
      ))}
    </div>
  );
}

/**
 * detail page skeleton matching the media page header and rec grid
 *
 * @returns the detail skeleton
 */
export function DetailSkeleton() {
  return (
    <div
      role="status"
      aria-label="loading"
      className="animate-pulse space-y-6 motion-reduce:animate-none"
    >
      <div className="flex gap-4">
        <div className="h-44 w-30 shrink-0 rounded bg-hover" />

        <div className="flex-1 space-y-2 pt-1">
          <div className="h-5 w-64 max-w-full rounded bg-hover" />

          <div className="h-3 w-40 rounded bg-hover" />

          <div className="flex gap-2 pt-2">
            {DETAIL_BADGES.map((badge) => (
              <div key={badge} className="h-5 w-16 rounded bg-hover" />
            ))}
          </div>
        </div>
      </div>

      <div className="grid gap-3 md:grid-cols-2">
        {DETAIL_RECS.map((rec) => (
          <div
            key={rec}
            className="h-24 rounded-md border border-border/60 bg-surface"
          />
        ))}
      </div>
    </div>
  );
}

/**
 * library table skeleton with cover-sized thumbs
 *
 * @returns the table skeleton
 */
export function TableSkeleton() {
  return (
    <div
      role="status"
      aria-label="loading"
      className="animate-pulse space-y-3 motion-reduce:animate-none"
    >
      {TABLE_ROWS.map((row) => (
        <div key={row} className="flex items-center gap-3">
          <div className="h-20 w-14 rounded bg-hover" />

          <div className="h-3 w-1/3 rounded bg-hover" />

          <div className="ml-auto h-3 w-10 rounded bg-hover" />

          <div className="h-3 w-12 rounded bg-hover" />
        </div>
      ))}
    </div>
  );
}
