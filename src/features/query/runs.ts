import { sendNotification } from "@tauri-apps/plugin-notification";
import { useEffect, useState } from "react";

import { useQueryViews, type QueryView } from "@/features/query/queryViews";
import { isNews, newsOf } from "@/features/query/runWords";
import { commands } from "@/lib/ipc";
import { inNativeApp } from "@/lib/native";
import { isShown } from "@/features/tabs/halvesStore";
import { useTabsStore } from "@/stores/tabs";

/** Between two requests to stop, for a server that didn't follow the first. */
const AGAIN_MS = 1000;

const viewOf = (tabId: string) => useQueryViews.getState().views[tabId];

/** A run begins in this tab. */
export function runStarts(tabId: string) {
  useQueryViews.getState().update(tabId, {
    running: true,
    stopping: false,
    startedAt: Date.now(),
    unseen: null,
    runError: null,
  });
}

/** And ends: `patch` is what came of it. A tab that is not in front says so until it is. */
export function runEnds(tabId: string, failed: boolean, patch: Partial<QueryView>) {
  const { startedAt = null, stopping = false } = viewOf(tabId) ?? {};
  const behind = !isShown(tabId);
  useQueryViews.getState().update(tabId, {
    running: false,
    stopping: false,
    startedAt: null,
    unseen: behind ? (failed ? "failed" : "done") : null,
    ...patch,
  });
  const now = Date.now();
  // Who pressed Stop knows that it ends.
  if (startedAt !== null && !stopping && isNews(startedAt, now, document.hasFocus())) {
    // The first one makes macOS ask whether the app may send them; the answer is kept there.
    if (inNativeApp()) sendNotification(newsOf(failed, now - startedAt));
  }
}

useTabsStore.subscribe(({ activeId }, before) => {
  if (activeId === null || activeId === before.activeId) return;
  if (viewOf(activeId)?.unseen) useQueryViews.getState().update(activeId, { unseen: null });
});

/**
 * Stop what the tab runs. It says so at once, and asks again until the run is over: a request that
 * comes while the connection is made, or between two statements of a script, stops nothing.
 */
export async function stopRun(connectionId: string, tabId: string) {
  const run = viewOf(tabId)?.startedAt;
  const isRunning = () => viewOf(tabId)?.running === true && viewOf(tabId)?.startedAt === run;
  if (!isRunning() || viewOf(tabId)?.stopping) return;
  useQueryViews.getState().update(tabId, { stopping: true });
  while (isRunning()) {
    await commands.cancelQuery(connectionId, tabId).catch(() => undefined);
    await new Promise((resolve) => setTimeout(resolve, AGAIN_MS));
  }
}

/** Whether it has been `ms` since `startedAt`: what is short shows nothing. */
export function useRunsFor(startedAt: number | null, ms: number): boolean {
  const [passed, setPassed] = useState<number | null>(null);
  useEffect(() => {
    if (startedAt === null) return;
    const timer = setTimeout(() => setPassed(startedAt), startedAt + ms - Date.now());
    return () => clearTimeout(timer);
  }, [startedAt, ms]);
  return startedAt !== null && passed === startedAt;
}
