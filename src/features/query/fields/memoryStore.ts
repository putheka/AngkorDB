import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import type { FieldValues } from "@/features/query/fields/fields";
import { readMemory, remember, type FieldMemory } from "@/features/query/fields/memory";

interface FieldMemoryState {
  bySaved: FieldMemory;
  remember: (savedId: number, values: FieldValues) => void;
}

/** What the fields of each saved query had when it last ran. Only on this computer. */
export const useFieldMemory = create<FieldMemoryState>()(
  persist(
    (set) => ({
      bySaved: {},
      remember: (savedId, values) =>
        set((state) => ({ bySaved: remember(state.bySaved, savedId, values) })),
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
