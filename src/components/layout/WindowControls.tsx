import { getCurrentWindow } from "@tauri-apps/api/window";
import { CopyIcon, MinusIcon, SquareIcon, XIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { cn } from "@/lib/utils";

/** Runs `act` on the window of this page; in a plain browser there is none. */
function onWindow(act: (window: ReturnType<typeof getCurrentWindow>) => Promise<unknown>) {
  try {
    void act(getCurrentWindow()).catch(() => undefined);
  } catch {
    // Browser dev mode.
  }
}

function useMaximized(): boolean {
  const [maximized, setMaximized] = useState(false);
  useEffect(() => {
    const ask = () => onWindow((window) => window.isMaximized().then(setMaximized));
    ask();
    window.addEventListener("resize", ask);
    return () => window.removeEventListener("resize", ask);
  }, []);
  return maximized;
}

/**
 * Minimize, maximize and close, for Windows: the app draws its own title bar there. As everywhere
 * on Windows they fill the corner, so the close button is hit by throwing the pointer at it.
 */
export function WindowControls() {
  const maximized = useMaximized();
  const shape =
    "flex h-11 w-11 items-center justify-center text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset [&_svg]:size-3.5";
  const plain = cn(shape, "hover:bg-accent hover:text-foreground");
  return (
    <div className="-mr-2.5 ml-1 flex self-start" role="group" aria-label="Window">
      <button
        type="button"
        aria-label="Minimize"
        className={plain}
        onClick={() => onWindow((window) => window.minimize())}
      >
        <MinusIcon />
      </button>
      <button
        type="button"
        aria-label={maximized ? "Restore" : "Maximize"}
        className={plain}
        onClick={() => onWindow((window) => window.toggleMaximize())}
      >
        {maximized ? <CopyIcon className="-scale-x-100" /> : <SquareIcon />}
      </button>
      <button
        type="button"
        aria-label="Close window"
        className={cn(shape, "hover:bg-destructive hover:text-white")}
        onClick={() => onWindow((window) => window.close())}
      >
        <XIcon />
      </button>
    </div>
  );
}
