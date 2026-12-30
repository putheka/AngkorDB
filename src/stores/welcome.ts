import { create } from "zustand";

import type { ConnectionConfig, ParsedConnectionUrl } from "@/bindings";

/** The dialogs about saved connections. They open over whatever is on screen, from any screen. */
interface WelcomeState {
  /** `"new"` = create, a connection = edit that one, `null` = closed. */
  dialog: "new" | ConnectionConfig | null;
  /** What a new connection starts with. It may hold a password, so it goes when the dialog does. */
  start: ParsedConnectionUrl | null;
  deleting: ConnectionConfig | null;
  /** Why the last duplicate or delete failed. */
  problem: string | null;
  requestNewConnection: (start?: ParsedConnectionUrl) => void;
  edit: (connection: ConnectionConfig) => void;
  askDelete: (connection: ConnectionConfig) => void;
  setProblem: (problem: string | null) => void;
  done: () => void;
}

export const useWelcome = create<WelcomeState>()((set) => ({
  dialog: null,
  start: null,
  deleting: null,
  problem: null,
  requestNewConnection: (start) => set({ dialog: "new", start: start ?? null }),
  edit: (dialog) => set({ dialog }),
  askDelete: (deleting) => set({ deleting }),
  setProblem: (problem) => set({ problem }),
  done: () => set({ dialog: null, start: null, deleting: null }),
}));
