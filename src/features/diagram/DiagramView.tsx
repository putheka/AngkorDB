import "@xyflow/react/dist/style.css";

import { useQuery } from "@tanstack/react-query";
import {
  Background,
  Controls,
  MiniMap,
  Panel,
  ReactFlow,
  ReactFlowProvider,
  useNodesState,
  useReactFlow,
  useViewportStore,
  type Connection,
  type Edge,
} from "@xyflow/react";
import {
  DownloadIcon,
  LayoutGridIcon,
  RefreshCwIcon,
  SearchIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useApplyDiagram } from "@/features/diagram/edit/useApplyDiagram";
import { usePendingDiagrams } from "@/features/diagram/edit/pendingStore";
import { EditToolbar, PendingBar } from "@/features/diagram/edit/EditBar";
import { ForeignKeyDialog } from "@/features/diagram/edit/ForeignKeyDialog";
import { baseIdsOf, startPositions } from "@/features/diagram/edit/editSupport";
import {
  DiagramEditContext,
  useDiagramEdit,
  type DiagramEdit,
} from "@/features/diagram/edit/useDiagramEdit";
import { foreignKeyKey, type Marks } from "@/features/diagram/edit/diagramEdits";
import { distanceAt } from "@/features/diagram/distance";
import { exportDiagram, type ImageFormat } from "@/features/diagram/exportImage";
import { useDiagramFocus } from "@/features/diagram/focus";
import { diagramKey, movedCards, type Positions } from "@/features/diagram/positions";
import { useDiagramPositions } from "@/features/diagram/positionsStore";
import { useDatabases } from "@/features/sidebar/useSchema";
import {
  buildDiagram,
  cardId,
  findCards,
  layoutCards,
  linkedCards,
  makeRoom,
  related,
  type Card,
  type Link,
  type Point,
} from "@/features/diagram/layout";
import { EDIT_ROW, TableCard, type TableNode } from "@/features/diagram/TableCard";
import { useWriteApproval } from "@/features/safety/approval";
import { motionMs } from "@/lib/displayOptions";
import { blockingError, errorMessage } from "@/lib/errors";
import { notify } from "@/lib/notify";
import { fileName } from "@/lib/paths";
import { revealFile } from "@/lib/revealFile";
import { commands } from "@/lib/ipc";
import { cn } from "@/lib/utils";
import { words } from "@/lib/words";
import { diagramTabId, useTabsStore } from "@/stores/tabs";

const MINIMAP = { width: 140, height: 100 };

/** Fitting keeps the cards clear of what floats over the diagram: the bars on top, the zoom
 *  buttons on the left and the small map on the right. */
const FIT = {
  padding: { top: "56px", right: "170px", bottom: "32px", left: "56px" },
  maxZoom: 1,
} as const;

const NODE_TYPES = { table: TableCard };
const MANY = "angkordb-diagram-many";
const ONE = "angkordb-diagram-one";

/** Crow's foot at the table that has the key (many), a bar at the one it references (one). */
function Markers() {
  return (
    <svg className="absolute size-0" aria-hidden>
      <defs>
        <marker
          id={MANY}
          viewBox="0 0 14 14"
          markerWidth="14"
          markerHeight="14"
          refX="13"
          refY="7"
          orient="auto-start-reverse"
          markerUnits="userSpaceOnUse"
        >
          <path
            d="M1 7 L13 1 M1 7 L13 7 M1 7 L13 13"
            fill="none"
            stroke="var(--muted-foreground)"
            strokeWidth="1.25"
          />
        </marker>
        <marker
          id={ONE}
          viewBox="0 0 14 14"
          markerWidth="14"
          markerHeight="14"
          refX="1"
          refY="7"
          orient="auto-start-reverse"
          markerUnits="userSpaceOnUse"
        >
          <path d="M6 1 L6 13" fill="none" stroke="var(--muted-foreground)" strokeWidth="1.25" />
        </marker>
      </defs>
    </svg>
  );
}

/** The ER diagram of one schema: a card per table, a line per foreign key (ANG-93). */
export function DiagramView({ connectionId, schema }: { connectionId: string; schema: string }) {
  // Pending edits belong to one schema of one connection.
  return (
    <DiagramOf key={`${connectionId}:${schema}`} connectionId={connectionId} schema={schema} />
  );
}

/** A card as a node, with the room it needs when its change buttons are shown. */
function toNode(card: Card, at: Point, editing: boolean, linked: boolean): TableNode {
  const editable = editing && (card.kind === "table" || card.kind === "partitionedTable");
  return {
    id: card.id,
    type: "table",
    position: at,
    data: { card, editable, linked },
    width: card.width,
    height: card.height + (editable ? EDIT_ROW : 0),
  };
}

/** A line of the diagram: dashed red when its key goes away, green when it is new. */
function toEdge(l: Link, schema: string, marks: Marks): Edge {
  const table = l.target.startsWith(`${schema}.`) ? l.target.slice(schema.length + 1) : null;
  const mark = table === null ? undefined : marks.foreignKeys[foreignKeyKey(table, l.name)];
  return {
    id: l.id,
    source: l.source,
    sourceHandle: l.sourceHandle,
    target: l.target,
    targetHandle: l.targetHandle,
    type: "smoothstep",
    markerStart: ONE,
    markerEnd: MANY,
    ariaLabel: l.label,
    label: undefined,
    data: { label: l.label },
    ...(mark === "dropped"
      ? { style: { stroke: "var(--destructive)", strokeDasharray: "4 3" } }
      : mark === "new"
        ? { style: { stroke: "var(--success-solid)" } }
        : {}),
  };
}

function DiagramOf({ connectionId, schema }: { connectionId: string; schema: string }) {
  const diagram = useQuery({
    queryKey: ["schemaDiagram", connectionId, schema],
    queryFn: () => commands.schemaDiagram(connectionId, schema),
    retry: false,
  });
  const { mode } = useWriteApproval(connectionId);
  const readOnlyReason = mode === "read-only" ? "This connection is read-only (safe mode)." : null;
  const edit = useDiagramEdit(diagram.data, schema);

  // Closing the tab or quitting asks first while changes are waiting.
  const pending = edit.list.items.length;
  useEffect(() => {
    const tab = diagramTabId(schema);
    usePendingDiagrams.getState().set(tab, pending);
    return () => usePendingDiagrams.getState().set(tab, 0);
  }, [schema, pending]);

  // The database is part of the key: two databases can have a schema of the same name.
  const databases = useDatabases(connectionId);
  const database = databases.data?.find((d) => d.isCurrent)?.name ?? null;
  const key = database === null ? null : diagramKey(connectionId, database, schema);
  // Bumped by "Lay out the cards again": the kept places are forgotten and the canvas starts over.
  const [layoutRun, setLayoutRun] = useState(0);

  // Where the cards of the schema as it is in the database go: laid out, or where they were left.
  const places = useMemo(() => {
    if (!diagram.data) return null;
    const { cards, links } = buildDiagram(diagram.data);
    const automatic = layoutCards(cards, links);
    // Read when the schema is read, not as cards are dragged: saving must not lay out again.
    const kept = key === null ? {} : (useDiagramPositions.getState().byDiagram[key] ?? {});
    return { automatic, kept };
    // `layoutRun` makes this read what is kept again, after it was cleared.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [diagram.data, key, layoutRun]);

  // The cards and lines with the pending changes applied.
  const view = useMemo(() => (edit.diagram ? buildDiagram(edit.diagram) : null), [edit.diagram]);
  const edges = useMemo(
    () => (view ? view.links.map((l) => toEdge(l, schema, edit.marks)) : []),
    [view, schema, edit.marks],
  );
  // The canvas starts from this once per reading; after that it follows the changes itself.
  const initialNodes = useMemo(() => {
    if (!places || !view) return [];
    const at = startPositions(view.cards, {
      marks: edit.marks,
      existing: new Map(),
      kept: places.kept,
      placed: edit.placed,
      automatic: places.automatic,
    });
    const linked = linkedCards(view.links);
    return view.cards.map((card) =>
      toNode(card, at.get(card.id) ?? { x: 0, y: 0 }, edit.on, linked.has(card.id)),
    );
    // Only a new reading starts the canvas over; edits are applied by the canvas.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [places]);

  if (diagram.isPending || key === null) {
    return <Centered>Reading the tables of {schema}…</Centered>;
  }
  if (blockingError(diagram) !== null) {
    return (
      <Centered>
        <p className="text-destructive">{errorMessage(diagram.error)}</p>
        <Button variant="outline" size="sm" onClick={() => void diagram.refetch()}>
          Try again
        </Button>
      </Centered>
    );
  }
  if (!places || !view || (view.cards.length === 0 && !edit.on)) {
    return (
      <Centered>
        <p>The schema {schema} has no tables or views.</p>
        {readOnlyReason === null && (
          <Button variant="outline" size="sm" onClick={() => edit.setOn(true)}>
            Create a table
          </Button>
        )}
      </Centered>
    );
  }

  return (
    <div className="angkordb-diagram relative h-full min-h-0">
      <Markers />
      <DiagramEditContext.Provider value={edit}>
        <ReactFlowProvider
          // A new reading of the schema starts from a fresh layout and a fitted view.
          key={`${connectionId}:${schema}:${diagram.dataUpdatedAt}:${layoutRun}`}
        >
          <Canvas
            diagramId={key}
            automatic={places.automatic}
            kept={places.kept}
            schema={schema}
            cards={view.cards}
            links={view.links}
            initialNodes={initialNodes}
            edges={edges}
            edit={edit}
            connectionId={connectionId}
            readOnlyReason={readOnlyReason}
          >
            {diagram.data?.truncated && (
              <span className="flex items-center gap-1 rounded-md border bg-background px-2 py-1 text-xs text-warning">
                <TriangleAlertIcon className="size-3.5" />
                Only the first {diagram.data.tables.length} tables are drawn
              </span>
            )}
            <span className="rounded-md border bg-background px-2 py-1 text-xs text-muted-foreground">
              {edit.diagram?.tables.length} tables · {edges.length} links
            </span>
            <Button
              variant="outline"
              size="icon-sm"
              aria-label="Lay out the cards again"
              title="Lay out the cards again"
              onClick={() => {
                useDiagramPositions.getState().forget(key);
                setLayoutRun((n) => n + 1);
              }}
            >
              <LayoutGridIcon />
            </Button>
            <Button
              variant="outline"
              size="icon-sm"
              aria-label="Read the schema again"
              title="Read the schema again"
              onClick={() => void diagram.refetch()}
            >
              <RefreshCwIcon className={diagram.isFetching ? "animate-spin" : undefined} />
            </Button>
          </Canvas>
        </ReactFlowProvider>
      </DiagramEditContext.Provider>
    </div>
  );
}

/** The canvas of one reading of the schema; the cards can be dragged until the next one. */
function Canvas({
  diagramId,
  automatic,
  kept,
  schema,
  cards,
  links,
  initialNodes,
  edges,
  edit,
  connectionId,
  readOnlyReason,
  children,
}: {
  /** What the moved cards are kept under. */
  diagramId: string;
  /** Where the automatic layout puts each card. */
  automatic: ReadonlyMap<string, Point>;
  /** The places the person left cards at, when the schema was read. */
  kept: Positions;
  schema: string;
  cards: Card[];
  links: Link[];
  initialNodes: TableNode[];
  edges: Edge[];
  edit: DiagramEdit;
  connectionId: string;
  readOnlyReason: string | null;
  children: ReactNode;
}) {
  const [nodes, setNodes, onNodesChange] = useNodesState(initialNodes);
  const [chosen, setChosen] = useState<string | null>(null);
  const [placing, setPlacing] = useState(false);
  const flow = useReactFlow<TableNode, Edge>();
  const apply = useApplyDiagram({
    connectionId,
    diagramId,
    edit,
    cards,
    positions: () => new Map(flow.getNodes().map((n) => [n.id, n.position])),
  });

  // The pending changes add, rename and drop cards: follow them, keeping every card where it is.
  // (Adjusting state while rendering, as React allows, rather than in an effect.)
  const [seen, setSeen] = useState({ cards, on: edit.on });
  if (seen.cards !== cards || seen.on !== edit.on) {
    setSeen({ cards, on: edit.on });
    const at = startPositions(cards, {
      marks: edit.marks,
      existing: new Map(nodes.map((n) => [n.id, n.position])),
      kept,
      placed: edit.placed,
      automatic,
    });
    const linked = linkedCards(links);
    setNodes(
      cards.map((card) =>
        toNode(card, at.get(card.id) ?? { x: 0, y: 0 }, edit.on, linked.has(card.id)),
      ),
    );
  }

  // From far away a line of normal width is a hair, so it is drawn wider.
  const far = useViewportStore((s) => distanceAt(s.transform[2]) === "far");
  const lit = useMemo(() => (chosen ? related(links, chosen) : null), [chosen, links]);
  const shownNodes = useMemo(
    () =>
      lit
        ? nodes.map((n) => ({
            ...n,
            selected: n.id === chosen,
            style: { ...n.style, opacity: lit.cards.has(n.id) ? 1 : 0.25 },
          }))
        : nodes,
    [nodes, lit, chosen],
  );
  const shownEdges = useMemo(
    () =>
      lit
        ? edges.map((e) =>
            lit.links.has(e.id)
              ? {
                  ...e,
                  zIndex: 1,
                  style: { stroke: "var(--foreground)", strokeWidth: far ? 6 : 2 },
                }
              : { ...e, style: { opacity: 0.15 } },
          )
        : edges,
    [edges, lit, far],
  );

  /** Select a card and bring it to the middle of the view. */
  const focus = useCallback(
    (id: string) => {
      const node = flow.getNode(id);
      if (!node) return;
      setChosen(id);
      setNodes((all) => all.map((n) => ({ ...n, selected: n.id === id })));
      const width = node.width ?? 0;
      const height = node.height ?? 0;
      void flow.setCenter(
        node.position.x + width / 2,
        node.position.y + Math.min(height, 400) / 2,
        {
          zoom: Math.max(flow.getZoom(), 0.9),
          duration: motionMs(300),
        },
      );
    },
    [flow, setNodes],
  );

  // "Show in diagram": when the canvas is first ready, and whenever it is asked again while open.
  // The request is kept until a mounted canvas has the card, so a mount that React throws away
  // (or a canvas still without its nodes) doesn't use it up.
  const ready = useRef(false);
  const mounted = useRef(false);
  const takeFocus = useCallback(() => {
    const pending = useDiagramFocus.getState().pending;
    if (!ready.current || !mounted.current || pending?.schema !== schema) return;
    const id = cardId(schema, pending.table);
    if (!flow.getNode(id)) return;
    useDiagramFocus.setState({ pending: null });
    focus(id);
  }, [schema, flow, focus]);
  useEffect(() => {
    mounted.current = true;
    const stop = useDiagramFocus.subscribe(takeFocus);
    const frame = requestAnimationFrame(takeFocus);
    return () => {
      mounted.current = false;
      stop();
      cancelAnimationFrame(frame);
    };
  }, [takeFocus]);

  /** A line dragged from a column's left dot to another column's right dot is a new key. */
  const connect = (c: Connection) => {
    const owner = cards.find((card) => card.id === c.target);
    const target = cards.find((card) => card.id === c.source);
    const from = c.targetHandle?.startsWith("in:") ? c.targetHandle.slice(3) : "";
    const to = c.sourceHandle?.startsWith("out:") ? c.sourceHandle.slice(4) : "";
    if (!owner || !target) return;
    if (from === "" || to === "") {
      edit.fail("Drop the line on a column, not on the table's name.");
      return;
    }
    edit.connect(
      { schema: owner.schema, table: owner.name, column: from },
      { schema: target.schema, table: target.name, column: to },
    );
  };

  const open = (id: string) => {
    if (edit.on) return;
    const card = cards.find((c) => c.id === id);
    if (!card) return;
    // A stub is the other end of a foreign key, so it is a table.
    useTabsStore
      .getState()
      .openTable({ schema: card.schema, name: card.name, kind: card.kind ?? "table" }, true);
  };

  return (
    <ReactFlow
      nodes={shownNodes}
      edges={shownEdges}
      nodeTypes={NODE_TYPES}
      onNodesChange={onNodesChange}
      onInit={() => {
        ready.current = true;
        // After the first fit, so the centering isn't undone by it.
        requestAnimationFrame(takeFocus);
      }}
      onNodeClick={(_, node) => setChosen(node.id)}
      onNodeDoubleClick={(_, node) => open(node.id)}
      onPaneClick={(e) => {
        if (placing) {
          setPlacing(false);
          edit.addTable(flow.screenToFlowPosition({ x: e.clientX, y: e.clientY }));
        }
        setChosen(null);
      }}
      className={cn(
        far && "is-far",
        placing && "[&_.react-flow__pane]:!cursor-crosshair",
        edit.on && "[&_.react-flow__edge]:cursor-pointer",
      )}
      nodesConnectable={edit.on}
      onConnect={connect}
      onEdgeClick={(_, edge) => {
        if (!edit.on) return;
        const link = links.find((l) => l.id === edge.id);
        const owner = link ? cards.find((c) => c.id === link.target) : undefined;
        if (!link || !owner) return;
        if (owner.schema !== schema) {
          edit.fail(
            `${owner.schema}.${owner.name} is in another schema: its keys can't be changed here.`,
          );
          return;
        }
        edit.clickKey(owner.name, link.name);
      }}
      onNodeDragStop={() => {
        const now = new Map(flow.getNodes().map((n) => [n.id, n.position]));
        // Tables that don't exist yet keep their place with the pending change.
        for (const card of cards) {
          const at = now.get(card.id);
          if (at && edit.marks.tables[card.name]?.state === "new") edit.place(card.name, at);
        }
        useDiagramPositions
          .getState()
          .save(diagramId, movedCards(baseIdsOf(now, cards, edit.marks), automatic));
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape" && placing) {
          e.stopPropagation();
          setPlacing(false);
        } else if (e.key === "Escape" && chosen) {
          e.stopPropagation();
          setChosen(null);
          setNodes((all) => all.map((n) => ({ ...n, selected: false })));
        }
      }}
      edgesFocusable={false}
      fitView
      fitViewOptions={FIT}
      minZoom={0.05}
      maxZoom={2}
      onlyRenderVisibleElements
      proOptions={{ hideAttribution: true }}
      deleteKeyCode={null}
    >
      <Background gap={20} size={1} />
      <Controls showInteractive={false} position="bottom-left" fitViewOptions={FIT} />
      <MiniMap pannable zoomable position="bottom-right" style={MINIMAP} />
      <Panel position="top-left">
        <FindTable cards={cards} onPick={focus} />
      </Panel>
      <Panel position="top-right" className="flex items-center gap-2">
        {children}
        <EditToolbar
          edit={edit}
          readOnlyReason={readOnlyReason}
          placing={placing}
          onPlacing={setPlacing}
        />
        <ExportButton schema={schema} cards={cards} diagram={edit.diagram} />
      </Panel>
      <Panel position="bottom-center" className="max-w-[calc(100%-1rem)]">
        <PendingBar edit={edit} apply={apply} />
      </Panel>
      {edit.draft && (
        <ForeignKeyDialog
          from={edit.draft.from}
          to={edit.draft.to}
          onSubmit={edit.addKey}
          onClose={edit.cancelKey}
        />
      )}
    </ReactFlow>
  );
}

/** A box that finds a table by name; Enter (or a click) centers on it. */
function FindTable({ cards, onPick }: { cards: Card[]; onPick: (id: string) => void }) {
  const [text, setText] = useState("");
  const [cursor, setCursor] = useState(0);
  const found = useMemo(() => findCards(cards, text), [cards, text]);
  const pick = (card: Card | undefined) => {
    if (!card) return;
    onPick(card.id);
    setText("");
  };

  return (
    <div className="relative w-56">
      <label className="flex items-center gap-1.5 rounded-md border bg-background px-2 py-1 text-xs shadow-sm focus-within:ring-2 focus-within:ring-ring/50">
        <SearchIcon className="size-3.5 shrink-0 text-muted-foreground" />
        <input
          aria-label="Find a table in the diagram"
          placeholder="Find a table"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setCursor(0);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setCursor((c) => Math.min(c + 1, found.length - 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setCursor((c) => Math.max(c - 1, 0));
            } else if (e.key === "Enter") {
              e.preventDefault();
              pick(found[cursor]);
            } else if (e.key === "Escape" && text) {
              e.stopPropagation();
              setText("");
            }
          }}
          className="min-w-0 flex-1 bg-transparent outline-none"
        />
      </label>
      {text.trim() && (
        <ul
          role="listbox"
          aria-label="Tables found"
          className="absolute inset-x-0 top-full mt-1 overflow-hidden rounded-md border bg-popover text-xs text-popover-foreground shadow-md"
        >
          {found.length === 0 && (
            <li className="px-2 py-1.5 text-muted-foreground">No table found</li>
          )}
          {found.map((card, i) => (
            <li
              key={card.id}
              role="option"
              aria-selected={i === cursor}
              onMouseDown={(e) => {
                e.preventDefault();
                pick(card);
              }}
              onMouseEnter={() => setCursor(i)}
              className={cn(
                "cursor-default truncate px-2 py-1.5",
                i === cursor && "bg-accent text-accent-foreground",
              )}
            >
              {card.kind === null ? `${card.schema}.${card.name}` : card.name}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Centered({ children }: { children: ReactNode }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 text-sm text-muted-foreground">
      {children}
    </div>
  );
}

/** Saves the whole diagram, with the cards where they are now, as a PNG or an SVG file. */
function ExportButton({
  schema,
  cards,
  diagram,
}: {
  schema: string;
  cards: Card[];
  diagram: DiagramEdit["diagram"];
}) {
  const flow = useReactFlow<TableNode, Edge>();
  const [state, setState] = useState<
    { kind: "idle" } | { kind: "busy" } | { kind: "failed"; text: string }
  >({ kind: "idle" });

  async function save(format: ImageFormat) {
    if (!diagram) return;
    setState({ kind: "busy" });
    try {
      const at = new Map(flow.getNodes().map((n) => [n.id, n.position]));
      // A picture can't be opened to see the rest: it lists every column.
      const full = buildDiagram(diagram, Infinity);
      const places = makeRoom(cards, full.cards, at);
      const file = await exportDiagram(format, schema, full.cards, full.links, places);
      if (file === null) {
        setState({ kind: "idle" });
        return;
      }
      setState({ kind: "idle" });
      notify(`Saved ${fileName(file)}`, {
        action: { label: words("Show in Finder"), onClick: () => void revealFile(file) },
      });
    } catch (e) {
      setState({ kind: "failed", text: errorMessage(e) });
    }
  }

  return (
    <>
      {state.kind === "failed" && (
        <span
          role="alert"
          className="max-w-64 truncate rounded-md border bg-background px-2 py-1 text-xs text-destructive"
          title={state.text}
        >
          {state.text}
        </span>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="outline"
            size="icon-sm"
            aria-label="Export the diagram as an image"
            title="Export the diagram as an image"
            disabled={state.kind === "busy"}
          >
            <DownloadIcon />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => void save("png")}>Save as PNG…</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => void save("svg")}>Save as SVG…</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}
