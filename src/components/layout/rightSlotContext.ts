import { createContext } from "react";

/** The element at the window's right edge that `RightPanel` draws into. */
export const RightSlotContext = createContext<HTMLElement | null>(null);
