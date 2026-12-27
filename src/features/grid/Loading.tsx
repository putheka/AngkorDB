/** What a table shows while its rows are on the way. Both wait a moment: a fast load shows nothing. */

/** A thin line along the top of the rows, for a load that takes more than 300 ms. */
export function LoadingBar() {
  return (
    <div
      role="progressbar"
      aria-label="Loading rows"
      className="pointer-events-none absolute inset-x-0 top-0 z-10 h-0.5 overflow-hidden"
    >
      <div className="loading-bar h-full w-1/3 rounded-full bg-primary" />
    </div>
  );
}

const WIDTHS = ["w-24", "w-40", "w-16", "w-32", "w-20", "w-28"];

/** The first load of a table: its column names at once, then quiet rows where the values will be. */
export function TableSkeleton({ columns }: { columns: string[] }) {
  const cells = columns.length > 0 ? columns.slice(0, 12) : WIDTHS;
  return (
    <div role="status" aria-label="Loading rows" className="min-h-0 flex-1 overflow-hidden">
      <div className="flex h-9 items-center border-b">
        {columns.slice(0, 12).map((name) => (
          <span
            key={name}
            className="w-40 shrink-0 truncate px-3 text-xs font-semibold text-muted-foreground"
          >
            {name}
          </span>
        ))}
      </div>
      <div aria-hidden className="appear-late">
        {Array.from({ length: 12 }, (_, row) => (
          <div key={row} className="flex h-[30px] items-center border-b">
            {cells.map((_, column) => (
              <span key={column} className="w-40 shrink-0 px-3">
                <span
                  className={`block h-2 rounded-full bg-muted motion-safe:animate-pulse ${WIDTHS[(row + column) % WIDTHS.length]}`}
                />
              </span>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
