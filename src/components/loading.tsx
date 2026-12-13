const SKELETON_ROWS = [1, 2, 3, 4, 5, 6, 7, 8];

/**
 * skeleton shown while a route's prefetch is in flight
 *
 * @returns the skeleton rows
 */
export function RouteSkeleton() {
  return (
    <div className="animate-pulse space-y-3" aria-hidden="true">
      {SKELETON_ROWS.map((row) => (
        <div key={row} className="flex items-center gap-3">
          <div className="h-10 w-8 rounded bg-hover" />

          <div className="h-3 w-1/3 rounded bg-hover" />

          <div className="ml-auto h-3 w-10 rounded bg-hover" />

          <div className="h-3 w-12 rounded bg-hover" />
        </div>
      ))}
    </div>
  );
}
