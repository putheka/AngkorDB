import type { SavedQuery } from "@/bindings";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

/** The saved query is not the one this tab was opened from any more. */
export function OverwriteDialog({
  query,
  onOverwrite,
  onSaveAsNew,
  onClose,
}: {
  query: SavedQuery;
  onOverwrite: () => void;
  onSaveAsNew: () => void;
  onClose: () => void;
}) {
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{query.name} was changed somewhere else</DialogTitle>
          <DialogDescription>
            This is how it is saved now. Overwriting it puts the text of this tab in its place.
          </DialogDescription>
        </DialogHeader>
        <pre className="max-h-48 overflow-auto rounded-lg border bg-muted/40 p-2 font-mono text-xs whitespace-pre-wrap select-text">
          {query.sql}
        </pre>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="outline" onClick={onOverwrite}>
            Overwrite
          </Button>
          <Button autoFocus onClick={onSaveAsNew}>
            Save as new
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
