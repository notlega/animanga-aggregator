import { MediaRow } from "@components/media-row";
import { Input } from "@components/ui/input";
import { queryUtils } from "@lib/orpc";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";

/**
 * debounces a value by a fixed delay
 *
 * @param value - the raw value
 * @param delay - milliseconds to wait
 * @returns the settled value
 */
function useDebounced<T>(value: T, delay: number): T {
  const [settled, setSettled] = useState(value);

  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delay);

    return () => clearTimeout(timer);
  }, [value, delay]);

  return settled;
}

export default function SearchPage() {
  const [query, setQuery] = useState("");
  const debounced = useDebounced(query, 200);

  const { data } = useQuery({
    ...queryUtils.search.queryOptions({
      input: { query: debounced, limit: 20 },
      enabled: debounced.trim() !== "",
    }),
    placeholderData: keepPreviousData,
  });

  return (
    <div className="space-y-4">
      <Input
        autoFocus
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder="search the catalog"
        className="h-10 text-base"
      />
      {data !== undefined && (
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-border text-left text-xs text-muted">
              <th className="px-3 py-2 font-normal">title</th>
              <th className="px-3 py-2 font-normal">type</th>
              <th className="px-3 py-2 text-right font-normal">score</th>
              <th className="px-3 py-2 text-right font-normal">popularity</th>
            </tr>
          </thead>
          <tbody>
            {data.map((row) => (
              <MediaRow
                key={row.internal_id}
                internalId={row.internal_id}
                title={
                  row.title_romaji ??
                  row.title_english ??
                  row.title_native ??
                  "untitled"
                }
                type={row.type}
                score={row.score}
                popularity={row.popularity}
              />
            ))}
          </tbody>
        </table>
      )}
      {debounced.trim() !== "" && data?.length === 0 && (
        <p className="text-sm text-muted">nothing matches "{debounced}"</p>
      )}
      <Link to="/library" className="text-sm text-muted hover:text-accent">
        library
      </Link>
    </div>
  );
}
