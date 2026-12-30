import { create } from "zustand";

import type { ConnectionConfig, ParsedConnectionUrl } from "@/bindings";

/** The dialogs about saved connections. They open over whatever is on screen, from any screen. */
interface WelcomeState {
  /** `"new"` = create, a connection = edit that one, `null` = closed. */
  dialog: "new" | ConnectionConfig | null;
  /** What a new connection starts with. It may hold a password, so it goes when the dialog does. */
  start: ParsedConnectionUrl | null;
  /** Open the form at the safe mode. */
  atSafeMode: boolean;
  deleting: ConnectionConfig | null;
  /** Why the last duplicate or delete failed. */
  problem: string | null;
  requestNewConnection: (start?: ParsedConnectionUrl) => void;
  edit: (connection: ConnectionConfig, atSafeMode?: boolean) => void;
  askDelete: (connection: ConnectionConfig) => void;
  setProblem: (problem: string | null) => void;
  done: () => void;
}

export const useWelcome = create<WelcomeState>()((set) => ({
  dialog: null,
  start: null,
  atSafeMode: false,
  deleting: null,
  problem: null,
  requestNewConnection: (start) => set({ dialog: "new", start: start ?? null }),
  edit: (dialog, atSafeMode = false) => set({ dialog, atSafeMode }),
  askDelete: (deleting) => set({ deleting }),
  setProblem: (problem) => set({ problem }),
  done: () => set({ dialog: null, start: null, atSafeMode: false, deleting: null }),
}));
