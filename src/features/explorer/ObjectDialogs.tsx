import { Suspense } from "react";

import type { DbObject } from "@/bindings";
import type { ObjectAction } from "@/features/objects/ObjectActionDialog";
import type { SchemaMode } from "@/features/objects/SchemaDialog";
import { lazyNamed } from "@/lib/lazyNamed";

// Loaded when one is first opened: they bring the SQL highlighter with them.
const DatabaseDialog = lazyNamed(
  () => import("@/features/objects/DatabaseDialog"),
  "DatabaseDialog",
);
const SchemaDialog = lazyNamed(() => import("@/features/objects/SchemaDialog"), "SchemaDialog");
const CreateTableDialog = lazyNamed(
  () => import("@/features/objects/CreateTableDialog"),
  "CreateTableDialog",
);
const SequenceDialog = lazyNamed(
  () => import("@/features/objects/SequenceDialog"),
  "SequenceDialog",
);
const EnumDialog = lazyNamed(() => import("@/features/objects/EnumDialog"), "EnumDialog");
const ExportDialog = lazyNamed(() => import("@/features/export/ExportDialog"), "ExportDialog");
const ObjectActionDialog = lazyNamed(
  () => import("@/features/objects/ObjectActionDialog"),
  "ObjectActionDialog",
);

/** What the explorer can ask in a dialog. One at a time. */
export type ExplorerDialog =
  | { kind: "database"; mode: "create" | "drop" }
  | { kind: "schema"; mode: SchemaMode; schema: string | null }
  | { kind: "newTable"; schema: string }
  | { kind: "details"; object: DbObject }
  | { kind: "export"; object: DbObject }
  | { kind: "action"; action: ObjectAction; object: DbObject };

export function ObjectDialogs({
  connectionId,
  dialog,
  onClose,
}: {
  connectionId: string;
  dialog: ExplorerDialog;
  onClose: () => void;
}) {
  const shared = { connectionId, onClose };
  const content = () => {
    switch (dialog.kind) {
      case "database":
        return <DatabaseDialog {...shared} mode={dialog.mode} />;
      case "schema":
        return <SchemaDialog {...shared} mode={dialog.mode} current={dialog.schema} />;
      case "newTable":
        return <CreateTableDialog {...shared} schema={dialog.schema} />;
      case "details":
        return dialog.object.kind === "sequence" ? (
          <SequenceDialog {...shared} object={dialog.object} />
        ) : (
          <EnumDialog {...shared} object={dialog.object} />
        );
      case "export":
        return (
          <ExportDialog
            {...shared}
            seed={{ kind: "tables", schema: dialog.object.schema, first: dialog.object.name }}
          />
        );
      case "action":
        return <ObjectActionDialog {...shared} action={dialog.action} object={dialog.object} />;
    }
  };
  return <Suspense fallback={null}>{content()}</Suspense>;
}
