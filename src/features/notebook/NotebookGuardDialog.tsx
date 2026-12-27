import { BusyLabel } from "@/components/BusyLabel";
import { useState } from "react";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { saveRequested, useNotebookGuard } from "@/features/notebook/notebookGuard";

/** "Save the notebook before you …?" Save, Discard, or Cancel and go on editing. */
export function NotebookGuardDialog() {
  const request = useNotebookGuard((s) => s.request);
  const answer = useNotebookGuard((s) => s.answer);
  const [saving, setSaving] = useState(false);
  const names = request?.notebooks.map((n) => n.title).join(", ") ?? "";
  const many = (request?.notebooks.length ?? 0) > 1;

  const save = async () => {
    if (!request) return;
    setSaving(true);
    try {
      answer(await saveRequested(request));
    } finally {
      setSaving(false);
    }
  };

  return (
    <AlertDialog open={request !== null} onOpenChange={(open) => !open && !saving && answer(false)}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            Save {many ? "the notebooks" : "the notebook"} before you {request?.verb}?
          </AlertDialogTitle>
          <AlertDialogDescription>
            {names} {many ? "have" : "has"} changes that are not saved. They are lost if you discard
            them.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={saving}>Cancel</AlertDialogCancel>
          <AlertDialogAction variant="destructive" disabled={saving} onClick={() => answer(true)}>
            Discard
          </AlertDialogAction>
          <Button disabled={saving} onClick={() => void save()}>
            <BusyLabel busy={saving} working="Saving…">
              Save
            </BusyLabel>
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
