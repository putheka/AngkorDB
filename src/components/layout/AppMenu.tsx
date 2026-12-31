import { useQuery } from "@tanstack/react-query";
import { KeyboardIcon, MoreHorizontalIcon, RefreshCwIcon, Settings2Icon } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Shortcut } from "@/features/shortcuts/Shortcut";
import { commands } from "@/lib/ipc";
import { useShortcuts } from "@/stores/shortcuts";
import { useUpdates } from "@/stores/updates";

/**
 * The toolbar's "more" menu: what is about the app, not the connection. Keyboard shortcuts, a
 * check for a new version (the notice with the answer comes up in the window), the version.
 */
export function AppMenu() {
  const info = useQuery({ queryKey: ["app-info"], queryFn: () => commands.appInfo() });
  const kind = useUpdates((s) => s.status.kind);
  const check = useUpdates((s) => s.check);
  const busy = kind === "checking" || kind === "downloading" || kind === "ready";

  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm" aria-label="More">
              <MoreHorizontalIcon />
            </Button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent>More</TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="end" className="min-w-56">
        <DropdownMenuItem onSelect={() => void commands.openSettings()}>
          <Settings2Icon />
          Settings…
          <DropdownMenuShortcut>
            <Shortcut id="app.settings" />
          </DropdownMenuShortcut>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => useShortcuts.getState().openDialog()}>
          <KeyboardIcon />
          Keyboard shortcuts
          <DropdownMenuShortcut>
            <Shortcut id="app.shortcuts" />
          </DropdownMenuShortcut>
        </DropdownMenuItem>
        <DropdownMenuItem disabled={busy} onSelect={() => void check({ manual: true })}>
          <RefreshCwIcon className={kind === "checking" ? "animate-spin" : undefined} />
          {kind === "checking" ? "Checking…" : "Check for updates"}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuLabel
          className="font-normal text-muted-foreground"
          title={info.data ? `Build ${info.data.build}` : undefined}
        >
          {info.data
            ? `${info.data.name} v${info.data.version}`
            : info.isError
              ? "Version unknown"
              : "…"}
        </DropdownMenuLabel>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
