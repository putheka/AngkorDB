import type { SafeMode } from "@/bindings";
import type { ApprovalRequest } from "@/features/safety/approval";
import { commands } from "@/lib/ipc";

/**
 * Before running SQL: in Confirm and Touch ID modes, ask when a statement changes data or
 * schema. `true` means go ahead (nothing to ask, or approved); `false` means the person said
 * no. A failure to read the SQL throws.
 *
 * Each script is classified on its own, as exactly the text that will be sent: joining scripts
 * first would let an unclosed quote or comment in one change how the next is read. All the
 * changing statements are asked about in one request.
 */
export async function approveChangingSql(
  scripts: string | readonly string[],
  options: {
    safeMode: SafeMode;
    connectionName: string;
    approve: (request: ApprovalRequest) => Promise<boolean>;
  },
): Promise<boolean> {
  const { safeMode, connectionName, approve } = options;
  if (safeMode !== "confirm" && safeMode !== "touch-id") return true;
  const changing: string[] = [];
  for (const sql of typeof scripts === "string" ? [scripts] : scripts) {
    for (const s of await commands.classifySql(sql)) {
      if (s.kind !== "read") changing.push(sql.slice(s.range.start, s.range.end));
    }
  }
  if (changing.length === 0) return true;
  const shown = changing.slice(0, 5).map((statement) => {
    const text = statement.replace(/\s+/g, " ");
    return `${text.length > 80 ? `${text.slice(0, 80)}…` : text}`;
  });
  const more = changing.length - shown.length;
  return approve({
    title: `Run ${changing.length === 1 ? "a statement" : `${changing.length} statements`} that change ${connectionName}?`,
    lines: more > 0 ? [...shown, `and ${more} more`] : shown,
    reason: `run SQL that changes ${connectionName}`,
  });
}
