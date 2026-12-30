/** The frame around the field being edited. It puts the cursor in the field's control. */
import { useEffect, useRef, type ComponentProps } from "react";

const CONTROLS = "input, textarea, [role=combobox], [contenteditable=true]";

export function EditorBox({
  quiet = false,
  ...props
}: ComponentProps<"div"> & {
  /** It is there because the row changed: the focus stays in the table. */
  quiet?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const box = ref.current;
    if (!box || quiet) return;
    const focus = () => {
      if (box.contains(document.activeElement)) return;
      // A dialog opened from the field has the focus now.
      const dialog = document.activeElement?.closest("[role=dialog]");
      if (dialog && !dialog.contains(box)) return;
      (box.querySelector<HTMLElement>(CONTROLS) ?? box.querySelector("button"))?.focus();
    };
    focus();
    // The control can arrive, or be swapped, a moment later: an enum's list is asked for first.
    const watcher = new MutationObserver(focus);
    watcher.observe(box, { childList: true, subtree: true });
    const done = setTimeout(() => watcher.disconnect(), 1500);
    return () => {
      watcher.disconnect();
      clearTimeout(done);
    };
  }, [quiet]);

  return (
    <div
      ref={ref}
      data-editor
      className="my-1 shrink-0 rounded-lg border bg-muted/30 p-2"
      {...props}
    />
  );
}
