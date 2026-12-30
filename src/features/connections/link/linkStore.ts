import { create } from "zustand";

import { afterLook, LINK_OK, pauseBeforeNext, sleptThrough, type Link } from "./linkState";
import { useQueryViews } from "@/features/query/queryViews";
import { errorMessage, isConnectionLost } from "@/lib/errors";
import { commands } from "@/lib/ipc";
import { queryClient } from "@/lib/queryClient";

interface LinkState {
  /** The connection that is watched: the one in front. */
  connectionId: string | null;
  link: Link;
  /** Asking the server right now. */
  looking: boolean;
  /** When the next look is due (`Date.now()`), or `null` when it is the person's turn. */
  nextAt: number | null;
  /** How often a lost connection was replaced since connecting. */
  reconnects: number;
  watch: (connectionId: string | null) => void;
  /** Look now. `again`: with all the tries anew (Reconnect, or the computer woke up). */
  look: (again?: boolean) => Promise<void>;
}

let timer: ReturnType<typeof setTimeout> | undefined;

/**
 * Whether the front connection is there (ANG-168). It only ever asks the server for a sign of
 * life: what was running when the connection went is not sent again.
 */
export const useLink = create<LinkState>()((set, get) => {
  function schedule() {
    clearTimeout(timer);
    const { connectionId, link } = get();
    const pause = connectionId === null ? null : pauseBeforeNext(link);
    const nextAt = pause === null ? null : Date.now() + pause;
    set({ nextAt });
    if (pause === null || nextAt === null) return;
    timer = setTimeout(() => void get().look(sleptThrough(nextAt, Date.now())), pause);
  }

  return {
    connectionId: null,
    link: LINK_OK,
    looking: false,
    nextAt: null,
    reconnects: 0,

    watch: (connectionId) => {
      if (connectionId === get().connectionId) return;
      clearTimeout(timer);
      set({ connectionId, link: LINK_OK, looking: false, nextAt: null, reconnects: 0 });
      if (connectionId !== null) void get().look();
    },

    look: async (again = false) => {
      const { connectionId } = get();
      if (connectionId === null) return;
      if (again) set((s) => ({ link: { ...s.link, tries: 0 } }));
      if (get().looking) return;
      clearTimeout(timer);
      set({ looking: true });
      let reason: string | null;
      let reconnects: number | null = null;
      try {
        const health = await commands.connectionHealth(connectionId);
        reason = health.lost;
        reconnects = health.reconnects;
        for (const tabId of health.lostTransactions) {
          useQueryViews.getState().update(tabId, { transaction: "idle", transactionLost: true });
        }
      } catch (error) {
        reason = errorMessage(error);
      }
      // Another connection came to the front meanwhile.
      if (get().connectionId !== connectionId) return;
      set((s) => ({
        link: afterLook(s.link, reason),
        looking: false,
        reconnects: reconnects ?? s.reconnects,
      }));
      if (reason === null) readAgain(connectionId);
      schedule();
    },
  };
});

/** Read again what could not be read while the server was away. What did load stays as it is. */
function readAgain(connectionId: string) {
  for (const queryKey of [
    ["schema", connectionId],
    ["data", connectionId],
  ]) {
    void queryClient.refetchQueries({
      queryKey,
      type: "active",
      predicate: (query) => isConnectionLost(query.state.error),
    });
  }
}
