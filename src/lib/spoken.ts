/** What VoiceOver says where the eye has an icon, a color or a place (ANG-239). Pure. */
import type { ObjectKind } from "@/bindings";
import { formatRowCount } from "./format.ts";

const OBJECT_WORDS: Record<ObjectKind, string> = {
  table: "table",
  partitionedTable: "partitioned table",
  foreignTable: "foreign table",
  view: "view",
  materializedView: "materialized view",
  sequence: "sequence",
  function: "function",
  procedure: "procedure",
  enumType: "type",
};

const list = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(", ");

const counted = (count: number, one: string, many = `${one}s`) =>
  `${count} ${count === 1 ? one : many}`;

/** `about 1.2M rows`: the sign of an estimate is not read out. */
export const spokenRows = (count: number, exact: boolean) =>
  formatRowCount(count, exact).replace(/^~/, "about ");

export interface CellState {
  edited?: boolean;
  /** In a row that is not saved yet. */
  created?: boolean;
  /** In a row that goes at the next save. */
  deleted?: boolean;
  /** The server will refuse the value. */
  wrong?: boolean;
}

/** `status, active, edited`. `called` is the name beside a key. */
export function spokenCell(
  column: string,
  value: string,
  called: string | undefined,
  { edited, created, deleted, wrong }: CellState,
): string {
  return list(
    column,
    value,
    called,
    created && "new row",
    edited && "edited",
    wrong && "not valid",
    deleted && "will be deleted",
  );
}

export function spokenObject(name: string, kind: ObjectKind, rowEstimate: number | null): string {
  return list(name, OBJECT_WORDS[kind], rowEstimate !== null && spokenRows(rowEstimate, false));
}

export const spokenEnvironment = (label: string, count: number) =>
  list(label, counted(count, "connection"));

/** `waiting` and `failed` win: with them it is clear that it is not connected. */
export function spokenConnection(
  name: string,
  state: { open: boolean; waiting: string | null; failed: boolean; safeMode: string | null },
): string {
  const { open, waiting, failed, safeMode } = state;
  const now = waiting ?? (failed ? "could not connect" : open ? "connected" : "not connected");
  return list(name, now, safeMode?.toLowerCase());
}

export interface TabState {
  dirty: boolean;
  running: boolean;
  unseen: "finished" | "failed" | null;
  transaction: "open" | "failed" | null;
  beside: boolean;
}

/** `orders, table, unsaved changes`. Another kind of tab says what it is in its title. */
export function spokenTab(title: string, kind: ObjectKind | null, state: TabState): string {
  return list(
    title,
    kind && OBJECT_WORDS[kind],
    state.running && "running",
    state.unseen && `${state.unseen}, not seen yet`,
    state.transaction && `transaction ${state.transaction}`,
    state.dirty && "unsaved changes",
    state.beside && "in the other half",
  );
}

/**
 * The place of each line among those beside it, from the levels of a list that is drawn as a
 * tree: only the lines on screen are in the page, so it can't be counted there.
 */
export function placesIn(levels: readonly number[]): { at: number; of: number }[] {
  const places = levels.map(() => ({ at: 0, of: 0 }));
  /** The lines that are still open for more beside them, by level. */
  const open = new Map<number, number[]>();
  const close = (from: number) => {
    for (const [level, lines] of open) {
      if (level < from) continue;
      lines.forEach((line, i) => {
        places[line] = { at: i + 1, of: lines.length };
      });
      open.delete(level);
    }
  };
  levels.forEach((level, line) => {
    close(level + 1);
    const beside = open.get(level);
    if (beside) beside.push(line);
    else open.set(level, [line]);
  });
  close(0);
  return places;
}
