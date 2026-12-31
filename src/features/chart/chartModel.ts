/**
 * From the rows of a result to what a chart shows (ANG-200): which columns can go where, a
 * sensible first choice, and the numbers behind the marks. What is left out or added up is said
 * in `notes`, never hidden. Pure; only type imports from aliases (unit-tested in Node).
 */
import type { ResultColumn } from "@/bindings";

export type Row = readonly (string | null)[];
export type ChartType = "line" | "bar" | "dots";
export type ColumnKind = "number" | "time" | "name" | "none";

/** Columns by their place in the result: two of them can have the same name. */
export interface ChartSpec {
  type: ChartType;
  x: number;
  y: number;
  color: number | null;
}

/** What is remembered of the chart of a result. */
export interface ChartState {
  shown: boolean;
  /** `null`: the one that suits the columns. */
  spec: ChartSpec | null;
}

/** Results with the same columns share their chart, so that it stays when a query runs again. */
export const chartKey = (columns: readonly ResultColumn[]): string =>
  JSON.stringify(columns.map((c) => [c.name, c.typeOid]));

/** More than this is not drawn, and the chart says so. */
export const MAX_POINTS = 10_000;
export const MAX_BARS = 50;
/** There are eight colors that can be told apart side by side, and three when scattered. */
const MAX_SERIES = 8;
const MAX_DOT_SERIES = 3;

const NUMBERS = new Set([20, 21, 23, 700, 701, 1700]);
const TIMES = new Set([1082, 1114, 1184]);
/** bytea, json, jsonb, xml, point, line, lseg, box, path, polygon, circle, tsvector. */
const UNFIT = new Set([17, 114, 3802, 142, 600, 628, 601, 603, 602, 604, 718, 3614]);

export function kindOf(column: ResultColumn): ColumnKind {
  if (NUMBERS.has(column.typeOid)) return "number";
  if (TIMES.has(column.typeOid)) return "time";
  return UNFIT.has(column.typeOid) || column.typeName.endsWith("[]") ? "none" : "name";
}

/** A number that names a row, and says nothing when it is added up. */
const isKey = (column: ResultColumn) =>
  /(^|_)id$/i.test(column.name) || /[a-z]Id$/.test(column.name);
/** A number that is a place in time: `extract(year from …) AS year`. */
const isPeriod = (column: ResultColumn) =>
  /^(year|quarter|month|week|day|hour|dow|isodow|doy)$/i.test(column.name);

const X_KINDS: Record<ChartType, readonly ColumnKind[]> = {
  line: ["time", "number"],
  bar: ["name", "time", "number"],
  dots: ["number", "time"],
};

const placesOf = (columns: readonly ResultColumn[], kinds: readonly ColumnKind[]) =>
  columns.flatMap((column, i) => (kinds.includes(kindOf(column)) ? [i] : []));

/** The columns that can go on each axis and give the colors. */
export function choices(columns: readonly ResultColumn[], type: ChartType) {
  return {
    x: placesOf(columns, X_KINDS[type]),
    y: placesOf(columns, ["number"]),
    color: placesOf(columns, ["name", "time", "number"]),
  };
}

const distinct = (rows: readonly Row[], column: number) =>
  new Set(rows.map((row) => row[column] ?? null)).size;

/** A chart that suits the columns, or why there is none. */
export function suggest(
  columns: readonly ResultColumn[],
  rows: readonly Row[],
): ChartSpec | { reason: string } {
  const numbers = placesOf(columns, ["number"]);
  const column = (i: number) => columns[i] as ResultColumn;
  const measures = numbers.filter((i) => !isKey(column(i)) && !isPeriod(column(i)));
  const y = measures[0] ?? numbers.find((i) => !isPeriod(column(i))) ?? numbers[0];
  if (y === undefined) return { reason: "A chart needs a column with numbers." };

  const times = placesOf(columns, ["time"]);
  const names = placesOf(columns, ["name"]).filter((i) => distinct(rows, i) > 1);
  const periods = numbers.filter((i) => i !== y && isPeriod(column(i)));
  /** What tells rows with the same place on the axis apart, if there is such a column. */
  const colorFor = (x: number, most: number) => {
    if (distinct(rows, x) === rows.length) return null;
    return names.find((i) => i !== x && distinct(rows, i) <= most) ?? null;
  };

  const time = times[0];
  // One point is no line, and neither is a list of names with a date to each.
  if (time !== undefined && distinct(rows, time) > 1) {
    const everyRowNamed = names.some((i) => distinct(rows, i) === rows.length);
    if (!everyRowNamed) return { type: "line", x: time, y, color: colorFor(time, MAX_SERIES) };
  }
  const group = periods[0] ?? names[0];
  const second = measures.find((i) => i !== y);
  if (group !== undefined) {
    const color = colorFor(group, MAX_SERIES);
    const groups = distinct(rows, group);
    // Single rows with two numbers, not totals of groups, or too many names for bars: how the
    // numbers go together says more.
    const single = groups > MAX_BARS || (groups < rows.length && color === null);
    if (second === undefined || !single) return { type: "bar", x: group, y, color };
  }
  if (second !== undefined) {
    const color = names.find((i) => distinct(rows, i) <= MAX_DOT_SERIES) ?? null;
    return { type: "dots", x: y, y: second, color };
  }
  const x = time ?? numbers.find((i) => i !== y) ?? placesOf(columns, ["name"])[0];
  if (x === undefined) return { reason: "A chart needs a second column, to place the numbers by." };
  return { type: "bar", x, y, color: null };
}

/** The same columns as another type of chart, as far as they can go there. */
export function withType(
  spec: ChartSpec,
  type: ChartType,
  columns: readonly ResultColumn[],
): ChartSpec | null {
  const { x } = choices(columns, type);
  const others = x.filter((i) => i !== spec.y);
  const measure = others.find((i) => !isKey(columns[i] as ResultColumn));
  const place = x.includes(spec.x) ? spec.x : (measure ?? others[0] ?? x[0]);
  return place === undefined ? null : { ...spec, type, x: place };
}

export interface Point {
  /** Milliseconds, a number, or for bars the place of the group. */
  x: number;
  y: number | null;
}

export interface Series {
  /** Empty when there is only one. */
  name: string;
  /** 0 to 7, or `null` for "Other". */
  color: number | null;
  points: Point[];
}

export interface ChartData {
  type: ChartType;
  xKind: "time" | "number" | "name";
  xName: string;
  yName: string;
  /** What the colors stand for. */
  colorName: string | null;
  /** The names below the bars. */
  groups: string[];
  series: Series[];
  notes: string[];
}

/**
 * The clock time as the server wrote it, as if it were UTC: the axis shows what the table shows.
 * `null` for `infinity`, years BC and anything else that has no place on an axis.
 */
export function timeOf(text: string): number | null {
  const m = /^(\d{4,6})-(\d\d)-(\d\d)(?:[ T](\d\d):(\d\d):(\d\d)(\.\d+)?(?:[+-][\d:]+)?)?$/.exec(
    text,
  );
  if (!m) return null;
  const n = (i: number) => Number(m[i] ?? 0);
  const at = new Date(0);
  at.setUTCFullYear(n(1), n(2) - 1, n(3));
  at.setUTCHours(n(4), n(5), n(6), Math.floor(n(7) * 1000));
  return at.getTime();
}

const numberOf = (text: string | null | undefined): number | null => {
  if (text === null || text === undefined || text === "") return null;
  const n = Number(text);
  return Number.isFinite(n) ? n : null;
};

const count = new Intl.NumberFormat("en-US");
const rowsText = (n: number) => `${count.format(n)} ${n === 1 ? "row" : "rows"}`;
const NULL_NAME = "NULL";

/** Which series each value of the color column goes to. At most `most`, the largest ones. */
function seriesNames(weights: Map<string, number>, most: number) {
  const all = [...weights.keys()];
  if (all.length <= most) return { kept: all, rest: 0 };
  const largest = new Set(
    [...weights]
      .sort((a, b) => b[1] - a[1])
      .slice(0, most - 1)
      .map(([name]) => name),
  );
  // In the order they come in the result, so that a color stays with its name.
  return { kept: all.filter((name) => largest.has(name)), rest: all.length - largest.size };
}

export function buildChart(
  spec: ChartSpec,
  columns: readonly ResultColumn[],
  allRows: readonly Row[],
  /** The query had more rows than were read. */
  truncated = false,
): ChartData {
  const rows = allRows.slice(0, MAX_POINTS);
  const notes: string[] = [];
  if (truncated || allRows.length > rows.length) {
    notes.push(`Only the first ${rowsText(rows.length)} are drawn. There are more.`);
  }
  const xColumn = columns[spec.x] as ResultColumn;
  const colorColumn = spec.color === null ? undefined : columns[spec.color];
  const kind = kindOf(xColumn);
  const data: ChartData = {
    type: spec.type,
    xKind: spec.type === "bar" || kind === "none" ? "name" : kind,
    xName: xColumn.name,
    yName: (columns[spec.y] as ResultColumn).name,
    colorName: colorColumn?.name ?? null,
    groups: [],
    series: [],
    notes,
  };
  const colorOf = (row: Row) =>
    spec.color === null ? "" : (row[spec.color] ?? NULL_NAME) || "(empty)";

  const weights = new Map<string, number>();
  for (const row of rows) {
    const y = numberOf(row[spec.y]);
    const weight = spec.type === "bar" ? Math.abs(y ?? 0) : 1;
    weights.set(colorOf(row), (weights.get(colorOf(row)) ?? 0) + weight);
  }
  const { kept, rest } = seriesNames(weights, spec.type === "dots" ? MAX_DOT_SERIES : MAX_SERIES);
  const series = new Map<string, Series>(
    kept.map((name, i) => [name, { name, color: i, points: [] }]),
  );
  const other: Series = { name: `Other (${count.format(rest)})`, color: null, points: [] };

  if (spec.type === "bar") {
    bars(spec, rows, colorOf, series, other, data, kind === "time");
  } else {
    let without = 0;
    for (const row of rows) {
      const raw = row[spec.x] ?? null;
      const x = kind === "time" ? (raw === null ? null : timeOf(raw)) : numberOf(raw);
      const y = numberOf(row[spec.y]);
      // A line has a gap where there is no number; a dot has no place at all.
      if (x === null || (y === null && spec.type === "dots")) {
        without += 1;
        continue;
      }
      (series.get(colorOf(row)) ?? other).points.push({ x, y });
    }
    if (without > 0) notes.push(`${rowsText(without)} without a value left out.`);
    if (spec.type === "line") {
      for (const s of [...series.values(), other]) s.points.sort((a, b) => a.x - b.x);
      const doubled = [...series.values()].some((s) =>
        s.points.some((p, i) => p.x === s.points[i + 1]?.x),
      );
      if (doubled) {
        notes.push(`Some rows have the same ${data.xName}: the line goes through each of them.`);
      }
    }
  }
  data.series = [...series.values()];
  // Lines of many series joined into one would be a scribble: they are left out, and counted.
  if (rest > 0 && spec.type === "line") {
    notes.push(`${count.format(rest)} more ${data.colorName} left out: the ones with fewest rows.`);
  } else if (rest > 0) data.series.push(other);
  return data;
}

function bars(
  spec: ChartSpec,
  rows: readonly Row[],
  colorOf: (row: Row) => string,
  series: Map<string, Series>,
  other: Series,
  data: ChartData,
  timed: boolean,
) {
  // Whole days are written without their midnight.
  const days = timed && rows.every((r) => (timeOf(r[spec.x] ?? "") ?? 0) % 86_400_000 === 0);
  const nameOf = (raw: string | null) =>
    raw === null ? NULL_NAME : raw === "" ? "(empty)" : days ? raw.slice(0, 10) : raw;

  const places = new Map<string, number>();
  let left = 0;
  let added = false;
  const sums = new Map<Series, Map<number, number>>();
  for (const row of rows) {
    const name = nameOf(row[spec.x] ?? null);
    let place = places.get(name);
    if (place === undefined) {
      if (places.size >= MAX_BARS) {
        left += 1;
        continue;
      }
      place = places.size;
      places.set(name, place);
    }
    const y = numberOf(row[spec.y]);
    if (y === null) continue;
    const s = series.get(colorOf(row)) ?? other;
    const of = sums.get(s) ?? new Map<number, number>();
    sums.set(s, of);
    if (of.has(place) && s !== other) added = true;
    of.set(place, (of.get(place) ?? 0) + y);
  }
  for (const [s, of] of sums) {
    s.points = [...of].map(([x, y]) => ({ x, y })).sort((a, b) => a.x - b.x);
  }
  data.groups = [...places.keys()];
  if (left > 0) {
    data.notes.push(
      `Only the first ${MAX_BARS} ${data.xName} are drawn, ${rowsText(left)} left out.`,
    );
  }
  if (added) data.notes.push(`Rows with the same ${data.xName} are added up.`);
}

/** "total by month", "total by month and status". */
export const caption = (data: ChartData): string =>
  data.type === "dots"
    ? `${data.yName} against ${data.xName}`
    : `${data.yName} by ${data.xName}${data.colorName === null || data.colorName === data.xName ? "" : ` and ${data.colorName}`}`;
