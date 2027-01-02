import { useMemo, useState } from "react";

import type { CellValue } from "@/bindings";
import { Segmented } from "@/components/Segmented";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  isHeader,
  mapByName,
  mapByPosition,
  plain,
  planPaste,
  remap,
  type Mapping,
  type ParsedField,
  type PasteColumn,
  type PasteMode,
} from "@/features/grid/clipboard/parse";
import { cn } from "@/lib/utils";

/** Lines shown: enough to see that the columns are right. */
const SHOWN = 6;
/** Problems spelled out under the table; the rest are counted. */
const TOLD = 3;
/** Fields shown side by side; more would only be scrolled past. */
const MAX_FIELDS = 60;
const LEFT_OUT = " left out";
const number = new Intl.NumberFormat("en-US");
const count = (n: number, word: string) => `${number.format(n)} ${word}${n === 1 ? "" : "s"}`;

const MODES = [
  { value: "new", label: "New rows" },
  { value: "over", label: "Overwrite" },
] as const;

export interface PasteStart {
  /** The selected cell: a position among the columns on screen, and the number of its row. */
  column: number;
  rowName: string;
  /** Rows from there to the end of the page. */
  room: number;
}

/**
 * Several lines were pasted: which column each field goes to, and what doesn't fit, before
 * anything is staged (ANG-194).
 */
export function PasteDialog({
  table,
  lines,
  columns,
  shown,
  start,
  onPaste,
  onClose,
  onClosed,
}: {
  table: string;
  lines: readonly ParsedField[][];
  /** Every column of the table; `shown`: those on screen, in their order. */
  columns: readonly PasteColumn[];
  shown: readonly PasteColumn[];
  /** Where overwriting starts; `null` when no cell is selected. */
  start: PasteStart | null;
  onPaste: (mode: PasteMode, rows: Record<string, CellValue>[]) => void;
  onClose: () => void;
  /** It is gone: the keys belong to the grid again. */
  onClosed: () => void;
}) {
  const first = useMemo(() => lines[0] ?? [], [lines]);
  const [mode, setMode] = useState<PasteMode>("new");
  const [header, setHeader] = useState(() => isHeader(first, columns));
  /** What was picked by hand; `null` while the columns are the ones found. */
  const [picked, setPicked] = useState<Mapping | null>(null);

  const width = useMemo(() => Math.max(...lines.map((line) => line.length)), [lines]);
  const mapping = useMemo<Mapping>(() => {
    if (picked) return picked;
    if (!header) return mapByPosition(width, shown, mode === "over" ? start?.column : 0);
    // Lines longer than the header have fields without a name.
    return [
      ...mapByName(first, columns),
      ...Array.from({ length: width - first.length }, () => null),
    ];
  }, [picked, header, width, shown, mode, start, first, columns]);

  const lineCount = lines.length - (header ? 1 : 0);
  const room = mode === "over" ? (start?.room ?? 0) : lineCount;
  const body = useMemo(() => lines.slice(header ? 1 : 0).slice(0, room), [lines, header, room]);
  const { rows, problems } = useMemo(
    () => planPaste(body, mapping, columns, mode),
    [body, mapping, columns, mode],
  );

  const wrong = useMemo(
    () => new Map(problems.map((p) => [`${p.row}:${p.field}`, p.message])),
    [problems],
  );
  // Lines with something wrong are worth more of the room than the first ones.
  const sample = useMemo(() => {
    const bad = [...new Set(problems.map((p) => p.row))].slice(0, SHOWN);
    return bad.length > 0 ? bad : body.slice(0, SHOWN).map((_, i) => i);
  }, [problems, body]);

  const used = mapping.filter((name) => name !== null).length;
  const beyond = lineCount - body.length;
  const ready = used > 0 && body.length > 0;
  const fields = Math.min(width, MAX_FIELDS);

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="sm:max-w-3xl"
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          onClosed();
        }}
      >
        <form
          className="flex min-w-0 flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!ready) return;
            onPaste(mode, rows);
            onClose();
          }}
        >
          <DialogHeader>
            <DialogTitle>
              Paste {count(lineCount, "row")} into {table}
            </DialogTitle>
            <DialogDescription>
              {mode === "new"
                ? "Each line becomes a new row. Nothing is saved yet."
                : `The values replace what is there, starting at ${start?.rowName ?? ""}. Nothing is saved yet.`}
            </DialogDescription>
          </DialogHeader>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
            {start && (
              <Segmented
                label="What the lines become"
                role="choice"
                options={MODES}
                value={mode}
                onChange={(next) => {
                  setMode(next);
                  setPicked(null);
                }}
              />
            )}
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={header}
                onChange={(e) => {
                  setHeader(e.target.checked);
                  setPicked(null);
                }}
              />
              The first line has column names
            </label>
          </div>

          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="border-b bg-muted/40">
                  <th
                    scope="col"
                    className="px-2 py-1.5 text-left font-normal text-muted-foreground"
                  >
                    Line
                  </th>
                  {Array.from({ length: fields }, (_, i) => {
                    const target = mapping[i] ?? null;
                    const named = header ? first[i]?.text.trim() : undefined;
                    return (
                      <th
                        key={i}
                        scope="col"
                        className="min-w-32 px-1 py-1.5 text-left font-normal"
                      >
                        <Select
                          value={target ?? LEFT_OUT}
                          onValueChange={(name) =>
                            setPicked(remap(mapping, i, name === LEFT_OUT ? null : name))
                          }
                        >
                          <SelectTrigger
                            size="sm"
                            aria-label={`Column for ${named ? `“${named}”` : `field ${i + 1}`}`}
                            // "Left out" reads as nothing chosen.
                            data-placeholder={target === null ? "" : undefined}
                            className="w-full text-xs font-medium"
                          >
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value={LEFT_OUT}>Left out</SelectItem>
                            {columns.map((column) => (
                              <SelectItem
                                key={column.name}
                                value={column.name}
                                disabled={!column.writable}
                              >
                                {column.name}
                                {!column.writable && (
                                  <span className="text-muted-foreground">
                                    made by the database
                                  </span>
                                )}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        {named && (target === null || plain(named) !== plain(target)) && (
                          <span className="block max-w-40 truncate px-2.5 pt-1 text-muted-foreground">
                            from {named}
                          </span>
                        )}
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {sample.map((row) => (
                  <tr key={row} className="border-b last:border-b-0">
                    <td className="px-2 py-1 text-muted-foreground tabular-nums">
                      {number.format(row + 1)}
                    </td>
                    {Array.from({ length: fields }, (_, i) => {
                      const field = body[row]?.[i];
                      const target = mapping[i] ?? null;
                      const message = wrong.get(`${row}:${i}`);
                      const value = target === null ? undefined : rows[row]?.[target];
                      return (
                        <td
                          key={i}
                          title={message ?? field?.text}
                          className={cn(
                            "max-w-48 truncate px-3.5 py-1",
                            target === null && "text-muted-foreground line-through opacity-60",
                            message && "bg-danger-solid/15 text-danger",
                          )}
                        >
                          {field?.text ? (
                            field.text
                          ) : (
                            <span className="text-muted-foreground">
                              {value?.kind === "null"
                                ? "NULL"
                                : value?.kind === "default"
                                  ? "default"
                                  : ""}
                            </span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div aria-live="polite" className="flex flex-col gap-1 text-xs text-muted-foreground">
            {problems.length > 0 ? (
              <>
                <p className="font-medium text-danger">
                  {problems.length === 1
                    ? "1 value doesn't fit. It is marked in the table after pasting."
                    : `${number.format(problems.length)} values don't fit. They are marked in the table after pasting.`}
                </p>
                {problems.slice(0, TOLD).map((p) => (
                  <p key={`${p.row}:${p.field}`}>
                    Line {number.format(p.row + 1)}, {p.column}: {p.message}
                  </p>
                ))}
                {problems.length > TOLD && <p>And {number.format(problems.length - TOLD)} more.</p>}
              </>
            ) : (
              body.length > SHOWN && (
                <p>
                  The first {SHOWN} of {count(body.length, "row")}.
                </p>
              )
            )}
            {beyond > 0 && (
              <p className="text-warning">
                {count(beyond, "line")} left out: the page ends before{" "}
                {beyond === 1 ? "it" : "them"}.
              </p>
            )}
            {width > fields && <p>{count(width - fields, "field")} more to the right.</p>}
            {used === 0 && <p>Pick a column for at least one field.</p>}
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={!ready} autoFocus>
              {mode === "new"
                ? `Add ${count(body.length, "row")}`
                : `Overwrite ${count(body.length, "row")}`}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
