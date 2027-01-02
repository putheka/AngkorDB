import { CheckIcon, TriangleAlertIcon, XIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useConnections } from "@/features/connections/useConnections";
import { type Job, overall, titleOf } from "@/features/jobs/jobModel";
import { dismiss, nextStep, stop, useJobs } from "@/features/jobs/jobs";
import { useTaskbarProgress } from "@/features/jobs/taskbar";
import { errorDetails, errorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";

/** At the foot of the window while something runs, or while something that failed is not read. */
export function JobsButton() {
  const jobs = useJobs((s) => s.jobs);
  const open = useJobs((s) => s.open);
  const setOpen = useJobs((s) => s.setOpen);
  const running = jobs.filter((job) => job.state === "running").length;
  useTaskbarProgress(running > 0 ? overall(jobs) : undefined);
  if (jobs.length === 0) return null;
  const failed = jobs.filter((job) => job.state === "failed").length;
  const label =
    running > 0
      ? `${running} running`
      : failed > 0
        ? `${failed} failed`
        : `${jobs.length} finished`;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        aria-label={`Jobs: ${label}`}
        className="-mx-1.5 flex h-5 shrink-0 items-center gap-1.5 rounded px-1.5 tabular-nums outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
      >
        {running > 0 ? (
          <Ring fraction={overall(jobs)} />
        ) : failed > 0 ? (
          <TriangleAlertIcon aria-hidden className="size-3.5 text-destructive" />
        ) : (
          <CheckIcon aria-hidden className="size-3.5 text-success" />
        )}
        {label}
      </PopoverTrigger>
      <PopoverContent side="top" align="start" className="w-96 max-w-[calc(100vw-1rem)] gap-0 p-0">
        <h2 className="border-b px-3 py-2 font-medium">Jobs</h2>
        <ul className="flex max-h-[min(24rem,60vh)] flex-col divide-y overflow-y-auto">
          {jobs.map((job) => (
            <Row key={job.id} job={job} />
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}

const RADIUS = 6;
const LENGTH = 2 * Math.PI * RADIUS;

/** How far it is; a turning quarter when nobody can tell. */
function Ring({ fraction }: { fraction: number | null }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 16 16"
      className={cn("size-3.5 -rotate-90", fraction === null && "animate-spin")}
      fill="none"
      strokeWidth={2.5}
    >
      <circle cx={8} cy={8} r={RADIUS} className="stroke-muted-foreground/30" />
      <circle
        cx={8}
        cy={8}
        r={RADIUS}
        className="stroke-primary"
        strokeLinecap="round"
        strokeDasharray={LENGTH}
        strokeDashoffset={LENGTH * (1 - Math.max(0.04, fraction ?? 0.25))}
      />
    </svg>
  );
}

function Row({ job }: { job: Job }) {
  const { data: connections = [] } = useConnections();
  const setOpen = useJobs((s) => s.setOpen);
  const running = job.state === "running";
  const nameOf = (id: string | undefined) => connections.find((c) => c.id === id)?.name;
  const where = [nameOf(job.connectionId), nameOf(job.otherConnectionId)]
    .filter((name, i, all) => name !== undefined && all.indexOf(name) === i)
    .join(" and ");
  const next = running && job.tabId === undefined ? null : nextStep(job);
  const title = titleOf(job);
  return (
    <li className="flex flex-col gap-1.5 px-3 py-2 text-xs">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p
            className={cn("truncate font-medium", job.state === "failed" && "text-destructive")}
            title={title}
          >
            {title}
          </p>
          <p className="truncate text-muted-foreground tabular-nums">
            {[where, job.text].filter(Boolean).join(" · ")}
          </p>
        </div>
        {next && (
          <Button
            size="xs"
            variant="outline"
            onClick={() => {
              next.run();
              setOpen(false);
              if (!running) dismiss([job.id]);
            }}
          >
            {next.label}
          </Button>
        )}
        {running ? (
          <Button
            size="xs"
            variant="outline"
            aria-label={`Stop: ${title}`}
            onClick={() => void stop(job).catch(() => undefined)}
          >
            Stop
          </Button>
        ) : (
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={`Dismiss: ${title}`}
            title="Dismiss"
            onClick={() => dismiss([job.id])}
          >
            <XIcon />
          </Button>
        )}
      </div>
      {running && job.fraction !== null && (
        <div
          role="progressbar"
          aria-label={title}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(job.fraction * 100)}
          className="h-1 overflow-hidden rounded-full bg-muted"
        >
          <div
            className="h-full origin-left bg-primary"
            style={{ transform: `scaleX(${job.fraction})` }}
          />
        </div>
      )}
      {job.error && (
        <div className="break-words select-text">
          <p>{errorMessage(job.error)}</p>
          {errorDetails(job.error).map((line) => (
            <p key={line} className="text-muted-foreground">
              {line}
            </p>
          ))}
        </div>
      )}
      {!running && job.notes.length > 0 && (
        <ul className="max-h-28 overflow-y-auto rounded-md border p-1.5 font-mono break-words text-muted-foreground select-text">
          {job.notes.map((note, i) => (
            <li key={i}>{note}</li>
          ))}
        </ul>
      )}
    </li>
  );
}
