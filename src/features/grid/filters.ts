import type { Filter, FilterOp } from "../../bindings.ts";
import type { TypeKind } from "./columnHeader.ts";
import { cutText } from "../../lib/cutText.ts";

/** What an operator needs typed in. `list` is one box with comma-separated values. */
export type Arity = 0 | 1 | 2 | "list";

/** `label`: in words, as a chip says it. */
export const OPERATORS: { op: FilterOp; label: string; arity: Arity }[] = [
  { op: "eq", label: "is", arity: 1 },
  { op: "ne", label: "is not", arity: 1 },
  { op: "in", label: "is any of", arity: "list" },
  { op: "gt", label: "is greater than", arity: 1 },
  { op: "ge", label: "is at least", arity: 1 },
  { op: "lt", label: "is less than", arity: 1 },
  { op: "le", label: "is at most", arity: 1 },
  { op: "between", label: "is between", arity: 2 },
  { op: "iLike", label: "is like", arity: 1 },
  { op: "like", label: "is like (exact case)", arity: 1 },
  { op: "isNull", label: "is NULL", arity: 0 },
  { op: "isNotNull", label: "is not NULL", arity: 0 },
];

const TIME_LABELS: Partial<Record<FilterOp, string>> = {
  gt: "is after",
  ge: "is on or after",
  lt: "is before",
  le: "is on or before",
};

export const arityOf = (op: FilterOp): Arity => OPERATORS.find((o) => o.op === op)?.arity ?? 1;

/** The operator in words that suit the column: a date is before, a number is less. */
export function operatorLabel(op: FilterOp, kind: TypeKind = "other"): string {
  const words = OPERATORS.find((o) => o.op === op)?.label ?? op;
  return kind === "time" ? (TIME_LABELS[op] ?? words) : words;
}

/** One condition: a chip in the bar. */
export interface FilterDraft {
  id: string;
  column: string;
  op: FilterOp;
  values: string[];
}

export interface FilterState {
  /** The bar shows although there is nothing in it yet. */
  open: boolean;
  /** The conditions in force, with an id each. Always the same ones as `applied.filters`. */
  drafts: FilterDraft[];
  /** What the rows on screen are fetched with. */
  applied: { filters: Filter[]; rawWhere: string | null };
}

export const EMPTY_FILTER: FilterState = {
  open: false,
  drafts: [],
  applied: { filters: [], rawWhere: null },
};

/** The id is unique across launches: the chips are saved and come back beside new ones. */
export function newDraft(
  column: string,
  op: FilterOp = "eq",
  values: string[] = [""],
): FilterDraft {
  return { id: crypto.randomUUID(), column, op, values };
}

/**
 * `a, b, "c, d"` → `a`, `b`, `c, d`. Quotes protect commas; a doubled quote inside is one quote.
 */
export function parseList(text: string): string[] {
  const items: string[] = [];
  let current = "";
  let inside = false;
  let quoted = false;
  const finish = () => {
    // Spaces count only where they were quoted, and so does a value of nothing.
    const item = quoted ? current : current.trim();
    if (quoted || item !== "") items.push(item);
    current = "";
    quoted = false;
  };
  for (let i = 0; i < text.length; i++) {
    const char = text.charAt(i);
    if (char === '"') {
      if (inside && text.charAt(i + 1) === '"') {
        current += '"';
        i++;
      } else {
        if (!inside && current.trim() === "") current = "";
        inside = !inside;
        quoted = true;
      }
    } else if (char === "," && !inside) finish();
    else if (inside || !quoted || char.trim() !== "") current += char;
  }
  finish();
  return items;
}

/** Back to what `parseList` reads. */
export const formatList = (values: readonly string[]): string =>
  values
    .map((v) => (/[",]|^\s|\s$/.test(v) || v === "" ? `"${v.replaceAll('"', '""')}"` : v))
    .join(", ");

const withDrafts = (state: FilterState, drafts: FilterDraft[]): FilterState => ({
  ...state,
  drafts,
  applied: {
    ...state.applied,
    filters: drafts.map(({ column, op, values }) => ({ column, op, values })),
  },
});

/** How many conditions are in force: each filter, plus the raw `WHERE` if there is one. */
export const appliedCount = (state: FilterState) =>
  state.applied.filters.length + (state.applied.rawWhere ? 1 : 0);

const sameCondition = (a: Omit<FilterDraft, "id">, b: Omit<FilterDraft, "id">) =>
  a.column === b.column && a.op === b.op && JSON.stringify(a.values) === JSON.stringify(b.values);

/**
 * Add a condition. The same one is not added twice, and "is" takes the place of another "is" on
 * its column: no value is two things at once.
 */
export function withCondition(
  state: FilterState,
  column: string,
  op: FilterOp,
  values: string[],
): FilterState {
  const added = newDraft(column, op, values);
  if (state.drafts.some((d) => sameCondition(d, added))) return { ...state, open: true };
  const at = op === "eq" ? state.drafts.findIndex((d) => d.column === column && d.op === "eq") : -1;
  const drafts =
    at < 0 ? [...state.drafts, added] : state.drafts.map((d, i) => (i === at ? added : d));
  return withDrafts({ ...state, open: true }, drafts);
}

/** `column = value` or `IS NULL`: what the cell with this value says. */
export const withValueFilter = (state: FilterState, column: string, value: string | null) =>
  value === null
    ? withCondition(state, column, "isNull", [])
    : withCondition(state, column, "eq", [value]);

/** Change a chip in its place. */
export const replaceCondition = (
  state: FilterState,
  id: string,
  next: Omit<FilterDraft, "id">,
): FilterState =>
  withDrafts(
    state,
    state.drafts.map((d) => (d.id === id ? { ...next, id } : d)),
  );

export const removeCondition = (state: FilterState, id: string): FilterState =>
  withDrafts(
    state,
    state.drafts.filter((d) => d.id !== id),
  );

/** Set the raw `WHERE`, beside the conditions; blank takes it away. */
export const withRawWhere = (state: FilterState, text: string): FilterState => ({
  ...state,
  applied: { ...state.applied, rawWhere: text.trim() === "" ? null : text.trim() },
});

/** One more thing that has to be true, on top of the raw `WHERE` there is. */
export function withAlsoWhere(state: FilterState, where: string): FilterState {
  const { rawWhere } = state.applied;
  if (rawWhere === null) return { ...withRawWhere(state, where), open: true };
  if (rawWhere === where) return { ...state, open: true };
  // The line break ends a comment that may stand at the end.
  const old = rawWhere.includes("--") ? `(${rawWhere}\n)` : `(${rawWhere})`;
  return { ...withRawWhere(state, `${old} AND ${where}`), open: true };
}

/** Nothing in force. The bar stays, to add the next one. */
export const clearAll = (state: FilterState): FilterState => ({
  ...EMPTY_FILTER,
  open: state.open,
});

/**
 * A saved filter as this version has it: the chips are what is in force. (Older versions also
 * saved rows that were typed and never applied.)
 */
export function settle(state: FilterState): FilterState {
  const known = [...state.drafts];
  const drafts = state.applied.filters.map((filter) => {
    const at = known.findIndex((d) => sameCondition(d, filter));
    const [draft] = at < 0 ? [] : known.splice(at, 1);
    return draft ?? newDraft(filter.column, filter.op, filter.values);
  });
  return { ...state, drafts };
}

/** What the editor of a condition holds while it is typed: one text per box. */
export interface ConditionText {
  column: string;
  op: FilterOp;
  /** `list` keeps its comma-separated text in `[0]`. */
  boxes: string[];
}

export const toText = ({ column, op, values }: Omit<FilterDraft, "id">): ConditionText => ({
  column,
  op,
  boxes: arityOf(op) === "list" ? [formatList(values)] : values,
});

/** The condition that was typed, or what is still missing. */
export function fromText({ column, op, boxes }: ConditionText): Omit<FilterDraft, "id"> | string {
  const [first = "", second = ""] = boxes;
  switch (arityOf(op)) {
    case 0:
      return { column, op, values: [] };
    case 1:
      return first === "" ? "Enter a value." : { column, op, values: [first] };
    case 2:
      return first === "" || second === ""
        ? "Enter both values."
        : { column, op, values: [first, second] };
    case "list": {
      const values = parseList(first);
      return values.length === 0 ? "Enter at least one value." : { column, op, values };
    }
  }
}

/** Switch the operator. Typed values stay where they still make sense. */
export function changeOperator(text: ConditionText, op: FilterOp): ConditionText {
  const [first = "", second = ""] = text.boxes;
  const arity = arityOf(op);
  return { ...text, op, boxes: arity === 0 ? [] : arity === 2 ? [first, second] : [first] };
}

const LONG = 40;
const cut = (text: string) => cutText(text, LONG, LONG - 1);

/** `status is active`, in the three parts a chip shows. */
export function describeCondition(
  { column, op, values }: Omit<FilterDraft, "id">,
  kind?: TypeKind,
): { column: string; words: string; value: string } {
  const shown = values.map((v) => (v === "" ? "empty text" : cut(v)));
  const arity = arityOf(op);
  const value =
    arity === 2
      ? shown.join(" and ")
      : arity === "list" && shown.length > 3
        ? `${shown.slice(0, 2).join(", ")} or ${shown.length - 2} more`
        : shown.join(", ");
  return { column, words: operatorLabel(op, kind), value };
}

/** The whole chip as one text. */
export const conditionText = (condition: Omit<FilterDraft, "id">, kind?: TypeKind): string => {
  const { column, words, value } = describeCondition(condition, kind);
  return [column, words, value].filter(Boolean).join(" ");
};

/** What a cell can be filtered by, besides "is": the menu's other entries. */
export function cellConditions(kind: TypeKind, value: string | null): FilterOp[] {
  if (value === null) return ["isNotNull"];
  const ordered = kind === "number" || kind === "time";
  return ["ne", ...(ordered ? (["ge", "le"] as const) : []), "isNull", "isNotNull"];
}

/** Each way to loosen the filter by one: without this condition, or without the `WHERE`. */
export function withoutEach(
  state: FilterState,
): { id: string | null; applied: FilterState["applied"] }[] {
  const { rawWhere } = state.applied;
  return [
    ...state.drafts.map((d) => ({ id: d.id, applied: removeCondition(state, d.id).applied })),
    ...(rawWhere ? [{ id: null, applied: { ...state.applied, rawWhere: null } }] : []),
  ];
}
