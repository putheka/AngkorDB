import { useCallback } from "react";
import { create } from "zustand";

import type { ConnectionConfig, SafeMode } from "@/bindings";
import { isCareful } from "@/features/connections/environment";
import { useConnections } from "@/features/connections/useConnections";
import { commands, isAppError } from "@/lib/ipc";

/** One thing that will happen, with what is known about it. */
export interface ApprovalLine {
  text: string;
  /** Said in the warning color, at once. */
  warning?: string;
  /** Sentences that take a moment to find out. The question doesn't wait for them. */
  details?: Promise<string[]>;
}

/** What the person is about to approve. */
export interface ApprovalRequest {
  /** "Save changes to Production?" */
  title: string;
  /** What will happen, one line each. */
  lines: (string | ApprovalLine)[];
  /** It throws data away for good (a drop, a write with no WHERE). See `approveWrite`. */
  ruinous?: boolean;
  /** What the button says, when it should name what it writes to. Without it: "Continue". */
  confirm?: string;
  /** For the Touch ID sheet, which finishes "AngkorDB is trying to …": "save changes to Production". */
  reason: string;
}

/** A question on the screen. */
export interface Question extends ApprovalRequest {
  /** Yes takes holding the button, or typing this word. `null`: a click will do. */
  hold: string | null;
}

interface ApprovalState {
  request: Question | null;
  ask: (request: Question) => Promise<boolean>;
  answer: (approved: boolean) => void;
}

let waiting: ((approved: boolean) => void) | null = null;

/** The confirm dialog (Confirm mode). `WriteApprovalDialog` shows it. */
export const useApprovalStore = create<ApprovalState>()((set) => ({
  request: null,
  ask: (request) =>
    new Promise((resolve) => {
      waiting?.(false); // a new question replaces an unanswered one
      waiting = resolve;
      set({ request });
    }),
  answer: (approved) => {
    const done = waiting;
    waiting = null;
    set({ request: null });
    done?.(approved);
  },
}));

/**
 * Ask before something changes data, as the connection's safe mode says (ANG-25):
 *
 * - **off**: yes.
 * - **confirm**: a dialog.
 * - **touch-id**: the macOS sheet (Touch ID or the Mac password). Cancelling is "no"; any other
 *   failure (no password set, too many tries) is thrown.
 * - **read-only**: yes. Nothing is stopped here: the server refuses the write.
 *
 * What is `ruinous` on production takes more than a click (ANG-190): the button has to be held, or
 * the name of the connection typed. That comes before the Touch ID sheet, never instead of it.
 * With the safe mode off nothing is asked, as the person chose.
 *
 * This guards against accidents. The app asks itself, so it is not a lock against someone with
 * access to the machine.
 */
export async function approveWrite(
  mode: SafeMode,
  request: ApprovalRequest,
  connection?: Pick<ConnectionConfig, "name" | "color">,
): Promise<boolean> {
  const hold = request.ruinous && connection && isCareful(connection) ? connection.name : null;
  const ask = () => useApprovalStore.getState().ask({ ...request, hold });
  if (mode === "confirm") return ask();
  if (mode === "touch-id") {
    if (hold !== null && !(await ask())) return false;
    try {
      await commands.authenticateUser(request.reason);
      return true;
    } catch (error) {
      if (isAppError(error) && error.code === "CANCELLED") return false;
      throw error;
    }
  }
  return true;
}

/** The safe mode of a connection and `approveWrite` bound to it. */
export function useWriteApproval(connectionId: string) {
  const { data: connections = [] } = useConnections();
  const connection = connections.find((c) => c.id === connectionId);
  const mode = connection?.safeMode ?? "off";
  const approve = useCallback(
    (request: ApprovalRequest) => approveWrite(mode, request, connection),
    [mode, connection],
  );
  return { mode, connection, name: connection?.name ?? "this database", approve };
}
