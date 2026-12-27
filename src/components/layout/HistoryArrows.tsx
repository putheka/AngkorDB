import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import { useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { go, placesAhead, placesBehind, useNavigation } from "@/features/navigation/navigation";
import { shortcutLabel } from "@/features/shortcuts/labels";
import { useShortcut } from "@/features/shortcuts/registry";
import { tabTitle, useTabsStore } from "@/stores/tabs";

const HOLD_MS = 400;
const LISTED = 10;

/** One arrow: a click goes one place; holding it (or right-clicking) lists the last ten. */
function Arrow({ direction }: { direction: -1 | 1 }) {
  const history = useNavigation((s) => s.history);
  // The list depends on which tabs are open, too.
  useTabsStore((s) => s.tabs);
  const places = (direction < 0 ? placesBehind(history) : placesAhead(history)).slice(0, LISTED);
  const [open, setOpen] = useState(false);
  const held = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const back = direction < 0;
  const Icon = back ? ChevronLeftIcon : ChevronRightIcon;
  const label = back ? "Back" : "Forward";
  const command = back ? "nav.back" : "nav.forward";
  useShortcut(command, () => go(direction));

  return (
    <DropdownMenu open={open} onOpenChange={(next) => !next && setOpen(false)}>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={label}
          title={`${label} (${shortcutLabel(command)}); hold for the list`}
          disabled={places.length === 0}
          // The menu opens on a hold, not on the press.
          onPointerDown={(e) => {
            e.preventDefault();
            if (e.button !== 0) return;
            held.current = false;
            timer.current = setTimeout(() => {
              held.current = true;
              setOpen(true);
            }, HOLD_MS);
          }}
          onPointerUp={() => clearTimeout(timer.current)}
          onPointerLeave={() => clearTimeout(timer.current)}
          onClick={() => {
            if (!held.current) go(direction);
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            setOpen(true);
          }}
        >
          <Icon />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-56">
        {places.map((place, i) => (
          <DropdownMenuItem key={`${i}:${place.tab.id}`} onSelect={() => go(direction * (i + 1))}>
            <span className="truncate">{tabTitle(place.tab)}</span>
            {place.view && place.view.filter.applied.filters.length > 0 && (
              <span className="ml-auto text-xs text-muted-foreground">filtered</span>
            )}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function HistoryArrows() {
  return (
    <div className="flex shrink-0 items-center">
      <Arrow direction={-1} />
      <Arrow direction={1} />
    </div>
  );
}
