import { useEffect } from "react";

import { useConnections } from "@/features/connections/useConnections";

/**
 * Tell the page the environment of the connection in front, for the color between the panels
 * (`data-tint` in globals.css says how strong it is).
 */
export function useEnvironmentColor(activeId: string | null): void {
  const { data: connections = [] } = useConnections();
  const color = connections.find((c) => c.id === activeId)?.color ?? "none";
  useEffect(() => {
    const { dataset } = document.documentElement;
    if (color === "none") delete dataset["environment"];
    else dataset["environment"] = color;
    return () => {
      delete dataset["environment"];
    };
  }, [color]);
}
