import { BusyLabel } from "@/components/BusyLabel";
import { LockIcon, PencilIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import type { ReadOnly } from "@/features/grid/editing/readOnly";
import { errorDetails, errorMessage } from "@/lib/errors";
import { Shortcut } from "@/features/shortcuts/Shortcut";

/** Why this table can't be edited, and the one thing to do about it. */
export function ReadOnlyBanner({
  why: { reason, wayOut },
  onWayOut,
}: {
  why: ReadOnly;
  onWayOut: () => void;
}) {
  return (
    <div
      role="status"
      className="flex shrink-0 items-center gap-2 border-b bg-muted/40 px-3 py-1 text-xs"
    >
      <LockIcon className="size-3.5 shrink-0 text-muted-foreground" />
      <span className="min-w-0 truncate text-muted-foreground">
        <span className="font-medium text-foreground">Read-only.</span> {reason}
      </span>
      <Button size="xs" variant="ghost" onClick={onWayOut}>
        {wayOut.label}
      </Button>
    </div>
  );
}

interface PendingChipProps {
  /** "3 changes not saved". */
  text: string;
  /** Values that will be refused the way they are. */
  wrong?: number;
  previewLabel?: string;
  /** Why it can't be saved yet. */
  blocked?: boolean;
  /** The keys to show on the buttons. */
  keys: { preview?: string; discard?: string; save: string };
  /** Writing right now. */
  committing: boolean;
  onPreview: () => void;
  onCommit: () => void;
  onDiscard: () => void;
}

/**
 * Edits waiting to be written, with Review, Discard and Save (ANG-23). A chip in the grid's
 * footer: it comes and goes without moving the rows. Its words shorten before its buttons do.
 */
export function PendingChip({
  text,
  wrong = 0,
  previewLabel = "Preview SQL",
  blocked = false,
  keys,
  committing,
  onPreview,
  onCommit,
  onDiscard,
}: PendingChipProps) {
  return (
    <div
      data-area="bar"
      className="flex min-w-0 items-center gap-1 rounded-md bg-warning-solid/15 py-0.5 pr-0.5 pl-2"
    >
      <PencilIcon className="size-3 shrink-0 text-warning" />
      {/* Only what is waiting is read out, not the buttons with it. */}
      <span role="status" className="min-w-0 truncate tabular-nums">
        {wrong > 0 && (
          <span className="font-medium text-danger">
            {`${wrong} wrong ${wrong === 1 ? "value" : "values"}`}
          </span>
        )}
        {wrong > 0 && ", "}
        {text}
      </span>
      <Button size="xs" variant="ghost" disabled={committing} onClick={onPreview}>
        {previewLabel}
        {keys.preview && (
          <kbd className="ml-1 text-2xs opacity-60 @max-[56rem]/footer:hidden">
            <Shortcut id={keys.preview} />
          </kbd>
        )}
      </Button>
      <Button size="xs" variant="ghost" disabled={committing} onClick={onDiscard}>
        Discard
        {keys.discard && (
          <kbd className="ml-1 text-2xs opacity-60 @max-[56rem]/footer:hidden">
            <Shortcut id={keys.discard} />
          </kbd>
        )}
      </Button>
      <Button size="xs" disabled={committing || blocked} onClick={onCommit}>
        <BusyLabel busy={committing} working="Saving…">
          Save
        </BusyLabel>
        <kbd className="ml-1 text-2xs opacity-70 @max-[56rem]/footer:hidden">
          <Shortcut id={keys.save} />
        </kbd>
      </Button>
    </div>
  );
}

/** Why the last save failed; nothing was written. Only there when it did fail. */
export function CommitError({
  error,
  onShow,
}: {
  error: unknown;
  onShow?: (() => void) | undefined;
}) {
  return (
    <div
      role="alert"
      className="shrink-0 border-b border-destructive/20 bg-destructive/10 px-3 py-1.5 text-xs"
    >
      <div className="flex items-start gap-2">
        <p className="min-w-0 flex-1 font-medium text-destructive">{errorMessage(error)}</p>
        {onShow && (
          <Button size="xs" variant="ghost" onClick={onShow}>
            Show the cell
          </Button>
        )}
      </div>
      {errorDetails(error).map((line) => (
        <p key={line} className="text-muted-foreground">
          {line}
        </p>
      ))}
    </div>
  );
}
