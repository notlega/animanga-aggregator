import { RecBreakdown } from "@components/rec-breakdown";
import { Badge } from "@components/ui/badge";
import { Switch } from "@components/ui/switch";
import { countLabel, countryLabel, scoreLabel } from "@lib/format";
import { queryUtils } from "@lib/orpc";
import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "@tanstack/react-router";
import { useState } from "react";

export default function MediaPage() {
  const { id } = useParams({ from: "/media/$id" });
  const internalId = Number(id);
  const [nsfw, setNsfw] = useState(false);
  const { data } = useQuery(
    queryUtils.media.queryOptions({ input: { internalId, nsfw } }),
  );

  if (data === null) {
    return <p className="text-sm text-muted">unknown work #{internalId}</p>;
  }

  if (data === undefined) {
    return null;
  }

  const { detail, similar, weights } = data;
  const media = detail.media;

  return (
    <div className="space-y-6">
      <div className="flex gap-4">
        {media.cover_url !== null && (
          <img
            src={media.cover_url}
            alt=""
            className="h-44 w-30 rounded object-cover"
          />
        )}
        <div className="space-y-1">
          <h1 className="text-xl font-semibold">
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
            {media.format !== null && (
              <Badge>{media.format.toLowerCase()}</Badge>
            )}
            {media.status !== null && (
              <Badge>{media.status.toLowerCase()}</Badge>
            )}
            {media.start_year !== null && <Badge>{media.start_year}</Badge>}
            <Badge variant="success">{scoreLabel(media.score)}</Badge>
            <Badge>{countLabel(media.popularity)} users</Badge>
          </div>
        </div>
      </div>

      {media.synopsis !== null && (
        <p className="max-w-3xl text-sm text-muted">{media.synopsis}</p>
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
          <ul className="space-y-0.5 font-mono text-xs text-muted">
            {detail.refs.map((ref) => (
              <li key={`${ref.provider}-${ref.external_id}`}>
                {ref.provider}:{ref.external_id}
              </li>
            ))}
          </ul>
        </section>
      </div>

      <section className="space-y-4">
        <div className="flex items-center gap-3">
          <h2 className="text-sm font-semibold">similar</h2>

          <label
            htmlFor="nsfw-recs"
            className="flex items-center gap-1.5 text-xs text-muted"
          >
            show nsfw
            <Switch id="nsfw-recs" checked={nsfw} onCheckedChange={setNsfw} />
          </label>
        </div>
        <div className="grid gap-3 md:grid-cols-2">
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
