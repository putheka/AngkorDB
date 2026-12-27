import { Suspense } from "react";

import { lazyNamed } from "@/lib/lazyNamed";
import { useBackupDialog } from "@/stores/backupDialog";
import { useCompareDialog } from "@/stores/compareDialog";
import { useGenerateDialog } from "@/stores/generateDialog";
import { useImportDialog } from "@/stores/importDialog";

const ImportHost = lazyNamed(() => import("@/features/import/ImportHost"), "ImportHost");
const GenerateHost = lazyNamed(() => import("@/features/generate/GenerateHost"), "GenerateHost");
const CompareHost = lazyNamed(() => import("@/features/compare/CompareHost"), "CompareHost");
const BackupDialog = lazyNamed(() => import("@/features/backup/BackupDialog"), "BackupDialog");

/**
 * The dialogs a menu item, the command field or a dropped file can open. Loaded when first asked
 * for, and not part of the explorer: they must open while it is hidden too.
 */
export function ConnectionHosts({ connectionId }: { connectionId: string }) {
  const importing = useImportDialog((s) => s.seed !== null);
  const generating = useGenerateDialog((s) => s.seed !== null);
  const comparing = useCompareDialog((s) => s.seed !== null);
  const backing = useBackupDialog((s) => s.open);
  return (
    <Suspense fallback={null}>
      {importing && <ImportHost connectionId={connectionId} />}
      {generating && <GenerateHost connectionId={connectionId} />}
      {comparing && <CompareHost connectionId={connectionId} />}
      {backing && <BackupDialog connectionId={connectionId} />}
    </Suspense>
  );
}
