import { ChevronRightIcon } from "lucide-react";
import { useId, type ReactNode } from "react";

import type { PartSummary } from "@/features/connections/dialog/parts";
import { cn } from "@/lib/utils";

/** A part of the form most connections don't need: its name and, while it is closed, what it says. */
export function Fold(props: {
  title: string;
  summary: PartSummary;
  open: boolean;
  onOpen: (open: boolean) => void;
  children: ReactNode;
}) {
  const { summary, open } = props;
  const id = useId();
  return (
    <section className="border-t first:border-t-0">
      <h3>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={open ? id : undefined}
          onClick={() => props.onOpen(!open)}
          className="flex h-10 w-full items-center gap-2 px-3 text-left text-sm outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        >
          <ChevronRightIcon
            aria-hidden
            className={cn("size-4 shrink-0 text-muted-foreground", open && "rotate-90")}
          />
          <span className="shrink-0 font-medium">{props.title}</span>
          {!open && (
            <span
              title={summary.text}
              className={cn(
                "ml-auto min-w-0 truncate text-xs",
                summary.changed ? "font-medium text-foreground" : "text-muted-foreground",
              )}
            >
              {summary.text}
            </span>
          )}
        </button>
      </h3>
      {open && (
        <div id={id} className="flex flex-col gap-3 px-3 pt-1 pb-4">
          {props.children}
        </div>
      )}
    </section>
  );
}
