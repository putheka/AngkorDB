import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import type { QueryField } from "@/bindings";
import { mayHaveFields } from "@/features/query/fields/fields";
import { commands } from "@/lib/ipc";

const NONE: QueryField[] = [];
/** The typing has to rest this long before the text is looked at. */
const REST = 250;

/** The fields in the text of a query tab. While it is being typed: those of a moment ago. */
export function useQueryFields(connectionId: string, text: string): QueryField[] {
  const [rested, setRested] = useState(text);
  useEffect(() => {
    const timer = setTimeout(() => setRested(text), REST);
    return () => clearTimeout(timer);
  }, [text]);
  const enabled = mayHaveFields(rested);
  const { data } = useQuery({
    // Under "schema": a type may have changed with it.
    queryKey: ["schema", connectionId, "query-fields", rested],
    queryFn: () => commands.queryFields(connectionId, rested),
    enabled,
    placeholderData: keepPreviousData,
    gcTime: 30_000,
    retry: false,
  });
  return enabled ? (data ?? NONE) : NONE;
}
