import { AlertTriangleIcon, XIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import type { SaveNotice } from "@/features/structure/edit/structureEditStore";
import { errorDetails, errorMessage } from "@/lib/errors";

/** What stands in the way of saving, or why it failed. Right above the bar with Save. */
export function StructureTrouble({ problems, error }: { problems: string[]; error: unknown }) {
  if (problems.length === 0 && error === null) return null;
  return (
    <div className="max-h-40 shrink-0 overflow-y-auto border-t px-3 py-1.5 text-xs">
      {problems.length > 0 && (
        <ul role="status" className="list-disc pl-5 text-warning">
          {problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      )}
      {error !== null && (
        <div role="alert">
          <p className="font-medium text-destructive">{errorMessage(error)}</p>
          {errorDetails(error).map((line) => (
            <p key={line} className="text-muted-foreground">
              {line}
            </p>
          ))}
          <p className="text-muted-foreground">
            Nothing was saved. The changes are still here, not saved.
          </p>
        </div>
      )}
    </div>
  );
}

/** A save that went through only in part: what did not run. */
export function SaveNoticeBar({
  notice,
  onDismiss,
}: {
  notice: SaveNotice;
  onDismiss: () => void;
}) {
  return (
    <div
      role="alert"
      className="flex shrink-0 items-start gap-2 border-b bg-destructive/10 px-3 py-1.5 text-xs"
    >
      <AlertTriangleIcon className="mt-0.5 size-3.5 shrink-0 text-destructive" />
      <div className="min-w-0 flex-1">
        <p className="font-medium text-destructive">{notice.message}</p>
        <p className="font-mono break-all text-muted-foreground">{notice.sql}</p>
        <p className="text-muted-foreground">
          A failed CONCURRENTLY index can leave an invalid index behind: look under Indexes.
        </p>
      </div>
      <Button size="icon-xs" variant="ghost" aria-label="Dismiss" onClick={onDismiss}>
        <XIcon />
      </Button>
    </div>
  );
}
