/** A few lines about a column header or a cell, shown under it while the pointer rests there. */
export function HeaderTooltip({
  left,
  top,
  name,
  facts,
  comment,
}: {
  left: number;
  top: number;
  name: string;
  facts: string[];
  comment: string | null;
}) {
  return (
    <div
      role="tooltip"
      style={{ left, top }}
      className="pointer-events-none absolute z-10 w-max max-w-72 rounded-lg bg-popover px-2.5 py-2 text-xs text-popover-foreground shadow-md ring-1 ring-foreground/10"
    >
      <p className="font-medium break-all">{name}</p>
      <ul className="mt-1 font-mono text-[11px] text-muted-foreground">
        {facts.map((fact) => (
          <li key={fact} className="break-all">
            {fact}
          </li>
        ))}
      </ul>
      {comment && <p className="mt-1.5">{comment}</p>}
    </div>
  );
}
