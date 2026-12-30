import type { Target } from "@/features/settings/catalog";
import { commands } from "@/lib/ipc";

/** Read by the settings window, which may be open already. */
export const TARGET_KEY = "angkordb.settings.target";

/** Open the settings window at a setting or a section. */
export function openSetting(target: Target): void {
  localStorage.setItem(TARGET_KEY, target);
  void commands.openSettings();
}
