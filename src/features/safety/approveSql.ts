import type { FieldValue, SafeMode } from "@/bindings";
import { inWords } from "@/features/query/fields/fields";
import type { ApprovalLine, ApprovalRequest } from "@/features/safety/approval";
import {
  changingStatements,
  impactLines,
  pickShown,
  type ChangingStatement,
} from "@/features/safety/impact";
import { commands } from "@/lib/ipc";
import { cutText } from "@/lib/cutText";

const MAX_SHOWN = 5;

/**
 * Before running SQL: in Confirm and Touch ID modes, ask when a statement changes data or
 * schema. `true` means go ahead (nothing to ask, or approved); `false` means the person said
 * no. A failure to read the SQL throws.
 *
 * Each script is classified on its own, as exactly the text that will be sent: joining scripts
 * first would let an unclosed quote or comment in one change how the next is read. All the
 * changing statements are asked about in one request.
 *
 * The dialog opens at once; about how many rows each UPDATE and DELETE touches follows when the
 * server has said (ANG-189). It is asked on the tab's own connection, where the SQL will run.
 */
export async function approveChangingSql(
  scripts: string | readonly string[],
  options: {
    connectionId: string;
    tabId: string;
    safeMode: SafeMode;
    connectionName: string;
    /** The values of the `:name` fields in it. */
    fields?: FieldValue[];
    approve: (request: ApprovalRequest) => Promise<boolean>;
  },
): Promise<boolean> {
  const { connectionId, tabId, safeMode, connectionName, fields = [], approve } = options;
  if (safeMode !== "confirm" && safeMode !== "touch-id") return true;
  const texts = typeof scripts === "string" ? [scripts] : [...scripts];
  const changing: ChangingStatement[] = [];
  for (const [index, sql] of texts.entries()) {
    changing.push(...changingStatements(index, sql, await commands.classifySql(sql)));
  }
  if (changing.length === 0) return true;

  // The Touch ID sheet has room for one sentence, so only the dialog gets the numbers.
  const estimates =
    safeMode === "confirm" && changing.some((s) => s.countable)
      ? commands.estimateWrites(connectionId, tabId, texts, fields)
      : null;
  // Handled where it is shown; this one keeps a failure from being reported as unhandled.
  estimates?.catch(() => undefined);

  const shown = pickShown(changing, MAX_SHOWN).map((statement): ApprovalLine => {
    const text = statement.text.replace(/\s+/g, " ");
    return {
      text: cutText(text, 80),
      warning: statement.missingWhere ? "No WHERE: this can touch every row." : undefined,
      details: !statement.countable
        ? undefined
        : estimates
            ?.then((all) =>
              all.find((e) => e.script === statement.script && e.start === statement.start),
            )
            .then((found) => (found ? impactLines(found.outcome) : []))
            .catch(() => ["Can't estimate the rows."]),
    };
  });
  const more = changing.length - shown.length;
  const everyRow = changing.some((s) => s.missingWhere);
  return approve({
    title: `Run ${changing.length === 1 ? "a statement" : `${changing.length} statements`} that change${changing.length === 1 ? "s" : ""} ${connectionName}?`,
    ruinous: changing.some((s) => s.ruinous),
    lines: [
      ...shown,
      ...(more > 0 ? [`and ${more} more`] : []),
      ...(fields.length > 0 ? [`With ${inWords(fields)}`] : []),
    ],
    confirm: `Run on ${connectionName}`,
    reason: `run SQL that changes ${connectionName}${everyRow ? ", with no WHERE: it can touch every row" : ""}`,
  });
}
