import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";

import { Button } from "@/components/ui/button";
import { stepDay, weeksOf, type Day } from "@/features/grid/editing/dateWords";
import { cn } from "@/lib/utils";

interface WithWeekInfo {
  weekInfo?: { firstDay: number };
  getWeekInfo?: () => { firstDay: number };
}

/** The day the Mac's weeks start on (0 is Sunday); Monday where it doesn't say. */
const firstWeekday = (() => {
  const locale: Intl.Locale & WithWeekInfo = new Intl.Locale(navigator.language);
  return ((locale.getWeekInfo?.() ?? locale.weekInfo)?.firstDay ?? 1) % 7;
})();

// January 2023 starts on a Sunday.
const weekdayName = (weekday: number, style: "narrow" | "long") =>
  new Date(2023, 0, 1 + weekday).toLocaleDateString("en-US", { weekday: style });
const WEEKDAYS = Array.from({ length: 7 }, (_, i) => (firstWeekday + i) % 7);

const sameDay = (a: Day | null, b: Day | null) =>
  a !== null && b !== null && a.year === b.year && a.month === b.month && a.day === b.day;

const longDate = ({ year, month, day }: Day) => {
  const at = new Date(2000, month - 1, day);
  at.setFullYear(year, month - 1, day);
  return at.toLocaleDateString("en-US", { dateStyle: "full" });
};

/** One month. The arrows go by days and weeks, Page Up and Down by months, Return picks. */
export function Calendar({
  value,
  today,
  onPick,
  onLeave,
}: {
  value: Day | null;
  today: Day;
  onPick: (day: Day) => void;
  /** Up from the first week: back to the text. */
  onLeave: () => void;
}) {
  const [at, setAt] = useState<Day>(value ?? today);
  // The text was changed to another day: the calendar goes there.
  const [seen, setSeen] = useState(value);
  if (value && !sameDay(value, seen)) {
    setSeen(value);
    setAt(value);
  }

  const table = useRef<HTMLTableElement>(null);
  /** The arrows moved the day, so the focus goes with it. */
  const follow = useRef(false);
  useEffect(() => {
    if (!follow.current) return;
    follow.current = false;
    table.current?.querySelector<HTMLElement>("[tabindex='0']")?.focus();
  }, [at]);

  const go = (by: { days?: number; months?: number }) => setAt(stepDay(at, by));
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === "ArrowUp" && at.day <= 7) {
      e.preventDefault();
      onLeave();
      return;
    }
    const by = {
      ArrowLeft: { days: -1 },
      ArrowRight: { days: 1 },
      ArrowUp: { days: -7 },
      ArrowDown: { days: 7 },
      PageUp: { months: e.shiftKey ? -12 : -1 },
      PageDown: { months: e.shiftKey ? 12 : 1 },
    }[e.key];
    if (!by) return;
    e.preventDefault();
    follow.current = true;
    go(by);
  };

  const title = new Date(2000, at.month - 1, 1).toLocaleDateString("en-US", { month: "long" });
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center justify-between">
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label="Month before"
          onClick={() => go({ months: -1 })}
        >
          <ChevronLeftIcon />
        </Button>
        <span aria-live="polite" className="text-xs font-medium">
          {title} {at.year}
        </span>
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label="Next month"
          onClick={() => go({ months: 1 })}
        >
          <ChevronRightIcon />
        </Button>
      </div>
      <table ref={table} role="grid" aria-label={`${title} ${at.year}`} onKeyDown={onKeyDown}>
        <thead>
          <tr>
            {WEEKDAYS.map((weekday) => (
              <th
                key={weekday}
                abbr={weekdayName(weekday, "long")}
                className="h-5 text-[11px] font-normal text-muted-foreground"
              >
                {weekdayName(weekday, "narrow")}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {weeksOf(at.year, at.month, firstWeekday).map((week, i) => (
            <tr key={i} className="h-6.5">
              {week.map((number, j) => {
                if (number === null) return <td key={`none-${j}`} />;
                const day = { ...at, day: number };
                const chosen = sameDay(day, value);
                return (
                  <td key={number} aria-selected={chosen} className="p-0 text-center">
                    <button
                      type="button"
                      tabIndex={number === at.day ? 0 : -1}
                      aria-label={longDate(day)}
                      aria-current={sameDay(day, today) ? "date" : undefined}
                      onClick={() => onPick(day)}
                      className={cn(
                        "h-6 w-full max-w-9 rounded-md text-xs tabular-nums outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring",
                        sameDay(day, today) && "font-semibold text-primary",
                        chosen && "bg-primary text-primary-foreground hover:bg-primary",
                      )}
                    >
                      {number}
                    </button>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
