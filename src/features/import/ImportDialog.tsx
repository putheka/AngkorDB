import { useQuery, keepPreviousData } from "@tanstack/react-query";
import { Loader2Icon } from "lucide-react";
import { useMemo, useState } from "react";

import type { CheckRequest, ImportPreview, NewColumn, TextEncoding } from "@/bindings";
import { BusyLabel } from "@/components/BusyLabel";
import { Segmented } from "@/components/Segmented";
import { Button } from "@/components/ui/button";
import { DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Sheet } from "@/components/ui/sheet";
import { useConnections } from "@/features/connections/useConnections";
import { importLabel, rowsText } from "@/features/import/checkWords";
import { ImportProblems } from "@/features/import/ImportProblems";
import { Failure, ImportRun } from "@/features/import/ImportRun";
import { ImportTable } from "@/features/import/ImportTable";
import {
  DELIMITERS,
  ENCODINGS,
  autoMapping,
  defaultImportForm,
  formProblem,
  guessFormat,
  leftOut,
  mapTo,
  mappingList,
  newColumns,
  tableNameOf,
  toFormat,
  toRequest,
  type ImportForm,
} from "@/features/import/importOptions";
import { useImportCheck } from "@/features/import/useImportCheck";
import { track, useWatchJob } from "@/features/jobs/jobs";
import { confirmationMatches, needsTypedConfirmation } from "@/features/objects/createTable";
import { useWriteApproval } from "@/features/safety/approval";
import { formatBytes } from "@/lib/format";
import { commands, isAppError } from "@/lib/ipc";
import { pickDataFile } from "@/lib/pickFile";
import type { ImportSeed } from "@/stores/importDialog";

const SELECT = "h-7 rounded-md border bg-background px-1.5 text-xs";

const fileName = (path: string) => path.slice(path.lastIndexOf("/") + 1);

interface Props {
  connectionId: string;
  seed: ImportSeed;
  onClose: () => void;
}

/**
 * A file on its way into a table, on one screen (ANG-221): its columns above, the table's below,
 * and the first rows as they will land. A file whose names match needs one click.
 */
export function ImportDialog({ connectionId, seed, onClose }: Props) {
  const { name: connectionName, approve } = useWriteApproval(connectionId);
  const { data: connections = [] } = useConnections();
  const color = connections.find((c) => c.id === connectionId)?.color ?? "none";

  const [path, setPath] = useState<string | null>(seed.path ?? null);
  // What the person chose; the rest follows the file.
  const [edits, setEdits] = useState<Partial<ImportForm>>({});
  const [mapEdits, setMapEdits] = useState<Record<string, string | null>>({});
  const [columnEdits, setColumnEdits] = useState<Record<string, Partial<NewColumn>>>({});
  const [typed, setTyped] = useState("");
  const [jobId, setJobId] = useState<string | null>(null);
  const [startError, setStartError] = useState<unknown>(null);
  const [starting, setStarting] = useState(false);

  const guess = useQuery({
    queryKey: ["import-guess", path],
    queryFn: () => commands.guessImport(path ?? ""),
    enabled: path !== null,
    retry: false,
    staleTime: 0,
    gcTime: 0,
  });
  const form: ImportForm = {
    ...defaultImportForm,
    ...(path ? guessFormat(path) : {}),
    ...(guess.data ? { encoding: guess.data.encoding } : {}),
    ...(guess.data?.delimiter ? { delimiter: guess.data.delimiter } : {}),
    intoExisting: seed.table !== null,
    newTable: path ? tableNameOf(path) : "",
    ...edits,
  };
  const set = (patch: Partial<ImportForm>) => setEdits((e) => ({ ...e, ...patch }));

  const format = toFormat(form);
  const preview = useQuery({
    queryKey: ["import-preview", path, JSON.stringify(format)],
    queryFn: () => commands.previewImport({ path: path ?? "", format }),
    enabled: path !== null && !guess.isPending,
    // The rows stay while they are read another way; those of another file don't.
    placeholderData: (before, query) =>
      query?.queryKey[1] === path ? keepPreviousData(before) : undefined,
    retry: false,
    staleTime: 0,
    gcTime: 0,
  });
  const shown: ImportPreview | undefined = preview.data;

  const table = seed.table;
  const description = useQuery({
    queryKey: ["schema", connectionId, "describe", seed.schema, table],
    queryFn: () => commands.describeTable(connectionId, seed.schema, table ?? ""),
    enabled: table !== null,
  });
  const tableColumns = useMemo(
    () => (description.data?.columns ?? []).filter((c) => !c.generated),
    [description.data],
  );
  const names = tableColumns.map((c) => c.name);

  const mapping = useMemo(() => {
    const auto = autoMapping(
      shown?.columns ?? [],
      tableColumns.map((c) => c.name),
    );
    // Only columns the file has now: another separator makes others.
    for (const source of Object.keys(auto)) {
      if (source in mapEdits) auto[source] = mapEdits[source] ?? null;
    }
    return auto;
  }, [shown, tableColumns, mapEdits]);
  const columns: NewColumn[] = useMemo(
    () => (shown ? newColumns(shown).map((c) => ({ ...c, ...columnEdits[c.source] })) : []),
    [shown, columnEdits],
  );
  const editColumn = (source: string, patch: Partial<NewColumn>) =>
    setColumnEdits((c) => ({ ...c, [source]: { ...c[source], ...patch } }));

  const pairs = mappingList(mapping);
  // The table is described before the columns can match.
  const matching = form.intoExisting && !description.data && !description.isError;
  const problem = shown && !matching ? formProblem(form, pairs.length, columns) : null;
  const rest = leftOut(tableColumns, mapping);

  const request =
    path && shown && !matching && !problem && !preview.isPlaceholderData
      ? toRequest(path, form, seed.schema, table ?? "", mapping, columns)
      : null;
  const asked: CheckRequest | null = request && {
    path: request.path,
    format: request.format,
    // Its name doesn't change what the values are.
    target: request.target.kind === "new" ? { ...request.target, table: "new" } : request.target,
  };
  const { result, fresh, error: checkError } = useImportCheck(connectionId, asked);
  const check = result?.check;
  const badRows = check?.badRows ?? 0;
  // A type nobody knows can't work. A check that got no answer is no reason to wait.
  const refused = isAppError(checkError) && checkError.code === "VALIDATION";

  const mustType = needsTypedConfirmation(color, form.intoExisting && form.truncate);
  const targetName = form.intoExisting ? (table ?? "") : form.newTable.trim();
  const ready =
    request !== null &&
    !refused &&
    (badRows === 0 || form.skipBadRows) &&
    (!mustType || confirmationMatches(typed, targetName)) &&
    !starting;

  // It goes on when this is closed, in the jobs list.
  useWatchJob(jobId);

  async function choose() {
    try {
      const chosen = await pickDataFile("Import a file");
      if (!chosen) return;
      setPath(chosen);
      setMapEdits({});
      setColumnEdits({});
      // Where it goes stays; how the last file was written doesn't.
      setEdits(({ intoExisting, newTable, truncate }) => ({
        ...(intoExisting === undefined ? {} : { intoExisting }),
        ...(newTable === undefined ? {} : { newTable }),
        ...(truncate === undefined ? {} : { truncate }),
      }));
      setStartError(null);
    } catch (error) {
      setStartError(error);
    }
  }

  async function start() {
    if (!path || !request || !ready) return;
    setStarting(true);
    setStartError(null);
    try {
      const approved = await approve({
        title: `Import ${fileName(path)} into ${seed.schema}.${targetName} on ${connectionName}?`,
        lines: [
          form.intoExisting
            ? `${form.truncate ? "Empty the table, then add" : "Add"} the rows of the file to ${seed.schema}.${targetName}`
            : `Create ${seed.schema}.${targetName} and add the rows of the file`,
        ],
        confirm: `Import into ${targetName}`,
        reason: `import a file into ${targetName} on ${connectionName}`,
      });
      if (!approved) return;
      const id = await commands.startImport(connectionId, request);
      track({
        id,
        kind: "import",
        what: `${fileName(path)} into ${targetName}`,
        connectionId,
        table: { schema: seed.schema, name: targetName },
      });
      setJobId(id);
    } catch (error) {
      setStartError(error);
    } finally {
      setStarting(false);
    }
  }

  const title = table ? `Import into ${table}` : "Import a file as a new table";
  if (jobId !== null) {
    return (
      <Sheet onClose={onClose} wide="extra">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            It is written in one transaction: if it fails, nothing is kept.
          </DialogDescription>
        </DialogHeader>
        <ImportRun jobId={jobId} onBack={() => setJobId(null)} onClose={onClose} />
      </Sheet>
    );
  }

  return (
    <Sheet onClose={onClose} wide="extra">
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>
          CSV, TSV or JSON. It is written in one transaction: if it fails, nothing is kept.
        </DialogDescription>
      </DialogHeader>

      <div className="flex items-center gap-2 text-xs">
        <Button type="button" variant="outline" size="sm" onClick={() => void choose()}>
          {path ? "Another file…" : "Choose file…"}
        </Button>
        {path ? (
          <p className="min-w-0 truncate" title={path}>
            <span className="font-medium">{fileName(path)}</span>
            {shown?.fileBytes != null && (
              <span className="ml-2 text-muted-foreground">{formatBytes(shown.fileBytes)}</span>
            )}
          </p>
        ) : (
          <p className="text-muted-foreground">Or drop one on the window.</p>
        )}
      </div>

      {path && (
        <div className="flex flex-wrap items-end gap-x-4 gap-y-3 text-xs">
          <div className="flex flex-col gap-1">
            <Label htmlFor="import-format">Format</Label>
            <select
              id="import-format"
              className={SELECT}
              value={form.format}
              onChange={(e) => set({ format: e.target.value as "csv" | "json" })}
            >
              <option value="csv">CSV</option>
              <option value="json">JSON</option>
            </select>
          </div>
          {form.format === "csv" && (
            <>
              <div className="flex flex-col gap-1">
                <Label htmlFor="import-delimiter">Separator</Label>
                <select
                  id="import-delimiter"
                  className={SELECT}
                  value={form.delimiter}
                  onChange={(e) => set({ delimiter: e.target.value })}
                >
                  {DELIMITERS.map((d) => (
                    <option key={d.value} value={d.value}>
                      {d.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor="import-encoding">Encoding</Label>
                <select
                  id="import-encoding"
                  className={SELECT}
                  value={form.encoding}
                  onChange={(e) => set({ encoding: e.target.value as TextEncoding })}
                >
                  {ENCODINGS.map((d) => (
                    <option key={d.value} value={d.value}>
                      {d.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor="import-null">NULL is written as</Label>
                <Input
                  id="import-null"
                  className="h-7 w-28 text-xs"
                  value={form.nullText}
                  onChange={(e) => set({ nullText: e.target.value })}
                  placeholder="An empty field"
                  autoComplete="off"
                  spellCheck={false}
                />
              </div>
              <label className="flex h-7 items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={form.header}
                  onChange={(e) => set({ header: e.target.checked })}
                />
                First row has the names
              </label>
            </>
          )}
        </div>
      )}

      {preview.isError && <Failure error={preview.error} />}
      {description.isError && <Failure error={description.error} />}
      {path && !shown && !preview.isError && (
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          <Loader2Icon className="size-3.5 animate-spin" /> Reading the file…
        </p>
      )}

      {shown && !preview.isError && (
        <>
          <div className="flex flex-wrap items-center gap-3 border-t pt-4 text-xs">
            {table && (
              <Segmented
                role="choice"
                label="Where the rows go"
                options={[
                  { value: "existing", label: `Add to ${table}` },
                  { value: "new", label: "New table" },
                ]}
                value={form.intoExisting ? "existing" : "new"}
                onChange={(to) => set({ intoExisting: to === "existing" })}
              />
            )}
            {form.intoExisting ? (
              <label
                className="flex items-center gap-1.5"
                title="In the same transaction: if the import fails, the old rows stay."
              >
                <input
                  type="checkbox"
                  checked={form.truncate}
                  onChange={(e) => set({ truncate: e.target.checked })}
                />
                Empty the table first
              </label>
            ) : (
              <label className="flex items-center gap-2">
                {!table && "New table"}
                <span className="font-mono text-muted-foreground">{seed.schema}.</span>
                <Input
                  aria-label="New table name"
                  className="-ml-1.5 h-7 w-48 font-mono text-xs"
                  value={form.newTable}
                  onChange={(e) => set({ newTable: e.target.value })}
                  autoComplete="off"
                  spellCheck={false}
                />
              </label>
            )}
          </div>

          {check && !checkError && (
            <ImportProblems
              check={check}
              required={form.intoExisting ? rest.required : []}
              skipBadRows={form.skipBadRows}
              onSkipBadRows={(skipBadRows) => set({ skipBadRows })}
              onMakeText={
                form.intoExisting ? undefined : (p) => editColumn(p.source, { typeName: "text" })
              }
            />
          )}
          {checkError !== null && <Failure error={checkError} />}

          <ImportTable
            file={shown}
            result={checkError ? undefined : result}
            existing={
              form.intoExisting && table
                ? {
                    table,
                    columns: names,
                    mapping,
                    isSkipped: (source) => mapEdits[source] === null,
                    onMap: (source, column) =>
                      setMapEdits((e) => mapTo(mapping, e, source, column)),
                  }
                : null
            }
            columns={columns}
            onColumn={editColumn}
          />
          <p className="-mt-2 text-xs text-muted-foreground" aria-live="polite">
            {checked(check, fresh, request !== null && checkError === null)}
            {form.intoExisting &&
              rest.names.length > 0 &&
              pairs.length > 0 &&
              ` Not in the file: ${rest.names.join(", ")}.`}
          </p>

          {mustType && (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="import-type">
                This connection is marked red and the table is emptied. Type{" "}
                <span className="font-mono">{targetName}</span> to confirm.
              </Label>
              <Input
                id="import-type"
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                autoComplete="off"
                spellCheck={false}
              />
            </div>
          )}
          {problem && (
            <p role="alert" className="text-xs font-medium text-destructive">
              {problem}
            </p>
          )}
        </>
      )}
      {startError !== null && <Failure error={startError} />}

      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button type="button" disabled={!ready} onClick={() => void start()}>
          <BusyLabel busy={starting} working="Starting…">
            {importLabel(fresh ? check : undefined, form.skipBadRows)}
          </BusyLabel>
        </Button>
      </DialogFooter>
    </Sheet>
  );
}

/** What is known about the values. What only writing can tell is said too. */
function checked(check: CheckedRows | undefined, fresh: boolean, asking: boolean): string {
  if (!fresh || !check) return asking ? "Checking the values…" : "";
  const looked = rowsText(Math.round(check.rows ?? 0));
  return `${check.moreRows ? `The first ${looked} were checked` : `${looked} checked`}. Duplicates and missing linked rows show only while importing.`;
}
type CheckedRows = { rows: number | null; moreRows: boolean };
