import { CompareDialog } from "@/features/compare/CompareDialog";
import { useCompareDialog } from "@/stores/compareDialog";

/** Shows the Compare data dialog when something asked for it (the sidebar, ⌘K). */
export function CompareHost({ connectionId }: { connectionId: string }) {
  const seed = useCompareDialog((s) => s.seed);
  const close = useCompareDialog((s) => s.close);
  if (!seed) return null;
  return (
    <CompareDialog
      key={`${seed.schema}.${seed.table}`}
      connectionId={connectionId}
      seed={seed}
      onClose={close}
    />
  );
}
