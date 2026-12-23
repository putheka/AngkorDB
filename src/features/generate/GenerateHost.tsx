import { GenerateDialog } from "@/features/generate/GenerateDialog";
import { useGenerateDialog } from "@/stores/generateDialog";

/** Shows the Generate rows dialog when something asked for it (a table, the sidebar, ⌘K). */
export function GenerateHost({ connectionId }: { connectionId: string }) {
  const seed = useGenerateDialog((s) => s.seed);
  const close = useGenerateDialog((s) => s.close);
  if (!seed) return null;
  return (
    <GenerateDialog
      key={`${seed.schema}.${seed.table}`}
      connectionId={connectionId}
      seed={seed}
      onClose={close}
    />
  );
}
