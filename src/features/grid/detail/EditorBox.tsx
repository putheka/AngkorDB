/** The frame around the field being edited. It puts the cursor in the field's control. */
import { useEffect, useRef, type ComponentProps } from "react";

const CONTROLS = "input, textarea, [role=combobox], [contenteditable=true]";

export function EditorBox(props: ComponentProps<"div">) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const box = ref.current;
    if (!box) return;
    const focus = () => {
      if (box.contains(document.activeElement)) return;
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
  }, []);

  return (
    <div
      ref={ref}
      data-editor
      className="my-1 shrink-0 rounded-lg border bg-muted/30 p-2"
      {...props}
    />
  );
}
