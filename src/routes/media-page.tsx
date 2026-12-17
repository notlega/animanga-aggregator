import { FiltersPanel } from "@components/filters-panel";
import { DetailSkeleton } from "@components/loading";
import { RecBreakdown } from "@components/rec-breakdown";
import { Badge } from "@components/ui/badge";
import { recsFilters } from "@lib/filters";
import {
  countLabel,
  countryLabel,
  refUrl,
  synopsisSegments,
} from "@lib/format";
import { queryUtils } from "@lib/orpc";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  Link,
  useNavigate,
  useParams,
  useSearch,
} from "@tanstack/react-router";

export default function MediaPage() {
  const { id } = useParams({ from: "/media/$id" });
  const internalId = Number(id);
  const search = useSearch({ from: "/media/$id" });
  const navigate = useNavigate({ from: "/media/$id" });
  const nsfw = search.nsfw === "true";
  const facetsQuery = useQuery(
    queryUtils.facets.queryOptions({ input: undefined }),
  );
  const { data } = useQuery(
    queryUtils.media.queryOptions({
      input: { internalId, nsfw, filters: recsFilters(search) },
      placeholderData: keepPreviousData,
    }),
  );

  if (data === null) {
    return <p className="text-sm text-muted">unknown work #{internalId}</p>;
  }

  if (data === undefined) {
    return <DetailSkeleton />;
  }

  const { detail, similar, weights } = data;
  const media = detail.media;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap gap-4">
        {media.cover_url !== null && (
          <img
            src={media.cover_url}
            alt=""
            className="h-52 w-36 rounded-lg object-cover shadow-lg shadow-black/40"
          />
        )}
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight">
            {media.title_romaji ??
              media.title_english ??
              media.title_native ??
              "untitled"}
          </h1>
          <p className="text-sm text-muted">
            {[media.title_english, media.title_native]
              .filter((title) => title !== null && title !== media.title_romaji)
              .join(" / ")}
          </p>
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <Badge variant="accent">
              {countryLabel(media.country_of_origin)}
            </Badge>
            <Badge>{media.type}</Badge>
            {media.format !== null &&
              media.format.toLowerCase() !== media.type && (
                <Badge>{media.format.toLowerCase()}</Badge>
              )}
            {media.status !== null && (
              <Badge>{media.status.toLowerCase()}</Badge>
            )}
            {media.start_year !== null && <Badge>{media.start_year}</Badge>}
            {media.is_adult === 1 && <Badge variant="danger">nsfw</Badge>}
          </div>
        </div>
        <div className="ml-auto flex flex-wrap items-start gap-8">
          {media.score !== null && (
            <div className="text-right">
              <p className="text-3xl font-semibold tabular-nums">
                {media.score.toFixed(1)}
                {media.score_scale !== null && (
                  <span className="ml-1 text-sm font-normal text-muted">
                    / {media.score_scale}
                  </span>
                )}
              </p>
              <p className="text-xs text-muted">
                score
                {media.score_votes !== null &&
                  ` · ${countLabel(media.score_votes)} votes`}
              </p>
            </div>
          )}
          {media.score_rank !== null && (
            <div className="text-right">
              <p className="text-xl font-semibold tabular-nums">
                #{media.score_rank.toLocaleString("en-GB")}
              </p>
              <p className="text-xs text-muted">score rank</p>
            </div>
          )}
          {media.popularity_rank !== null && (
            <div className="text-right">
              <p className="text-xl font-semibold tabular-nums">
                #{media.popularity_rank.toLocaleString("en-GB")}
              </p>
              <p className="text-xs text-muted">popularity rank</p>
            </div>
          )}
          {media.popularity !== null && (
            <div className="text-right">
              <p className="text-xl font-semibold tabular-nums">
                {countLabel(media.popularity)}
              </p>
              <p className="text-xs text-muted">users</p>
            </div>
          )}
        </div>
      </div>

      {media.synopsis !== null && (
        <p className="max-w-3xl text-sm whitespace-pre-line text-muted">
          {synopsisSegments(media.synopsis).map((segment) =>
            segment.spoiler ? (
              <span key={segment.text} className="spoiler">
                {segment.text}
              </span>
            ) : (
              <span key={segment.text}>{segment.text}</span>
            ),
          )}
        </p>
      )}

      <div className="grid gap-6 md:grid-cols-2">
        <section>
          <h2 className="mb-2 text-sm font-semibold">genres</h2>
          <div className="flex flex-wrap gap-1.5">
            {detail.genres.map((genre) => (
              <Badge key={genre} variant="neutral">
                {genre}
              </Badge>
            ))}
          </div>
        </section>
        <section>
          <h2 className="mb-2 text-sm font-semibold">tags</h2>
          <div className="flex flex-wrap gap-1.5">
            {detail.tags.map((tag) => (
              <Badge key={tag.raw} variant="neutral">
                {tag.raw}
                {tag.rank !== null && (
                  <span className="ml-1 text-muted">{tag.rank}</span>
                )}
              </Badge>
            ))}
          </div>
        </section>
        <section>
          <h2 className="mb-2 text-sm font-semibold">staff and studios</h2>
          <ul className="space-y-0.5 text-sm text-muted">
            {detail.people.map((person) => (
              <li key={`${person.person}-${person.role}`}>
                {person.person}
                <span className="ml-1.5 text-xs">{person.role}</span>
              </li>
            ))}
          </ul>
        </section>
        <section>
          <h2 className="mb-2 text-sm font-semibold">ids</h2>
          <ul className="space-y-0.5 font-mono text-xs">
            {detail.refs.map((ref) => {
              const url = refUrl(ref.provider, ref.external_id, media.type);

              return (
                <li key={`${ref.provider}-${ref.external_id}`}>
                  {url !== null ? (
                    <a
                      href={url}
                      target="_blank"
                      rel="noreferrer"
                      className="text-accent hover:underline"
                    >
                      {ref.provider}:{ref.external_id}
                    </a>
                  ) : (
                    <span className="text-muted">
                      {ref.provider}:{ref.external_id}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      </div>

      <section className="space-y-4">
        <h2 className="text-sm font-semibold">similar</h2>

        <FiltersPanel
          params={search}
          sort={undefined}
          sorts={[]}
          genreOptions={facetsQuery.data?.map((row) => row.canonical_id)}
          formatType={media.type === "manga" ? "manga" : "anime"}
          hiddenKeys={["type"]}
          onChange={(key, value) =>
            navigate({
              search: (previous) => ({ ...previous, [key]: value }),
              replace: true,
              resetScroll: false,
            })
          }
          onReset={() =>
            navigate({ search: {}, replace: true, resetScroll: false })
          }
        />
        <div className="grid gap-3 md:grid-cols-2">
          {similar.length === 0 && (
            <p className="text-sm text-muted">
              no recommendations match the filters
            </p>
          )}
          {similar.map((rec) => (
            <Link
              key={rec.internalId}
              to="/media/$id"
              params={{ id: String(rec.internalId) }}
              className="block rounded-md border border-border bg-surface p-3 transition-colors hover:border-accent"
            >
              <RecBreakdown rec={rec} weights={weights} />
            </Link>
          ))}
        </div>
      </section>
    </div>
  );
}
