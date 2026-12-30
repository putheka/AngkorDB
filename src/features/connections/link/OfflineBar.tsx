import { UnplugIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { describeLink } from "@/features/connections/link/linkState";
import { useLink } from "@/features/connections/link/linkStore";

/** "Connection lost", what happens about it, and a way not to wait. */
export function OfflineBar() {
  const link = useLink((s) => s.link);
  const looking = useLink((s) => s.looking);
  const nextAt = useLink((s) => s.nextAt);
  const lost = link.state === "lost";

  // Counts down to the next try.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!lost || nextAt === null) return;
    const tick = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(tick);
  }, [lost, nextAt]);

  if (!lost) return null;
  const secondsLeft = nextAt === null ? 0 : Math.ceil((nextAt - now) / 1000);
  return (
    <div className="mx-2 mb-1.5 flex shrink-0 items-center gap-2.5 rounded-lg border border-warning/40 bg-warning/10 py-1.5 pr-1.5 pl-3 text-sm">
      <UnplugIcon aria-hidden className="size-4 shrink-0 text-warning" />
      <p className="min-w-0 flex-1 truncate" title={link.reason ?? undefined}>
        <span role="alert" className="font-medium">
          Connection lost.
        </span>{" "}
        <span className="text-muted-foreground">
          {describeLink(link, looking, secondsLeft)} Your tabs, rows and unsaved edits are still
          here.
        </span>
      </p>
      <Button
        size="sm"
        variant="outline"
        disabled={looking}
        onClick={() => void useLink.getState().look(true)}
      >
        Reconnect
      </Button>
    </div>
  );
}
