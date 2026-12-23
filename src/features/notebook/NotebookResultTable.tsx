import { TriangleAlertIcon } from "lucide-react";

import type { NotebookResult } from "@/features/notebook/notebookFile";

const plural = (n: number, word: string) => `${n.toLocaleString()} ${word}${n === 1 ? "" : "s"}`;

/** The last result of a SQL cell: its rows, what the statement did, or why it failed. */
export function NotebookResultTable({
  result,
  stale = false,
}: {
  result: NotebookResult;
  /** The cell's SQL was changed after this result was made. */
  stale?: boolean;
}) {
  const when = new Date(result.ranAt);
  const stamp = Number.isNaN(when.getTime()) ? "" : when.toLocaleString();
  const timing = result.durationMs === null ? "" : ` · ${Math.round(result.durationMs)} ms`;

  const staleNote = stale && (
    <p
      role="status"
      className="rounded-md bg-amber-500/10 px-2 py-1 text-[11px] text-amber-800 dark:text-amber-200"
    >
      Stale: the SQL changed after this ran. Run the cell again to update it.
    </p>
  );

  if (result.error !== null) {
    return (
      <div className="flex flex-col gap-1">
        {staleNote}
        <p
          role="alert"
          className="flex items-start gap-1.5 rounded-md bg-destructive/10 px-2 py-1.5 font-mono text-xs text-destructive"
        >
          <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0" />
          <span className="break-words whitespace-pre-wrap">{result.error}</span>
        </p>
        <p className="text-[11px] text-muted-foreground">Failed {stamp}</p>
      </div>
    );
  }

  const shown = result.rows.length;
  return (
    <div className="flex flex-col gap-1">
      {staleNote}
      {result.columns.length > 0 ? (
        <div className="max-h-72 overflow-auto rounded-md border">
          <table className="w-full border-collapse text-xs">
            <thead className="sticky top-0 bg-muted">
              <tr>
                {result.columns.map((name, i) => (
                  <th
                    key={i}
                    className="border-b px-2 py-1 text-left font-medium whitespace-nowrap"
                  >
                    {name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="font-mono">
              {result.rows.map((row, r) => (
                <tr key={r} className="odd:bg-muted/30">
                  {result.columns.map((_, c) => {
                    const cell = row[c];
                    return (
                      <td
                        key={c}
                        className="max-w-80 truncate border-b px-2 py-0.5 whitespace-nowrap"
                        title={cell ?? undefined}
                      >
                        {cell === null || cell === undefined ? (
                          <span className="text-muted-foreground italic">NULL</span>
                        ) : (
                          cell
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="rounded-md bg-muted px-2 py-1.5 font-mono text-xs">
          {result.message ?? "Done."}
        </p>
      )}
      <p className="text-[11px] text-muted-foreground">
        {result.columns.length > 0
          ? result.rowCount > shown || result.truncated
            ? `Showing ${plural(shown, "row")}; the statement gave more${result.truncated && result.rowCount <= shown ? " than were read" : ` (${plural(result.rowCount, "row")})`}`
            : plural(shown, "row")
          : ""}
        {result.columns.length > 0 ? " · " : ""}
        Ran {stamp}
        {timing}
      </p>
    </div>
  );
}
