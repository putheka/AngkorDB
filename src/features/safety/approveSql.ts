import type { SafeMode } from "@/bindings";
import type { ApprovalRequest } from "@/features/safety/approval";
import { commands } from "@/lib/ipc";

/**
 * Before running SQL: in Confirm and Touch ID modes, ask when a statement changes data or
 * schema. `true` means go ahead (nothing to ask, or approved); `false` means the person said
 * no. A failure to read the SQL throws.
 */
export async function approveChangingSql(
  sql: string,
  options: {
    safeMode: SafeMode;
    connectionName: string;
    approve: (request: ApprovalRequest) => Promise<boolean>;
  },
): Promise<boolean> {
  const { safeMode, connectionName, approve } = options;
  if (safeMode !== "confirm" && safeMode !== "touch-id") return true;
  const changing = (await commands.classifySql(sql)).filter((s) => s.kind !== "read");
  if (changing.length === 0) return true;
  const shown = changing.slice(0, 5).map((s) => {
    const text = sql.slice(s.range.start, s.range.end).replace(/\s+/g, " ");
    return `${text.length > 80 ? `${text.slice(0, 80)}…` : text}`;
  });
  const more = changing.length - shown.length;
  return approve({
    title: `Run ${changing.length === 1 ? "a statement" : `${changing.length} statements`} that change ${connectionName}?`,
    lines: more > 0 ? [...shown, `and ${more} more`] : shown,
    reason: `run SQL that changes ${connectionName}`,
  });
}
