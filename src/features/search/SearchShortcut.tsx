import { useShortcut } from "@/features/shortcuts/registry";
import { useCurrentSchema } from "@/features/sidebar/useSchema";
import { openSearch } from "@/features/search/searchTabs";

/** ⌥⌘F: search the schema in front of the sidebar. It draws nothing. */
export function SearchShortcut({ connectionId }: { connectionId: string }) {
  const { schema } = useCurrentSchema(connectionId);
  useShortcut("search.everywhere", () => (schema ? openSearch(schema) : false), {
    enabled: schema !== null,
  });
  return null;
}
