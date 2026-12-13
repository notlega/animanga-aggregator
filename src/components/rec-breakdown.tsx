import type { RecResult } from "@recs/engine";
import type { Weights } from "@recs/score";

const BLOCK_LABELS = [
  ["genres", "genres"],
  ["tags", "tags"],
  ["studios", "studios"],
  ["staff", "staff"],
] as const;

/**
 * rec provenance bars: per-block similarity with the weight that scaled it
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
  return (
    <div className="space-y-1 text-xs text-muted">
      <div className="flex items-baseline justify-between">
        <span className="text-sm text-text">{rec.title ?? "untitled"}</span>
        <span className="font-mono">{rec.breakdown.total.toFixed(3)}</span>
      </div>
      {BLOCK_LABELS.map(([block, label]) => (
        <div key={block} className="flex items-center gap-2">
          <span className="w-12 shrink-0">{label}</span>
          <div className="h-1.5 flex-1 overflow-hidden rounded bg-hover">
            <div
              className="h-full rounded bg-accent"
              style={{ width: `${Math.min(rec.breakdown[block] * 100, 100)}%` }}
            />
          </div>
          <span className="w-20 shrink-0 font-mono">
            {rec.breakdown[block].toFixed(2)} ×{weights[block].toFixed(1)}
          </span>
        </div>
      ))}
    </div>
  );
}
