import { BusyLabel } from "@/components/BusyLabel";
import { CheckIcon, TriangleAlertIcon } from "lucide-react";

import type { SshTestResult } from "@/bindings";
import { Button } from "@/components/ui/button";
import { hostKeyStop, type HostKeyStop } from "@/features/connections/hostKey";
import { HostKeyDetails } from "@/features/connections/HostKeyDialog";
import { errorDetails, errorMessage } from "@/lib/errors";

/** The SSH login works; can that server also reach the database? */
export function SshAnswer({ test, address }: { test: SshTestResult; address: string }) {
  return (
    <div className="flex flex-col gap-1">
      <p className="flex items-center gap-2 text-success">
        <CheckIcon className="size-4" />
        SSH login works · host key {test.fingerprint || "known"}
      </p>
      {test.reachesDatabase ? (
        <p className="pl-6 text-xs text-muted-foreground">The SSH server can reach {address}.</p>
      ) : (
        <p className="flex items-start gap-2 pl-0.5 text-xs text-warning">
          <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0" />
          {test.databaseProblem ?? "The SSH server can't reach the database."}
        </p>
      )}
    </div>
  );
}

/** A failed test: a new SSH host key asks to be trusted; anything else is shown as an error. */
export function TestFailure({
  error,
  busy,
  onTrust,
}: {
  error: unknown;
  busy: boolean;
  onTrust: (stop: HostKeyStop) => void;
}) {
  if (error === null || error === undefined) return null;
  const stop = hostKeyStop(error);
  if (stop?.kind !== "unknown") return <ErrorNote error={error} />;
  return (
    <div role="alert" className="flex flex-col gap-2">
      <p className="flex items-start gap-2 text-warning">
        <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" />
        {stop.message}
      </p>
      <HostKeyDetails summary={stop.summary} fingerprint={stop.fingerprint} />
      <div>
        <Button type="button" size="sm" disabled={busy} onClick={() => onTrust(stop)}>
          <BusyLabel busy={busy} working="Working…">
            Trust and test again
          </BusyLabel>
        </Button>
      </div>
    </div>
  );
}

export function ErrorNote({ error }: { error: unknown }) {
  const details = errorDetails(error);
  return (
    <div role="alert" className="text-destructive">
      <p>✗ {errorMessage(error)}</p>
      {details.map((line) => (
        <p key={line} className="pl-4 text-xs text-destructive/80">
          {line}
        </p>
      ))}
    </div>
  );
}
