import { CheckIcon, MinusIcon, XIcon } from "lucide-react";
import { useState } from "react";

import type { ConnectionTest, TestFailure, TestField, TestStage, TestStep } from "@/bindings";
import { Button } from "@/components/ui/button";
import { errorDetails, errorMessage } from "@/lib/errors";
import { notify } from "@/lib/notify";
import { cn } from "@/lib/utils";

const STAGES: Record<TestStage, string> = {
  host: "Find host",
  ssh: "SSH server",
  port: "Reach port",
  ssl: "SSL",
  signIn: "Sign in",
  database: "Open database",
};

/** The field to look at: its id in the form, and what it is called there. */
const FIELDS: Record<TestField, { id: string; label: string }> = {
  host: { id: "conn-host", label: "Host" },
  port: { id: "conn-port", label: "Port" },
  user: { id: "conn-user", label: "User" },
  password: { id: "conn-password", label: "Password" },
  database: { id: "conn-database", label: "Database" },
  ssl: { id: "conn-ssl", label: "SSL mode" },
  sshHost: { id: "ssh-host", label: "SSH host" },
  sshUser: { id: "ssh-user", label: "SSH user" },
  sshSecret: { id: "ssh-secret", label: "SSH password" },
  sshKey: { id: "ssh-key", label: "SSH key" },
  jumpHost: { id: "jump-host", label: "jump host" },
};

/** The stages of a test, ticked off up to the one that failed, and what to do about that one. */
export function TestResult({
  test,
  onGoTo,
}: {
  test: ConnectionTest;
  /** Show the field with this id and put the cursor in it. */
  onGoTo: (id: string) => void;
}) {
  return (
    <div className="flex flex-col gap-2">
      <ol aria-label="Steps of the test" className="flex flex-wrap gap-x-3 gap-y-1 text-xs">
        {test.steps.map((step) => (
          <Step key={step.stage} step={step} />
        ))}
      </ol>
      {test.info && (
        <p className="text-success">
          Connected · PostgreSQL {test.info.serverVersion} · {test.info.latencyMs} ms
        </p>
      )}
      {test.failure && <Failure failure={test.failure} onGoTo={onGoTo} />}
    </div>
  );
}

const STATUS = {
  ok: { Icon: CheckIcon, className: "text-success", label: "worked" },
  failed: { Icon: XIcon, className: "text-destructive", label: "failed" },
  notRun: { Icon: MinusIcon, className: "text-muted-foreground", label: "not tried" },
} as const;

function Step({ step: { stage, status, note } }: { step: TestStep }) {
  const { Icon, className, label } = STATUS[status];
  return (
    <li className="flex items-center gap-1">
      <Icon aria-label={label} className={cn("size-3.5 shrink-0", className)} />
      <span className={cn(status === "notRun" && "text-muted-foreground")}>{STAGES[stage]}</span>
      {note && <span className="text-muted-foreground">({note})</span>}
    </li>
  );
}

function Failure({
  failure: { cause, advice, field, error },
  onGoTo,
}: {
  failure: TestFailure;
  onGoTo: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const target = field && FIELDS[field];
  const message = [
    errorMessage(error),
    ...errorDetails(error),
    ...(error.pgCode ? [`Code ${error.pgCode}`] : []),
  ].join("\n");
  return (
    <div role="alert" className="flex flex-col gap-1.5">
      <div>
        <p className="font-medium text-destructive">{cause}</p>
        {advice && <p className="text-muted-foreground">{advice}</p>}
      </div>
      <div className="flex gap-2">
        {target && (
          <Button type="button" size="xs" variant="outline" onClick={() => onGoTo(target.id)}>
            Go to {target.label}
          </Button>
        )}
        <Button
          type="button"
          size="xs"
          variant="ghost"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {open ? "Hide" : "Show"} full message
        </Button>
      </div>
      {open && (
        <div className="flex items-start gap-2 rounded-md border bg-muted/30 p-2">
          <pre className="min-w-0 flex-1 font-mono text-xs break-words whitespace-pre-wrap select-text">
            {message}
          </pre>
          <Button
            type="button"
            size="xs"
            variant="outline"
            onClick={() =>
              void navigator.clipboard.writeText(message).then(
                () => notify("Message copied"),
                () => notify("Could not copy the message", { failed: true }),
              )
            }
          >
            Copy
          </Button>
        </div>
      )}
    </div>
  );
}
