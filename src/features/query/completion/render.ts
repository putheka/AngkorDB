import type { Completion } from "@codemirror/autocomplete";

import type { SuggestionType } from "@/features/query/completion/suggest";
import { typeKind } from "@/features/grid/columnHeader";
import { LINK_PATH, TYPE_PATHS } from "@/features/grid/headerDraw";

/** A completion with what our list shows about it. */
export interface SqlCompletion extends Completion {
  kind: SuggestionType | "saved";
  /** The table a column is from, or the folder of a saved query. */
  owner?: string;
}

const isSql = (c: Completion): c is SqlCompletion => "kind" in c;

/** Outlines on a 24 × 24 box, drawn like the ones in the grid's header. */
const PATHS: Record<Exclude<SuggestionType, "column"> | "keyword" | "saved", string> = {
  table: "M4 5h16v14H4ZM4 10h16M12 10v9",
  view: "M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12ZM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z",
  function: "M4 4h16v16H4ZM9 17c2 0 2.5-1 3-5s1-5 3-5M9.5 11h5",
  schema: "M3 6h6l2 2h10v11H3Z",
  alias: TYPE_PATHS.custom,
  join: LINK_PATH,
  value: "M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01",
  saved: "M6 3h12v18l-6-4-6 4Z",
  keyword: "M5 8l4 4-4 4M12 17h7",
};

const COLORS: Partial<Record<SuggestionType | "keyword" | "saved", string>> = {
  table: "var(--kind-table)",
  view: "var(--kind-view)",
  function: "var(--kind-function)",
  value: "var(--kind-type)",
  join: "var(--app-accent)",
  saved: "var(--kind-query)",
};

const SVG = "http://www.w3.org/2000/svg";

/** The icon in front: what kind of thing it is, and for a column the type it holds. */
export function renderIcon(completion: Completion): Node {
  const kind = isSql(completion) ? completion.kind : "keyword";
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("class", "cm-sql-icon");
  svg.setAttribute("aria-hidden", "true");
  svg.style.color = COLORS[kind] ?? "var(--muted-foreground)";
  const path = document.createElementNS(SVG, "path");
  // A type that isn't one of the usual ones is mostly an enum or a domain here.
  const held = kind === "column" ? typeKind(completion.detail ?? "") : "other";
  path.setAttribute(
    "d",
    kind === "column" ? TYPE_PATHS[held === "other" ? "custom" : held] : PATHS[kind],
  );
  svg.append(path);
  return svg;
}

/** The table at the right edge. */
export function renderOwner(completion: Completion): Node | null {
  if (!isSql(completion) || completion.owner === undefined) return null;
  const owner = document.createElement("span");
  owner.className = "cm-sql-owner";
  owner.textContent = completion.owner;
  return owner;
}
