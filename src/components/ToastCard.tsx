import { CheckIcon, XIcon } from "lucide-react";

import { Button } from "@/components/ui/button";

export interface ToastAction {
  label: string;
  onClick: () => void;
}

interface ToastCardProps {
  title: string;
  /** It did not work, and there is nothing to decide about it. */
  failed?: boolean;
  description?: string;
  action?: ToastAction;
  onClose: () => void;
  /** The focus came in (`true`) or left: a message being read doesn't go away. */
  onHold: (held: boolean) => void;
}

/** What `notify` shows: what was done, and at most one thing to do next. */
export function ToastCard({ title, failed, description, action, onClose, onHold }: ToastCardProps) {
  return (
    <div
      onFocus={() => onHold(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) onHold(false);
      }}
      className="flex w-80 max-w-[calc(100vw-2rem)] items-center gap-2.5 rounded-lg border bg-popover py-2 pr-2 pl-3 text-sm text-popover-foreground shadow-md"
    >
      {failed ? (
        <XIcon aria-hidden className="size-4 shrink-0 text-destructive" />
      ) : (
        <CheckIcon aria-hidden className="size-4 shrink-0 text-success" />
      )}
      <div className="min-w-0 flex-1">
        <p className="font-medium break-words">{title}</p>
        {description && (
          <p className="line-clamp-6 text-xs break-words text-muted-foreground">{description}</p>
        )}
      </div>
      {action && (
        <Button
          size="xs"
          variant="outline"
          onClick={() => {
            onClose();
            action.onClick();
          }}
        >
          {action.label}
        </Button>
      )}
      <Button
        size="icon-xs"
        variant="ghost"
        aria-label="Dismiss"
        className="text-muted-foreground"
        onClick={onClose}
      >
        <XIcon />
      </Button>
    </div>
  );
}
