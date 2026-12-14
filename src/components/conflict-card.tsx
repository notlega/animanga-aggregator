import { Badge } from "@components/ui/badge";
import { Button } from "@components/ui/button";
import { statusLabel } from "@lib/format";
import type { LibraryRow } from "@server/queries";
import { Link } from "@tanstack/react-router";

/**
 * side-by-side per-source facts for a needs_review library row
 *
 * @param props - the conflicted row plus the accept handler
 * @returns the conflict card
 */
export function ConflictCard({
  row,
  onAccept,
}: {
  row: LibraryRow;
  onAccept: () => void;
}) {
  return (
    <div className="rounded-md border border-warning/40 bg-surface p-3">
      <div className="mb-2 flex items-center gap-2">
        {row.cover_url !== null && (
          <img
            src={row.cover_url}
            alt=""
            loading="lazy"
            className="h-20 w-14 rounded object-cover"
          />
        )}
        <Badge variant="warning">conflict</Badge>
        <Link
          to="/media/$id"
          params={{ id: String(row.internal_id) }}
          className="text-sm font-medium hover:text-accent"
        >
          {row.title ?? `#${row.internal_id}`}
        </Link>
        {row.is_adult === 1 && (
          <Badge variant="danger" className="ml-1.5">
            nsfw
          </Badge>
        )}
      </div>
      <div className="grid grid-cols-2 gap-2 text-xs">
        {row.sources.map((source) => (
          <div
            key={source.source_ref}
            className="rounded border border-border p-2"
          >
            <div className="mb-1 text-muted">{source.source}</div>
            <div>
              status:{" "}
              {source.status === null ? "-" : statusLabel(source.status)}
            </div>
            <div>score: {source.score ?? "-"}</div>
            <div>progress: {source.progress ?? "-"}</div>
          </div>
        ))}
      </div>
      <Button variant="outline" size="sm" className="mt-3" onClick={onAccept}>
        keep merged view
      </Button>
    </div>
  );
}
