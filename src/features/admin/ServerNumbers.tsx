import { useState, type PointerEvent } from "react";

import {
  cacheHits,
  HISTORY_MS,
  linesOf,
  overallCacheHits,
  spot,
  type Point,
  type Reading,
} from "@/features/admin/history";
import { formatSeconds, roughly } from "@/features/admin/activity";

const percent = (share: number) => `${(share * 100).toFixed(share < 0.9995 ? 1 : 0)} %`;

/** How busy the server is: three numbers, each with its last five minutes as a small line. */
export function ServerNumbers({ history }: { history: readonly Reading[] }) {
  const last = history.at(-1);
  const max = last?.maxConnections ?? 0;
  const longest = history.map((r) => ({ at: r.at, value: r.longest }));
  const hits = overallCacheHits(history);
  return (
    <dl className="flex h-12 shrink-0 items-center gap-6 overflow-hidden border-b px-3 text-xs">
      <Tile
        label="Connections"
        hint="Client connections open on the server, of the most it allows"
        value={last ? `${last.connections} of ${max}` : "—"}
        points={history.map((r) => ({ at: r.at, value: r.connections }))}
        max={max}
        format={String}
      />
      <Tile
        label="Longest query"
        hint="How long the longest running query has taken"
        value={last && last.longest !== null ? formatSeconds(last.longest) : "—"}
        points={longest}
        max={Math.max(1, ...longest.map((p) => p.value ?? 0))}
        format={formatSeconds}
      />
      <Tile
        label="Cache hits"
        hint="The share of blocks found in PostgreSQL's cache instead of being read"
        value={hits === null ? "—" : percent(hits)}
        points={cacheHits(history)}
        max={1}
        format={percent}
      />
    </dl>
  );
}

function Tile(props: {
  label: string;
  hint: string;
  value: string;
  points: readonly Point[];
  /** The top of the line's scale; the bottom is 0. */
  max: number;
  format: (value: number) => string;
}) {
  const { label, hint, value, points, max, format } = props;
  const [at, setAt] = useState<number | null>(null);
  const known = points.filter((p): p is { at: number; value: number } => p.value !== null);
  const now = points.at(-1)?.at ?? 0;
  const pointed = at === null ? undefined : known.find((p) => p.at === at);
  const marked = pointed ?? known.at(-1);
  const mark = marked && spot(marked, now, max);

  /** The reading nearest to the pointer. */
  const point = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const time = now - HISTORY_MS * (1 - (event.clientX - box.left) / box.width);
    const nearest = known.reduce<number | null>(
      (best, p) => (best === null || Math.abs(p.at - time) < Math.abs(best - time) ? p.at : best),
      null,
    );
    setAt(nearest);
  };

  return (
    <div className="flex min-w-0 items-center gap-3">
      <div className="w-24 shrink-0" title={hint}>
        <dt className="truncate text-muted-foreground">
          {pointed && pointed.at < now ? `${roughly((now - pointed.at) / 1000)} ago` : label}
        </dt>
        <dd className="truncate font-medium tabular-nums">
          {pointed ? format(pointed.value) : value}
        </dd>
      </div>
      <div
        aria-hidden
        className="relative h-7 w-32 min-w-0 shrink border-b @max-[40rem]/activity:hidden"
        onPointerMove={point}
        onPointerLeave={() => setAt(null)}
      >
        <svg
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          className="size-full overflow-visible"
        >
          {linesOf(points, now, max).map((line, i) => (
            <polyline
              key={i}
              points={line}
              fill="none"
              stroke="currentColor"
              strokeWidth={1.5}
              strokeLinejoin="round"
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
              className="text-info-solid"
            />
          ))}
        </svg>
        {mark && (
          <span
            className="pointer-events-none absolute size-1.5 -translate-1/2 rounded-full bg-info-solid ring-2 ring-background"
            style={{ left: `${mark.x}%`, top: `${mark.y}%` }}
          />
        )}
      </div>
    </div>
  );
}
