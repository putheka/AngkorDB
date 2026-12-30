import { create } from "zustand";

import { jobLosses, lossesOf } from "@/features/closing/collect";
import type { Loss } from "@/features/closing/losses";
import { useChangesStore } from "@/features/grid/editing/changeStore";
import { useStructureEditStore } from "@/features/structure/edit/structureEditStore";

/** What is about to happen that would lose these: "close this tab", "quit". */
export interface ClosingRequest {
  connectionId: string;
  losses: Loss[];
  verb: string;
}

interface ClosingState {
  request: ClosingRequest | null;
  ask: (request: ClosingRequest) => Promise<boolean>;
  answer: (go: boolean) => void;
}

let waiting: ((go: boolean) => void) | null = null;

export const useClosing = create<ClosingState>()((set) => ({
  request: null,
  ask: (request) =>
    new Promise((resolve) => {
      waiting?.(false); // a new question replaces an unanswered one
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

/**
 * Before something that would lose work (closing tabs, disconnecting, switching database,
 * quitting): with nothing to lose it is `true` at once; otherwise one question lists it all.
 * `true` means go ahead (saved or thrown away), `false` means don't.
 *
 * `jobs`: what runs in the background ends too, for `all` connections (quitting) or for `these`
 * (disconnecting). Closing tabs and switching database leave it running.
 */
export async function guardUnsaved(
  connectionId: string | null,
  verb: string,
  only?: readonly string[],
  jobs?: "all" | "these",
): Promise<boolean> {
  const all = lossesOf(only);
  // Edits and transactions belong to an open connection; with none there is nothing to save to.
  const running =
    jobs === "all" ? jobLosses() : jobs && connectionId ? jobLosses(connectionId) : [];
  const gone = (loss: Loss) => loss.kind !== "notebook" && loss.kind !== "diagram";
  const losses = [...(connectionId ? all : all.filter((loss) => !gone(loss))), ...running];
  const go =
    losses.length === 0 ||
    (await useClosing.getState().ask({ connectionId: connectionId ?? "", losses, verb }));
  if (go && !connectionId) {
    for (const { tabId } of all.filter(gone)) {
      useChangesStore.getState().discard(tabId);
      useStructureEditStore.getState().discard(tabId);
    }
  }
  return go;
}
