import { useRef, type ReactNode } from "react";

import { Calendar } from "@/features/grid/editing/editors/Calendar";
import {
  dayOf,
  describeMoment,
  withDay,
  zoneOf,
  type DateKind,
  type Day,
} from "@/features/grid/editing/dateWords";

const dayOfDate = (at: Date): Day => ({
  year: at.getFullYear(),
  month: at.getMonth() + 1,
  day: at.getDate(),
});

/** What the text says, once it says something: the day, the time and the zone it is in. */
function noteOf(kind: DateKind, text: string, settled: string): string | null {
  if (text.trim() === "") return null;
  if (kind === "time") return settled === text ? null : `${settled}.`;
  const said = describeMoment(kind, settled);
  if (said !== null) return said;
  return kind === "timestamptz" && /\d/.test(settled) && zoneOf(settled) === null
    ? "No time zone is written here, so the database uses its own."
    : null;
}

/** The text box of a date or a time, with what it says and, for a date, a calendar. */
export function DateBox({
  kind,
  text,
  settled,
  now,
  quiet,
  onText,
  onDone,
  children,
}: {
  kind: DateKind;
  text: string;
  /** What would be saved for `text`. */
  settled: string;
  now: Date;
  /** Something is wrong with the text, and that is said instead. */
  quiet: boolean;
  onText: (text: string) => void;
  /** A day was picked and nothing is left to choose. */
  onDone: (text: string) => void;
  /** The box itself. */
  children: ReactNode;
}) {
  const root = useRef<HTMLDivElement>(null);
  const toText = () => root.current?.querySelector("input")?.focus();
  const note = quiet ? null : noteOf(kind, text, settled);
  return (
    <div
      ref={root}
      className="flex flex-col gap-2"
      onKeyDown={(e) => {
        if (e.key !== "ArrowDown" || !(e.target instanceof HTMLInputElement)) return;
        e.preventDefault();
        root.current?.querySelector<HTMLElement>("table [tabindex='0']")?.focus();
      }}
    >
      {children}
      {note && (
        <p role="status" className="text-xs text-muted-foreground">
          {note}
        </p>
      )}
      {kind !== "time" && (
        <Calendar
          value={dayOf(settled)}
          today={dayOfDate(now)}
          onLeave={toText}
          onPick={(day) => {
            const next = withDay(kind, settled, day);
            if (kind === "date") return onDone(next);
            // The time is still to be looked at.
            onText(next);
            toText();
          }}
        />
      )}
    </div>
  );
}
