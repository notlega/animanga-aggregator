import { Breadcrumbs } from "@components/breadcrumbs";
import { ConflictCard } from "@components/conflict-card";
import { Badge } from "@components/ui/badge";
import { Button } from "@components/ui/button";
import { scoreLabel } from "@lib/format";
import { queryUtils } from "@lib/orpc";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { toast } from "sonner";

export default function ConflictsPage() {
  const queryClient = useQueryClient();

  const listQuery = useQuery(
    queryUtils.library.list.queryOptions({ input: undefined }),
  );
  const queueQuery = useQuery(
    queryUtils.library.queue.queryOptions({ input: undefined }),
  );

  const edit = useMutation({
    ...queryUtils.library.edit.mutationOptions(),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: queryUtils.library.list.key(),
      });
      await queryClient.invalidateQueries({
        queryKey: queryUtils.library.queue.key(),
      });
      toast.success("conflict resolved");
    },
    onError: (error) => {
      toast.error(`resolve failed: ${error.message}`);
    },
  });

  const resolve = useMutation({
    ...queryUtils.library.resolve.mutationOptions(),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: queryUtils.library.list.key(),
      });
      await queryClient.invalidateQueries({
        queryKey: queryUtils.library.queue.key(),
      });
    },
  });

  const conflicts = listQuery.data?.conflicts ?? [];
  const queue = queueQuery.data?.filter((entry) => entry.resolved === 0) ?? [];

  return (
    <div className="space-y-6">
      <Breadcrumbs
        items={[{ label: "library", to: "/library" }, { label: "conflicts" }]}
      />

      <h1 className="text-lg font-semibold">conflicts</h1>

      {conflicts.length === 0 && queue.length === 0 && (
        <p className="text-sm text-muted">
          nothing to resolve, the library is clean
          <Link
            to="/library"
            search={{ page: 1 }}
            className="ml-2 text-accent hover:text-accent-strong"
          >
            back to library
          </Link>
        </p>
      )}

      {conflicts.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-sm font-semibold">conflicts</h2>
          {conflicts.map((row) => (
            <ConflictCard
              key={row.internal_id}
              row={row}
              onAccept={() =>
                edit.mutate({
                  internalId: row.internal_id,
                  edit: {
                    status: row.status,
                    score: row.score,
                    progress: row.progress,
                  },
                })
              }
            />
          ))}
        </section>
      )}

      {queue.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-sm font-semibold">unmatched imports</h2>
          {queue.map((entry) => (
            <div
              key={entry.id}
              className="rounded-md border border-border bg-surface p-3"
            >
              <div className="mb-2 flex items-center gap-2">
                <Badge variant="warning">unmatched</Badge>
                <span className="text-sm font-medium">{entry.raw_title}</span>
                {entry.media_type !== null && (
                  <span className="text-xs text-muted">{entry.media_type}</span>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                {entry.candidates
                  .filter(
                    (candidate, index, all) =>
                      all.findIndex(
                        (other) => other.internal_id === candidate.internal_id,
                      ) === index,
                  )
                  .map((candidate) => (
                    <div
                      key={candidate.internal_id}
                      className="flex w-64 gap-2 rounded border border-border p-2"
                    >
                      {candidate.cover_url !== null ? (
                        <img
                          src={candidate.cover_url}
                          alt=""
                          loading="lazy"
                          className="h-20 w-14 shrink-0 rounded object-cover"
                        />
                      ) : (
                        <div className="flex h-20 w-14 shrink-0 items-center justify-center rounded bg-hover text-xs text-muted">
                          {candidate.type ?? "#"}
                        </div>
                      )}
                      <div className="min-w-0 flex-1">
                        <Link
                          to="/media/$id"
                          params={{ id: String(candidate.internal_id) }}
                          className="line-clamp-2 text-xs font-medium hover:text-accent"
                        >
                          {candidate.title ?? `#${candidate.internal_id}`}
                        </Link>
                        <p className="mt-1 text-xs text-muted">
                          {scoreLabel(candidate.score)}
                        </p>
                        <Button
                          variant="outline"
                          size="sm"
                          className="mt-1"
                          onClick={() =>
                            resolve.mutate({
                              entryId: entry.id,
                              internalId: candidate.internal_id,
                            })
                          }
                        >
                          link
                        </Button>
                      </div>
                    </div>
                  ))}
              </div>
              <Button
                variant="danger"
                size="sm"
                className="mt-2"
                onClick={() =>
                  resolve.mutate({ entryId: entry.id, internalId: null })
                }
              >
                reject import
              </Button>
            </div>
          ))}
        </section>
      )}
    </div>
  );
}
