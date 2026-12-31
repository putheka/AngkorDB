/**
 * A plan in plain words (ANG-205): what each step does, one sentence about where the time goes,
 * and what changed since the plan before. It says what was measured, never what will help.
 *
 * No alias imports: this runs under plain Node in the unit tests.
 */
import { formatMs, formatShare, type ParsedPlan, type PlanNode } from "./plan.ts";

interface Words {
  /** For the step itself: "Reads the whole table". */
  does: string;
  /** For the sentence: "reading all of orders". */
  doing: string;
}

const PLAIN: Record<string, Words> = {
  "Sample Scan": { does: "Reads a sample of the table", doing: "reading a sample of the table" },
  "Tid Scan": { does: "Fetches rows by position", doing: "fetching rows by position" },
  "Subquery Scan": { does: "Reads the result of a subquery", doing: "reading a subquery" },
  "Values Scan": { does: "Reads the listed values", doing: "reading the listed values" },
  "WorkTable Scan": {
    does: "Reads the rows of the round before",
    doing: "reading the rows of the round before",
  },
  "Recursive Union": {
    does: "Repeats until no new rows come",
    doing: "repeating the recursive part",
  },
  "Nested Loop": { does: "Looks for matches row by row", doing: "matching rows one by one" },
  "Hash Join": { does: "Matches rows of two inputs", doing: "matching the rows of two inputs" },
  "Merge Join": { does: "Matches two sorted inputs", doing: "matching two sorted inputs" },
  Hash: { does: "Builds a lookup table", doing: "building a lookup table" },
  Sort: { does: "Sorts the rows", doing: "sorting the rows" },
  "Incremental Sort": {
    does: "Sorts rows that are partly in order",
    doing: "sorting rows that are partly in order",
  },
  Group: { does: "Groups the rows", doing: "grouping the rows" },
  WindowAgg: { does: "Works out window functions", doing: "working out window functions" },
  Unique: { does: "Removes duplicates", doing: "removing duplicates" },
  Limit: { does: "Stops after enough rows", doing: "passing on the first rows" },
  Append: { does: "Puts several inputs together", doing: "putting several inputs together" },
  "Merge Append": { does: "Merges sorted inputs", doing: "merging sorted inputs" },
  Gather: { does: "Collects rows from the workers", doing: "running and waiting for workers" },
  "Gather Merge": {
    does: "Collects sorted rows from the workers",
    doing: "running and waiting for workers",
  },
  Materialize: { does: "Keeps rows to read them again", doing: "keeping rows to read them again" },
  Memoize: { does: "Remembers lookups already made", doing: "remembering lookups already made" },
  Result: { does: "Works out values", doing: "working out values" },
  LockRows: { does: "Locks the rows", doing: "locking the rows" },
  BitmapAnd: { does: "Combines index searches", doing: "combining index searches" },
  BitmapOr: { does: "Combines index searches", doing: "combining index searches" },
};

const WRITES: Record<string, Words> = {
  Insert: { does: "Writes the new rows", doing: "writing new rows" },
  Update: { does: "Writes the changed rows", doing: "writing the changed rows" },
  Delete: { does: "Deletes the rows", doing: "deleting rows" },
  Merge: { does: "Writes the merged rows", doing: "writing the merged rows" },
};

function wordsOf(node: PlanNode): Words | null {
  const table = node.table ?? "the table";
  const index = node.index ?? "an index";
  switch (node.type) {
    case "Seq Scan":
      return node.mayStop
        ? { does: "Reads the table row by row", doing: `reading ${table} row by row` }
        : { does: "Reads the whole table", doing: `reading all of ${table}` };
    case "Index Scan":
      return {
        does: "Finds rows through an index",
        doing: `finding rows of ${table} through ${index}`,
      };
    case "Index Only Scan":
      return { does: "Reads only the index", doing: `reading ${index}, an index of ${table}` };
    case "Bitmap Index Scan":
      return { does: "Searches an index", doing: `searching ${index}` };
    case "Bitmap Heap Scan":
      return {
        does: "Fetches the rows the index found",
        doing: `fetching rows of ${table} that an index found`,
      };
    case "Foreign Scan":
      return { does: "Reads from another server", doing: `reading ${table} from another server` };
    case "CTE Scan": {
      const part = node.cteName ?? "";
      return { does: "Reads a WITH part", doing: `reading the WITH part ${part}`.trim() };
    }
    case "Function Scan":
      return {
        does: "Runs a function and reads its rows",
        doing: `running the function ${node.target ?? ""}`.trim(),
      };
    case "Aggregate":
      return /Group|Hash|Mixed/.test(node.name)
        ? { does: "Groups the rows", doing: "grouping the rows" }
        : { does: "Sums up all the rows", doing: "summing up all the rows" };
    case "ModifyTable": {
      const write = WRITES[node.name];
      return write ? { ...write, doing: `${write.doing} of ${table}` } : null;
    }
    default:
      return PLAIN[node.type] ?? null;
  }
}

/** "Reads the whole table", or `null` for a step there are no words for. */
export const plainName = (node: PlanNode): string | null => wordsOf(node)?.does ?? null;

const doing = (node: PlanNode): string => wordsOf(node)?.doing ?? `the step ${node.name}`;

/** Below this no step is called the slow part. */
const STANDS_OUT = 0.25;
/** A run this short has no slow part worth the name. */
const SHORT_MS = 5;

const runMs = (plan: ParsedPlan): number => plan.executionMs ?? plan.root.wallMs ?? 0;

/** Where the time goes, in one sentence. */
export function headline(plan: ParsedPlan): string {
  const { hottest } = plan;
  if (plan.basis === "cost") {
    if (!hottest) return "The planner expects next to no work.";
    return hottest.share < STANDS_OUT
      ? `No step stands out. The planner puts the most, ${formatShare(hottest.share)}, on ${doing(hottest)}.`
      : `The planner expects ${formatShare(hottest.share)} of the work in ${doing(hottest)}.`;
  }
  const total = runMs(plan);
  const trigger = plan.triggers.reduce<ParsedPlan["triggers"][number] | null>(
    (most, t) => ((t.ms ?? 0) > (most?.ms ?? 0) ? t : most),
    null,
  );
  const inTrigger = trigger !== null && (trigger.ms ?? 0) > (hottest?.exclusiveMs ?? 0);
  if (!inTrigger && !hottest) return `It ran in ${formatMs(total)}.`;
  const share = inTrigger ? Math.min(1, (trigger.ms ?? 0) / total) : (hottest?.share ?? 0);
  const what = inTrigger ? `the trigger ${trigger.name}` : hottest ? doing(hottest) : "";
  if (total < SHORT_MS) {
    return `It ran in ${formatMs(total)}. The largest part, ${formatShare(share)}, went to ${what}.`;
  }
  return share < STANDS_OUT
    ? `No step stands out. The largest part, ${formatShare(share)}, went to ${what}.`
    : `${formatShare(share)} of the time went to ${what}.`;
}

export interface Comparison {
  /** "21.5 ms before, 0.1 ms now: 200 times faster." */
  lead: string;
  verdict: "better" | "worse" | "same";
  /** What is done in another way now. */
  changes: string[];
  /** What else may explain the difference. */
  note: string | null;
}

const count = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });

/** Two runs of the same plan easily differ by this much. */
const NOISE = 1.5;

/** How each table is read or written, by table name. */
function accesses(plan: ParsedPlan): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const node of plan.nodes) {
    if (node.table === null) continue;
    const plain = plainName(node);
    const how = plain ? `${plain.toLowerCase()} (${node.name})` : node.name;
    out.set(node.table, [...(out.get(node.table) ?? []), how]);
  }
  return out;
}

/** The plan now against the one before, of the same statement and of the same kind. */
export function comparePlans(now: ParsedPlan, before: ParsedPlan): Comparison | null {
  if (now.basis !== before.basis) return null;
  const timed = now.basis === "time";
  const [a, b] = timed ? [runMs(before), runMs(now)] : [before.root.totalCost, now.root.totalCost];
  const factor = Math.max(a, b) / Math.max(Math.min(a, b), 0.001);
  const verdict = factor < NOISE ? "same" : b < a ? "better" : "worse";
  const times = factor >= 10 ? count.format(factor) : factor.toFixed(1).replace(/\.0$/, "");
  const lead = timed
    ? `${formatMs(a)} before, ${formatMs(b)} now: ${
        verdict === "same"
          ? "about the same"
          : `${times} times ${verdict === "better" ? "faster" : "slower"}`
      }.`
    : `Expected cost ${count.format(a)} before, ${count.format(b)} now${verdict === "same" ? ": about the same" : ""}.`;

  const was = accesses(before);
  const changes = [...accesses(now)].flatMap(([table, how]) => {
    const old = was.get(table);
    const same = old !== undefined && [...old].sort().join() === [...how].sort().join();
    return same || old === undefined ? [] : [`${table}: ${how.join(", ")}, was ${old.join(", ")}`];
  });
  const shape = (plan: ParsedPlan) =>
    plan.nodes.map((n) => `${n.depth} ${n.name} ${n.target ?? ""}`).join("\n");
  if (changes.length === 0) {
    changes.push(
      shape(now) === shape(before)
        ? "The plan is the same."
        : "The tables are read the same way, the steps between them changed.",
    );
  }

  const [readBefore, readNow] = [before.readBlocks ?? 0, now.readBlocks ?? 0];
  const note =
    timed && verdict === "better" && readBefore >= 100 && readNow * 2 < readBefore
      ? `Part of it may be that less came from outside the server's memory: ${count.format(readBefore)} blocks before, ${count.format(readNow)} now.`
      : null;
  return { lead, verdict, changes, note };
}
