import { FiltersPanel } from "@components/filters-panel";
import { GridSkeleton } from "@components/loading";
import { MediaGrid } from "@components/media-grid";
import { Pagination } from "@components/pagination";
import { Button } from "@components/ui/button";
import { Input } from "@components/ui/input";
import { type FilterKey, SEARCH_SORTS, toFilters } from "@lib/filters";
import { useDebounced } from "@lib/hooks";
import { queryUtils } from "@lib/orpc";
import { PAGE_SIZE } from "@libs/consts";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { useState } from "react";

/** facet and scope options change only with a server restart */
const OPTIONS_STALE_TIME = 300_000;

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
        page: params.page,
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

  const scopeQuery = useQuery({
    ...queryUtils.scope.queryOptions({ input: undefined }),
    staleTime: OPTIONS_STALE_TIME,
  });

  const facetsQuery = useQuery({
    ...queryUtils.facets.queryOptions({ input: undefined }),
    staleTime: OPTIONS_STALE_TIME,
  });

  const setParam = (
    key: FilterKey | "sort",
    value: string | number | boolean | undefined,
  ) => {
    navigate({
      search: (previous) =>
        ({ ...previous, [key]: value, page: 1 }) as typeof params,
      replace: true,
      resetScroll: false,
    });
  };

  const makePageLink = (target: number) => (
    <Link to="/" search={{ ...params, page: target }}>
      <Button variant="outline" size="sm">
        {target < params.page ? "previous" : "next"}
      </Button>
    </Link>
  );

  const totalPages = searchQuery.data
    ? Math.max(Math.ceil(searchQuery.data.total / PAGE_SIZE), 1)
    : 1;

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
        enabledTypes={scopeQuery.data?.types}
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

      {searching && searchQuery.data === undefined && <GridSkeleton />}

      {searching && searchQuery.data !== undefined && (
        <MediaGrid rows={searchQuery.data.rows} />
      )}

      {searching && searchQuery.data?.rows.length === 0 && (
        <p className="text-sm text-muted">nothing matches "{debounced}"</p>
      )}

      {searching && (
        <Pagination
          page={params.page}
          totalPages={totalPages}
          makeLink={makePageLink}
        />
      )}

      {!searching && popularQuery.data !== undefined && (
        <MediaGrid rows={popularQuery.data.rows.slice(0, 20)} />
      )}
    </div>
  );
}
