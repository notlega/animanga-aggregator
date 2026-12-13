import { Breadcrumbs } from "@components/breadcrumbs";
import { ConflictCard } from "@components/conflict-card";
import { Badge } from "@components/ui/badge";
import { Button } from "@components/ui/button";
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

  const conflicts =
    listQuery.data?.filter((row) => row.needs_review === 1) ?? [];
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
              <ul className="space-y-0.5 text-xs text-muted">
                {entry.candidates.map((candidate) => (
                  <li key={candidate} className="flex items-center gap-2">
                    <Link
                      to="/media/$id"
                      params={{ id: String(candidate) }}
                      className="hover:text-accent"
                    >
                      #{candidate}
                    </Link>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        resolve.mutate({
                          entryId: entry.id,
                          internalId: candidate,
                        })
                      }
                    >
                      link
                    </Button>
                  </li>
                ))}
              </ul>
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
