import type { HistoryEntry, HistoryFilter, SavedQuery, SavedQueryInput } from "@/bindings";
import { appError, type Handler } from "@/dev/mockSupport";

const MAX_HISTORY = 10_000;
let history: HistoryEntry[] = [];
let saved: SavedQuery[] = [];
/** Where a query was put by hand. */
const places = new Map<number, number>();
let nextId = 1;

/** What the Rust side does for every statement a run executes. */
export function recordHistory(
  connectionId: string,
  sql: string,
  durationMs: number,
  ok: boolean,
  rows: number | null,
  changes: boolean,
) {
  const text = sql.trim();
  if (!text) return;
  // Like the Rust side: a statement that gives a password a value is not kept.
  const hidden = /(?<![\w'])pass(?:word|wd)\b"?\s*(?:=|'|\$|e')/i.test(
    text.replace(/\/\*[\s\S]*?\*\/|--[^\n]*/g, " "),
  );
  const stored = hidden ? "-- statement not kept: it contains a password" : text;
  const last = history.find((h) => h.connectionId === connectionId);
  if (last && last.sql === stored && last.ok === ok && !hidden) {
    Object.assign(last, { ranAt: Date.now(), durationMs, rows, times: last.times + 1 });
    return;
  }
  history = [
    {
      id: nextId++,
      connectionId,
      sql: stored,
      ranAt: Date.now(),
      durationMs,
      ok,
      times: 1,
      rows,
      moreRows: false,
      changes,
    },
    ...history,
  ].slice(0, MAX_HISTORY);
}

export function createHistoryHandlers(): Record<string, Handler> {
  return {
    list_history: (args): HistoryEntry[] => {
      const words = String(args["query"]).toLowerCase().split(/\s+/).filter(Boolean).slice(0, 8);
      const connectionId = args["connectionId"] as string | null;
      const filter = args["filter"] as HistoryFilter;
      return history
        .filter((h) => connectionId === null || h.connectionId === connectionId)
        .filter((h) => filter === "everything" || (filter === "failed" ? !h.ok : h.ok && h.changes))
        .filter((h) => words.every((w) => h.sql.toLowerCase().includes(w)))
        .slice(Number(args["offset"]), Number(args["offset"]) + Number(args["limit"]));
    },
    delete_history_entry: (args) => {
      history = history.filter((h) => h.id !== Number(args["id"]));
      return null;
    },
    clear_history: (args) => {
      const connectionId = args["connectionId"] as string | null;
      history = connectionId === null ? [] : history.filter((h) => h.connectionId !== connectionId);
      return null;
    },
    list_saved_queries: (args): SavedQuery[] => {
      const connectionId = args["connectionId"] as string | null;
      return [...saved]
        .filter(
          (q) =>
            connectionId === null || q.connectionId === null || q.connectionId === connectionId,
        )
        .sort(
          (a, b) =>
            a.folder.localeCompare(b.folder, undefined, { sensitivity: "base" }) ||
            (places.get(a.id) ?? 0) - (places.get(b.id) ?? 0) ||
            a.name.localeCompare(b.name, undefined, { sensitivity: "base" }) ||
            a.id - b.id,
        );
    },
    save_query: (args): SavedQuery => {
      const input = args["input"] as SavedQueryInput;
      const name = input.name.trim();
      if (!name) throw appError("VALIDATION", "Give the query a name.");
      if (!input.sql.trim()) throw appError("VALIDATION", "There is no SQL to save.");
      const folder = input.folder.trim();
      if (input.id !== null) {
        const existing = saved.find((q) => q.id === input.id);
        if (!existing) throw appError("NOT_FOUND", `saved query ${input.id}`);
        Object.assign(existing, {
          name,
          folder,
          description: input.description.trim(),
          sql: input.sql,
          connectionId: input.connectionId,
        });
        return { ...existing };
      }
      const created: SavedQuery = {
        id: nextId++,
        connectionId: input.connectionId,
        name,
        folder,
        description: input.description.trim(),
        sql: input.sql,
        createdAt: Date.now(),
      };
      saved = [...saved, created];
      return created;
    },
    move_saved_query: (args) => {
      const moved = saved.find((q) => q.id === Number(args["id"]));
      if (!moved) throw appError("NOT_FOUND", `saved query ${String(args["id"])}`);
      const folder = String(args["folder"]);
      const others = saved
        .filter((q) => q.folder === folder && q !== moved)
        .sort(
          (a, b) =>
            (places.get(a.id) ?? 0) - (places.get(b.id) ?? 0) || a.name.localeCompare(b.name),
        );
      const at = others.findIndex((q) => q.id === args["before"]);
      others.splice(at === -1 ? others.length : at, 0, moved);
      moved.folder = folder;
      others.forEach((q, i) => places.set(q.id, i + 1));
      return null;
    },
    delete_saved_query: (args) => {
      saved = saved.filter((q) => q.id !== Number(args["id"]));
      return null;
    },
  };
}
