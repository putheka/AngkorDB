import { createContext } from "react";

/**
 * Whether the half of the window this is in has the focus (ANG-146). With one tab in sight, and
 * outside of the tabs, always. A half without it keeps what it shows, but shortcuts are not for it.
 */
export const HalfFocus = createContext(true);
