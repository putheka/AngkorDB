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
import { describeDiagrams, useDiagramGuard } from "@/features/diagram/edit/pendingStore";

/** "Throw away the changes to the diagram before you …?" Nothing was run, so nothing is saved. */
export function DiagramChangesDialog() {
  const request = useDiagramGuard((s) => s.request);
  const answer = useDiagramGuard((s) => s.answer);
  return (
    <AlertDialog open={request !== null} onOpenChange={(open) => !open && answer(false)}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            Discard the diagram changes before you {request?.verb}?
          </AlertDialogTitle>
          <AlertDialogDescription>
            {request ? describeDiagrams(request.diagrams) : ""}. They have not been applied to the
            database, so they are lost if you go on.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Keep editing</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={() => answer(true)}>
            Discard changes
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
