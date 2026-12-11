/**
 * Which query tabs have a transaction that something (closing the tab, disconnecting, quitting)
 * would throw away, and what to ask about them. Pure; no alias imports (unit-tested in Node).
 */
import type { TransactionState } from "./transaction.ts";

/** A query tab whose transaction is open or failed. */
export interface OpenTransaction {
  tabId: string;
  /** The tab's name, "Query 2". */
  title: string;
  state: Exclude<TransactionState, "idle">;
}

/**
 * The tabs of `tabs` that have a transaction to end, in tab order. `only` limits it to some tabs
 * (closing a few of them); a tab with no known state has none.
 */
export function openTransactions(
  tabs: readonly { id: string; title: string }[],
  states: Readonly<Record<string, TransactionState | undefined>>,
  only?: readonly string[],
): OpenTransaction[] {
  return tabs.flatMap((tab) => {
    const state = states[tab.id];
    if (!state || state === "idle" || (only && !only.includes(tab.id))) return [];
    return [{ tabId: tab.id, title: tab.title, state }];
  });
}

/** A failed transaction can only be rolled back, so one failed tab takes `COMMIT` off the table. */
export const canCommitAll = (open: readonly OpenTransaction[]): boolean =>
  open.every((t) => t.state === "open");

/** What the dialog says about the tabs. */
export function describeOpenTransactions(open: readonly OpenTransaction[]): string {
  const failed = open.filter((t) => t.state === "failed").length;
  const base =
    open.length === 1
      ? "This query tab has a transaction open. Nothing it did is saved yet."
      : `${open.length} query tabs have a transaction open. Nothing they did is saved yet.`;
  return failed > 0
    ? `${base} ${failed === 1 ? "One has" : `${failed} have`} failed, and can only be rolled back.`
    : `${base} Rolling back throws away what ${open.length === 1 ? "it" : "they"} did.`;
}
