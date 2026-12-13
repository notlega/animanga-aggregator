import { FiltersPanel } from "@components/filters-panel";
import { MediaRow } from "@components/media-row";
import { Input } from "@components/ui/input";
import { type FilterKey, SEARCH_SORTS, toFilters } from "@lib/filters";
import { useDebounced } from "@lib/hooks";
import { queryUtils } from "@lib/orpc";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { useState } from "react";

interface CatalogRow {
  internal_id: number;

  title: string;
  cover_url: string | null;
  type: string;
  score: number | null;
  popularity: number | null;
}

/**
 * dense catalog table shared by the popular landing and the results
 *
 * @param props - the rows to render
 * @returns the table
 */
function CatalogTable({ rows }: { rows: CatalogRow[] }) {
  return (
    <table className="w-full text-sm">
      <thead>
        <tr className="border-b border-border text-left text-xs text-muted">
          <th className="px-3 py-2 font-normal" colSpan={2}>
            title
          </th>
          <th className="px-3 py-2 font-normal">type</th>
          <th className="px-3 py-2 text-right font-normal">score</th>
          <th className="px-3 py-2 text-right font-normal">popularity</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <MediaRow
            key={row.internal_id}
            internalId={row.internal_id}
            title={row.title}
            coverUrl={row.cover_url}
            type={row.type}
            score={row.score}
            popularity={row.popularity}
          />
        ))}
      </tbody>
    </table>
  );
}

export default function SearchPage() {
  const params = useSearch({ from: "/" });
  const navigate = useNavigate({ from: "/" });
  const [query, setQuery] = useState("");
  const debounced = useDebounced(query, 200);
  const filters = toFilters(params);
  const searching = debounced.trim() !== "";

  const searchQuery = useQuery({
    ...queryUtils.search.queryOptions({
      input: {
        query: debounced,
        limit: 20,
        filters,
        sort: params.sort ?? "relevance",
      },
      enabled: searching,
    }),
    placeholderData: keepPreviousData,
  });

  const popularQuery = useQuery({
    ...queryUtils.browse.queryOptions({ input: { page: 1 } }),
    enabled: !searching,
    placeholderData: keepPreviousData,
  });

  const facetsQuery = useQuery(
    queryUtils.facets.queryOptions({ input: undefined }),
  );

  const setParam = (
    key: FilterKey | "sort",
    value: string | number | undefined,
  ) => {
    navigate({
      search: (previous) => ({ ...previous, [key]: value }) as typeof params,
    });
  };

  const rows: CatalogRow[] | undefined = searching
    ? searchQuery.data?.map((row) => ({
        internal_id: row.internal_id,
        title:
          row.title_romaji ??
          row.title_english ??
          row.title_native ??
          "untitled",
        cover_url: row.cover_url,
        type: row.type,
        score: row.score,
        popularity: row.popularity,
      }))
    : popularQuery.data?.rows.slice(0, 20);

  return (
    <div className="space-y-4">
      <Input
        autoFocus
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder="search the catalog"
        className="h-10 text-base"
      />

      <FiltersPanel
        params={params}
        sort={params.sort}
        sorts={SEARCH_SORTS}
        genreOptions={facetsQuery.data?.map((row) => row.canonical_id)}
        onChange={setParam}
        onSort={(value) => setParam("sort", value)}
        onReset={() => navigate({ search: {} })}
      />

      {!searching && (
        <div className="flex items-center gap-3">
          <h2 className="text-sm font-semibold">popular</h2>

          <Link
            to="/browse"
            search={{ page: 1 }}
            className="text-sm text-muted hover:text-accent"
          >
            browse all
          </Link>
        </div>
      )}

      {rows !== undefined && <CatalogTable rows={rows} />}

      {searching && searchQuery.data?.length === 0 && (
        <p className="text-sm text-muted">nothing matches "{debounced}"</p>
      )}
    </div>
  );
}
