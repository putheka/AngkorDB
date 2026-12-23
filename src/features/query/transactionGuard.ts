import { create } from "zustand";

import { useQueryViews } from "@/features/query/queryViews";
import { openTransactions, type OpenTransaction } from "@/features/query/transactionTabs";
import { commands } from "@/lib/ipc";
import { tabTitle, useTabsStore } from "@/stores/tabs";

/** What is about to happen that would throw the open transactions away: "close this tab", "quit". */
export interface TransactionRequest {
  connectionId: string;
  tabs: OpenTransaction[];
  verb: string;
}

interface GuardState {
  request: TransactionRequest | null;
  ask: (request: TransactionRequest) => Promise<boolean>;
  answer: (go: boolean) => void;
}

let waiting: ((go: boolean) => void) | null = null;

export const useTransactionGuard = create<GuardState>()((set) => ({
  request: null,
  ask: (request) =>
    new Promise((resolve) => {
      waiting?.(false);
      waiting = resolve;
      set({ request });
    }),
  answer: (go) => {
    const done = waiting;
    waiting = null;
    set({ request: null });
    done?.(go);
  },
}));

/** The query and notebook tabs with a transaction to end; `only` limits it to some tabs. */
export function transactionTabs(only?: readonly string[]): OpenTransaction[] {
  const states = Object.fromEntries(
    Object.entries(useQueryViews.getState().views).map(([id, view]) => [id, view.transaction]),
  );
  const tabs = useTabsStore
    .getState()
    .tabs.filter((tab) => tab.kind === "query" || tab.kind === "notebook")
    .map((tab) => ({ id: tab.id, title: tabTitle(tab) }));
  return openTransactions(tabs, states, only);
}

/** How many query tabs have a transaction to end, for telling the native side. */
export const useOpenTransactionCount = () =>
  useQueryViews((s) => Object.values(s.views).filter((view) => view.transaction !== "idle").length);

/**
 * Before something that would lose open transactions (closing tabs, disconnecting, switching
 * database, quitting): with none open it is `true` at once; otherwise a dialog offers to commit
 * them, roll them back or stop. `true` means go ahead (they are ended), `false` means don't.
 */
export async function guardTransactions(
  connectionId: string | null,
  verb: string,
  only?: readonly string[],
): Promise<boolean> {
  const tabs = transactionTabs(only);
  // A transaction belongs to an open connection; with none it is already gone.
  if (tabs.length === 0 || !connectionId) return true;
  return useTransactionGuard.getState().ask({ connectionId, tabs, verb });
}

/**
 * Commit or roll back every tab of the request. A failed `COMMIT` stops the rest and is thrown,
 * so the dialog can show it; a failed `ROLLBACK` means the connection is gone, and the
 * transaction with it, so it is not an error.
 */
export async function endTransactions(
  { connectionId, tabs }: TransactionRequest,
  commit: boolean,
): Promise<void> {
  for (const { tabId } of tabs) {
    if (commit) await commands.commitQueryTab(connectionId, tabId);
    else await commands.rollbackQueryTab(connectionId, tabId).catch(() => undefined);
    useQueryViews.getState().update(tabId, { transaction: "idle", transactionLost: false });
  }
}
