import { Badge } from "@components/ui/badge";
import { countLabel, scoreLabel } from "@lib/format";
import type { RecResult } from "@recs/engine";
import type { Weights } from "@recs/score";

const BLOCK_LABELS = [
  ["genres", "genres"],
  ["tags", "tags"],
  ["studios", "studios"],
  ["staff", "staff"],
] as const;

/**
 * rec provenance bars: per-block similarity with the weight that scaled it,
 * closed by the dense cosine row so the header total is the ranked total
 *
 * the header carries the cover, title, provider score and popularity so the
 * card reads like a mini catalog row above the breakdown
 *
 * @param props - one rec result plus the config weights
 * @returns the breakdown block
 */
export function RecBreakdown({
  rec,
  weights,
}: {
  rec: RecResult;
  weights: Weights;
}) {
  const dense = rec.dense ?? 0;

  return (
    <div className="space-y-1 text-xs text-muted">
      <div className="flex items-center gap-3">
        {rec.coverUrl !== null && (
          <img
            src={rec.coverUrl}
            alt=""
            loading="lazy"
            className="h-24 w-16 shrink-0 rounded object-cover"
          />
        )}
        <div className="min-w-0 flex-1 space-y-0.5">
          <div className="flex items-baseline justify-between gap-2">
            <span className="flex min-w-0 items-center gap-1.5 text-sm text-text">
              <span className="truncate">{rec.title ?? "untitled"}</span>
              {rec.isAdult && <Badge variant="danger">nsfw</Badge>}
            </span>
            <span className="shrink-0 font-mono">
              {(rec.breakdown.total + dense * weights.dense).toFixed(3)}
            </span>
          </div>
          <p className="flex items-baseline gap-1.5">
            <span className="text-text">
              {rec.score !== null ? scoreLabel(rec.score) : "-"}
            </span>
            {rec.popularity !== null && <span>·</span>}
            {rec.popularity !== null && (
              <span>{countLabel(rec.popularity)}</span>
            )}
          </p>
        </div>
      </div>
      <div className="mt-3 space-y-1">
        {BLOCK_LABELS.map(([block, label]) => (
          <div key={block} className="flex items-center gap-2">
            <span className="w-12 shrink-0">{label}</span>
            <div className="h-1.5 flex-1 overflow-hidden rounded bg-hover">
              <div
                className="h-full rounded bg-accent"
                style={{
                  width: `${Math.min(rec.breakdown[block] * 100, 100)}%`,
                }}
              />
            </div>
            <span className="w-24 shrink-0 font-mono">
              {rec.breakdown[block].toFixed(2)} ×{weights[block].toFixed(1)}
            </span>
          </div>
        ))}
        {rec.dense !== undefined && (
          <div className="flex items-center gap-2">
            <span className="w-12 shrink-0">dense</span>
            <div className="h-1.5 flex-1 overflow-hidden rounded bg-hover">
              <div
                className="h-full rounded bg-accent"
                style={{ width: `${Math.min(dense * 100, 100)}%` }}
              />
            </div>
            <span className="w-24 shrink-0 font-mono">
              {dense.toFixed(2)} ×{weights.dense.toFixed(1)}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
