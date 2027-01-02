/**
 * The jobs of this window that take a while (ANG-222). They run in Rust, whatever is on screen;
 * this asks how far they are, says when one is done, and keeps the ones that failed.
 */
import { useEffect } from "react";
import { create } from "zustand";

import {
  type Job,
  ofCompare,
  ofExport,
  ofGenerate,
  ofImport,
  ofSearch,
  ofTool,
  type Progress,
  titleOf,
} from "@/features/jobs/jobModel";
import { isShown } from "@/features/tabs/halvesStore";
import { commands, isAppError } from "@/lib/ipc";
import { errorMessage } from "@/lib/errors";
import { notify } from "@/lib/notify";
import { queryClient } from "@/lib/queryClient";
import { revealFile } from "@/lib/revealFile";
import { words } from "@/lib/words";
import { useCurrentDatabase } from "@/stores/currentDatabase";
import { useSessionStore } from "@/stores/session";
import { useTabsStore } from "@/stores/tabs";

const ASK_MS = 500;
/** How long quitting waits for a stopped job to tidy up (remove its file, end its transaction). */
const STOP_MS = 5000;

interface JobsState {
  jobs: Job[];
  /** The list is on screen. */
  open: boolean;
  setOpen: (open: boolean) => void;
}

export const useJobs = create<JobsState>()((set) => ({
  jobs: [],
  open: false,
  setOpen: (open) => set({ open }),
}));

const STARTED: Progress = {
  state: "running",
  text: "just started",
  fraction: null,
  notes: [],
  files: [],
  error: null,
};

const find = (id: string) => useJobs.getState().jobs.find((job) => job.id === id);

/** Take jobs out of the list: one that failed, or one that is done. */
export function dismiss(ids: readonly string[]) {
  useJobs.setState(({ jobs }) => ({ jobs: jobs.filter((job) => !ids.includes(job.id)) }));
}

async function read({ id, kind }: Job): Promise<Progress> {
  switch (kind) {
    case "backup":
    case "restore":
      return ofTool(await commands.toolStatus(id), kind === "backup");
    case "import":
      return ofImport(await commands.importStatus(id));
    case "export":
      return ofExport(await commands.exportStatus(id));
    case "generate":
      return ofGenerate(await commands.generateStatus(id));
    case "search":
      return ofSearch(await commands.valueSearchStatus(id));
    case "compare":
      return ofCompare(await commands.dataCompareStatus(id));
  }
}

export async function stop({ id, kind, connectionId }: Job): Promise<void> {
  switch (kind) {
    case "backup":
    case "restore":
      await commands.cancelTool(id);
      break;
    case "import":
      await commands.cancelImport(id);
      break;
    case "export":
      await commands.cancelExport(id);
      break;
    case "generate":
      await commands.cancelGenerate(id);
      break;
    case "search":
      await commands.cancelValueSearch(connectionId, id);
      break;
    case "compare":
      await commands.cancelDataCompare(connectionId, id);
      break;
  }
}

/** Stop a job and wait until it has tidied up, before the app or its connection goes away. */
export async function stopAndWait(id: string): Promise<void> {
  const job = find(id);
  if (job?.state !== "running") return;
  await stop(job);
  const until = Date.now() + STOP_MS;
  while (Date.now() < until) {
    if ((await read(job)).state !== "running") return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

let timer: ReturnType<typeof setTimeout> | null = null;

function askLater() {
  if (timer !== null) return;
  timer = setTimeout(() => {
    void ask().finally(() => {
      timer = null;
      if (useJobs.getState().jobs.some((job) => job.state === "running")) askLater();
    });
  }, ASK_MS);
}

async function ask() {
  const running = useJobs.getState().jobs.filter((job) => job.state === "running");
  await Promise.all(
    running.map(async (job) => {
      const progress = await read(job).catch((error: unknown): Progress => ({
        ...STARTED,
        state: "failed",
        text: "Its progress could not be read",
        error: isAppError(error)
          ? error
          : {
              code: "INTERNAL",
              message: errorMessage(error),
              pgCode: null,
              detail: null,
              hint: null,
              position: null,
              place: null,
            },
      }));
      if (!find(job.id)) return;
      const now = { ...job, ...progress };
      useJobs.setState(({ jobs }) => ({ jobs: jobs.map((j) => (j.id === job.id ? now : j)) }));
      if (now.state !== "running") ended(now);
    }),
  );
}

/** The jobs whose progress is on screen anyway, in their own dialog. */
const watched = new Set<string>();

/** This component shows the job itself: no message about it, and no line in the list after. */
export function useWatchJob(id: string | null) {
  useEffect(() => {
    if (id === null) return;
    watched.add(id);
    return () => {
      watched.delete(id);
    };
  }, [id]);
}

const onScreen = ({ id, tabId }: Job) =>
  watched.has(id) ||
  (tabId !== undefined && isShown(tabId) && document.visibilityState === "visible");

function ended(job: Job) {
  if (job.kind === "import" || job.kind === "generate" || job.kind === "restore") {
    void queryClient.invalidateQueries({ queryKey: ["schema", job.connectionId] });
    void queryClient.invalidateQueries({ queryKey: ["data", job.connectionId] });
  }
  const seen = onScreen(job);
  // Stopped is what was asked for: there is nothing left to say.
  if (job.state === "cancelled" || (job.state === "done" && seen)) return dismiss([job.id]);
  if (seen || useJobs.getState().open) return;
  if (job.state === "failed") {
    notify(titleOf(job), {
      failed: true,
      ...(job.error ? { description: job.error.message } : {}),
      action: { label: "Show", onClick: () => useJobs.getState().setOpen(true) },
    });
    return;
  }
  const next = nextStep(job);
  notify(titleOf(job), {
    description: job.text,
    ...(next
      ? {
          action: {
            label: next.label,
            onClick: () => {
              next.run();
              dismiss([job.id]);
            },
          },
        }
      : {}),
  });
}

/** What one does with the result: see the file, the table, or the tab. */
export function nextStep(job: Job): { label: string; run: () => void } | null {
  const { files, table, tabId } = job;
  const [file] = files;
  if (file) return { label: words("Show in Finder"), run: () => void revealFile(file) };
  if (tabId !== undefined) {
    const tabs = useTabsStore.getState();
    if (!tabs.tabs.some((tab) => tab.id === tabId)) return null;
    return { label: "Show results", run: () => useTabsStore.getState().activate(tabId) };
  }
  if (!table || job.state !== "done") return null;
  const here =
    useSessionStore.getState().activeConnectionId === job.connectionId &&
    (useCurrentDatabase.getState().byConnection[job.connectionId] ?? null) === job.database;
  if (!here) return null;
  return {
    label: "Open table",
    run: () => useTabsStore.getState().openTable({ ...table, kind: "table" }, true),
  };
}

type NewJob = Omit<Job, keyof Progress | "database">;

/** Put a job that was just started in the list. */
export function track(job: NewJob) {
  const database = useCurrentDatabase.getState().byConnection[job.connectionId] ?? null;
  useJobs.setState(({ jobs }) => ({ jobs: [...jobs, { ...STARTED, ...job, database }] }));
  askLater();
}

/** The running jobs, of one connection or of all. */
export const runningJobs = (connectionId?: string): Job[] =>
  useJobs
    .getState()
    .jobs.filter(
      (job) =>
        job.state === "running" &&
        (connectionId === undefined ||
          job.connectionId === connectionId ||
          job.otherConnectionId === connectionId),
    );
