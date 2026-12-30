/**
 * What the jobs list says about each kind of job (ANG-222): how far it is, in real units, and how
 * it ended. Pure; relative imports only (unit-tested in Node).
 */
import type {
  AppError,
  DataCompareStatus,
  ExportStatus,
  GenerateStatus,
  ImportStatus,
  ToolStatus,
  ValueSearchStatus,
} from "@/bindings";
import { formatBytes } from "../../lib/format.ts";

export type JobKind =
  "backup" | "restore" | "import" | "export" | "generate" | "search" | "compare";

export interface Progress {
  state: "running" | "done" | "failed" | "cancelled";
  /** `120,000 of 480,000 rows` while it runs; what came of it when it is done. */
  text: string;
  /** From 0 to 1, or `null` when nobody can tell. */
  fraction: number | null;
  /** More about a failure, or the rows an import left out. */
  notes: string[];
  /** What it wrote on this Mac. */
  files: string[];
  error: AppError | null;
}

export interface Job extends Progress {
  id: string;
  kind: JobKind;
  /** What it works on: `orders`, `orders.csv into public.orders`. */
  what: string;
  connectionId: string;
  /** The other connection of a comparison. */
  otherConnectionId?: string;
  /** The database it runs on, to know whether its table can be opened. */
  database: string | null;
  /** The table it writes to. */
  table?: { schema: string; name: string };
  /** The tab that shows its results. */
  tabId?: string;
}

const n = (count: number | null | undefined) => Math.round(count ?? 0).toLocaleString("en-US");
const plural = (count: number | null | undefined, one: string) =>
  `${n(count)} ${Math.round(count ?? 0) === 1 ? one : `${one}s`}`;
const share = (part: number | null, all: number | null) =>
  all !== null && all > 0 ? Math.min(1, Math.max(0, (part ?? 0) / all)) : null;
/** An estimate can be off either way: never say it is finished before it is. */
const nearly = (fraction: number | null) => (fraction === null ? null : Math.min(0.99, fraction));

const NOTES = 5;

export function ofExport(s: ExportStatus): Progress {
  const guess = s.estimatedRows !== null && s.estimatedRows > 0 ? s.estimatedRows : null;
  const size = formatBytes(s.bytes ?? 0);
  return {
    state: s.state,
    text:
      s.state === "running" && guess !== null
        ? `${n(s.rows)} of about ${plural(guess, "row")} · ${size}`
        : `${plural(s.rows, "row")} · ${size}`,
    fraction: s.state === "done" ? 1 : nearly(share(s.rows, guess)),
    notes: [],
    files: s.state === "done" ? s.files : [],
    error: s.error,
  };
}

export function ofImport(s: ImportStatus): Progress {
  const read = nearly(share(s.bytesRead, s.bytesTotal));
  const skipped = (s.rowsSkipped ?? 0) > 0 ? `, ${n(s.rowsSkipped)} left out` : "";
  const errors = s.errors.slice(0, NOTES).map((e) => `${e.at}: ${e.message}`);
  if (s.moreErrors || s.errors.length > NOTES) errors.push("… and more");
  return {
    state: s.state,
    text:
      s.state === "done"
        ? `${plural(s.rowsWritten, "row")} written${skipped}`
        : `${plural(s.rowsRead, "row")} read${read === null ? "" : ` · ${Math.round(read * 100)} % of the file`}`,
    fraction: s.state === "done" ? 1 : read,
    notes: errors,
    files: [],
    error: s.error,
  };
}

export function ofGenerate(s: GenerateStatus): Progress {
  return {
    state: s.state,
    text:
      s.state === "done"
        ? `${plural(s.rowsWritten, "row")} added`
        : `${n(s.rowsWritten)} of ${plural(s.rowsTotal, "row")}`,
    fraction: s.state === "done" ? 1 : nearly(share(s.rowsWritten, s.rowsTotal)),
    notes: [],
    files: [],
    error: s.error,
  };
}

/** A backup or a restore. Its programs don't say how much there is to do. */
export function ofTool(s: ToolStatus, backup: boolean): Progress {
  return {
    state: s.state,
    text: backup ? `${formatBytes(s.bytes ?? 0)} written` : `${plural(s.lines, "step")} done`,
    fraction: s.state === "done" ? 1 : null,
    notes: s.state === "failed" ? s.log.slice(-NOTES) : [],
    files: backup && s.state === "done" && s.output ? [s.output] : [],
    error: s.error,
  };
}

export function ofSearch(s: ValueSearchStatus): Progress {
  return {
    state: s.state,
    text:
      s.state === "done"
        ? s.matches.length === 0
          ? "Nothing found"
          : `Found in ${plural(s.matches.length, "table")}`
        : `${n(s.tablesDone)} of ${plural(s.tablesTotal, "table")}`,
    fraction: s.state === "done" ? 1 : nearly(share(s.tablesDone, s.tablesTotal)),
    notes: [],
    files: [],
    error: s.error,
  };
}

export function ofCompare(s: DataCompareStatus): Progress {
  const different = s.onlySource + s.onlyTarget + s.changed;
  return {
    state: s.state,
    text:
      s.state === "done"
        ? different === 0
          ? "No differences"
          : plural(different, "difference")
        : `${plural(s.sourceRead + s.targetRead, "row")} read`,
    fraction: s.state === "done" ? 1 : null,
    notes: [],
    files: [],
    error: s.error,
  };
}

const WORDS: Record<JobKind, { now: string; done: string; failed: string; stopped: string }> = {
  backup: {
    now: "Back up",
    done: "Backed up",
    failed: "Could not back up",
    stopped: "The unfinished file is removed.",
  },
  restore: {
    now: "Restore",
    done: "Restored",
    failed: "Could not restore",
    stopped: "What it restored into an existing database so far stays there.",
  },
  import: {
    now: "Import",
    done: "Imported",
    failed: "Could not import",
    stopped: "None of its rows are kept.",
  },
  export: {
    now: "Export",
    done: "Exported",
    failed: "Could not export",
    stopped: "The unfinished file is removed.",
  },
  generate: {
    now: "Generate rows for",
    done: "Generated rows for",
    failed: "Could not generate rows for",
    stopped: "None of its rows are kept.",
  },
  search: {
    now: "Search for",
    done: "Searched for",
    failed: "Could not search for",
    stopped: "",
  },
  compare: { now: "Compare", done: "Compared", failed: "Could not compare", stopped: "" },
};

/** `Import orders.csv into public.orders`, `Could not import …`: what it is, or how it ended. */
export function titleOf({ kind, what, state }: Pick<Job, "kind" | "what" | "state">): string {
  const words = WORDS[kind];
  const verb = state === "done" ? words.done : state === "failed" ? words.failed : words.now;
  return `${verb} ${what}`;
}

/** What it means to stop it now: `45 of 100 rows. None of its rows are kept.` */
export function describeStop({ kind, text }: Pick<Job, "kind" | "text">): string {
  return `Still running, ${text}. ${WORDS[kind].stopped}`.trim();
}

/** How far all of them are together, or `null` when one of them can't tell. */
export function overall(jobs: readonly Pick<Job, "state" | "fraction">[]): number | null {
  const running = jobs.filter((job) => job.state === "running");
  if (running.length === 0) return null;
  let sum = 0;
  for (const { fraction } of running) {
    if (fraction === null) return null;
    sum += fraction;
  }
  return sum / running.length;
}
