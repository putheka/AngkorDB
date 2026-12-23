import { createContext, useCallback, useContext, useMemo, useRef, useState } from "react";

import type { SchemaDiagram } from "@/bindings";
import {
  EMPTY_EDITS,
  addChange,
  applyChanges,
  buildSql,
  changesOf,
  dependentsOf,
  foreignKeyKey,
  undoChange,
  type Built,
  type DiagramChange,
  type EditList,
  type Marks,
} from "@/features/diagram/edit/diagramEdits";
import {
  changesForEdit,
  newColumnOf,
  uniqueName,
  type ColumnForm,
} from "@/features/diagram/edit/editSupport";
import { checkForeignKey, type KeyEnd } from "@/features/diagram/edit/foreignKeyDraft";
import type { KeyForm } from "@/features/diagram/edit/ForeignKeyDialog";
import type { Point } from "@/features/diagram/layout";

export interface DiagramEdit {
  /** Edit mode is on: the cards can be changed. */
  on: boolean;
  setOn: (on: boolean) => void;
  list: EditList;
  /** The diagram with the pending changes applied, and what to mark on it. */
  diagram: SchemaDiagram | undefined;
  marks: Marks;
  /** What the pending changes would run, or why they can't. */
  built: Built;
  /** Where the new tables were put, by name. */
  placed: Readonly<Record<string, Point>>;
  place: (table: string, at: Point) => void;
  /** The table whose name is being typed on its card. */
  renaming: string | null;
  startRename: (table: string) => void;
  stopRename: () => void;
  /** The last thing that could not be done. */
  notice: string | null;
  clearNotice: () => void;
  /** Show why something can't be done. */
  fail: (message: string) => void;
  addTable: (at: Point) => void;
  renameTable: (from: string, to: string) => void;
  dropTable: (table: string) => void;
  /** Each returns the reason it can't be done, or `null`. */
  addColumn: (table: string, form: ColumnForm) => string | null;
  editColumn: (table: string, column: string, form: ColumnForm) => string | null;
  dropColumn: (table: string, column: string) => void;
  /** Take back the drop of a table (`column` null) or of a column. */
  restore: (table: string, column: string | null) => void;
  /** A foreign key drawn between two columns, waiting for its name and actions. */
  draft: { from: KeyEnd; to: KeyEnd } | null;
  /** Draw a key from `from` (the column that has it) to `to` (the column it points at). */
  connect: (from: KeyEnd, to: KeyEnd) => void;
  cancelKey: () => void;
  addKey: (form: KeyForm) => string | null;
  /** A click on a line: drop its key, or take back the drop of a dropped one. */
  clickKey: (table: string, name: string) => void;
  undo: (id: number) => void;
  discard: () => void;
}

const EMPTY_MARKS: Marks = { tables: {}, columns: {}, foreignKeys: {} };
const NO_BUILD: Built = { ok: true, problems: [], warnings: [], statements: [], sql: "" };

/** The pending changes to the tables of one diagram, and everything the cards need to show them. */
export function useDiagramEdit(base: SchemaDiagram | undefined, schema: string): DiagramEdit {
  const [on, setOn] = useState(false);
  const [list, setListState] = useState<EditList>(EMPTY_EDITS);
  // The latest list, so two changes made before a render don't overwrite each other.
  const latest = useRef(list);
  const setList = useCallback((next: EditList) => {
    latest.current = next;
    setListState(next);
  }, []);
  const [placed, setPlaced] = useState<Record<string, Point>>({});
  const [renaming, setRenaming] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [draft, setDraft] = useState<{ from: KeyEnd; to: KeyEnd } | null>(null);

  const edited = useMemo(() => (base ? applyChanges(base, changesOf(list)) : null), [base, list]);
  const built = useMemo(
    () => (base && list.items.length > 0 ? buildSql(base, changesOf(list)) : NO_BUILD),
    [base, list],
  );
  const tableNames = useCallback(() => edited?.diagram.tables.map((t) => t.name) ?? [], [edited]);

  /** Add the changes one after the other; none are kept unless all of them apply. */
  const add = useCallback(
    (changes: DiagramChange[]): string | null => {
      if (!base) return "The diagram is not read yet.";
      let next = latest.current;
      for (const change of changes) {
        const added = addChange(base, next, change);
        if (!added.ok) return added.error;
        next = added.list;
      }
      setList(next);
      setNotice(null);
      return null;
    },
    [base, setList],
  );
  const addOrNotice = useCallback(
    (changes: DiagramChange[]) => {
      const error = add(changes);
      if (error !== null) setNotice(error);
    },
    [add],
  );

  const columnOf = (table: string, column: string) =>
    edited?.diagram.tables.find((t) => t.name === table)?.columns.find((c) => c.name === column);

  return {
    on,
    setOn: (value) => {
      setOn(value);
      if (!value) setRenaming(null);
    },
    list,
    diagram: edited?.diagram ?? base,
    marks: edited?.marks ?? EMPTY_MARKS,
    built,
    placed,
    place: (table, at) => setPlaced((p) => ({ ...p, [table]: at })),
    renaming,
    startRename: setRenaming,
    stopRename: () => setRenaming(null),
    notice,
    clearNotice: () => setNotice(null),
    fail: setNotice,
    addTable: (at) => {
      const name = uniqueName("new_table", tableNames());
      const error = add([
        {
          kind: "createTable",
          schema,
          table: name,
          columns: [
            {
              name: "id",
              typeName: "bigint",
              nullable: false,
              defaultValue: null,
              primaryKey: true,
            },
          ],
        },
      ]);
      if (error !== null) {
        setNotice(error);
        return;
      }
      setPlaced((p) => ({ ...p, [name]: at }));
      setRenaming(name);
    },
    renameTable: (from, to) => {
      setRenaming(null);
      const name = to.trim();
      if (name === "" || name === from) return;
      const error = add([{ kind: "renameTable", schema, table: from, to: name }]);
      if (error !== null) {
        setNotice(error);
        return;
      }
      setPlaced((p) => {
        const at = p[from];
        if (!at) return p;
        const rest = Object.fromEntries(Object.entries(p).filter(([n]) => n !== from));
        return { ...rest, [name]: at };
      });
    },
    dropTable: (table) => addOrNotice([{ kind: "dropTable", schema, table }]),
    addColumn: (table, form) =>
      add([{ kind: "addColumn", schema, table, column: newColumnOf(form) }]),
    editColumn: (table, column, form) => {
      const current = columnOf(table, column);
      if (!current) return `${table} has no column ${column}.`;
      const changes = changesForEdit(schema, table, current, form);
      return changes.length === 0 ? null : add(changes);
    },
    dropColumn: (table, column) => addOrNotice([{ kind: "dropColumn", schema, table, column }]),
    restore: (table, column) => {
      if (!base) return;
      const item = latest.current.items.find((i) => {
        const c = i.change;
        return column === null
          ? c.kind === "dropTable" && c.table === table
          : c.kind === "dropColumn" && c.table === table && c.column === column;
      });
      if (item) setList(undoChange(base, latest.current, item.id));
    },
    draft,
    connect: (from, to) => {
      const dropped = new Set(
        Object.entries(edited?.marks.foreignKeys ?? {})
          .filter(([, state]) => state === "dropped")
          .map(([key]) => key),
      );
      const problem = edited ? checkForeignKey(edited.diagram, from, to, dropped) : "Not read yet.";
      if (problem !== null) {
        setNotice(problem);
        return;
      }
      setNotice(null);
      setDraft({ from, to });
    },
    cancelKey: () => setDraft(null),
    addKey: (form) => {
      if (!draft) return null;
      const error = add([
        {
          kind: "addForeignKey",
          schema,
          table: draft.from.table,
          name: form.name.trim() === "" ? null : form.name.trim(),
          columns: [draft.from.column],
          targetSchema: draft.to.schema,
          targetTable: draft.to.table,
          targetColumns: [draft.to.column],
          onDelete: form.onDelete,
          onUpdate: form.onUpdate,
        },
      ]);
      if (error === null) setDraft(null);
      return error;
    },
    clickKey: (table, name) => {
      if (!base) return;
      if (edited?.marks.foreignKeys[foreignKeyKey(table, name)] === "dropped") {
        const item = latest.current.items.find(
          (i) =>
            i.change.kind === "dropForeignKey" &&
            i.change.table === table &&
            i.change.name === name,
        );
        if (item) setList(undoChange(base, latest.current, item.id));
        else setNotice(`${name} goes with a dropped column or table: keep that instead.`);
        return;
      }
      addOrNotice([{ kind: "dropForeignKey", schema, table, name }]);
    },
    undo: (id) => {
      if (base) setList(undoChange(base, latest.current, id));
    },
    discard: () => {
      setList(EMPTY_EDITS);
      setPlaced({});
      setRenaming(null);
      setNotice(null);
      setDraft(null);
    },
  };
}

/** How many later changes go with this one if it is undone (for the warning in the list). */
export function dependentCount(base: SchemaDiagram | undefined, list: EditList, id: number) {
  return base ? dependentsOf(base, list, id).length : 0;
}

export const DiagramEditContext = createContext<DiagramEdit | null>(null);
export const useDiagramEditContext = () => useContext(DiagramEditContext);
