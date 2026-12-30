import { useQueryViews } from "@/features/query/queryViews";
import { openTransactions, type OpenTransaction } from "@/features/query/transactionTabs";
import { tabTitle, useTabsStore } from "@/stores/tabs";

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
