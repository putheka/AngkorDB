import { createContext } from "react";

import type { SettingId } from "@/features/settings/catalog";

/** The setting ⌘K sent the person to: marked, and its control ready to use. A new object asks again. */
export const AskedFor = createContext<{ id: SettingId } | null>(null);
