import { ArrowDownToLineIcon, ArrowUpToLineIcon } from "lucide-react";
import { useState } from "react";
import { useStore } from "zustand";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { RowsOnScreen } from "@/features/grid/useWholeTable";
import { shortcutLabel } from "@/features/shortcuts/labels";
import { formatCompact } from "@/lib/format";

const number = new Intl.NumberFormat("en-US");

/** Where one is in the table, and a way to somewhere else in it. */
export function RowPosition({
  onScreen,
  total,
  open,
  onOpenChange,
  onGoTo,
  onEnd,
}: {
  onScreen: RowsOnScreen;
  total: { count: number; exact: boolean } | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** To a row by its number, from 1. */
  onGoTo: (row: number) => void;
  onEnd: () => void;
}) {
  const from = useStore(onScreen, (s) => s.from);
  const to = useStore(onScreen, (s) => s.to);
  const [text, setText] = useState("");
  const wanted = Number(text.replace(/[\s,._]/g, ""));
  const valid = text.trim() !== "" && Number.isSafeInteger(wanted) && wanted > 0;

  if (total?.exact && total.count === 0) return <span className="px-2">No rows</span>;
  const last = total?.exact ? Math.min(to, total.count) : to;
  const place = to === 0 ? "" : `${number.format(Math.min(from + 1, last))}–${number.format(last)}`;
  const of = total
    ? ` of ${total.exact ? number.format(total.count) : `~${formatCompact(total.count)}`}`
    : "";
  const leave = (go: () => void) => {
    onOpenChange(false);
    setText("");
    go();
  };
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="xs"
          className="tabular-nums"
          title={`Go to a row (${shortcutLabel("table.goToRow")})`}
        >
          {place === "" ? "Rows" : `${place}${of}`}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="start"
        className="w-60 p-3"
        // The grid takes the focus when a row was gone to.
        onCloseAutoFocus={(e) => e.preventDefault()}
      >
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (valid) leave(() => onGoTo(wanted));
          }}
        >
          <Input
            autoFocus
            inputMode="numeric"
            aria-label="Row number"
            placeholder="Row number"
            className="h-7 text-xs tabular-nums"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <Button type="submit" size="sm" className="h-7" disabled={!valid}>
            Go
          </Button>
        </form>
        <div className="mt-2 grid grid-cols-2 gap-2">
          <Button variant="outline" size="xs" onClick={() => leave(() => onGoTo(1))}>
            <ArrowUpToLineIcon />
            First row
          </Button>
          <Button variant="outline" size="xs" onClick={() => leave(onEnd)}>
            <ArrowDownToLineIcon />
            Last row
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
