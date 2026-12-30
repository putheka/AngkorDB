import { create } from "zustand";

import type { ConnectionConfig } from "@/bindings";
import { frontAfterClose } from "@/features/connections/rail";
import { hostKeyStop, type HostKeyStop } from "@/features/connections/hostKey";
import { errorMessage } from "@/lib/errors";
import { guardUnsaved } from "@/features/closing/guard";
import { commands } from "@/lib/ipc";
import { queryClient } from "@/lib/queryClient";
import { MAIN_WINDOW, windowLabel } from "@/lib/windowEvents";
import { useBrowserStore } from "@/stores/browser";
import { closeConnectionDialogs, connectionDialogOpen } from "@/stores/connectionDialogs";
import { useLastOpened } from "@/stores/lastOpened";
import { useCurrentDatabase } from "@/stores/currentDatabase";
import { usePaletteStore } from "@/stores/palette";
import { useTabsStore } from "@/stores/tabs";
import { restoreWorkspace, saveWorkspaceNow } from "@/features/workspace/workspace";

interface SessionState {
  /** The connection in front, if any. */
  activeConnectionId: string | null;
  /**
   * Every connection open in this window, in the order they were opened (the strip on the left).
   * The one in front shows its tabs; the others wait with their workspace kept on disk.
   */
  openIds: string[];
  /** The server version of each open connection. */
  versions: Record<string, string>;
  serverVersion: string | null;
  /** The connection being opened right now. */
  connectingId: string | null;
  /** Why the last connect failed. */
  error: string | null;
  /** The connection `error` is about, when it is about one. */
  failedId: string | null;
  /** Why each connection could not be opened, until it is tried again. */
  failures: Record<string, string>;
  /** The SSH server's host key that the last connect stopped at, waiting to be trusted or not. */
  hostKey: { connection: ConnectionConfig; stop: HostKeyStop } | null;
  /**
   * Open a connection (or bring it to the front if it is open) and show it. One at a time: asking
   * for another one stops the one that is still being opened.
   */
  connect: (connection: ConnectionConfig) => Promise<void>;
  /** Stop opening a connection. Done when nothing of it is left. */
  cancelConnect: () => Promise<void>;
  /** Bring an open connection to the front. `false` when the person chose to stay. */
  activate: (id: string) => Promise<boolean>;
  /** Leave the front connection for the list of connections; every connection stays open. */
  showConnections: () => Promise<boolean>;
  /** Close one open connection. `false` when the person chose to stay because of unsaved edits. */
  closeConnection: (id: string) => Promise<boolean>;
  /** Trust the host key the connect stopped at, then connect again. */
  trustHostKey: () => Promise<void>;
  dismissHostKey: () => void;
  /** Close the front connection. `false` when the person chose to stay because of unsaved edits. */
  disconnect: () => Promise<boolean>;
  clearError: () => void;
}

/** Note which connection to reopen at the next launch (and for the Dock's list). */
function rememberAsLast(id: string | null) {
  if (id === null && windowLabel() !== MAIN_WINDOW) return;
  void commands.setLastConnection(id).catch(() => undefined);
}

/** The connection being opened: `done` once it is open, has failed or is stopped. */
interface Attempt {
  id: string;
  stopped: boolean;
  done: Promise<void>;
}

export const useSessionStore = create<SessionState>()((set, get) => {
  let attempt: Attempt | null = null;
  /** Counts what was asked for, so that only the last wish is carried out. */
  let wishes = 0;

  /** Open the connection, without showing it. `false` when it isn't open afterwards. */
  async function open(connection: ConnectionConfig, stopped: () => boolean): Promise<boolean> {
    const { id, name } = connection;
    const label = windowLabel();
    const fail = (why: string, sentence: string) => {
      set((s) => ({
        connectingId: null,
        failures: { ...s.failures, [id]: why },
        failedId: id,
        error: sentence,
      }));
      return false;
    };
    try {
      // A connection is open in one window at a time (its session is one for the whole app).
      // When another window has it, that window is brought forward and this one stays as it is.
      if (!(await commands.claimConnection(label, id))) {
        const where = "already open in another window. It is in front now.";
        return fail(`This connection is ${where}`, `“${name}” is ${where}`);
      }
      const info = stopped() ? null : await commands.connectConnection(id);
      if (info === null || stopped()) {
        // Stopped, and possibly open all the same: it was done a moment before.
        if (info) await commands.disconnectConnection(id);
        await commands.releaseConnection(label, id);
        set({ connectingId: null });
        return false;
      }
      useLastOpened.getState().opened(id);
      useCurrentDatabase.getState().set(id, connection.database);
      set((s) => ({
        openIds: [...s.openIds, id],
        versions: { ...s.versions, [id]: info.serverVersion },
        connectingId: null,
      }));
      return true;
    } catch (error) {
      await commands.releaseConnection(label, id).catch(() => undefined);
      if (stopped()) {
        set({ connectingId: null });
        return false;
      }
      const stop = hostKeyStop(error);
      if (stop?.kind === "unknown") {
        // Not a failure yet: the person decides whether this is the server they mean.
        set({ connectingId: null, hostKey: { connection, stop } });
        return false;
      }
      const why = errorMessage(error);
      return fail(why, `Could not connect to “${name}”: ${why}`);
    }
  }

  /**
   * Take the front connection off the screen: ask about staged edits (they are lost with the
   * tabs), keep what is open for next time, clear what the screen holds for it. `false` when the
   * person chose to stay.
   */
  async function leaveFront(verb: string, jobs?: "these"): Promise<boolean> {
    const id = get().activeConnectionId;
    if (!id) return true;
    if (!(await guardUnsaved(id, verb, undefined, jobs))) return false;
    // A switch is not "start over": the tabs come back when the connection does.
    await saveWorkspaceNow(id);
    usePaletteStore.getState().close();
    closeConnectionDialogs();
    useTabsStore.getState().closeAll();
    useBrowserStore.getState().setSchema(null);
    return true;
  }

  async function show(id: string) {
    set({ activeConnectionId: id, serverVersion: get().versions[id] ?? null });
    rememberAsLast(id);
    await restoreWorkspace(id);
  }

  return {
    activeConnectionId: null,
    openIds: [],
    versions: {},
    serverVersion: null,
    connectingId: null,
    error: null,
    failedId: null,
    failures: {},
    hostKey: null,

    connect: async (connection) => {
      const { id } = connection;
      if (get().connectingId === id) return;
      const wish = ++wishes;
      if (attempt) await get().cancelConnect();
      if (wish !== wishes) return;
      if (get().openIds.includes(id)) {
        await get().activate(id);
        return;
      }
      set((s) => ({
        connectingId: id,
        error: null,
        failedId: null,
        failures: Object.fromEntries(Object.entries(s.failures).filter(([key]) => key !== id)),
        hostKey: null,
      }));
      const mine: Attempt = { id, stopped: false, done: Promise.resolve() };
      const opening = open(connection, () => mine.stopped);
      mine.done = opening.then(() => undefined);
      attempt = mine;
      const opened = await opening;
      if (attempt === mine) attempt = null;
      if (!opened) return;
      // The connection that was in front waits in the strip. If the person wants to finish
      // something there first, or is in the middle of a dialog about it, the new one is open and
      // waits too.
      if (connectionDialogOpen()) return;
      if (!(await leaveFront("switch connection"))) return;
      await show(id);
    },

    cancelConnect: async () => {
      const stopping = attempt;
      if (!stopping) return;
      stopping.stopped = true;
      let over = false;
      const done = stopping.done.then(() => {
        over = true;
      });
      // The request to connect may not have arrived yet, so ask until there was one to stop.
      while (!over && !(await commands.cancelConnect(stopping.id).catch(() => true))) {
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      await done;
    },

    activate: async (id) => {
      if (id === get().activeConnectionId) return true;
      if (!get().openIds.includes(id)) return false;
      if (!(await leaveFront("switch connection"))) return false;
      await show(id);
      return true;
    },

    showConnections: async () => {
      if (!(await leaveFront("leave this connection"))) return false;
      set({ activeConnectionId: null, serverVersion: null });
      return true;
    },

    trustHostKey: async () => {
      const pending = get().hostKey;
      if (!pending) return;
      try {
        await commands.trustSshHost(pending.stop.fingerprint);
      } catch (error) {
        set({ hostKey: null, error: errorMessage(error), failedId: null });
        return;
      }
      set({ hostKey: null });
      await get().connect(pending.connection);
    },

    dismissHostKey: () => set({ hostKey: null }),

    closeConnection: async (id) => {
      if (!get().openIds.includes(id)) return true;
      const wasFront = id === get().activeConnectionId;
      // Another connection than the front one has no tabs here, but it can have jobs running.
      const go = wasFront
        ? await leaveFront("disconnect", "these")
        : await guardUnsaved(id, "disconnect", [], "these");
      if (!go) return false;
      const next = wasFront ? frontAfterClose(get().openIds, id) : get().activeConnectionId;
      set((s) => {
        const versions = Object.fromEntries(
          Object.entries(s.versions).filter(([key]) => key !== id),
        );
        return {
          openIds: s.openIds.filter((open) => open !== id),
          versions,
          ...(wasFront ? { activeConnectionId: null, serverVersion: null } : {}),
        };
      });
      queryClient.removeQueries({ queryKey: ["schema", id] });
      queryClient.removeQueries({ queryKey: ["data", id] });
      useCurrentDatabase.getState().forget(id);
      // Leaving on purpose: the next launch starts at the welcome screen.
      if (next === null) rememberAsLast(null);
      void commands.releaseConnection(windowLabel(), id).catch(() => undefined);
      void commands.disconnectConnection(id).catch(() => undefined);
      if (wasFront && next) await show(next);
      return true;
    },

    disconnect: async () => {
      const id = get().activeConnectionId;
      return id ? get().closeConnection(id) : true;
    },

    clearError: () => set({ error: null, failedId: null }),
  };
});
