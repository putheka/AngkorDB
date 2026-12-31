import { ArrowDownIcon } from "lucide-react";

import type { ColumnMap, ImportCheck, ImportPreview, NewColumn } from "@/bindings";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

/** Rows shown as they will look. */
const SHOWN = 20;

interface Props {
  file: ImportPreview;
  /** What is known about the values, and the columns it is about. */
  result: { check: ImportCheck; pairs: ColumnMap[] } | undefined;
  /** `null`: a new table. */
  existing: {
    table: string;
    columns: string[];
    mapping: Record<string, string | null>;
    /** The person said that this column is left out. */
    isSkipped: (source: string) => boolean;
    onMap: (source: string, column: string | null) => void;
  } | null;
  columns: NewColumn[];
  onColumn: (source: string, patch: Partial<NewColumn>) => void;
}

/** The columns of the file above, the ones of the table below, and the first rows as they land. */
export function ImportTable({ file, result, existing, columns, onColumn }: Props) {
  const rows = file.rows.slice(0, SHOWN);

  return (
    <div className="max-h-[max(14rem,calc(100dvh-28rem))] min-h-40 overflow-auto rounded-md border">
      <table className="border-separate border-spacing-0 text-xs">
        <thead className="sticky top-0 z-10 bg-popover">
          <tr>
            <th className="sticky left-0 z-10 border-r border-b bg-popover px-2 py-1.5 text-left align-top font-normal text-muted-foreground">
              <span className="flex h-5 items-center">File</span>
              <span className="mt-1 flex h-7 items-center">Table</span>
            </th>
            {file.columns.map((source, i) => {
              const to = existing ? (existing.mapping[source] ?? null) : null;
              const asks = existing !== null && to === null && !existing.isSkipped(source);
              return (
                <th
                  key={source}
                  className="min-w-36 border-r border-b px-2 py-1.5 text-left align-top font-medium last:border-r-0"
                >
                  <span className="flex h-5 items-center gap-1">
                    <span className="max-w-52 min-w-0 truncate font-mono" title={source}>
                      {source}
                    </span>
                    <ArrowDownIcon className="size-3 shrink-0 text-muted-foreground" aria-hidden />
                  </span>
                  {existing ? (
                    <select
                      aria-label={`Column of ${existing.table} for ${source}`}
                      className={cn(
                        "mt-1 h-7 w-full rounded-md border bg-background px-1.5 font-mono",
                        to === null && "font-sans text-muted-foreground",
                        asks && "border-warning text-foreground",
                      )}
                      value={to ?? ""}
                      onChange={(e) => existing.onMap(source, e.target.value || null)}
                    >
                      <option value="">{asks ? "Goes nowhere yet" : "Left out"}</option>
                      {existing.columns.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <span className="mt-1 flex gap-1">
                      <Input
                        aria-label={`Name for ${source}`}
                        className="h-7 w-32 px-1.5 font-mono text-xs"
                        value={columns[i]?.name ?? ""}
                        onChange={(e) => onColumn(source, { name: e.target.value })}
                        autoComplete="off"
                        spellCheck={false}
                      />
                      <Input
                        aria-label={`Type for ${source}`}
                        className="h-7 w-28 px-1.5 font-mono text-xs"
                        value={columns[i]?.typeName ?? ""}
                        onChange={(e) => onColumn(source, { typeName: e.target.value })}
                        autoComplete="off"
                        spellCheck={false}
                      />
                    </span>
                  )}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, r) => (
            <tr key={r}>
              <td className="sticky left-0 border-r bg-popover px-2 py-1 text-right text-muted-foreground tabular-nums">
                {r + 1}
              </td>
              {file.columns.map((source, i) => {
                const to = existing ? existing.mapping[source] : columns[i]?.name.trim();
                const at = to
                  ? (result?.pairs.findIndex((p) => p.source === source && p.column === to) ?? -1)
                  : -1;
                const landed = at < 0 ? undefined : result?.check.preview[r];
                const value = (landed ? landed[at] : row[i]) ?? null;
                const problem = landed
                  ? result?.check.problems.find(
                      (p) => p.source === source && p.previewRows.includes(r),
                    )
                  : undefined;
                return (
                  <td
                    key={source}
                    title={value ?? undefined}
                    className={cn(
                      "max-w-60 truncate border-r px-2 py-1 font-mono last:border-r-0",
                      value === null && "text-muted-foreground italic",
                      !to && "opacity-40",
                      problem && "bg-destructive/15 text-destructive",
                    )}
                  >
                    {value ?? "NULL"}
                    {problem && <span className="sr-only"> (can't be written)</span>}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length === 0 && (
        <p className="p-3 text-xs text-muted-foreground">The file has no rows.</p>
      )}
    </div>
  );
}
