import { useEffect, useState } from "react";

import type { RowPage } from "@/bindings";
import { changedCells, MOST_MARKED } from "@/features/grid/changedCells";
import { notify } from "@/lib/notify";

const number = new Intl.NumberFormat("en-US");

/**
 * The cells that changed when the rows on screen were read again. `view` names what is looked
 * at (sort, filter, page): with another one there is nothing to compare. A new object each time.
 */
export function useChangedCells(
  view: string,
  page: RowPage | undefined,
  /** The save itself says how much it wrote. */
  saving: boolean,
  /** For rows that are added to while one scrolls: goes up when the same ones are read again. */
  reads = 0,
  /** The number of the first of these rows. */
  start = 0,
): { cells: ReadonlySet<number> } | null {
  const [seen, setSeen] = useState({ view, page, reads });
  const [changed, setChanged] = useState<{ cells: ReadonlySet<number>; say: boolean } | null>(null);
  // While rendering, so the marks are there in the first frame with the new values.
  if (page && (seen.page !== page || seen.view !== view)) {
    setSeen({ view, page, reads });
    const scrolled = reads !== 0 && seen.reads === reads;
    const comparable = seen.view === view && seen.page !== undefined && !scrolled;
    const found = comparable ? changedCells(seen.page ?? page, page) : new Set<number>();
    const before = start * page.columns.length;
    const cells = before === 0 ? found : new Set([...found].map((at) => at + before));
    setChanged(cells.size > 0 ? { cells, say: !saving } : null);
  }
  const many = changed !== null && changed.cells.size > MOST_MARKED;
  useEffect(() => {
    if (!changed || !many || !changed.say) return;
    notify(`${number.format(changed.cells.size)} cells changed`, { id: "changed" });
  }, [changed, many]);
  return many ? null : changed;
}
