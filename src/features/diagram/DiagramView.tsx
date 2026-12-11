import "@xyflow/react/dist/style.css";

import { useQuery } from "@tanstack/react-query";
import {
  Background,
  Controls,
  MiniMap,
  Panel,
  ReactFlow,
  useNodesState,
  type Edge,
} from "@xyflow/react";
import { RefreshCwIcon, TriangleAlertIcon } from "lucide-react";
import { useMemo, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { buildDiagram, layoutCards } from "@/features/diagram/layout";
import { TableCard, type TableNode } from "@/features/diagram/TableCard";
import { errorMessage } from "@/lib/errors";
import { commands } from "@/lib/ipc";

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
  const diagram = useQuery({
    queryKey: ["schemaDiagram", connectionId, schema],
    queryFn: () => commands.schemaDiagram(connectionId, schema),
    retry: false,
  });

  const built = useMemo(() => {
    if (!diagram.data) return null;
    const { cards, links } = buildDiagram(diagram.data);
    const at = layoutCards(cards, links);
    const nodes: TableNode[] = cards.map((card) => ({
      id: card.id,
      type: "table",
      position: at.get(card.id) ?? { x: 0, y: 0 },
      data: { card },
      width: card.width,
      height: card.height,
    }));
    const edges: Edge[] = links.map((l) => ({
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
    }));
    return { nodes, edges };
  }, [diagram.data]);

  if (diagram.isPending) {
    return <Centered>Reading the tables of {schema}…</Centered>;
  }
  if (diagram.isError) {
    return (
      <Centered>
        <p className="text-destructive">{errorMessage(diagram.error)}</p>
        <Button variant="outline" size="sm" onClick={() => void diagram.refetch()}>
          Try again
        </Button>
      </Centered>
    );
  }
  if (!built || built.nodes.length === 0) {
    return <Centered>The schema {schema} has no tables or views.</Centered>;
  }

  return (
    <div className="angkordb-diagram relative h-full min-h-0">
      <Markers />
      <Canvas
        // A new reading of the schema starts from a fresh layout and a fitted view.
        key={`${connectionId}:${schema}:${diagram.dataUpdatedAt}`}
        initialNodes={built.nodes}
        edges={built.edges}
      >
        {diagram.data?.truncated && (
          <span className="flex items-center gap-1 rounded-md border bg-background px-2 py-1 text-xs text-amber-700 dark:text-amber-300">
            <TriangleAlertIcon className="size-3.5" />
            Only the first {diagram.data.tables.length} tables are drawn
          </span>
        )}
        <span className="rounded-md border bg-background px-2 py-1 text-xs text-muted-foreground">
          {diagram.data?.tables.length} tables · {built.edges.length} links
        </span>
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
    </div>
  );
}

/** The canvas of one reading of the schema; the cards can be dragged until the next one. */
function Canvas({
  initialNodes,
  edges,
  children,
}: {
  initialNodes: TableNode[];
  edges: Edge[];
  children: ReactNode;
}) {
  const [nodes, , onNodesChange] = useNodesState(initialNodes);
  return (
    <ReactFlow
      nodes={nodes}
      edges={edges}
      nodeTypes={NODE_TYPES}
      onNodesChange={onNodesChange}
      nodesConnectable={false}
      edgesFocusable={false}
      fitView
      fitViewOptions={{ padding: "32px", maxZoom: 1 }}
      minZoom={0.05}
      maxZoom={2}
      onlyRenderVisibleElements
      proOptions={{ hideAttribution: true }}
      deleteKeyCode={null}
    >
      <Background gap={20} size={1} />
      <Controls showInteractive={false} position="bottom-left" />
      <MiniMap pannable zoomable position="bottom-right" />
      <Panel position="top-right" className="flex items-center gap-2">
        {children}
      </Panel>
    </ReactFlow>
  );
}

function Centered({ children }: { children: ReactNode }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 text-sm text-muted-foreground">
      {children}
    </div>
  );
}
