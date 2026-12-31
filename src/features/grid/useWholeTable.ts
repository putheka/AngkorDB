import { useState } from "react";
import { createStore, type StoreApi } from "zustand/vanilla";

import {
  CHUNK,
  MOST_ROWS,
  rowsToShow,
  type RowWindow,
  type Stretch,
} from "@/features/grid/rowWindow";
import type { RowLoader } from "@/features/grid/useRowWindow";
import { errorMessage } from "@/lib/errors";
import { notify } from "@/lib/notify";

/** The rows on screen. Apart from the table view, which must not draw again for every scroll. */
export type RowsOnScreen = StoreApi<Stretch>;

/**
 * A table that is scrolled as a whole: what is on screen says which rows to have, and one can go
 * to a row by its number.
 */
export function useWholeTable(
  loader: RowLoader,
  held: RowWindow | undefined,
  total: { count: number; exact: boolean } | null,
  /** The rows on screen are still those of another order or filter. */
  isPlaceholder: boolean,
  select: (row: number) => void,
) {
  const [onScreen] = useState<RowsOnScreen>(() => createStore(() => ({ from: 0, to: 0 })));
  /** The place to type a row number is open. */
  const [going, setGoing] = useState(false);

  const needRows = (seen: Stretch, selected: Stretch | null) => {
    onScreen.setState(seen);
    if (isPlaceholder) return;
    const both = selected && {
      from: Math.min(seen.from, selected.from),
      to: Math.max(seen.to, selected.to),
    };
    loader.want(both && both.to - both.from <= MOST_ROWS - 2 * CHUNK ? both : seen);
  };
  const goToEnd = () =>
    loader.toEnd().then(
      (count) => {
        if (count > 0) select(count - 1);
      },
      (error: unknown) =>
        notify("The last row could not be read", {
          id: "rows",
          failed: true,
          description: errorMessage(error),
        }),
    );
  /** `n` counts from 1. */
  const goToRow = (n: number) => {
    if (held && n > rowsToShow(held, total)) void goToEnd();
    else select(n - 1);
  };
  return { onScreen, going, setGoing, needRows, goToEnd, goToRow };
}
