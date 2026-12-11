/**
 * Turn a schema's tables and foreign keys into the cards and lines of the ER diagram, and place
 * the cards (ANG-93). Pure; only type imports from aliases (unit-tested in Node).
 *
 * Referenced tables sit to the left of the tables that reference them: `users → orders →
 * order_items`. A line runs from the referenced column (right edge of its card) to the foreign
 * key column (left edge of the other card). Tables of another schema that a key starts or ends in
 * are drawn as stubs listing only the columns of those keys.
 */
import { Graph, layout } from "@dagrejs/dagre";

import type { ObjectKind, SchemaDiagram } from "@/bindings";

export const CARD_WIDTH = 260;
export const HEADER_HEIGHT = 34;
export const ROW_HEIGHT = 24;
/** Columns listed on a card before the rest fold into "N more". */
export const MAX_ROWS = 30;
const GAP = 48;
const RANK_GAP = 140;

export interface CardColumn {
  name: string;
  typeName: string;
  nullable: boolean;
  primaryKey: boolean;
  /** Part of a foreign key of this table. */
  foreignKey: boolean;
}

export interface Card {
  /** `schema.table` */
  id: string;
  schema: string;
  name: string;
  /** `null` for a stub: a table of another schema. */
  kind: ObjectKind | null;
  /** The columns shown, at most `MAX_ROWS`. */
  columns: CardColumn[];
  /** Columns not shown. */
  hidden: number;
  width: number;
  height: number;
}

export interface Link {
  id: string;
  /** The key's name. */
  name: string;
  /** The referenced card, and the handle of its first referenced column. */
  source: string;
  sourceHandle: string;
  /** The card that has the key, and the handle of its first key column. */
  target: string;
  targetHandle: string;
  /** `orders (user_id) → users (id)`, for the tooltip. */
  label: string;
}

export const cardId = (schema: string, name: string) => `${schema}.${name}`;
/** The handle a line leaves from: the right edge of a referenced column. */
export const outHandle = (column: string | null) => `out:${column ?? ""}`;
/** The handle a line arrives at: the left edge of a key column. */
export const inHandle = (column: string | null) => `in:${column ?? ""}`;

const cardHeight = (shown: number, hidden: number) =>
  HEADER_HEIGHT + Math.max(shown, 1) * ROW_HEIGHT + (hidden > 0 ? ROW_HEIGHT : 0) + 4;

function makeCard(schema: string, name: string, kind: ObjectKind | null, all: CardColumn[]): Card {
  const columns = all.slice(0, MAX_ROWS);
  const hidden = all.length - columns.length;
  return {
    id: cardId(schema, name),
    schema,
    name,
    kind,
    columns,
    hidden,
    width: CARD_WIDTH,
    height: cardHeight(columns.length, hidden),
  };
}

/** The cards and lines of a diagram, not yet placed. */
export function buildDiagram(diagram: SchemaDiagram): { cards: Card[]; links: Link[] } {
  const keyColumns = new Map<string, Set<string>>();
  const mark = (id: string, columns: string[]) => {
    const set = keyColumns.get(id) ?? new Set<string>();
    for (const c of columns) set.add(c);
    keyColumns.set(id, set);
  };
  for (const key of diagram.foreignKeys) mark(cardId(key.schema, key.table), key.columns);

  const cards = new Map<string, Card>();
  for (const table of diagram.tables) {
    const id = cardId(diagram.schema, table.name);
    const fk = keyColumns.get(id);
    cards.set(
      id,
      makeCard(
        diagram.schema,
        table.name,
        table.kind,
        table.columns.map((c) => ({ ...c, foreignKey: fk?.has(c.name) ?? false })),
      ),
    );
  }

  // Tables of other schemas: only the columns the keys name.
  const stubs = new Map<string, { schema: string; name: string; columns: CardColumn[] }>();
  const addStub = (schema: string, name: string, columns: string[], foreignKey: boolean) => {
    const id = cardId(schema, name);
    if (cards.has(id)) return;
    const stub = stubs.get(id) ?? { schema, name, columns: [] };
    for (const column of columns) {
      const known = stub.columns.find((c) => c.name === column);
      if (known) known.foreignKey ||= foreignKey;
      else
        stub.columns.push({
          name: column,
          typeName: "",
          nullable: true,
          primaryKey: false,
          foreignKey,
        });
    }
    stubs.set(id, stub);
  };
  for (const key of diagram.foreignKeys) {
    addStub(key.schema, key.table, key.columns, true);
    addStub(key.targetSchema, key.targetTable, key.targetColumns, false);
  }
  for (const [id, stub] of stubs)
    cards.set(id, makeCard(stub.schema, stub.name, null, stub.columns));

  const shown = (id: string, column: string | undefined) =>
    column !== undefined && (cards.get(id)?.columns.some((c) => c.name === column) ?? false)
      ? column
      : null;

  const links = diagram.foreignKeys.flatMap((key): Link[] => {
    const source = cardId(key.targetSchema, key.targetTable);
    const target = cardId(key.schema, key.table);
    if (!cards.has(source) || !cards.has(target)) return [];
    return [
      {
        id: `${target}:${key.name}`,
        name: key.name,
        source,
        // A column folded into "N more" has no row: the line ends at the card's header.
        sourceHandle: outHandle(shown(source, key.targetColumns[0])),
        target,
        targetHandle: inHandle(shown(target, key.columns[0])),
        label: `${key.table} (${key.columns.join(", ")}) → ${key.targetTable} (${key.targetColumns.join(", ")})`,
      },
    ];
  });

  return { cards: [...cards.values()], links };
}

export interface Point {
  x: number;
  y: number;
}

/**
 * Top-left corners of the cards. Linked cards are laid out left to right by their keys; cards
 * with no line at all go in a grid below them, so a schema of unrelated tables isn't one tall
 * column.
 */
export function layoutCards(cards: Card[], links: Link[]): Map<string, Point> {
  const linked = new Set<string>();
  for (const l of links) {
    if (l.source === l.target) continue;
    linked.add(l.source);
    linked.add(l.target);
  }

  const positions = new Map<string, Point>();
  let bottom = 0;
  if (linked.size > 0) {
    const graph = new Graph<
      { rankdir: string; nodesep: number; ranksep: number; marginx: number; marginy: number },
      { width: number; height: number; x?: number; y?: number },
      Record<string, never>
    >({ multigraph: true });
    graph.setGraph({ rankdir: "LR", nodesep: GAP, ranksep: RANK_GAP, marginx: 0, marginy: 0 });
    graph.setDefaultEdgeLabel(() => ({}));
    for (const card of cards) {
      if (linked.has(card.id)) graph.setNode(card.id, { width: card.width, height: card.height });
    }
    for (const l of links) {
      if (l.source !== l.target) graph.setEdge(l.source, l.target, {}, l.id);
    }
    layout(graph);
    for (const card of cards) {
      if (!linked.has(card.id)) continue;
      const node = graph.node(card.id);
      const x = (node.x ?? 0) - card.width / 2;
      const y = (node.y ?? 0) - card.height / 2;
      positions.set(card.id, { x, y });
      bottom = Math.max(bottom, y + card.height);
    }
    bottom += GAP * 2;
  }

  const loose = cards.filter((c) => !linked.has(c.id));
  const perRow = Math.max(1, Math.ceil(Math.sqrt(loose.length)));
  let y = bottom;
  for (let i = 0; i < loose.length; i += perRow) {
    const row = loose.slice(i, i + perRow);
    row.forEach((card, j) => positions.set(card.id, { x: j * (CARD_WIDTH + GAP), y }));
    y += Math.max(...row.map((c) => c.height)) + GAP;
  }
  return positions;
}

/** A card, the cards it is linked to, and the lines between them: what a click lights up. */
export function related(links: Link[], id: string): { cards: Set<string>; links: Set<string> } {
  const cards = new Set([id]);
  const lit = new Set<string>();
  for (const l of links) {
    if (l.source === id || l.target === id) {
      lit.add(l.id);
      cards.add(l.source);
      cards.add(l.target);
    }
  }
  return { cards, links: lit };
}

/**
 * Cards whose name contains `query`, case ignored: names that start with it first (shortest
 * first), then the rest by name. Stubs match on `schema.name` too.
 */
export function findCards(cards: Card[], query: string, limit = 8): Card[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const label = (c: Card) => (c.kind === null ? `${c.schema}.${c.name}` : c.name).toLowerCase();
  return cards
    .filter((c) => label(c).includes(q))
    .sort((a, b) => {
      const pa = label(a).startsWith(q) ? 0 : 1;
      const pb = label(b).startsWith(q) ? 0 : 1;
      // Among names that start with the text, the shortest is the likeliest: "users" for "us".
      const byLength = pa === 0 && pb === 0 ? label(a).length - label(b).length : 0;
      return pa - pb || byLength || label(a).localeCompare(label(b));
    })
    .slice(0, limit);
}
