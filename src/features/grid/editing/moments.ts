import type { EditorKind } from "@/features/grid/editing/editorKind";

const pad = (n: number) => String(n).padStart(2, "0");

/** `2026-11-20`, in the user's time zone. */
const localDate = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const localTime = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;

/** `2026-11-20T09:30:00+07:00`: a moment with its offset, which Postgres reads without guessing. */
function localIsoWithOffset(d: Date): string {
  const offset = -d.getTimezoneOffset();
  const sign = offset >= 0 ? "+" : "-";
  const hours = pad(Math.floor(Math.abs(offset) / 60));
  const minutes = pad(Math.abs(offset) % 60);
  return `${localDate(d)}T${localTime(d)}${sign}${hours}:${minutes}`;
}

/** `moment` as text for a temporal column, on this Mac's clock. */
export function textOfMoment(kind: EditorKind, moment: Date): string {
  if (kind === "date") return localDate(moment);
  if (kind === "time") return localTime(moment);
  if (kind === "timestamp") return `${localDate(moment)} ${localTime(moment)}`;
  return localIsoWithOffset(moment);
}

/** The text for "now" in a temporal column. */
export const nowFor = (kind: EditorKind): string => textOfMoment(kind, new Date());

/** The text a native picker's value stands for. */
export function fromPicker(kind: EditorKind, value: string): string {
  if (kind === "date") return value;
  const withSeconds = value.length === 16 ? `${value}:00` : value;
  return kind === "timestamp"
    ? withSeconds.replace("T", " ")
    : localIsoWithOffset(new Date(withSeconds));
}
