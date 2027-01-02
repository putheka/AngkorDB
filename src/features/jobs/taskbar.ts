import { useEffect } from "react";

import { inNativeApp } from "@/lib/native";
import { WINDOWS } from "@/lib/platform";

/**
 * How far the running jobs are, on the app's button in the taskbar of Windows. `undefined`: none
 * runs; `null`: nobody can tell how far.
 */
export function useTaskbarProgress(fraction: number | null | undefined) {
  const percent = typeof fraction === "number" ? Math.round(fraction * 100) : fraction;
  useEffect(() => {
    if (!WINDOWS || !inNativeApp()) return;
    void (async () => {
      const { getCurrentWindow, ProgressBarStatus } = await import("@tauri-apps/api/window");
      await getCurrentWindow().setProgressBar(
        percent === undefined
          ? { status: ProgressBarStatus.None }
          : percent === null
            ? { status: ProgressBarStatus.Indeterminate }
            : { status: ProgressBarStatus.Normal, progress: percent },
      );
    })().catch(() => undefined);
  }, [percent]);
}
