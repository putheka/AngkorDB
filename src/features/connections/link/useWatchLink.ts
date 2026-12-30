import { useEffect } from "react";

import { useLink } from "@/features/connections/link/linkStore";
import { isConnectionLost } from "@/lib/errors";
import { queryClient } from "@/lib/queryClient";

/** Watch the front connection, and look at once when something hints that it is gone or back. */
export function useWatchLink(connectionId: string | null) {
  useEffect(() => useLink.getState().watch(connectionId), [connectionId]);

  useEffect(() => {
    // Back at the computer, or the network is back: worth trying again after it gave up.
    const back = () => {
      if (useLink.getState().link.state === "lost") void useLink.getState().look(true);
    };
    window.addEventListener("online", back);
    window.addEventListener("focus", back);
    // Something could not be read: no need to wait for the next look to know why.
    const stop = queryClient.getQueryCache().subscribe((event) => {
      if (event.type !== "updated" || event.action.type !== "error") return;
      const { link, look } = useLink.getState();
      if (link.state === "ok" && isConnectionLost(event.action.error)) void look();
    });
    return () => {
      window.removeEventListener("online", back);
      window.removeEventListener("focus", back);
      stop();
    };
  }, []);
}
