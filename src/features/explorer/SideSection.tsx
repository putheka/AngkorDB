import { ChevronRightIcon } from "lucide-react";
import type { PointerEventHandler, ReactNode, Ref } from "react";

import { useExplorer } from "@/features/explorer/explorerStore";
import { pillClass } from "@/features/explorer/rowStyle";
import { cn } from "@/lib/utils";

/** A list kept at the foot of the explorer (pinned tables, saved queries). Its heading closes it. */
export function SideSection({
  id,
  title,
  count,
  list,
  onPointerDown,
  children,
}: {
  /** Remembers whether it is closed. */
  id: string;
  title: string;
  count: number;
  /** The rows, when they can be dragged. */
  list?: Ref<HTMLDivElement>;
  onPointerDown?: PointerEventHandler<HTMLElement>;
  children: ReactNode;
}) {
  const key = `section:${id}`;
  const open = !useExplorer((s) => s.closed.has(key));
  return (
    <section aria-label={title} className="flex max-h-[34%] min-h-9 shrink-0 flex-col border-t">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => useExplorer.getState().toggle(key)}
        className="flex h-9 shrink-0 items-center gap-1.5 pr-3 pl-3 text-xs font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:text-foreground"
      >
        <ChevronRightIcon className={cn("size-3.5", open && "rotate-90")} />
        {title}
        {count > 0 && <span className={pillClass}>{count}</span>}
      </button>
      {open && (
        <div
          ref={list}
          onPointerDown={onPointerDown}
          className="scroll-edge min-h-0 overflow-x-hidden overflow-y-auto pb-1.5"
        >
          {children}
        </div>
      )}
    </section>
  );
}
