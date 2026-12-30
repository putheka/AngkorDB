import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { TriangleAlertIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { useApprovalStore, type ApprovalLine } from "@/features/safety/approval";

/** The question of Confirm mode. Cancel is the default answer; Esc and clicking away say no. */
export function WriteApprovalDialog() {
  const request = useApprovalStore((s) => s.request);
  const answer = useApprovalStore((s) => s.answer);

  return (
    <AlertDialog open={request !== null} onOpenChange={(open) => !open && answer(false)}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{request?.title}</AlertDialogTitle>
          <AlertDialogDescription>
            This connection asks before it changes anything.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <ul className="max-h-64 list-disc space-y-1 overflow-y-auto rounded-md border bg-muted/30 py-2 pr-3 pl-6 font-mono text-xs break-all">
          {request?.lines.map((line, i) => (
            <li key={i}>{typeof line === "string" ? line : <Line line={line} />}</li>
          ))}
        </ul>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction onClick={() => answer(true)}>Continue</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function Line({ line }: { line: ApprovalLine }) {
  return (
    <>
      {line.text}
      {line.warning && (
        <p className="mt-0.5 flex items-center gap-1.5 font-sans font-medium text-warning">
          <TriangleAlertIcon aria-hidden className="size-3.5 shrink-0" />
          {line.warning}
        </p>
      )}
      {line.details && <Details details={line.details} />}
    </>
  );
}

/** What is still being found out, with a line in its place meanwhile. */
function Details({ details }: { details: Promise<string[]> }) {
  const [found, setFound] = useState<string[] | null>(null);
  useEffect(() => {
    let current = true;
    void details.then((lines) => current && setFound(lines));
    return () => {
      current = false;
    };
  }, [details]);
  return (
    <div role="status" className="mt-0.5 font-sans text-muted-foreground">
      {found === null ? <p>Estimating the rows…</p> : found.map((line) => <p key={line}>{line}</p>)}
    </div>
  );
}
