/**
 * What is typed in a date box (ANG-193): words like `tomorrow` and `+3d`, days picked in the
 * calendar, and which time zone a moment is in. Pure (unit-tested in Node).
 */
import { words } from "../../../lib/words.ts";
import type { EditorKind } from "./editorKind.ts";
import { textOfMoment } from "./moments.ts";

export type DateKind = "date" | "time" | "timestamp" | "timestamptz";

export const isDateKind = (kind: EditorKind): kind is DateKind =>
  kind === "date" || kind === "time" || kind === "timestamp" || kind === "timestamptz";

/** A day of the calendar; January is 1. */
export interface Day {
  year: number;
  month: number;
  day: number;
}

const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const STEP = /^([+-])\s*(\d{1,5})\s*([a-z]*)$/i;
const CLOCK = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/;

type Unit = "minute" | "hour" | "day" | "week" | "month" | "year";

function unitOf(word: string, kind: DateKind): Unit | null {
  const w = word.toLowerCase();
  if (w === "" && kind === "date") return "day";
  if (/^(d|days?)$/.test(w)) return "day";
  if (/^(w|weeks?)$/.test(w)) return "week";
  if (/^(mo|mon|months?)$/.test(w)) return "month";
  if (/^(y|years?)$/.test(w)) return "year";
  if (/^(h|hours?)$/.test(w)) return "hour";
  if (/^(min|mins|minutes?)$/.test(w)) return "minute";
  // Minutes where there is a clock, months where there is none.
  if (w === "m") return kind === "date" ? "month" : "minute";
  return null;
}

const daysIn = (year: number, month: number) => new Date(year, month + 1, 0).getDate();

/** `now` moved by `n` units; January 31 and a month is the last day of February. */
function moved(now: Date, n: number, unit: Unit): Date {
  const to = new Date(now);
  if (unit === "minute") to.setTime(now.getTime() + n * 60_000);
  else if (unit === "hour") to.setTime(now.getTime() + n * 3_600_000);
  else if (unit === "day") to.setDate(now.getDate() + n);
  else if (unit === "week") to.setDate(now.getDate() + 7 * n);
  else {
    const months = now.getFullYear() * 12 + now.getMonth() + n * (unit === "year" ? 12 : 1);
    const year = Math.floor(months / 12);
    const month = months - year * 12;
    to.setFullYear(year, month, Math.min(now.getDate(), daysIn(year, month)));
  }
  return to;
}

/**
 * `now`, `today`, `tomorrow 14:30`, `friday` (the next one), `+3d`, `-2h`: the value they stand
 * for, on this Mac's clock. `null` for anything else, which is taken as it is.
 */
export function readWords(kind: DateKind, text: string, now: Date): string | null {
  const words = text.trim().toLowerCase();
  if (words === "now") return textOfMoment(kind, now);

  const step = STEP.exec(words);
  if (step) {
    const unit = unitOf(step[3] ?? "", kind);
    const hasClock = unit === "hour" || unit === "minute";
    if (unit === null || (kind === "time" && !hasClock) || (kind === "date" && hasClock)) {
      return null;
    }
    const to = moved(now, Number(step[2]) * (step[1] === "-" ? -1 : 1), unit);
    return to.getFullYear() < 1 || to.getFullYear() > 9999 ? null : textOfMoment(kind, to);
  }

  if (kind === "time") return null;
  const [word = "", clock, ...rest] = words.split(/\s+(?:at\s+)?/);
  if (rest.length > 0 || (clock !== undefined && kind === "date")) return null;
  const weekday = WEEKDAYS.findIndex((name) => name === word || name.slice(0, 3) === word);
  const days =
    word === "today"
      ? 0
      : word === "tomorrow"
        ? 1
        : word === "yesterday"
          ? -1
          : weekday === -1
            ? null
            : (weekday - now.getDay() + 7) % 7 || 7;
  if (days === null) return null;
  const at = clock === undefined ? ["", "0", "0", "0"] : CLOCK.exec(clock);
  if (!at) return null;
  const [hour, minute, second] = [Number(at[1]), Number(at[2]), Number(at[3] ?? 0)];
  if (hour > 23 || minute > 59 || second > 59) return null;
  const day = moved(now, days, "day");
  day.setHours(hour, minute, second, 0);
  return textOfMoment(kind, day);
}

const DAY = /^(\d{4})-(\d{1,2})-(\d{1,2})(?=$|[T\s])/i;
const MOMENT =
  /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ]+(\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?)?(.*)$/i;

const pad = (n: number, width = 2) => String(n).padStart(width, "0");
const isoDay = ({ year, month, day }: Day) => `${pad(year, 4)}-${pad(month)}-${pad(day)}`;

/** The day in a value, for the calendar; `null` when it has none it can show. */
export function dayOf(text: string): Day | null {
  const found = DAY.exec(text.trim());
  if (!found || /bc/i.test(text)) return null;
  const [year, month, day] = [Number(found[1]), Number(found[2]), Number(found[3])];
  const real = year > 0 && month >= 1 && month <= 12 && day >= 1 && day <= daysIn(year, month - 1);
  return real ? { year, month, day } : null;
}

/** Minutes east of UTC of `Z`, `UTC`, `+07` or `-03:30`; `null` for a zone with a name. */
function offsetOf(zone: string): number | null {
  if (/^(z|utc|gmt)$/i.test(zone)) return 0;
  const found = /^([+-])(\d{1,2})(?::?(\d{2}))?(?::\d{2})?$/.exec(zone);
  if (!found) return null;
  return (found[1] === "-" ? -1 : 1) * (Number(found[2]) * 60 + Number(found[3] ?? 0));
}

/** `UTC`, `UTC+07:00`. */
export const zoneName = (minutes: number): string =>
  minutes === 0
    ? "UTC"
    : `UTC${minutes < 0 ? "-" : "+"}${pad(Math.floor(Math.abs(minutes) / 60))}:${pad(Math.abs(minutes) % 60)}`;

const zoneText = (minutes: number) =>
  minutes === 0 ? "+00" : zoneName(minutes).slice(3).replace(/:00$/, "");

/** The time zone written in a moment (`+07`, `Z`, `Asia/Tokyo`), or `null`. */
export function zoneOf(text: string): string | null {
  const found = MOMENT.exec(text.trim());
  const rest = found?.[4] === undefined ? "" : (found[7]?.trim() ?? "");
  return rest === "" || /^(am|pm|bc|ad)$/i.test(rest) ? null : rest;
}

/** This Mac's minutes east of UTC when its clock shows this. */
export const macOffset = (at: Date): number => -at.getTimezoneOffset();

const wallDate = (day: Day, hour = 0, minute = 0, second = 0) => {
  const at = new Date(2000, day.month - 1, day.day, hour, minute, second);
  at.setFullYear(day.year, day.month - 1, day.day);
  return at;
};

/**
 * What is saved for `text`: words become the value they stand for, and a moment without a time
 * zone gets one, so that nobody has to know what the server would make of it: the zone of
 * `before` (the value being edited), else this Mac's.
 */
export function settle(kind: DateKind, text: string, before: string, now: Date): string {
  const words = readWords(kind, text, now);
  if (words !== null) return words;
  if (kind !== "timestamptz") return text;
  const found = MOMENT.exec(text.trim());
  const day = dayOf(text);
  if (!found || !day || (found[7] ?? "").trim() !== "") return text;
  const zone = zoneOf(before);
  const at = wallDate(day, Number(found[4] ?? 0), Number(found[5] ?? 0), Number(found[6] ?? 0));
  const clock = found[4] === undefined ? " 00:00:00" : "";
  const named = zone !== null && offsetOf(zone) === null;
  return `${text.trim()}${clock}${named ? " " : ""}${zone ?? zoneText(macOffset(at))}`;
}

/** The value with another day, picked in the calendar: its time and its zone stay. */
export function withDay(kind: DateKind, text: string, day: Day): string {
  if (kind === "date") return isoDay(day);
  if (dayOf(text)) return text.trim().replace(DAY, isoDay(day));
  const midnight = `${isoDay(day)} 00:00:00`;
  return kind === "timestamptz" ? `${midnight}${zoneText(macOffset(wallDate(day)))}` : midnight;
}

const FULL: Intl.DateTimeFormatOptions = {
  weekday: "short",
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
};

/**
 * `Fri, Jan 1, 2027, 10:00 in UTC. On this Mac that is 17:00.`: what a value says, to see that
 * a word was understood and which zone is being edited. `null` when it can't be told here.
 */
export function describeMoment(
  kind: DateKind,
  value: string,
  offsetHere: (at: Date) => number = macOffset,
): string | null {
  const day = dayOf(value);
  const found = MOMENT.exec(value.trim());
  if (!day || !found) return null;
  const [hour, minute, second] = [found[4], found[5], found[6]].map((part) => Number(part ?? 0));
  if (hour === undefined || minute === undefined || second === undefined) return null;
  const wall = Date.UTC(2000, day.month - 1, day.day, hour, minute, second);
  const utc = new Date(wall);
  utc.setUTCFullYear(day.year, day.month - 1, day.day);
  const date = (at: Date) => at.toLocaleDateString("en-US", FULL);
  const clock = (at: Date) =>
    `${pad(at.getUTCHours())}:${pad(at.getUTCMinutes())}${at.getUTCSeconds() ? `:${pad(at.getUTCSeconds())}` : ""}`;
  if (kind === "date") return `${date(utc)}.`;
  if (kind === "timestamp") return `${date(utc)}, ${clock(utc)}. No time zone.`;

  const zone = zoneOf(value);
  if (zone === null) return null;
  const offset = offsetOf(zone);
  if (offset === null) return `${date(utc)}, ${clock(utc)} in ${zone}.`;
  const moment = new Date(utc.getTime() - offset * 60_000);
  const here = offsetHere(moment);
  const said = `${date(utc)}, ${clock(utc)} in ${zoneName(offset)}`;
  if (here === offset) return words(`${said}, this Mac's time zone.`);
  const local = new Date(moment.getTime() + here * 60_000);
  const sameDay = date(local) === date(utc);
  return `${said}. ${words("On this Mac")} that is ${sameDay ? "" : `${date(local)}, `}${clock(local)}.`;
}

/** The weeks of a month, Monday or another day first; `null` where another month's day is. */
export function weeksOf(year: number, month: number, first: number): (number | null)[][] {
  const start = (new Date(year, month - 1, 1).getDay() - first + 7) % 7;
  const cells: (number | null)[] = [
    ...Array.from({ length: start }, () => null),
    ...Array.from({ length: daysIn(year, month - 1) }, (_, i) => i + 1),
  ];
  while (cells.length < 42) cells.push(null);
  return Array.from({ length: 6 }, (_, week) => cells.slice(week * 7, week * 7 + 7));
}

/** `day` moved by days or whole months, for the arrows. */
export function stepDay(from: Day, by: { days?: number; months?: number }): Day {
  let to = wallDate(from);
  if (by.months) to = moved(to, by.months, "month");
  if (by.days) to = moved(to, by.days, "day");
  const year = to.getFullYear();
  return year < 1 || year > 9999 ? from : { year, month: to.getMonth() + 1, day: to.getDate() };
}
