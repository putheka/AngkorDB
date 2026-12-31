import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import type { CheckRequest } from "@/bindings";
import { commands } from "@/lib/ipc";

/** How long the choices rest before the server is asked: a type is typed letter by letter. */
const REST_MS = 250;

/**
 * What would happen to the values of the file with these choices. While it is asked again, the
 * answer to the choices before stays, with `fresh` off.
 */
export function useImportCheck(connectionId: string, request: CheckRequest | null) {
  const wanted = request === null ? null : JSON.stringify(request);
  const [rested, setRested] = useState(wanted);
  useEffect(() => {
    const timer = setTimeout(() => setRested(wanted), REST_MS);
    return () => clearTimeout(timer);
  }, [wanted]);

  const query = useQuery({
    queryKey: ["import-check", connectionId, rested],
    enabled: rested !== null,
    placeholderData: keepPreviousData,
    retry: false,
    staleTime: 0,
    gcTime: 0,
    queryFn: async () => {
      const asked = JSON.parse(rested ?? "") as CheckRequest;
      const { target } = asked;
      const pairs =
        target.kind === "existing"
          ? target.mapping
          : target.columns.map((c) => ({ source: c.source, column: c.name }));
      return { check: await commands.checkImport(connectionId, asked), pairs };
    },
  });
  const settled = wanted !== null && wanted === rested;
  return {
    /** With the columns it is about: they are not the ones on screen for a moment. */
    result: wanted === null ? undefined : query.data,
    fresh: settled && !query.isPlaceholderData && query.data !== undefined,
    error: settled && query.isError ? query.error : null,
  };
}
