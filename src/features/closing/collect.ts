import type { ConnectionConfig } from "@/bindings";
import type { Loss, Step } from "@/features/closing/losses";
import { connectionsKey } from "@/features/connections/useConnections";
import { usePendingDiagrams } from "@/features/diagram/edit/pendingStore";
import { useChangesStore } from "@/features/grid/editing/changeStore";
import { describePending } from "@/features/grid/editing/changes";
import { saveStaged } from "@/features/grid/editing/saveStaged";
import { dirtyTabs } from "@/features/grid/editing/unsaved";
import { dirtyNotebooks, saveNotebook } from "@/features/notebook/notebookDocs";
import { describeStop, titleOf } from "@/features/jobs/jobModel";
import { runningJobs, stopAndWait } from "@/features/jobs/jobs";
import { useQueryViews } from "@/features/query/queryViews";
import { transactionTabs } from "@/features/query/openTransactions";
import { approveWrite } from "@/features/safety/approval";
import { describeEdits } from "@/features/structure/edit/structureEdits";
import { saveStructureStaged } from "@/features/structure/edit/saveStructure";
import { useStructureEditStore } from "@/features/structure/edit/structureEditStore";
import { commands } from "@/lib/ipc";
import { queryClient } from "@/lib/queryClient";
import { tabTitle, useTabsStore } from "@/stores/tabs";

/** The running jobs that would be stopped, of one connection or of all of them. */
export const jobLosses = (connectionId?: string): Loss[] =>
  runningJobs(connectionId).map((job) => ({
    id: `job:${job.id}`,
    kind: "job",
    tabId: `job:${job.id}`,
    title: titleOf(job),
    detail: describeStop(job),
    canKeep: false,
  }));

/** Everything that would be lost with the tabs, in tab order; `only` limits it to some tabs. */
export function lossesOf(only?: readonly string[]): Loss[] {
  const { tabs } = useTabsStore.getState();
  const losses: Loss[] = [];
  for (const { tab, summary, structure } of dirtyTabs(only)) {
    const title = `${tab.schema}.${tab.name}`;
    const common = { tabId: tab.id, title, canKeep: true };
    if (summary.total > 0) {
      losses.push({
        ...common,
        id: `rows:${tab.id}`,
        kind: "rows",
        detail: describePending(summary),
      });
    }
    if (structure) {
      losses.push({
        ...common,
        id: `structure:${tab.id}`,
        kind: "structure",
        detail: describeEdits(structure),
      });
    }
  }
  for (const { id, title } of dirtyNotebooks(only)) {
    losses.push({
      id: `notebook:${id}`,
      kind: "notebook",
      tabId: id,
      title,
      detail: "Changes not saved to its file",
      canKeep: true,
    });
  }
  for (const { tabId, title, state } of transactionTabs(only)) {
    losses.push({
      id: `transaction:${tabId}`,
      kind: "transaction",
      tabId,
      title,
      detail:
        state === "failed"
          ? "Failed transaction, can only be rolled back"
          : "Open transaction, nothing it did is saved yet",
      canKeep: state === "open",
    });
  }
  const pending = usePendingDiagrams.getState().byTab;
  for (const tab of tabs) {
    const count = pending[tab.id];
    if (!count || (only && !only.includes(tab.id))) continue;
    losses.push({
      id: `diagram:${tab.id}`,
      kind: "diagram",
      tabId: tab.id,
      title: tabTitle(tab),
      detail: `${count} change${count === 1 ? "" : "s"} not applied to the database`,
      canKeep: false,
    });
  }
  const place = new Map(tabs.map((tab, i) => [tab.id, i]));
  return losses.sort((a, b) => (place.get(a.tabId) ?? 0) - (place.get(b.tabId) ?? 0));
}

/** Ask once for all the writes to tables, as the connection's safe mode says. */
export async function approveSteps(connectionId: string, steps: readonly Step[]): Promise<boolean> {
  const writes = steps.filter(
    ({ loss, choice }) => choice === "keep" && (loss.kind === "rows" || loss.kind === "structure"),
  );
  if (writes.length === 0) return true;
  const connections = queryClient.getQueryData<ConnectionConfig[]>(connectionsKey) ?? [];
  const connection = connections.find((c) => c.id === connectionId);
  const name = connection?.name ?? "this database";
  return approveWrite(connection?.safeMode ?? "off", {
    title: `Save changes to ${name}?`,
    lines: writes.map(({ loss }) => `${loss.title}: ${loss.detail}`),
    confirm: `Save to ${name}`,
    reason: `save changes to ${name}`,
  });
}

/** Do one step. `false`: the person cancelled it. It throws when it could not be done. */
export async function run(connectionId: string, { loss, choice }: Step): Promise<boolean> {
  const { tabId } = loss;
  switch (loss.kind) {
    case "rows": {
      if (choice === "drop") {
        useChangesStore.getState().discard(tabId);
        return true;
      }
      const tab = useTabsStore.getState().tabs.find((t) => t.id === tabId);
      if (tab?.kind === "table") await saveStaged(connectionId, tab);
      return true;
    }
    case "structure": {
      if (choice === "drop") {
        useStructureEditStore.getState().discard(tabId);
        return true;
      }
      const tab = useTabsStore.getState().tabs.find((t) => t.id === tabId);
      if (tab?.kind !== "table") return true;
      // Part of a save that could not run: it is said, and the question stays so it can be read.
      const notice = await saveStructureStaged(connectionId, tab);
      if (notice) throw new Error(notice);
      return true;
    }
    case "notebook": {
      // Not saved is all it takes to lose it: it goes with its tab.
      if (choice === "drop") return true;
      // A notebook that has to ask for a file name is brought forward first.
      useTabsStore.getState().activate(tabId);
      const saved = await saveNotebook(tabId);
      if (saved.ok) return true;
      if (saved.error !== null) throw new Error(saved.error);
      return false;
    }
    case "transaction":
      // A rollback that fails means the connection is gone, and the transaction with it.
      if (choice === "keep") await commands.commitQueryTab(connectionId, tabId);
      else await commands.rollbackQueryTab(connectionId, tabId).catch(() => undefined);
      useQueryViews.getState().update(tabId, { transaction: "idle", transactionLost: false });
      return true;
    case "job":
      // One that ended by itself in the meantime, or can't be asked any more, is no reason to stay.
      await stopAndWait(loss.id.slice("job:".length)).catch(() => undefined);
      return true;
    case "diagram":
      return true;
  }
}
