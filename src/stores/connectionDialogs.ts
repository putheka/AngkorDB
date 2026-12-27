import { useBackupDialog } from "@/stores/backupDialog";
import { useCompareDialog } from "@/stores/compareDialog";
import { useGenerateDialog } from "@/stores/generateDialog";
import { useImportDialog } from "@/stores/importDialog";
import { useObjectDialog } from "@/stores/objectDialog";

/**
 * The dialogs that act on the front connection (drop, import, restore…). Another connection must
 * never come to the front under one of them: what the person confirms would run on the wrong
 * server.
 */
export const connectionDialogOpen = () =>
  useObjectDialog.getState().shown !== null ||
  useImportDialog.getState().seed !== null ||
  useGenerateDialog.getState().seed !== null ||
  useCompareDialog.getState().seed !== null ||
  useBackupDialog.getState().open;

export function closeConnectionDialogs() {
  useObjectDialog.getState().close();
  useImportDialog.getState().close();
  useGenerateDialog.getState().close();
  useCompareDialog.getState().close();
  useBackupDialog.getState().close();
}
