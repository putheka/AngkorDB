import { ArrowLeftIcon, ArrowUpRightIcon } from "lucide-react";
import { Fragment } from "react";

import { Button } from "@/components/ui/button";

/** More steps than this, and the ones between the first and the last two are left out. */
const SHOWN = 3;

/** `orders 88 / users 42`: where the panel is, how it got there, and the ways out. */
export function WalkPath({
  names,
  onGo,
  onOpenTab,
}: {
  /** The row of the grid first, where the panel is now last. */
  names: string[];
  /** Back to a step of `names`. */
  onGo: (step: number) => void;
  onOpenTab: () => void;
}) {
  const last = names.length - 1;
  const hidden = (i: number) => names.length > SHOWN && i > 0 && i < last - 1;
  return (
    <>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Back"
        title="Back (Esc)"
        className="-ml-2 shrink-0"
        onClick={() => onGo(last - 1)}
      >
        <ArrowLeftIcon />
      </Button>
      <nav aria-label="Path" className="flex min-w-0 flex-1 items-center gap-1.5 text-xs">
        {names.map((name, i) => {
          if (hidden(i)) {
            return i === 1 ? (
              <Fragment key={i}>
                <span className="text-muted-foreground">/</span>
                <span
                  className="text-muted-foreground"
                  title={names.slice(1, last - 1).join(" / ")}
                >
                  …
                </span>
              </Fragment>
            ) : null;
          }
          return (
            <Fragment key={i}>
              {i > 0 && <span className="text-muted-foreground">/</span>}
              {i === last ? (
                <span aria-current="page" title={name} className="min-w-10 truncate font-semibold">
                  {name}
                </span>
              ) : (
                <button
                  type="button"
                  title={name}
                  onClick={() => onGo(i)}
                  className="min-w-6 truncate rounded text-muted-foreground hover:text-foreground"
                >
                  {name}
                </button>
              )}
            </Fragment>
          );
        })}
      </nav>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Open in a tab"
        title="Open in a tab"
        className="shrink-0"
        onClick={onOpenTab}
      >
        <ArrowUpRightIcon />
      </Button>
    </>
  );
}
