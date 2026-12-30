/**
 * Which query tabs have a transaction that something (closing the tab, disconnecting, quitting)
 * would throw away. Pure; no alias imports (unit-tested in Node).
 */
import type { TransactionState } from "./transaction.ts";

/** A query or notebook tab whose transaction is open or failed. */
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
