import { createContext } from "react";

import type { DbObject } from "@/bindings";

/** The table or other object the chosen row stands for, for what is said about its keys. */
export const ChosenObject = createContext<DbObject | null>(null);

/** Chooses a row by its value. */
export const ChooseRow = createContext<(value: string) => void>(() => undefined);
