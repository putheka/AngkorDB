import { useQuery } from "@tanstack/react-query";
import {
  AppWindowIcon,
  KeyboardIcon,
  MoreHorizontalIcon,
  PlusIcon,
  RefreshCwIcon,
  Settings2Icon,
} from "lucide-react";
import { useState } from "react";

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
import { runCommand, useShortcut } from "@/features/shortcuts/registry";
import { Shortcut } from "@/features/shortcuts/Shortcut";
import { commands } from "@/lib/ipc";
import { WINDOWS } from "@/lib/platform";
import { useShortcuts } from "@/stores/shortcuts";
import { useUpdates } from "@/stores/updates";

/**
 * The toolbar's "more" menu: what is about the app, not the connection. Keyboard shortcuts, a
 * check for a new version (the notice with the answer comes up in the window), the version. On
 * Windows there is no menu bar, so what is only there on a Mac is here too, and F10 opens it.
 */
export function AppMenu() {
  const info = useQuery({ queryKey: ["app-info"], queryFn: () => commands.appInfo() });
  const kind = useUpdates((s) => s.status.kind);
  const check = useUpdates((s) => s.check);
  const busy = kind === "checking" || kind === "downloading" || kind === "ready";

  const [open, setOpen] = useState(false);
  useShortcut("app.menu", () => setOpen(true), { enabled: WINDOWS });

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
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
        {WINDOWS && (
          <>
            <DropdownMenuItem onSelect={() => void runCommand("app.newWindow")}>
              <AppWindowIcon />
              New window
              <DropdownMenuShortcut>
                <Shortcut id="app.newWindow" />
              </DropdownMenuShortcut>
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => void runCommand("app.newConnection")}>
              <PlusIcon />
              New connection…
              <DropdownMenuShortcut>
                <Shortcut id="app.newConnection" />
              </DropdownMenuShortcut>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
          </>
        )}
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
