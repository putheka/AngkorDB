import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import type { FieldValues } from "@/features/query/fields/fields";
import { forget, readMemory, remember, type FieldMemory } from "@/features/query/fields/memory";

interface FieldMemoryState {
  bySaved: FieldMemory;
  /** After a run: the fields it had. The others keep what they have. */
  remember: (savedId: number, values: FieldValues) => void;
  /** Just saved: these and nothing from before. */
  startWith: (savedId: number, values: FieldValues) => void;
  /** It was deleted, and what was typed for it goes too. */
  forget: (savedId: number) => void;
}

/** What the fields of each saved query had when it last ran. Only on this computer. */
export const useFieldMemory = create<FieldMemoryState>()(
  persist(
    (set) => ({
      bySaved: {},
      remember: (savedId, values) =>
        set((state) => ({ bySaved: remember(state.bySaved, savedId, values) })),
      startWith: (savedId, values) =>
        set((state) => ({
          bySaved: remember(forget(state.bySaved, savedId), savedId, values),
        })),
      forget: (savedId) => set((state) => ({ bySaved: forget(state.bySaved, savedId) })),
    }),
    {
      name: "angkordb.fields",
      version: 1,
      storage: createJSONStorage(() => localStorage),
      partialize: ({ bySaved }) => ({ bySaved }),
      merge: (saved, current) => ({ ...current, bySaved: readMemory(saved) }),
    },
  ),
);
