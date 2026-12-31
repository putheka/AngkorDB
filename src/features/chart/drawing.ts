/**
 * Where everything of a chart goes (ANG-200): ticks, marks as SVG paths, and what the pointer can
 * be on. One path for each series, so that 10,000 points are a handful of elements. Pure.
 */
import type { ChartData, Series } from "./chartModel.ts";
import { cutPlace, textCells } from "../../lib/cutText.ts";

export interface Tick {
  at: number;
  text: string;
}

export interface Mark {
  kind: "line" | "dots" | "bar";
  d: string;
  /** 0 to 7, or `null` for "Other". */
  color: number | null;
}

/** One place the pointer can be on: a moment, a group of bars or a dot. */
export interface Hit {
  x: number;
  y: number;
  title: string;
  lines: { color: number | null; name: string; value: string; at: { x: number; y: number } }[];
}

export interface BarLabel {
  x: number;
  y: number;
  text: string;
  anchor: "start" | "middle" | "end";
}

export interface Drawing {
  width: number;
  height: number;
  plot: { left: number; top: number; right: number; bottom: number };
  /** Bars that lie down: names at the left, numbers below. */
  lying: boolean;
  /** Where zero is, when there is a zero line. */
  zero: number | null;
  numberTicks: Tick[];
  placeTicks: Tick[];
  legend: { x: number; y: number; name: string; color: number | null }[];
  marks: Mark[];
  /** The number at the end of a bar. */
  labels: BarLabel[];
  hits: Hit[];
}

// ---- Numbers and times on an axis --------------------------------------------------------------

/** Round steps that cover `min` to `max` in about `wanted` parts. */
export function niceTicks(min: number, max: number, wanted: number): number[] {
  if (min === max) {
    const pad = Math.abs(min) > 0 ? Math.abs(min) * 0.1 : 1;
    return niceTicks(min - pad, max + pad, wanted);
  }
  const rough = (max - min) / Math.max(1, wanted);
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = ([1, 2, 2.5, 5, 10].find((m) => m * power >= rough) ?? 10) * power;
  const first = Math.floor(min / step + 1e-9);
  const last = Math.ceil(max / step - 1e-9);
  // Multiplied, not added up: no 0.30000000000000004.
  return Array.from({ length: last - first + 1 }, (_, i) =>
    Number(((first + i) * step).toPrecision(12)),
  );
}

const plain = new Intl.NumberFormat("en-US", { maximumFractionDigits: 6 });
const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 2 });
const precise = new Intl.NumberFormat("en-US", { maximumSignificantDigits: 4 });

/** One style for the whole axis: 0 / 1,000 / 2,000, or 0 / 10K / 20K. */
export function numberTexts(ticks: readonly number[]): string[] {
  const largest = Math.max(...ticks.map(Math.abs));
  const format = largest >= 10_000 ? compact : largest < 0.001 ? precise : plain;
  const texts = ticks.map((n) => format.format(n));
  // Short forms that come out the same say nothing: 1.23M, 1.23M.
  return new Set(texts).size === texts.length ? texts : ticks.map((n) => plain.format(n));
}

export const valueText = (n: number): string =>
  n !== 0 && Math.abs(n) < 0.001 ? precise.format(n) : plain.format(n);

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const EVEN_STEPS = [
  1,
  5,
  10,
  50,
  100,
  500,
  SECOND,
  2 * SECOND,
  5 * SECOND,
  10 * SECOND,
  30 * SECOND,
  MINUTE,
  2 * MINUTE,
  5 * MINUTE,
  10 * MINUTE,
  30 * MINUTE,
  HOUR,
  2 * HOUR,
  3 * HOUR,
  6 * HOUR,
  12 * HOUR,
  DAY,
  2 * DAY,
  7 * DAY,
  14 * DAY,
];
const MONTH_STEPS = [1, 2, 3, 6, 12, 24, 60, 120, 240, 600, 1200];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const pad = (n: number, width = 2) => String(n).padStart(width, "0");

/** Times to write on the axis, at full hours, days or months, within `min` to `max`. */
export function timeTicks(
  min: number,
  max: number,
  wanted: number,
): { at: number; text: string }[] {
  const rough = (max - min) / Math.max(1, wanted);
  const even = EVEN_STEPS.find((step) => step >= rough);
  const at: number[] = [];
  let months = 0;
  if (even !== undefined) {
    // Weeks begin on a Monday; 1970 began on a Thursday.
    const shift = even >= 7 * DAY ? 4 * DAY : 0;
    for (let t = Math.ceil((min - shift) / even) * even + shift; t <= max; t += even) at.push(t);
  } else {
    months = MONTH_STEPS.find((n) => n * 30.4 * DAY >= rough) ?? 1200;
    const start = new Date(min);
    let month = Math.floor((start.getUTCFullYear() * 12 + start.getUTCMonth()) / months) * months;
    for (; at.length < 100; month += months) {
      const t = new Date(0).setUTCFullYear(Math.floor(month / 12), month % 12, 1);
      if (t > max) break;
      if (t >= min) at.push(t);
    }
  }
  let day = "";
  return at.map((t) => {
    const d = new Date(t);
    const year = String(d.getUTCFullYear());
    const month = MONTHS[d.getUTCMonth()] ?? "";
    if (months >= 12) return { at: t, text: year };
    // What is larger than the step is said when it changes: "Jan 2026", "Feb", "Mar".
    if (months > 0) {
      const text = day === year ? month : `${month} ${year}`;
      day = year;
      return { at: t, text };
    }
    const date = `${month} ${d.getUTCDate()}`;
    if (even === undefined || even >= DAY) return { at: t, text: date };
    const seconds = even < MINUTE ? `:${pad(d.getUTCSeconds())}` : "";
    const fraction = even < SECOND ? `.${pad(d.getUTCMilliseconds(), 3)}` : "";
    const clock = `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}${seconds}${fraction}`;
    const text = day === date ? clock : `${date}, ${clock}`;
    day = date;
    return { at: t, text };
  });
}

/** For the note at the pointer: `2026-01-31`, or with its time when it has one. */
export function timeText(ms: number): string {
  const d = new Date(ms);
  const date = `${pad(d.getUTCFullYear(), 4)}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  if (ms % DAY === 0) return date;
  const clock = `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
  return `${date} ${clock}${ms % SECOND === 0 ? "" : `.${pad(d.getUTCMilliseconds(), 3)}`}`;
}

// ---- Layout ------------------------------------------------------------------------------------

/** About how wide text is at the 11 pixels that charts are written in. */
const textWidth = (text: string) => textCells(text) * 6.3;
const LONGEST_NAME = 26;
const cut = (text: string) =>
  // In the middle: names that begin alike differ at the end.
  text.length > LONGEST_NAME
    ? `${text.slice(0, cutPlace(text, 15)).trimEnd()}…${text.slice(cutPlace(text, text.length - 10)).trimStart()}`
    : text;

const THICKEST = 24;
const GAP = 2;
const EDGE = 12;
/** Room for the caption. */
const CAPTION = 26;
const LINE = 18;
const LYING_BAND = 26;
/** With more bars than this, a number at each is too much to read. */
const MOST_LABELS = 24;

const r1 = (n: number) => Math.round(n * 10) / 10;

function legendOf(series: readonly Series[], width: number) {
  if (series.length < 2) return { legend: [], height: 0 };
  let x = EDGE;
  let row = 0;
  const legend = series.map(({ name, color }) => {
    const text = cut(name);
    const wide = 14 + textWidth(text) + 16;
    if (x + wide > width - EDGE && x > EDGE) {
      x = EDGE;
      row += 1;
    }
    const at = { x, y: CAPTION + row * LINE + 10, name: text, color };
    x += wide;
    return at;
  });
  return { legend, height: (row + 1) * LINE + 4 };
}

/** A bar from the zero line to its end, rounded only at the end. */
function barPath(
  lying: boolean,
  across: number,
  thick: number,
  from: number,
  to: number,
  round: boolean,
) {
  const length = Math.abs(to - from);
  if (length < 0.05) return "";
  const r = round ? Math.min(4, length, thick / 2) : 0;
  const dir = Math.sign(to - from);
  const p = (along: number, side: number) =>
    lying ? `${r1(along)} ${r1(side)}` : `${r1(side)} ${r1(along)}`;
  const [a, b] = [across, across + thick];
  return `M${p(from, a)}L${p(to - dir * r, a)}Q${p(to, a)} ${p(to, a + r)}L${p(to, b - r)}Q${p(to, b)} ${p(to - dir * r, b)}L${p(from, b)}Z`;
}

export function drawChart(data: ChartData, width: number, wantedHeight: number): Drawing {
  const { legend, height: legendHeight } = legendOf(data.series, width);
  const top = CAPTION + legendHeight + 8;
  return data.type === "bar"
    ? drawBars(data, width, wantedHeight, top, legend)
    : drawPoints(data, width, wantedHeight, top, legend);
}

function drawBars(
  data: ChartData,
  width: number,
  wantedHeight: number,
  top: number,
  legend: Drawing["legend"],
): Drawing {
  const { groups, series } = data;
  const values = series.flatMap((s) => s.points.map((p) => p.y ?? 0));
  // Parts can only be put on top of each other when they all go the same way.
  const stacked = series.length > 1 && (values.every((v) => v >= 0) || values.every((v) => v <= 0));
  const sums = groups.map(() => 0);
  if (stacked)
    for (const s of series) for (const p of s.points) sums[p.x] = (sums[p.x] ?? 0) + (p.y ?? 0);
  const ends = stacked ? sums : values;
  const numbers = (wanted: number) => niceTicks(Math.min(0, ...ends), Math.max(0, ...ends), wanted);

  const names = groups.map(cut);
  const widest = Math.max(0, ...names.map(textWidth));
  const dates = groups.every((g) => /^\d{4}-\d\d-\d\d/.test(g));
  const upright = (width - 2 * EDGE - 50) / Math.max(1, groups.length);
  const lying = !dates && widest + 8 > upright;

  const side = stacked ? 1 : series.length;
  const band = lying ? Math.max(LYING_BAND, side * 14 + 8) : upright;
  const ticks = numbers(
    lying ? Math.max(2, (width - widest) / 110) : Math.max(2, (wantedHeight - top) / 60),
  );
  const texts = numberTexts(ticks);
  const left = EDGE + (lying ? widest : Math.max(...texts.map(textWidth))) + 8;
  const height = lying ? Math.max(wantedHeight, top + groups.length * band + 34) : wantedHeight;
  const plot = {
    left,
    top,
    // Room for the number at the end of the longest bar.
    right: width - EDGE - (lying ? 44 : 0),
    bottom: lying ? top + groups.length * band : height - 28,
  };
  const [lo, hi] = [ticks[0] ?? 0, ticks[ticks.length - 1] ?? 1];
  const scale = (n: number) => {
    const part = (n - lo) / (hi - lo);
    return lying
      ? plot.left + part * (plot.right - plot.left)
      : plot.bottom - part * (plot.bottom - plot.top);
  };
  const step = lying ? band : (plot.right - plot.left) / Math.max(1, groups.length);
  const start = lying ? plot.top : plot.left;
  const thick = Math.max(
    1,
    Math.min(THICKEST, (step - Math.min(8, step * 0.3)) / side - (side > 1 ? GAP : 0)),
  );
  const whole = side * thick + (side - 1) * GAP;

  const reached = groups.map(() => 0);
  const last = new Map<number, number>();
  if (stacked) series.forEach((s, i) => s.points.forEach((p) => p.y && last.set(p.x, i)));
  const marks = series.map((s, i): Mark => {
    const d = s.points.map((p) => {
      const across = start + (p.x + 0.5) * step - whole / 2 + (stacked ? 0 : i * (thick + GAP));
      const y = p.y ?? 0;
      if (!stacked) return barPath(lying, across, thick, scale(0), scale(y), true);
      const from = reached[p.x] ?? 0;
      reached[p.x] = from + y;
      const isLast = last.get(p.x) === i;
      const to = scale(from + y);
      // The gap is taken from the part itself, at its end.
      const gap =
        isLast || Math.abs(to - scale(from)) <= GAP ? 0 : GAP * Math.sign(to - scale(from));
      return barPath(lying, across, thick, scale(from), to - gap, isLast);
    });
    return { kind: "bar", color: s.color, d: d.join("") };
  });

  const byGroup = series.map((s) => new Map(s.points.map((p) => [p.x, p.y])));
  const hits = groups.map((title, g): Hit => {
    const middle = start + (g + 0.5) * step;
    const at = (n: number) => (lying ? { x: scale(n), y: middle } : { x: middle, y: scale(n) });
    const lines = series.flatMap((s, i) => {
      const y = byGroup[i]?.get(g);
      if (y === undefined || y === null) return [];
      return [{ color: s.color, name: s.name || data.yName, value: valueText(y), at: at(y) }];
    });
    const total = sums[g] ?? 0;
    if (stacked && lines.length > 1) {
      lines.push({ color: null, name: "Together", value: valueText(total), at: at(total) });
    }
    return { ...at(stacked ? total : (byGroup[0]?.get(g) ?? 0)), title, lines };
  });

  const labelled = series.length === 1 && groups.length <= MOST_LABELS;
  const labels: BarLabel[] = !labelled
    ? []
    : (series[0]?.points ?? []).flatMap((p): BarLabel[] => {
        const y = p.y ?? 0;
        const text = numberTexts([y])[0] ?? "";
        if (!lying && textWidth(text) > step - 2) return [];
        const middle = start + (p.x + 0.5) * step;
        return lying
          ? [
              {
                x: scale(y) + (y < 0 ? -5 : 5),
                y: middle + 4,
                text,
                anchor: y < 0 ? "end" : "start",
              },
            ]
          : [{ x: middle, y: scale(y) + (y < 0 ? 13 : -5), text, anchor: "middle" }];
      });

  // Dates in a row need not all be written.
  const every = lying ? 1 : Math.max(1, Math.ceil((widest + 10) / step));
  return {
    width,
    height,
    plot,
    lying,
    zero: scale(0),
    numberTicks: ticks.map((n, i) => ({ at: scale(n), text: texts[i] ?? "" })),
    placeTicks: names.flatMap((text, i) =>
      i % every === 0 ? [{ at: start + (i + 0.5) * step, text }] : [],
    ),
    legend,
    marks: marks.filter((m) => m.d !== ""),
    labels,
    hits,
  };
}

function drawPoints(
  data: ChartData,
  width: number,
  height: number,
  top: number,
  legend: Drawing["legend"],
): Drawing {
  const { series } = data;
  let [x0, x1, y0, y1] = [Infinity, -Infinity, Infinity, -Infinity];
  for (const s of series) {
    for (const p of s.points) {
      if (p.x < x0) x0 = p.x;
      if (p.x > x1) x1 = p.x;
      if (p.y === null) continue;
      if (p.y < y0) y0 = p.y;
      if (p.y > y1) y1 = p.y;
    }
  }
  if (x0 > x1) [x0, x1] = [0, 1];
  if (y0 > y1) [y0, y1] = [0, 1];
  // From zero when that costs little; a line may start elsewhere, unlike a bar.
  if (y0 > 0 && y0 < y1 / 2) y0 = 0;
  const yTicks = niceTicks(y0, y1, Math.max(2, (height - top) / 60));
  const yTexts = numberTexts(yTicks);
  const plot = {
    left: EDGE + Math.max(...yTexts.map(textWidth)) + 8,
    top,
    right: width - EDGE - 8,
    bottom: height - 28,
  };
  const across = plot.right - plot.left;
  const timed = data.xKind === "time";
  if (x0 === x1) [x0, x1] = timed ? [x0 - DAY, x1 + DAY] : [x0 - 1, x1 + 1];
  let xTicks: Tick[];
  if (timed) xTicks = timeTicks(x0, x1, Math.max(2, across / 90));
  else {
    const at = niceTicks(x0, x1, Math.max(2, across / 90));
    const texts = numberTexts(at);
    [x0, x1] = [at[0] ?? x0, at[at.length - 1] ?? x1];
    xTicks = at.map((n, i) => ({ at: n, text: texts[i] ?? "" }));
  }
  const [lo, hi] = [yTicks[0] ?? 0, yTicks[yTicks.length - 1] ?? 1];
  const sx = (n: number) => plot.left + ((n - x0) / (x1 - x0)) * across;
  const sy = (n: number) => plot.bottom - ((n - lo) / (hi - lo)) * (plot.bottom - plot.top);
  const xText = (n: number) => (timed ? timeText(n) : valueText(n));

  const marks = series.flatMap((s): Mark[] => {
    let pen = false;
    let line = "";
    let dots = "";
    s.points.forEach((p, i) => {
      if (p.y === null) {
        pen = false;
        return;
      }
      const at = `${r1(sx(p.x))} ${r1(sy(p.y))}`;
      if (data.type === "dots") dots += `M${at}h0`;
      else {
        line += `${pen ? "L" : "M"}${at}`;
        // A number between two gaps would not be seen as a line.
        if (!pen && (s.points[i + 1]?.y ?? null) === null) dots += `M${at}h0`;
        pen = true;
      }
    });
    return [
      ...(line === "" ? [] : [{ kind: "line" as const, d: line, color: s.color }]),
      ...(dots === "" ? [] : [{ kind: "dots" as const, d: dots, color: s.color }]),
    ];
  });

  const hits: Hit[] = [];
  if (data.type === "dots") {
    for (const s of series) {
      for (const p of s.points) {
        if (p.y === null) continue;
        const at = { x: sx(p.x), y: sy(p.y) };
        const lines = [
          { color: s.color, name: data.yName, value: valueText(p.y), at },
          { color: null, name: data.xName, value: xText(p.x), at },
        ];
        hits.push({ ...at, title: s.name, lines });
      }
    }
    hits.sort((a, b) => a.x - b.x);
  } else {
    const byX = new Map<number, Hit>();
    for (const s of series) {
      for (const p of s.points) {
        if (p.y === null) continue;
        const at = { x: sx(p.x), y: sy(p.y) };
        const hit = byX.get(p.x) ?? { ...at, title: xText(p.x), lines: [] };
        hit.lines.push({ color: s.color, name: s.name || data.yName, value: valueText(p.y), at });
        byX.set(p.x, hit);
      }
    }
    hits.push(...[...byX.values()].sort((a, b) => a.x - b.x));
  }
  return {
    width,
    height,
    plot,
    lying: false,
    zero: lo < 0 && hi > 0 ? sy(0) : null,
    numberTicks: yTicks.map((n, i) => ({ at: sy(n), text: yTexts[i] ?? "" })),
    placeTicks: xTicks.map((t) => ({ at: sx(t.at), text: t.text })),
    legend,
    marks,
    labels: [],
    hits,
  };
}

/** The hit for a pointer at `x`, `y`; `null` when nothing is near. */
export function hitAt(
  drawing: Drawing,
  type: ChartData["type"],
  x: number,
  y: number,
): number | null {
  const { plot, hits, lying } = drawing;
  if (x < plot.left - 12 || x > plot.right + 48 || y < plot.top - 8 || y > plot.bottom + 8)
    return null;
  let best: number | null = null;
  // A dot has to be close; on a line the nearest moment counts, wherever the pointer is.
  let nearest = type === "dots" ? 24 : Infinity;
  hits.forEach((hit, i) => {
    const away =
      type === "dots"
        ? Math.hypot(hit.x - x, hit.y - y)
        : lying
          ? Math.abs(hit.y - y)
          : Math.abs(hit.x - x);
    if (away < nearest) [best, nearest] = [i, away];
  });
  return best;
}
