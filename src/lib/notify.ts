import { createElement } from "react";
import { toast } from "sonner";

import { ToastCard, type ToastAction } from "@/components/ToastCard";

/** Long enough to read; with a button, long enough to reach it. */
const READ_MS = 4000;
const ACT_MS = 8000;
/** More text than this takes the longer time too. */
const LONG_TEXT = 60;

interface NotifyOptions {
  description?: string;
  /** It did not work, and there is nothing to decide about it. */
  failed?: boolean;
  action?: ToastAction;
  /** A message with the same id takes the place of the one before. */
  id?: string;
}

/**
 * Say that something is done, in the words of the button that did it: Save says "Saved 3 rows"
 * (ANG-228). Only for things that need no decision: an error stays where it happened.
 */
export function notify(
  title: string,
  { description, failed, action, id }: NotifyOptions = {},
): void {
  const duration = action || (description?.length ?? 0) > LONG_TEXT ? ACT_MS : READ_MS;
  const key = id ?? crypto.randomUUID();
  let closed = false;
  const close = () => {
    closed = true;
    toast.dismiss(key);
  };
  // It stays while the pointer is on it (Sonner) or the focus is in it (`onHold`).
  const show = (ms: number) => {
    toast.custom(
      () =>
        createElement(ToastCard, {
          title,
          failed,
          description,
          action,
          onClose: close,
          // Closing it takes the focus out of it: that must not bring it back.
          onHold: (held) => {
            if (!closed) show(held ? Number.POSITIVE_INFINITY : duration);
          },
        }),
      { id: key, duration: ms },
    );
  };
  show(duration);
}

/** Copy, and say so. `what`: "the name", "3 rows". */
export function copyAndNotify(text: string, what: string): void {
  navigator.clipboard.writeText(text).then(
    () => notify(`Copied ${what}`, { id: "copied" }),
    () => notify("The clipboard did not accept the copy", { id: "copied", failed: true }),
  );
}
