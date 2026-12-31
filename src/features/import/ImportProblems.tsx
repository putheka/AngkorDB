import { TriangleAlertIcon } from "lucide-react";

import type { ImportCheck, ImportProblem } from "@/bindings";
import { Button } from "@/components/ui/button";
import { problemText } from "@/features/import/checkWords";

interface Props {
  check: ImportCheck;
  /** Columns of the table that must be filled and that nothing goes to. */
  required: string[];
  skipBadRows: boolean;
  onSkipBadRows: (skip: boolean) => void;
  /** For a new table: this column can be text instead. */
  onMakeText?: (problem: ImportProblem) => void;
}

/** What will not go in as it is, counted, with the first of each and what can be done. */
export function ImportProblems({ check, required, skipBadRows, onSkipBadRows, onMakeText }: Props) {
  const { problems } = check;
  if (problems.length === 0 && required.length === 0) return null;
  return (
    <section
      aria-label="What needs a look"
      className="flex flex-col gap-2 rounded-md border border-warning/50 bg-warning/10 p-3 text-xs"
    >
      {required.map((name) => (
        <p key={name} className="flex items-center gap-1.5 font-medium">
          <TriangleAlertIcon className="size-3.5 shrink-0 text-warning" aria-hidden />
          {name} can't be empty, and no column of the file goes there
        </p>
      ))}
      {problems.map((problem) => (
        <div key={`${problem.column}:${problem.kind}`} className="flex items-start gap-1.5">
          <TriangleAlertIcon className="mt-px size-3.5 shrink-0 text-warning" aria-hidden />
          <div className="min-w-0 flex-1">
            <p className="font-medium">{problemText(problem, check)}</p>
            <p className="truncate text-muted-foreground select-text">
              {problem.samples.map((sample, i) => (
                <span key={sample.at}>
                  {i > 0 && ", "}
                  {sample.at}
                  {sample.value !== null && (
                    <>
                      : <span className="font-mono text-foreground">{sample.value}</span>
                    </>
                  )}
                </span>
              ))}
              {(problem.rows ?? 0) > problem.samples.length && ", …"}
            </p>
          </div>
          {onMakeText && problem.kind === "invalid" && (
            <Button type="button" variant="outline" size="xs" onClick={() => onMakeText(problem)}>
              Make it text
            </Button>
          )}
        </div>
      ))}
      {problems.length > 0 && (
        <label className="flex items-center gap-2 border-t border-warning/30 pt-2">
          <input
            type="checkbox"
            checked={skipBadRows}
            onChange={(e) => onSkipBadRows(e.target.checked)}
          />
          Leave out the rows that can't be written
        </label>
      )}
    </section>
  );
}
