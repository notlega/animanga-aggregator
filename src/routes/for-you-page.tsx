import { FiltersPanel } from "@components/filters-panel";
import { GridSkeleton } from "@components/loading";
import { MediaGrid, type MediaGridRow } from "@components/media-grid";
import { type FilterKey, filterChips, recsFilters } from "@lib/filters";
import { queryUtils } from "@lib/orpc";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { useEffect, useState } from "react";

/** facet and scope options change only with a server restart */
const OPTIONS_STALE_TIME = 300_000;

const TYPE_ORDER = ["anime", "manga"] as const;

type TypeTab = (typeof TYPE_ORDER)[number];

/**
 * recommendations from the whole library against one catalog type
 *
 * @returns the page element
 */
export default function ForYouPage() {
  const params = useSearch({ from: "/for-you" });
  const navigate = useNavigate({ from: "/for-you" });
  const [type, setType] = useState<TypeTab | null>(null);

  const scopeQuery = useQuery({
    ...queryUtils.scope.queryOptions({ input: undefined }),
    staleTime: OPTIONS_STALE_TIME,
  });

  const facetsQuery = useQuery({
    ...queryUtils.facets.queryOptions({ input: undefined }),
    staleTime: OPTIONS_STALE_TIME,
  });

  const enabled = (scopeQuery.data?.types ?? []).filter(
    (candidate): candidate is TypeTab =>
      (TYPE_ORDER as readonly string[]).includes(candidate),
  );

  useEffect(() => {
    if (type === null && enabled.length > 0) {
      setType(enabled[0]);
    }
  }, [type, enabled]);

  const query = useQuery({
    ...queryUtils.foryou.queryOptions({
      input: {
        type: type ?? "manga",
        filters: recsFilters(params),
        nsfw: params.nsfw === "true",
      },
    }),
    placeholderData: keepPreviousData,
    enabled: type !== null,
  });

  const setParam = (
    key: FilterKey,
    value: string | number | boolean | undefined,
  ) => {
    navigate({
      search: (previous) => ({ ...previous, [key]: value }) as typeof params,
      replace: true,
      resetScroll: false,
    });
  };

  const rows: MediaGridRow[] = (query.data?.rows ?? []).map((row) => ({
    internal_id: row.internalId,
    title: row.title ?? "untitled",
    cover_url: row.coverUrl,
    type: row.type ?? type ?? "manga",
    score: row.score,
    popularity: row.popularity,
    is_adult: row.isAdult ? 1 : 0,
  }));

  const filtered = filterChips(params).length > 0;

  return (
    <section>
      <div className="mb-4 flex items-center justify-between">
        <h1 className="text-lg font-semibold">for you</h1>

        {enabled.length > 1 && (
          <div
            className="flex gap-1 text-sm"
            role="tablist"
            aria-label="catalog type"
          >
            {enabled.map((tab) => (
              <button
                key={tab}
                type="button"
                role="tab"
                aria-selected={type === tab}
                onClick={() => setType(tab)}
                className={
                  type === tab ? "text-accent" : "text-muted hover:text-text"
                }
              >
                {tab}
              </button>
            ))}
          </div>
        )}
      </div>

      <FiltersPanel
        params={params}
        sort=""
        sorts={[]}
        genreOptions={facetsQuery.data?.map((row) => row.canonical_id)}
        formatType={type ?? undefined}
        hiddenKeys={["type"]}
        enabledTypes={scopeQuery.data?.types}
        onChange={setParam}
        onReset={() => navigate({ search: {} })}
      />

      {query.data === undefined ? (
        <GridSkeleton />
      ) : query.data.rows.length === 0 ? (
        <p className="text-sm text-muted">
          {query.data.members === 0
            ? "rate or import some works first"
            : filtered
              ? "nothing matches these filters"
              : "no embeddings for this catalog yet, run pnpm embed:db"}
        </p>
      ) : (
        <MediaGrid rows={rows} />
      )}
    </section>
  );
}
