import { useMemo } from "react";

import type { ResultColumn } from "@/bindings";
import { DataGrid } from "@/features/grid/DataGrid";
import { EMPTY_LAYOUT, type ColumnLayout } from "@/features/grid/columns";
import { formatSql } from "@/features/query/format";
import { SqlEditor } from "@/features/query/SqlEditor";
import { useEditorPrefs } from "@/stores/editorPrefs";

const COLUMNS: ResultColumn[] = [
  { name: "status", typeOid: 25, typeName: "text" },
  { name: "total", typeOid: 1700, typeName: "numeric(12,2)" },
  { name: "note", typeOid: 25, typeName: "text" },
  { name: "created_at", typeOid: 1184, typeName: "timestamp with time zone" },
];
const ROWS: (string | null)[][] = [
  ["paid", "125.00", null, "2026-12-29 09:15:00+07"],
  ["pending", "48.50", "Call first", "2026-12-29 14:02:31+07"],
  ["cancelled", "310.25", null, "2026-12-30 08:40:12+07"],
];
/** All four in view, in the narrowest window too. */
const LAYOUT: ColumnLayout = {
  ...EMPTY_LAYOUT,
  widths: { status: 105, total: 85, note: 90, created_at: 230 },
};
const nothing = () => undefined;

/** The app's own grid with a few made-up rows, to see what a setting does. Only to look at. */
export function GridSample() {
  return (
    <figure inert aria-label="Sample table" className="h-40 overflow-hidden rounded-lg border">
      <DataGrid
        columns={COLUMNS}
        rows={ROWS}
        firstRowNumber={1}
        layout={LAYOUT}
        onLayoutChange={nothing}
        sort={[]}
        onSortChange={nothing}
      />
    </figure>
  );
}

// A line that is too long for the box, for word wrap.
const SQL = `Select id, total from orders where status = 'pending' and total > 100 -- still to be paid, the largest ones first, so that nobody forgets about them`;

/** The app's own editor with a formatted statement. Only to look at. */
export function SqlSample() {
  const keywordCase = useEditorPrefs((s) => s.keywordCase);
  const tabSize = useEditorPrefs((s) => s.tabSize);
  const text = useMemo(
    () => formatSql(SQL, { keywordCase, tabWidth: tabSize }),
    [keywordCase, tabSize],
  );
  return (
    <figure inert aria-label="Sample query" className="h-44 overflow-hidden rounded-lg border">
      <SqlEditor
        // The text lives in the editor: another one is made for another text.
        key={text}
        initialText={text}
        initialSelection={{ anchor: 0, head: 0 }}
        onTextChange={nothing}
        onSelectionChange={nothing}
        onRun={nothing}
        completion={null}
      />
    </figure>
  );
}
