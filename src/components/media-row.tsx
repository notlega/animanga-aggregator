import { countLabel, scoreLabel } from "@lib/format";
import { Link } from "@tanstack/react-router";

export interface MediaRowProps {
  /** catalog row id */
  internalId: number;

  /** display title */
  title: string;

  /** anime or manga */
  type: string;

  /** 0-100 provider score or null */
  score: number | null;

  /** absolute popularity count or null */
  popularity: number | null;
}

/**
 * one dense catalog row, the table pattern used by browse and search
 *
 * @param props - the flattened row data
 * @returns the row
 */
export function MediaRow({
  internalId,
  title,
  type,
  score,
  popularity,
}: MediaRowProps) {
  return (
    <tr className="border-b border-border/60 hover:bg-hover">
      <td className="px-3 py-2">
        <Link
          to="/media/$id"
          params={{ id: String(internalId) }}
          className="text-text hover:text-accent"
        >
          {title}
        </Link>
      </td>
      <td className="px-3 py-2 text-muted">{type}</td>
      <td className="px-3 py-2 text-right font-mono text-xs">
        {scoreLabel(score)}
      </td>
      <td className="px-3 py-2 text-right font-mono text-xs text-muted">
        {countLabel(popularity)}
      </td>
    </tr>
  );
}
