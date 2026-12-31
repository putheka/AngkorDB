import { useQuery } from "@tanstack/react-query";
import { PlusIcon } from "lucide-react";
import { useCallback, useMemo, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";

import type { StructureColumn, TableStructure } from "@/bindings";
import { Button } from "@/components/ui/button";
import { useWriteApproval } from "@/features/safety/approval";
import { ColumnsTable, type ColumnsEditing } from "@/features/structure/ColumnsTable";
import { DdlPanel } from "@/features/structure/DdlPanel";
import { ConstraintDialog } from "@/features/structure/edit/ConstraintDialog";
import { IndexDialog } from "@/features/structure/edit/IndexDialog";
import { saveStructureStaged } from "@/features/structure/edit/saveStructure";
import {
  nextEditId,
  useStructureEditStore,
  useTabStructureEdits,
} from "@/features/structure/edit/structureEditStore";
import {
  addNewColumn,
  addNewConstraint,
  addNewIndex,
  describeEdits,
  editColumn,
  editCount,
  finalColumnNames,
  problems as findProblems,
  removeNewColumn,
  removeNewConstraint,
  removeNewIndex,
  revertColumn,
  toChanges,
  toggleDropColumn,
  toggleDropConstraint,
  toggleDropIndex,
  updateNewColumn,
  type StructureEdits,
} from "@/features/structure/edit/structureEdits";
import { SaveNoticeBar, StructureTrouble } from "@/features/structure/edit/StructureNotices";
import { StructurePreviewDialog } from "@/features/structure/edit/StructurePreviewDialog";
import { UsingDialog } from "@/features/structure/edit/UsingDialog";
import { PendingChip } from "@/features/grid/editing/Banners";
import { InspectorFrame } from "@/features/grid/detail/InspectorFrame";
import { InfoPanel } from "@/features/structure/InfoPanel";
import {
  ConstraintsTable,
  IndexesTable,
  TriggersTable,
  type ObjectsEditing,
} from "@/features/structure/ObjectTables";
import { findHealthProblems, type HealthProblem } from "@/features/structure/health/health";
import { HealthProblems } from "@/features/structure/health/HealthSummary";
import { useTableHealth } from "@/features/structure/health/useTableHealth";
import { PageSection } from "@/features/structure/PageSection";
import { SectionList } from "@/features/structure/SectionList";
import type { Section } from "@/features/structure/sections";
import { TableHeader } from "@/features/structure/TableHeader";
import { useSectionScroll } from "@/features/structure/useSectionScroll";
import { blockingError, errorMessage } from "@/lib/errors";
import { useShortcut } from "@/features/shortcuts/registry";
import { commands } from "@/lib/ipc";
import { useLayoutStore } from "@/stores/layout";
import type { TableTab } from "@/stores/tabs";

/** How many things each section has, with the ones that wait to be added. */
function countsOf(s: TableStructure, edits: StructureEdits): Partial<Record<Section, number>> {
  return {
    columns: s.columns.length + edits.newColumns.length,
    indexes: s.indexes.length + edits.newIndexes.length,
    constraints: s.constraints.length + edits.newConstraints.length,
    triggers: s.triggers.length,
  };
}

type Dialog =
  | { kind: "using"; column: StructureColumn; to: string }
  | { kind: "index" }
  | { kind: "constraint" };

interface Props {
  connectionId: string;
  tab: TableTab;
  section: Section;
  onSection: (section: Section) => void;
}

/**
 * How a table, view or materialized view is built, on one page: what it is, its columns, indexes,
 * constraints, triggers and DDL.
 */
export function StructureView({ connectionId, tab, section, onSection }: Props) {
  const { schema, name: table } = tab;
  // The details panel shows the table's info here, as it shows a row beside the rows.
  const detailOpen = useLayoutStore((s) => s.detailOpen);
  const toggleDetail = useLayoutStore((s) => s.toggleDetail);
  useShortcut("table.detail", () => toggleDetail());
  // Under "schema" so that ⌘R (reload the schema) refreshes it too.
  const structure = useQuery({
    queryKey: ["schema", connectionId, "structure", schema, table],
    queryFn: () => commands.tableStructure(connectionId, schema, table),
  });

  const { mode: safeMode, name: connectionName, approve } = useWriteApproval(connectionId);
  const edits = useTabStructureEdits(tab.id);
  const notice = useStructureEditStore((s) => s.notices[tab.id]);
  const update = useStructureEditStore((s) => s.update);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const data = structure.data;
  const care = useTableHealth(connectionId, schema, table, data);
  const editable =
    data !== undefined &&
    (data.kind === "table" || data.kind === "partitionedTable" || data.kind === "foreignTable") &&
    safeMode !== "read-only";

  const staged = editCount(edits);
  const found = useMemo(() => (data ? findProblems(edits, data.columns) : []), [data, edits]);
  const changes = useMemo(() => toChanges(edits), [edits]);

  const stage = useCallback(
    (change: Parameters<typeof update>[1]) => update(tab.id, change),
    [update, tab.id],
  );

  const save = useCallback(async () => {
    if (!data || staged === 0 || saving || found.length > 0) return;
    setSaving(true);
    setError(null);
    try {
      const approved = await approve({
        title: `Change the structure of ${schema}.${table} on ${connectionName}?`,
        ruinous: edits.droppedColumns.length > 0,
        lines: [describeEdits(edits)],
        confirm: `Change ${table}`,
        reason: `change the structure of ${table} on ${connectionName}`,
      });
      if (!approved) return;
      await saveStructureStaged(connectionId, tab);
      setPreviewOpen(false);
    } catch (e) {
      setError(e);
    } finally {
      setSaving(false);
    }
  }, [
    data,
    staged,
    saving,
    found.length,
    approve,
    schema,
    table,
    connectionName,
    edits,
    connectionId,
    tab,
  ]);

  // Saves what is staged.
  useShortcut(
    "structure.save",
    () => {
      // An open cell editor holds an edit that is not staged yet: closing it stages it.
      const active = document.activeElement;
      if (active instanceof HTMLInputElement) active.blur();
      void save();
    },
    { enabled: editable && staged > 0 },
  );

  if (structure.isPending) {
    return <p className="p-6 text-center text-sm text-muted-foreground">Loading…</p>;
  }
  if (!data || blockingError(structure) !== null) {
    return (
      <div role="alert" className="flex flex-col items-center gap-2 p-6 text-center text-sm">
        <p className="font-medium text-destructive">{errorMessage(structure.error)}</p>
        <Button variant="outline" size="sm" onClick={() => void structure.refetch()}>
          Try again
        </Button>
      </div>
    );
  }

  const columnNames = finalColumnNames(data.columns, edits);

  const columnsEditing: ColumnsEditing | undefined = editable
    ? {
        edits,
        onEdit: (column, patch) => stage((e) => editColumn(e, column, patch)),
        onType: (column, typeName) => {
          const next = typeName.trim();
          if (next === "" || next === column.typeName) {
            // Back to the type it has: take the staged change away.
            stage((e) => editColumn(e, column, { typeName: column.typeName }));
          } else setDialog({ kind: "using", column, to: next });
        },
        onRevert: (n) => stage((e) => revertColumn(e, n)),
        onToggleDrop: (n) => stage((e) => toggleDropColumn(e, n)),
        onAdd: () =>
          stage((e) =>
            addNewColumn(e, {
              id: nextEditId(),
              name: "",
              typeName: "text",
              nullable: true,
              defaultValue: "",
              comment: "",
            }),
          ),
        onUpdateNew: (id, patch) => stage((e) => updateNewColumn(e, id, patch)),
        onRemoveNew: (id) => stage((e) => removeNewColumn(e, id)),
      }
    : undefined;

  const objectsEditing: ObjectsEditing | undefined = editable
    ? {
        edits,
        onToggleDropIndex: (n) => stage((e) => toggleDropIndex(e, n)),
        onToggleDropConstraint: (n) => stage((e) => toggleDropConstraint(e, n)),
        onRemoveNewIndex: (id) => stage((e) => removeNewIndex(e, id)),
        onRemoveNewConstraint: (id) => stage((e) => removeNewConstraint(e, id)),
        onAddIndex: () => setDialog({ kind: "index" }),
        onAddConstraint: () => setDialog({ kind: "constraint" }),
      }
    : undefined;

  return (
    <div className="flex h-full min-h-0">
      <div className="flex min-w-0 flex-1 flex-col">
        {notice && (
          <SaveNoticeBar
            notice={notice}
            onDismiss={() => useStructureEditStore.getState().setNotice(tab.id, null)}
          />
        )}
        <StructurePage
          structure={data}
          edits={edits}
          section={section}
          onSection={onSection}
          columnsEditing={columnsEditing}
          objectsEditing={objectsEditing}
          care={care}
        />
        <StructureTrouble problems={staged > 0 ? found : []} error={staged > 0 ? error : null} />
        {(editable || safeMode === "read-only") && (
          <footer className="@container/footer flex h-9 shrink-0 items-center justify-between gap-3 border-t px-3 text-xs">
            <span className="min-w-0 truncate text-muted-foreground">
              {editable
                ? "Click a cell to change it. Nothing is saved until you press Save."
                : "Read-only connection: the structure can be looked at, not changed."}
            </span>
            {staged > 0 && (
              <PendingChip
                text={`${describeEdits(edits)}, not saved`}
                blocked={found.length > 0}
                keys={{ save: "structure.save" }}
                committing={saving}
                onPreview={() => setPreviewOpen(true)}
                onCommit={() => void save()}
                onDiscard={() => {
                  useStructureEditStore.getState().discard(tab.id);
                  setError(null);
                }}
              />
            )}
          </footer>
        )}

        {dialog?.kind === "using" && (
          <UsingDialog
            column={dialog.column.name}
            from={dialog.column.typeName}
            to={dialog.to}
            onCancel={() => setDialog(null)}
            onConfirm={(using) => {
              stage((e) => editColumn(e, dialog.column, { typeName: dialog.to, using }));
              setDialog(null);
            }}
          />
        )}
        {dialog?.kind === "index" && (
          <IndexDialog
            columnNames={columnNames}
            onAdd={(index) => stage((e) => addNewIndex(e, index))}
            onClose={() => setDialog(null)}
          />
        )}
        {dialog?.kind === "constraint" && (
          <ConstraintDialog
            connectionId={connectionId}
            schema={schema}
            columnNames={columnNames}
            onAdd={(constraint) => stage((e) => addNewConstraint(e, constraint))}
            onClose={() => setDialog(null)}
          />
        )}
        {previewOpen && (
          <StructurePreviewDialog
            connectionId={connectionId}
            schema={schema}
            table={table}
            changes={changes}
            saving={saving}
            onSave={() => void save()}
            onClose={() => setPreviewOpen(false)}
          />
        )}
      </div>
      {detailOpen && (
        <InspectorFrame label="Table info" title="Table info" onClose={toggleDetail}>
          <InfoPanel structure={data} health={care.health} compact />
        </InspectorFrame>
      )}
    </div>
  );
}

/** The page itself. Mounted with the structure at hand, so it can go back to where it was. */
function StructurePage({
  structure,
  edits,
  section,
  onSection,
  columnsEditing,
  objectsEditing,
  care,
}: {
  structure: TableStructure;
  edits: StructureEdits;
  section: Section;
  onSection: (section: Section) => void;
  columnsEditing: ColumnsEditing | undefined;
  objectsEditing: ObjectsEditing | undefined;
  care: ReturnType<typeof useTableHealth>;
}) {
  const [ddlOpen, setDdlOpen] = useState(section === "ddl");
  const { page, jump, onScroll } = useSectionScroll(section, onSection);
  const counts = countsOf(structure, edits);
  const jumpTo = (id: Section) => {
    // It has to be there to go to.
    if (id === "ddl") flushSync(() => setDdlOpen(true));
    jump(id);
  };
  const { health } = care;
  const problems = useMemo(
    () => (health ? findHealthProblems(health, structure.indexes, health.readAt) : []),
    [health, structure.indexes],
  );
  const canFix = (fix: NonNullable<HealthProblem["fix"]>) => {
    if (fix.kind !== "dropIndex") return care.writable;
    return objectsEditing !== undefined && !edits.droppedIndexes.includes(fix.index);
  };
  const onFix = (fix: NonNullable<HealthProblem["fix"]>) => {
    if (fix.kind === "analyze") void care.analyze();
    else if (fix.kind === "vacuum") care.openVacuum();
    else {
      objectsEditing?.onToggleDropIndex(fix.index);
      jumpTo("indexes");
    }
  };
  const add = (label: string, onAdd: () => void): ReactNode => (
    <Button size="xs" variant="outline" aria-label={`Add ${label}`} onClick={onAdd}>
      <PlusIcon /> Add
    </Button>
  );

  return (
    <div className="@container/structure flex min-h-0 flex-1 flex-col">
      <div className="flex min-h-0 flex-1 flex-col @[44rem]/structure:flex-row">
        <SectionList current={section} counts={counts} onJump={jumpTo} />
        <div ref={page} onScroll={onScroll} className="min-h-0 min-w-0 flex-1 overflow-auto">
          <div data-section="info">
            <TableHeader structure={structure} health={health}>
              <HealthProblems
                problems={problems}
                busy={care.busy}
                error={care.error}
                canFix={canFix}
                onFix={onFix}
              />
            </TableHeader>
          </div>
          <PageSection
            id="columns"
            count={counts.columns ?? 0}
            action={columnsEditing && add("a column", columnsEditing.onAdd)}
          >
            <ColumnsTable structure={structure} editing={columnsEditing} onJump={jumpTo} />
          </PageSection>
          <PageSection
            id="indexes"
            count={counts.indexes ?? 0}
            action={objectsEditing && add("an index", objectsEditing.onAddIndex)}
          >
            <IndexesTable structure={structure} health={health} editing={objectsEditing} />
          </PageSection>
          <PageSection
            id="constraints"
            count={counts.constraints ?? 0}
            action={objectsEditing && add("a constraint", objectsEditing.onAddConstraint)}
          >
            <ConstraintsTable structure={structure} editing={objectsEditing} />
          </PageSection>
          <PageSection id="triggers" count={counts.triggers ?? 0}>
            <TriggersTable structure={structure} />
          </PageSection>
          <PageSection
            id="ddl"
            action={
              <Button
                size="xs"
                variant="ghost"
                aria-expanded={ddlOpen}
                onClick={() => setDdlOpen(!ddlOpen)}
              >
                {ddlOpen ? "Hide" : "Show"}
              </Button>
            }
          >
            {ddlOpen && <DdlPanel structure={structure} />}
          </PageSection>
        </div>
      </div>
    </div>
  );
}
