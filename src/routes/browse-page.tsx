import { Breadcrumbs } from "@components/breadcrumbs";
import { FiltersPanel } from "@components/filters-panel";
import { MediaRow } from "@components/media-row";
import { Button } from "@components/ui/button";
import { BROWSE_SORT_OPTIONS, type FilterKey, toFilters } from "@lib/filters";
import { queryUtils } from "@lib/orpc";
import { PAGE_SIZE } from "@libs/consts";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";

export default function BrowsePage() {
  const params = useSearch({ from: "/browse" });
  const navigate = useNavigate({ from: "/browse" });
  const filters = toFilters(params);
  const sort = params.sort ?? "popularity";

  const { data } = useQuery(
    queryUtils.browse.queryOptions({
      input: { page: params.page, filters, sort },
    }),
  );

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

  if (data === undefined) {
    return null;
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
        onChange={setParam}
        onSort={(value) => setParam("sort", value)}
        onReset={() => navigate({ search: { page: 1 } })}
      />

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
          {data.rows.map((row) => (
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
