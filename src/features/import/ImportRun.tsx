import { useQuery } from "@tanstack/react-query";
import { CheckIcon, Loader2Icon, TriangleAlertIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { DialogFooter } from "@/components/ui/dialog";
import { errorsText, progressOf } from "@/features/import/importOptions";
import { errorDetails, errorMessage } from "@/lib/errors";
import { commands } from "@/lib/ipc";

interface Props {
  jobId: string;
  /** To the file and its columns, to change something and try again. */
  onBack: () => void;
  onClose: () => void;
}

/** An import on its way, and how it ended. */
export function ImportRun({ jobId, onBack, onClose }: Props) {
  const status = useQuery({
    queryKey: ["import", jobId],
    queryFn: () => commands.importStatus(jobId),
    // Keep asking when the window is in the background: an import goes on there.
    refetchIntervalInBackground: true,
    refetchInterval: (query) =>
      !query.state.data || query.state.data.state === "running" ? 250 : false,
    retry: false,
  });
  const running = !status.isError && (!status.data || status.data.state === "running");
  const finished = status.data && status.data.state !== "running" ? status.data : null;
  const progress = status.data ? progressOf(status.data) : null;

  return (
    <>
      <div className="flex flex-col gap-3" aria-live="polite">
        <div
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round((progress?.fraction ?? 0) * 100)}
          className="h-2 overflow-hidden rounded-full bg-muted"
        >
          <div
            className="h-full rounded-full bg-primary transition-[width]"
            style={{ width: `${(progress?.fraction ?? 0) * 100}%` }}
          />
        </div>
        <p className="flex items-center gap-2 text-sm">
          {running && <Loader2Icon className="size-4 animate-spin" />}
          {finished?.state === "done" && <CheckIcon className="size-4 text-success" />}
          <span>
            {finished?.state === "done" &&
              `Done · ${Math.round(finished.rowsWritten ?? 0).toLocaleString("en-US")} rows written${
                (finished.rowsSkipped ?? 0) > 0
                  ? `, ${Math.round(finished.rowsSkipped ?? 0).toLocaleString("en-US")} skipped`
                  : ""
              } · `}
            {finished?.state === "cancelled" && "Stopped, nothing was kept · "}
            {finished?.state === "failed" && "Failed, nothing was kept · "}
            {progress?.text ?? "Starting…"}
          </span>
        </p>
        {finished?.state === "failed" && finished.error && <Failure error={finished.error} />}
        {status.data && status.data.errors.length > 0 && (
          <div className="flex flex-col gap-1.5">
            <p className="flex items-center gap-1.5 text-xs font-medium">
              <TriangleAlertIcon className="size-3.5 text-warning" />
              {finished?.state === "done" ? "Rows that were left out" : "The row that failed"}
            </p>
            <ul className="max-h-48 overflow-auto rounded-md border p-2 font-mono text-xs select-text">
              {status.data.errors.map((e, i) => (
                <li key={i}>
                  <span className="text-muted-foreground">{e.at}:</span> {e.message}
                </li>
              ))}
              {status.data.moreErrors && <li className="text-muted-foreground">… and more</li>}
            </ul>
            <button
              type="button"
              className="self-start text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
              onClick={() =>
                void navigator.clipboard.writeText(errorsText(status.data)).catch(() => undefined)
              }
            >
              Copy the list
            </button>
          </div>
        )}
        {status.isError && <Failure error={status.error} />}
      </div>

      <DialogFooter data-settled>
        {running ? (
          <>
            <Button
              type="button"
              variant="outline"
              onClick={() => void commands.cancelImport(jobId)}
            >
              Stop
            </Button>
            <Button type="button" onClick={onClose}>
              Run in background
            </Button>
          </>
        ) : (
          <>
            {finished?.state !== "done" && (
              <Button type="button" variant="outline" onClick={onBack}>
                Back to the file
              </Button>
            )}
            <Button type="button" onClick={onClose}>
              Close
            </Button>
          </>
        )}
      </DialogFooter>
    </>
  );
}

export function Failure({ error }: { error: unknown }) {
  return (
    <div role="alert" className="text-xs">
      <p className="font-medium text-destructive">{errorMessage(error)}</p>
      {errorDetails(error).map((line) => (
        <p key={line} className="text-muted-foreground">
          {line}
        </p>
      ))}
    </div>
  );
}
