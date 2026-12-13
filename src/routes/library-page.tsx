import { Breadcrumbs } from "@components/breadcrumbs";
import { Input } from "@components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@components/ui/select";
import { LIBRARY_STATUSES, type LibraryStatus } from "@db/types";
import { statusLabel } from "@lib/format";
import { useDebounced } from "@lib/hooks";
import { queryUtils } from "@lib/orpc";
import type { LibraryRow } from "@server/queries";
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { toast } from "sonner";

interface LibraryEdit {
  status?: LibraryStatus;
  score?: number | null;
  progress?: number;
}

/**
 * inline editable status, score and progress cells for one library row
 *
 * @param props - the row plus the save handler
 * @returns the editing cells
 */
function EditCells({
  row,
  onSave,
}: {
  row: LibraryRow;
  onSave: (edit: LibraryEdit) => void;
}) {
  const [score, setScore] = useState(
    row.score === null ? "" : String(row.score),
  );
  const [progress, setProgress] = useState(String(row.progress));

  const commitScore = () => {
    const parsed = score === "" ? null : Number(score);

    if (score !== "" && Number.isNaN(parsed)) {
      return;
    }

    if (parsed === row.score) {
      return;
    }

    onSave({ score: parsed });
  };

  const commitProgress = () => {
    const parsed = Number(progress);

    if (Number.isNaN(parsed) || parsed < 0 || parsed === row.progress) {
      return;
    }

    onSave({ progress: parsed });
  };

  return (
    <>
      <td className="px-3 py-2">
        <Select
          value={row.status}
          onValueChange={(status) =>
            onSave({ status: status as LibraryStatus })
          }
        >
          <SelectTrigger className="h-7">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {LIBRARY_STATUSES.map((status) => (
              <SelectItem key={status} value={status}>
                {statusLabel(status)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </td>
      <td className="px-3 py-2">
        <Input
          type="number"
          min={0}
          max={10}
          step={0.5}
          className="h-7 w-16"
          value={score}
          onChange={(event) => setScore(event.target.value)}
          onBlur={commitScore}
        />
      </td>
      <td className="px-3 py-2">
        <Input
          type="number"
          min={0}
          className="h-7 w-16"
          value={progress}
          onChange={(event) => setProgress(event.target.value)}
          onBlur={commitProgress}
        />
      </td>
    </>
  );
}

export default function LibraryPage() {
  const queryClient = useQueryClient();

  const [query, setQuery] = useState("");
  const debounced = useDebounced(query, 200);

  const listQuery = useQuery({
    ...queryUtils.library.list.queryOptions({
      input: { query: debounced || undefined },
    }),
    placeholderData: keepPreviousData,
  });

  const edit = useMutation({
    ...queryUtils.library.edit.mutationOptions(),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: queryUtils.library.list.key(),
      });
      toast.success("saved");
    },
    onError: (error) => {
      toast.error(`save failed: ${error.message}`);
    },
  });

  if (listQuery.data === undefined) {
    return null;
  }

  const conflicts = listQuery.data.filter((row) => row.needs_review === 1);
  const clean = listQuery.data.filter((row) => row.needs_review !== 1);

  return (
    <div className="space-y-6">
      <Breadcrumbs items={[{ label: "library" }]} />

      <div className="flex items-center justify-between">
        <h1 className="text-lg font-semibold">library</h1>
        <div className="flex items-center gap-3">
          {conflicts.length > 0 && (
            <Link
              to="/library/conflicts"
              className="text-sm text-warning hover:text-accent"
            >
              {conflicts.length} conflict{conflicts.length === 1 ? "" : "s"}
            </Link>
          )}
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="filter titles"
            className="w-48"
          />
        </div>
      </div>

      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-border text-left text-xs text-muted">
            <th className="px-3 py-2 font-normal" colSpan={2}>
              title
            </th>
            <th className="px-3 py-2 font-normal">type</th>
            <th className="px-3 py-2 font-normal">status</th>
            <th className="px-3 py-2 font-normal">score</th>
            <th className="px-3 py-2 font-normal">progress</th>
          </tr>
        </thead>
        <tbody>
          {clean.map((row) => (
            <tr
              key={row.internal_id}
              className="border-b border-border/60 hover:bg-hover"
            >
              <td className="w-10 px-3 py-2">
                {row.cover_url !== null && (
                  <img
                    src={row.cover_url}
                    alt=""
                    loading="lazy"
                    className="h-10 w-8 rounded object-cover"
                  />
                )}
              </td>
              <td className="px-3 py-2">
                <Link
                  to="/media/$id"
                  params={{ id: String(row.internal_id) }}
                  className="text-text hover:text-accent"
                >
                  {row.title ?? `#${row.internal_id}`}
                </Link>
              </td>
              <td className="px-3 py-2 text-muted">{row.type}</td>
              <EditCells
                row={row}
                onSave={(editInput) =>
                  edit.mutate({ internalId: row.internal_id, edit: editInput })
                }
              />
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
