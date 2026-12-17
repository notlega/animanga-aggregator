import { Breadcrumbs } from "@components/breadcrumbs";
import { FiltersPanel } from "@components/filters-panel";
import { GridSkeleton } from "@components/loading";
import { MediaGrid } from "@components/media-grid";
import { Button } from "@components/ui/button";
import { BROWSE_SORT_OPTIONS, type FilterKey, toFilters } from "@lib/filters";
import { queryUtils } from "@lib/orpc";
import { PAGE_SIZE } from "@libs/consts";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";

/** facet and scope options change only with a server restart */
const OPTIONS_STALE_TIME = 300_000;

export default function BrowsePage() {
  const params = useSearch({ from: "/browse" });
  const navigate = useNavigate({ from: "/browse" });
  const filters = toFilters(params);
  const sort = params.sort ?? "popularity";

  const { data } = useQuery({
    ...queryUtils.browse.queryOptions({
      input: { page: params.page, filters, sort },
    }),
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

  if (data === undefined) {
    return (
      <div className="space-y-4">
        <Breadcrumbs items={[{ label: "browse" }]} />

        <h1 className="text-lg font-semibold">browse</h1>

        <GridSkeleton />
      </div>
    );
  }

  const totalPages = Math.max(Math.ceil(data.total / PAGE_SIZE), 1);

  return (
    <div className="space-y-4">
      <Breadcrumbs items={[{ label: "browse" }]} />

      <div className="flex items-center justify-between">
        <h1 className="text-lg font-semibold">browse</h1>
        <span className="text-xs text-muted">{data.total} works</span>
      </div>

      <FiltersPanel
        params={params}
        sort={params.sort}
        sorts={BROWSE_SORT_OPTIONS}
        genreOptions={facetsQuery.data?.map((row) => row.canonical_id)}
        enabledTypes={scopeQuery.data?.types}
        onChange={setParam}
        onSort={(value) => setParam("sort", value)}
        onReset={() => navigate({ search: { page: 1 } })}
      />

      <MediaGrid rows={data.rows} />

      {data.rows.length === 0 && (
        <p className="text-sm text-muted">nothing matches these filters</p>
      )}

      <div className="flex items-center justify-between">
        {params.page > 1 ? (
          <Link to="/browse" search={{ ...params, page: params.page - 1 }}>
            <Button variant="outline" size="sm">
              previous
            </Button>
          </Link>
        ) : (
          <span />
        )}
        <span className="text-xs text-muted">
          page {params.page} of {totalPages}
        </span>
        {params.page < totalPages ? (
          <Link to="/browse" search={{ ...params, page: params.page + 1 }}>
            <Button variant="outline" size="sm">
              next
            </Button>
          </Link>
        ) : (
          <span />
        )}
      </div>
    </div>
  );
}
