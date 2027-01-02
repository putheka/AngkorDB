import { relaunch } from "@tauri-apps/plugin-process";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { create } from "zustand";

import {
  afterDownloadEvent,
  updateErrorMessage,
  type UpdateStatus,
} from "@/features/updates/updateState";
import { guardUnsaved } from "@/features/closing/guard";
import { commands } from "@/lib/ipc";
import { windowLabel } from "@/lib/windowEvents";
import { useSessionStore } from "@/stores/session";

interface UpdatesState {
  status: UpdateStatus;
  /** Look for a new version. `manual`: the person asked, so "up to date" is shown too. */
  check: (options?: { manual?: boolean }) => Promise<void>;
  /** Download the version found, install it, and restart into it. */
  install: () => Promise<void>;
  dismiss: () => void;
}

/** The update found by the last check: the plugin's object isn't state a screen should hold. */
let found: Update | null = null;
/** The one whose file is here already: saying "not now" does not cost a second download. */
let fetched: Update | null = null;

const BUSY_ELSEWHERE =
  "Another window has unsaved changes or something running. Finish there, then check for updates again.";

export const useUpdates = create<UpdatesState>()((set, get) => ({
  status: { kind: "idle" },

  check: async ({ manual = false } = {}) => {
    const now = get().status.kind;
    if (now === "checking" || now === "downloading") return;
    set({ status: { kind: "checking", manual } });
    try {
      // The same version again is the same file.
      const latest = await check();
      if (latest?.version !== found?.version) found = latest;
      if (found) {
        set({ status: { kind: "available", version: found.version, notes: found.body ?? null } });
      } else {
        // At launch nothing is said when there is nothing new.
        set({ status: manual ? { kind: "upToDate" } : { kind: "idle" } });
      }
    } catch (error) {
      // A check nobody asked for fails quietly (offline, no release yet).
      set({
        status: manual ? { kind: "error", message: updateErrorMessage(error) } : { kind: "idle" },
      });
    }
  },

  install: async () => {
    const status = get().status;
    if (status.kind !== "available" || !found) return;
    set({
      status: { kind: "downloading", version: status.version, downloaded: 0, total: null },
    });
    try {
      if (fetched !== found) {
        await found.download((event) =>
          set((state) => ({ status: afterDownloadEvent(state.status, event) })),
        );
        fetched = found;
      }
      // The app is about to end, on Windows within the install, and nothing else asks then.
      if (await commands.unsavedElsewhere(windowLabel())) {
        set({ status: { kind: "error", message: BUSY_ELSEWHERE } });
        return;
      }
      const connectionId = useSessionStore.getState().activeConnectionId;
      if (!(await guardUnsaved(connectionId, "restart", undefined, "all"))) {
        set({ status });
        return;
      }
      await found.install();
      set({ status: { kind: "ready", version: status.version } });
      await relaunch();
    } catch (error) {
      set({ status: { kind: "error", message: updateErrorMessage(error) } });
    }
  },

  dismiss: () => set({ status: { kind: "idle" } }),
}));
