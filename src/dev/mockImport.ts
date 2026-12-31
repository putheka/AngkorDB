/** A pretend import for the in-browser mock: the file is made up from its name. */
import type {
  CheckRequest,
  ImportCheck,
  ImportGuess,
  ImportPreview,
  ImportProblem,
  ImportRequest,
  ImportStatus,
  PreviewRequest,
} from "@/bindings";
import { mockDescribeTable } from "@/dev/mockSchema";
import { appError } from "@/dev/mockSupport";

const NEW_TABLE = {
  columns: ["id", "name", "score", "joined", "active"],
  types: ["integer", "text", "numeric", "date", "boolean"],
  row: (n: number) => [
    String(n),
    `Person ${n}`,
    (n * 1.5).toFixed(1),
    `2026-01-${String((n % 28) + 1).padStart(2, "0")}`,
    n % 2 === 0 ? "true" : "false",
  ],
};
/** A file that fits `public.users`, but for one column nobody knows. */
const USERS = {
  columns: ["ID", "E-mail", "name", "status", "Joined on"],
  types: ["integer", "text", "text", "text", "timestamptz"],
  row: (n: number) => [
    String(1000 + n),
    `person${n}@example.com`,
    n === 4 ? "" : `Person ${n}`,
    n % 3 === 0 ? "invited" : "active",
    `2026-01-${String((n % 28) + 1).padStart(2, "0")} 08:00:00+00`,
  ],
};
const ROWS = 1200;

const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const fileOf = (path: string) => (nameOf(path).startsWith("users") ? USERS : NEW_TABLE);

export function mockGuess(path: string): ImportGuess {
  if (path.includes("missing")) {
    throw appError("VALIDATION", `There is no file at ${path}.`);
  }
  return {
    encoding: path.includes("latin") ? "windows1252" : "utf8",
    delimiter: path.includes("semicolon") ? ";" : ",",
  };
}

/** Rows 3, 90 and 1,100 of a "bad" file have a date that is none. */
function rowsOf(path: string): (string | null)[][] {
  const { row, columns } = fileOf(path);
  const date = columns.findIndex((c) => c.toLowerCase().startsWith("joined"));
  return Array.from({ length: ROWS }, (_, i) =>
    row(i + 1).map((cell, c) => {
      if (path.includes("bad") && c === date && [3, 90, 1100].includes(i + 1)) return "2026-02-30";
      return cell === "" ? null : cell;
    }),
  );
}

export function mockPreview(request: PreviewRequest): ImportPreview {
  const { path, format } = request;
  const guess = mockGuess(path);
  if (format.kind === "csv" && format.encoding === "utf8" && guess.encoding !== "utf8") {
    throw appError(
      "VALIDATION",
      "Line 2 is not valid UTF-8. Choose the encoding the file was saved in.",
    );
  }
  const { columns, types } = fileOf(path);
  let rows = rowsOf(path).slice(0, 50);
  const rest = { fileBytes: ROWS * 40, moreRows: true };
  if (format.kind === "csv" && format.delimiter !== guess.delimiter) {
    // The wrong separator: each line is one value.
    const line = (cells: (string | null)[]) => [cells.join(guess.delimiter ?? ",")];
    const [name = ""] = line(columns);
    return { columns: [name], rows: rows.map(line), suggestedTypes: ["text"], ...rest };
  }
  if (format.kind === "csv" && !format.header) {
    rows = [columns, ...rows.slice(0, 49)];
    return {
      columns: columns.map((_, i) => `column_${i + 1}`),
      rows,
      suggestedTypes: columns.map(() => "text"),
      ...rest,
    };
  }
  return { columns, rows, suggestedTypes: types, ...rest };
}

/** Reads dates and numbers well enough to find the bad ones. */
function canHold(typeName: string, value: string): boolean {
  if (/^(date|timestamp)/.test(typeName)) {
    const day = value.slice(0, 10);
    const date = new Date(`${day}T00:00:00Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(day);
  }
  if (/^(integer|bigint|smallint)/.test(typeName)) return /^-?\d+$/.test(value);
  if (/^numeric/.test(typeName)) return !Number.isNaN(Number(value));
  if (typeName === "boolean") return ["true", "false", "t", "f"].includes(value);
  return true;
}

export function mockCheck(request: CheckRequest): ImportCheck {
  const { path, format, target } = request;
  const shown = mockPreview({ path, format });
  const whole = shown.columns.length > 1;
  const all = whole ? rowsOf(path) : shown.rows;
  const described =
    target.kind === "existing" ? mockDescribeTable(target.schema, target.table).columns : [];
  const wanted =
    target.kind === "existing"
      ? target.mapping.map(({ source, column }) => {
          const info = described.find((c) => c.name === column);
          return { source, column, typeName: info?.typeName ?? "text", required: !info?.nullable };
        })
      : target.columns.map((c) => ({
          source: c.source,
          column: c.name,
          typeName: c.typeName,
          required: false,
        }));
  const unknown = wanted.find((w) => w.typeName === "nonsense");
  if (unknown) {
    throw appError(
      "VALIDATION",
      `There is no type "${unknown.typeName}" (column "${unknown.column}").`,
    );
  }
  const bad = new Set<number>();
  const problems: ImportProblem[] = [];
  for (const { source, column, typeName, required } of wanted) {
    const at = shown.columns.indexOf(source);
    const found = { invalid: [] as number[], missing: [] as number[] };
    all.forEach((row, r) => {
      const value = row[at] ?? null;
      if (value === null) {
        if (required) found.missing.push(r);
      } else if (!canHold(typeName, value)) found.invalid.push(r);
    });
    for (const kind of ["invalid", "missing"] as const) {
      const rows = found[kind];
      if (rows.length === 0) continue;
      rows.forEach((r) => bad.add(r));
      problems.push({
        column,
        source,
        typeName,
        kind,
        rows: rows.length,
        atLeast: false,
        previewRows: rows.filter((r) => r < 20),
        samples: rows.slice(0, 5).map((r) => ({
          at: `line ${r + 2}`,
          value: all[r]?.[at] ?? null,
        })),
      });
    }
  }
  return {
    rows: all.length,
    moreRows: false,
    badRows: bad.size,
    preview: all
      .slice(0, 20)
      .map((row) => wanted.map((w) => row[shown.columns.indexOf(w.source)] ?? null)),
    problems,
  };
}

interface Job {
  startedAt: number;
  cancelledAt: number | null;
  request: ImportRequest;
}

const jobs = new Map<string, Job>();
const TOTAL = 800_000;
const SPEED = 250_000;

export function startMockImport(request: ImportRequest): string {
  const id = crypto.randomUUID();
  jobs.set(id, { startedAt: Date.now(), cancelledAt: null, request });
  return id;
}

export function cancelMockImport(id: string): boolean {
  const job = jobs.get(id);
  if (!job) return false;
  job.cancelledAt ??= Date.now();
  return true;
}

export function mockImportStatus(id: string): ImportStatus {
  const job = jobs.get(id);
  if (!job) throw appError("NOT_FOUND", `import ${id} not found`);
  const now = job.cancelledAt ?? Date.now();
  const rows = Math.min(TOTAL, Math.floor(((now - job.startedAt) / 1000) * SPEED));
  const target = job.request.target;
  const base = {
    rowsRead: rows,
    rowsWritten: 0,
    rowsSkipped: 0,
    bytesRead: rows * 45,
    bytesTotal: TOTAL * 45,
    errors: [],
    moreErrors: false,
    error: null,
    table: `${target.schema}.${target.table}`,
  };
  const skipping = job.request.onError === "skip";
  const failing = job.request.path.includes("bad");
  if (job.cancelledAt !== null && rows < TOTAL) return { ...base, state: "cancelled" };
  if (rows < TOTAL) return { ...base, state: "running" };
  if (failing && !skipping) {
    return {
      ...base,
      state: "failed",
      error: {
        code: "VALIDATION",
        message: 'Line 5: invalid input syntax for type integer: "abc" (column id)',
        pgCode: null,
        detail: null,
        hint: null,
        position: null,
        place: null,
      },
      errors: [
        { at: "line 5", message: 'invalid input syntax for type integer: "abc" (column id)' },
      ],
    };
  }
  return {
    ...base,
    state: "done",
    rowsWritten: failing ? TOTAL - 2 : TOTAL,
    rowsSkipped: failing ? 2 : 0,
    errors: failing
      ? [
          { at: "line 5", message: 'invalid input syntax for type integer: "abc"' },
          { at: "line 91", message: 'null value in column "name" violates not-null constraint' },
        ]
      : [],
  };
}
