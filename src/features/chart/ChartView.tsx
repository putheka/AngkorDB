import { CopyIcon, DownloadIcon } from "lucide-react";
import {
  memo,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from "react";

import type { ResultColumn } from "@/bindings";
import { Segmented } from "@/components/Segmented";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { copyChart, saveChart } from "@/features/chart/chartImage";
import {
  buildChart,
  caption,
  choices,
  suggest,
  withType,
  type ChartSpec,
  type ChartType,
  type Row,
} from "@/features/chart/chartModel";
import { drawChart, hitAt, type Drawing, type Hit } from "@/features/chart/drawing";
import { errorMessage } from "@/lib/errors";
import { notify } from "@/lib/notify";

const TYPES: { value: ChartType; label: string }[] = [
  { value: "line", label: "Line" },
  { value: "bar", label: "Bars" },
  { value: "dots", label: "Dots" },
];

interface ChartViewProps {
  columns: ResultColumn[];
  rows: Row[];
  truncated: boolean;
  spec: ChartSpec | null;
  onSpec: (spec: ChartSpec) => void;
}

/** A result as a chart: a line over time, bars for groups or dots for two numbers. */
export function ChartView({ columns, rows, truncated, spec, onSpec }: ChartViewProps) {
  const suggested = useMemo(() => suggest(columns, rows), [columns, rows]);
  const shown = spec ?? ("reason" in suggested ? null : suggested);
  const data = useMemo(
    () => (shown ? buildChart(shown, columns, rows, truncated) : null),
    [shown, columns, rows, truncated],
  );
  const picture = useRef<SVGSVGElement>(null);

  if (!shown || !data) {
    return (
      <div className="flex h-full flex-col items-center justify-center p-6 text-center text-sm text-muted-foreground">
        {"reason" in suggested ? suggested.reason : null}
      </div>
    );
  }

  const possible = choices(columns, shown.type);
  const title = caption(data);
  const act = (work: Promise<string | null>) =>
    work.then(
      (done) => done !== null && notify(done, { id: "chart" }),
      (error: unknown) =>
        notify("The picture could not be made", {
          id: "chart",
          failed: true,
          description: errorMessage(error),
        }),
    );
  const save = (format: "png" | "svg") => {
    const svg = picture.current;
    if (svg) void act(saveChart(svg, format, title).then((file) => file && `Saved ${file}`));
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-b px-3 py-1.5 text-xs">
        <Segmented
          label="Type of chart"
          role="choice"
          options={TYPES.filter((t) => withType(shown, t.value, columns) !== null)}
          value={shown.type}
          onChange={(type) => {
            const next = withType(shown, type, columns);
            if (next) onSpec(next);
          }}
        />
        <ColumnSelect
          label={shown.type === "bar" ? "Groups" : "Across"}
          columns={columns}
          options={possible.x}
          value={shown.x}
          onChange={(x) => x !== null && onSpec({ ...shown, x })}
        />
        <ColumnSelect
          label="Numbers"
          columns={columns}
          options={possible.y}
          value={shown.y}
          onChange={(y) => y !== null && onSpec({ ...shown, y })}
        />
        <ColumnSelect
          label="Color"
          columns={columns}
          options={possible.color}
          value={shown.color}
          none="One color"
          onChange={(color) => onSpec({ ...shown, color })}
        />
        <span className="ml-auto flex items-center gap-1">
          <Button
            variant="ghost"
            size="xs"
            onClick={() => {
              const svg = picture.current;
              if (svg) void act(copyChart(svg).then(() => "Copied the chart"));
            }}
          >
            <CopyIcon /> Copy
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="xs">
                <DownloadIcon /> Save as
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => save("png")}>PNG image</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => save("svg")}>SVG drawing</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </span>
      </div>
      <Plot data={data} title={title} picture={picture} />
      {data.notes.length > 0 && (
        <p className="shrink-0 px-3 pb-1.5 text-xs text-muted-foreground select-text">
          {data.notes.join(" ")}
        </p>
      )}
    </div>
  );
}

function ColumnSelect({
  label,
  columns,
  options,
  value,
  none,
  onChange,
}: {
  label: string;
  columns: ResultColumn[];
  options: number[];
  value: number | null;
  /** The choice of no column. */
  none?: string;
  onChange: (column: number | null) => void;
}) {
  return (
    <label className="flex items-center gap-1.5 text-muted-foreground">
      {label}
      <select
        value={value ?? ""}
        onChange={(e) => onChange(e.target.value === "" ? null : Number(e.target.value))}
        className="h-7 max-w-40 rounded-md border bg-background px-1.5 text-foreground"
      >
        {none !== undefined && <option value="">{none}</option>}
        {options.map((i) => (
          <option key={i} value={i}>
            {columns[i]?.name}
          </option>
        ))}
      </select>
    </label>
  );
}

const colorOf = (color: number | null) =>
  color === null ? "var(--muted-foreground)" : `var(--chart-${color + 1})`;

function Plot({
  data,
  title,
  picture,
}: {
  data: ReturnType<typeof buildChart>;
  title: string;
  picture: React.RefObject<SVGSVGElement | null>;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    const measure = () =>
      setSize({
        width: Math.max(240, element.clientWidth),
        height: Math.max(180, element.clientHeight),
      });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const drawing = useMemo(
    () => (size ? drawChart(data, size.width, size.height) : null),
    [data, size],
  );
  const [at, setAt] = useState<{ drawing: Drawing; index: number } | null>(null);
  // Of another drawing, the place says nothing.
  const index = at !== null && at.drawing === drawing ? at.index : null;
  const hit = index === null ? undefined : drawing?.hits[index];

  const point = (e: PointerEvent<HTMLDivElement>) => {
    if (!drawing) return;
    const area = e.currentTarget.getBoundingClientRect();
    const found = hitAt(drawing, data.type, e.clientX - area.left, e.clientY - area.top);
    if (found !== index) setAt(found === null ? null : { drawing, index: found });
  };
  const step = (e: KeyboardEvent) => {
    const last = (drawing?.hits.length ?? 0) - 1;
    if (!drawing || last < 0) return;
    if (e.key === "Escape" && index !== null) {
      setAt(null);
    } else {
      const now = index ?? -1;
      const next = {
        ArrowRight: now + 1,
        ArrowDown: now + 1,
        ArrowLeft: now - 1,
        ArrowUp: now - 1,
        Home: 0,
        End: last,
      }[e.key];
      if (next === undefined || e.metaKey || e.ctrlKey || e.altKey) return;
      setAt({ drawing, index: Math.max(0, Math.min(last, next)) });
    }
    e.preventDefault();
  };

  return (
    <div ref={box} className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto">
      {drawing && (
        <div
          role="group"
          tabIndex={0}
          aria-label={`Chart: ${title}. The arrow keys go through the values.`}
          className="relative outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
          onPointerMove={point}
          onPointerLeave={() => setAt(null)}
          onKeyDown={step}
        >
          <Picture drawing={drawing} title={title} picture={picture} />
          {hit && <Pointed drawing={drawing} hit={hit} bars={data.type === "bar"} />}
          <p role="status" className="sr-only">
            {hit && `${hit.title} ${hit.lines.map((l) => `${l.name} ${l.value}`).join(", ")}`}
          </p>
        </div>
      )}
    </div>
  );
}

/** Many dots are small, or they become one blot. */
const dotSize = (dots: number) => (dots <= 200 ? 8 : dots <= 2000 ? 5 : 2.5);

/** The chart itself. Drawn once, however the pointer moves. */
const Picture = memo(function Picture({
  drawing,
  title,
  picture,
}: {
  drawing: Drawing;
  title: string;
  picture: React.RefObject<SVGSVGElement | null>;
}) {
  const { width, height, plot, lying, numberTicks, placeTicks } = drawing;
  return (
    <svg
      ref={picture}
      viewBox={`0 0 ${width} ${height}`}
      width={width}
      height={height}
      aria-hidden
      className="block"
      fontSize={11}
    >
      <text x={12} y={18} fontSize={12} fontWeight={600} fill="var(--foreground)">
        {title}
      </text>
      {drawing.legend.map((item) => (
        <g key={item.name}>
          <rect
            x={item.x}
            y={item.y - 5}
            width={9}
            height={9}
            rx={2.5}
            fill={colorOf(item.color)}
          />
          <text x={item.x + 14} y={item.y + 3} fill="var(--muted-foreground)">
            {item.name}
          </text>
        </g>
      ))}
      {numberTicks.map((tick) => (
        <g key={tick.at}>
          <line
            {...(lying
              ? { x1: tick.at, x2: tick.at, y1: plot.top, y2: plot.bottom }
              : { x1: plot.left, x2: plot.right, y1: tick.at, y2: tick.at })}
            stroke="var(--border)"
          />
          <text
            {...(lying
              ? { x: tick.at, y: plot.bottom + 18, textAnchor: "middle" }
              : { x: plot.left - 8, y: tick.at + 4, textAnchor: "end" })}
            fill="var(--muted-foreground)"
          >
            {tick.text}
          </text>
        </g>
      ))}
      {placeTicks.map((tick) => (
        <text
          key={tick.at}
          {...(lying
            ? { x: plot.left - 8, y: tick.at + 4, textAnchor: "end" }
            : { x: tick.at, y: plot.bottom + 18, textAnchor: "middle" })}
          fill="var(--muted-foreground)"
        >
          {tick.text}
        </text>
      ))}
      {drawing.marks.map((mark, i) =>
        mark.kind === "bar" ? (
          <path key={i} d={mark.d} fill={colorOf(mark.color)} />
        ) : (
          <path
            key={i}
            d={mark.d}
            fill="none"
            stroke={colorOf(mark.color)}
            strokeWidth={mark.kind === "line" ? 2 : dotSize(drawing.hits.length)}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        ),
      )}
      {drawing.zero !== null && (
        <line
          {...(lying
            ? { x1: drawing.zero, x2: drawing.zero, y1: plot.top, y2: plot.bottom }
            : { x1: plot.left, x2: plot.right, y1: drawing.zero, y2: drawing.zero })}
          stroke="var(--muted-foreground)"
        />
      )}
      {drawing.labels.map((label) => (
        <text
          key={`${label.x} ${label.y}`}
          x={label.x}
          y={label.y}
          textAnchor={label.anchor}
          fill="var(--foreground)"
        >
          {label.text}
        </text>
      ))}
    </svg>
  );
});

const NOTE_WIDTH = 240;

/** What the pointer or the keyboard is on: marked in the chart, with its values beside it. */
function Pointed({ drawing, hit, bars }: { drawing: Drawing; hit: Hit; bars: boolean }) {
  const { plot, width, height, lying } = drawing;
  const right = hit.x + 14 + NOTE_WIDTH < width;
  return (
    <>
      <svg
        aria-hidden
        className="pointer-events-none absolute inset-0"
        width={width}
        height={height}
      >
        {!bars && (
          <line
            x1={hit.x}
            x2={hit.x}
            y1={plot.top}
            y2={plot.bottom}
            stroke="var(--muted-foreground)"
            strokeOpacity={0.6}
          />
        )}
        {!bars &&
          hit.lines.map((line, i) => (
            <circle
              key={i}
              cx={line.at.x}
              cy={line.at.y}
              r={line.color === null ? 0 : 5}
              fill={colorOf(line.color)}
              stroke="var(--background)"
              strokeWidth={2}
            />
          ))}
        {bars && (
          <line
            {...(lying
              ? { x1: plot.left - 3, x2: plot.left - 3, y1: hit.y - 9, y2: hit.y + 9 }
              : { x1: hit.x - 9, x2: hit.x + 9, y1: plot.bottom + 3, y2: plot.bottom + 3 })}
            stroke="var(--foreground)"
            strokeWidth={2}
            strokeLinecap="round"
          />
        )}
      </svg>
      <div
        className="pointer-events-none absolute z-10 rounded-md border bg-popover px-2.5 py-1.5 text-xs text-popover-foreground shadow-md"
        style={{
          maxWidth: NOTE_WIDTH,
          top: Math.max(4, Math.min(hit.y - 12, height - 40 - hit.lines.length * 18)),
          ...(right ? { left: hit.x + 14 } : { right: width - hit.x + 14 }),
        }}
      >
        {hit.title !== "" && <p className="truncate font-medium">{hit.title}</p>}
        {hit.lines.map((line, i) => (
          <p key={i} className="flex items-center gap-1.5">
            <span
              className="size-2 shrink-0 rounded-[2px]"
              style={line.color === null ? undefined : { background: colorOf(line.color) }}
            />
            <span className="min-w-0 truncate text-muted-foreground">{line.name}</span>
            <span className="ml-auto pl-3 font-medium tabular-nums">{line.value}</span>
          </p>
        ))}
      </div>
    </>
  );
}
