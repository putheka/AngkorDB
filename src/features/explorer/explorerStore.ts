import { create } from "zustand";

import { groupKey } from "@/features/explorer/explorerRows";

interface ExplorerState {
  /** Keys of the rows the person closed. Kept here so hiding the explorer doesn't open them. */
  closed: ReadonlySet<string>;
  toggle: (key: string) => void;
  /** Open (`true`) or close a row, whatever it is now. */
  setOpen: (key: string, open: boolean) => void;
}

const withKey = (closed: ReadonlySet<string>, key: string, open: boolean) => {
  const next = new Set(closed);
  if (open) next.delete(key);
  else next.add(key);
  return { closed: next };
};

export const useExplorer = create<ExplorerState>()((set) => ({
  // Tables and views are what people come for; the rest waits closed, one click away.
  closed: new Set([
    groupKey("functions"),
    groupKey("sequences"),
    groupKey("types"),
    "section:recent",
    "section:saved",
  ]),
  toggle: (key) => set((s) => withKey(s.closed, key, s.closed.has(key))),
  setOpen: (key, open) => set((s) => withKey(s.closed, key, open)),
}));
