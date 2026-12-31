import { useEffect, useRef, useState } from "react";

import {
  chooseDropped,
  dropPlace,
  dropPrompt,
  isImportable,
  refusal,
  type DropPlace,
} from "@/features/import/fileDrop";
import { cn } from "@/lib/utils";
import { useAppearance } from "@/stores/appearance";
import { useBrowserStore } from "@/stores/browser";
import { useImportDialog } from "@/stores/importDialog";
import { useSessionStore } from "@/stores/session";
import { useTabsStore } from "@/stores/tabs";

const NOTICE_MS = 5000;

/** What the webview says while files are dragged over the window. */
type Drag =
  | { type: "enter" | "drop"; paths: string[]; position: { x: number; y: number } }
  | { type: "over"; position: { x: number; y: number } }
  | { type: "leave" };

interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * Where a file goes that is let go at this point, and the part of the window that stands for it.
 * On macOS the position is in points, whatever it is called; only our own zoom is between them
 * and the page.
 */
function placeAt(position: { x: number; y: number }): { place: DropPlace; box: Box | null } {
  const { zoom } = useAppearance.getState();
  const element = document.elementFromPoint(position.x / zoom, position.y / zoom);
  const row = element?.closest<HTMLElement>("[data-drop-table]") ?? null;
  const sidebar = element?.closest("[data-area=sidebar]") ?? null;
  const { dropSchema: schema, dropTable: table } = row?.dataset ?? {};
  const { tabs, activeId } = useTabsStore.getState();
  const place = dropPlace(
    { row: schema && table ? { schema, table } : null, overSidebar: sidebar !== null },
    tabs.find((t) => t.id === activeId) ?? null,
    useBrowserStore.getState().schema,
  );
  const area = row ?? sidebar ?? document.querySelector("main[data-area=content]");
  return { place, box: area?.getBoundingClientRect() ?? null };
}

/**
 * Dropping a data file on the window opens the import with the file chosen: into the table under
 * the pointer, or as a new table. While files are over the window, that place says what will
 * happen.
 */
export function FileDropZone() {
  const [hover, setHover] = useState<{ text: string; ok: boolean; box: Box | null } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let cancelled = false;
    /** The files over the window: only `enter` and `drop` tell them. */
    let paths: string[] = [];

    const say = (text: string) => {
      setNotice(text);
      if (timer.current !== null) clearTimeout(timer.current);
      timer.current = setTimeout(() => setNotice(null), NOTICE_MS);
    };
    const busy = () => useImportDialog.getState().seed !== null;
    const connected = () => useSessionStore.getState().activeConnectionId !== null;

    const onDrag = (drag: Drag) => {
      if (drag.type === "leave") return setHover(null);
      if (drag.type !== "over") paths = drag.paths;
      const { path, left } = chooseDropped(paths);
      const { place, box } = placeAt(drag.position);

      if (drag.type !== "drop") {
        if (busy() || !connected()) return;
        const next = path
          ? { text: dropPrompt(place, path), ok: true, box }
          : { text: refusal(paths), ok: false, box: null };
        // It is told many times a second, mostly about the same place.
        return setHover((h) => (h && h.text === next.text && h.box?.top === box?.top ? h : next));
      }

      setHover(null);
      if (busy()) return;
      if (!connected()) {
        if (paths.some(isImportable)) say("Open a connection first, then drop the file again.");
      } else if (!path) {
        say(refusal(paths));
      } else {
        if (left > 0) say(`Importing the first file. ${left} other file(s) were left out.`);
        useImportDialog.getState().open({ ...place, path });
      }
    };

    import("@tauri-apps/api/webview")
      .then(({ getCurrentWebview }) =>
        getCurrentWebview().onDragDropEvent((event) => onDrag(event.payload)),
      )
      .then((stop) => (cancelled ? stop() : (unlisten = stop)))
      .catch(() => undefined); // no native window behind the page (browser dev mode)

    // A page in the browser is never told the path of a file: the tests there say it themselves.
    const pretend = (e: Event) => onDrag((e as CustomEvent<Drag>).detail);
    if (import.meta.env.DEV) window.addEventListener("dev-file-drag", pretend);

    return () => {
      cancelled = true;
      unlisten?.();
      window.removeEventListener("dev-file-drag", pretend);
      if (timer.current !== null) clearTimeout(timer.current);
    };
  }, []);

  const { box } = hover ?? {};
  return (
    <>
      {hover && (
        <div
          aria-hidden
          className={cn(
            "pointer-events-none fixed z-50 flex items-center rounded-lg border-2 border-dashed",
            hover.ok ? "border-primary bg-primary/10" : "border-destructive bg-destructive/10",
            !box && "inset-2",
          )}
          style={box ? { left: box.left, top: box.top, width: box.width, height: box.height } : {}}
        >
          <span
            className={cn(
              "rounded-md border bg-popover px-3 py-1.5 text-sm font-medium whitespace-nowrap shadow-md",
              hover.ok ? "text-popover-foreground" : "text-destructive",
              // Beside a row, which it would cover; in the middle of anything larger.
              box && box.height < 60 ? "absolute left-full ml-2" : "mx-auto",
            )}
          >
            {hover.text}
          </span>
        </div>
      )}
      {notice && (
        <div
          role="status"
          className="fixed bottom-6 left-1/2 z-[60] -translate-x-1/2 rounded-md border bg-popover px-3 py-2 text-xs text-popover-foreground shadow-md"
        >
          {notice}
        </div>
      )}
    </>
  );
}
