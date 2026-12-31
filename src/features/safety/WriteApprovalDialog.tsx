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

import { HoldButton } from "@/components/HoldButton";
import { confirmationMatches } from "@/features/objects/createTable";
import { useApprovalStore, type ApprovalLine, type Question } from "@/features/safety/approval";
import { cutText } from "@/lib/cutText";
import { TypeToConfirm } from "@/features/safety/TypeToConfirm";

const TYPE_ID = "type-connection";

/** The question of Confirm mode. Cancel is the default answer; Esc and clicking away say no. */
export function WriteApprovalDialog() {
  const request = useApprovalStore((s) => s.request);
  const answer = useApprovalStore((s) => s.answer);
  // Typed for one question; the next one starts empty.
  const [entry, setTyped] = useState<{ request: Question; text: string } | null>(null);
  const typed = entry !== null && entry.request === request ? entry.text : "";
  // A name can be 63 letters long; the title has all of it.
  const yes = cutText(request?.confirm ?? "", 32);
  const matches = confirmationMatches(typed, request?.hold ?? "");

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
        {request?.hold && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (matches) answer(true);
            }}
          >
            <TypeToConfirm
              id={TYPE_ID}
              word={request.hold}
              hold={yes}
              value={typed}
              onChange={(text) => setTyped({ request, text })}
            />
          </form>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          {request?.hold && !matches ? (
            <HoldButton typeId={TYPE_ID} disabled={false} onConfirm={() => answer(true)}>
              {yes}
            </HoldButton>
          ) : (
            <AlertDialogAction onClick={() => answer(true)}>{yes}</AlertDialogAction>
          )}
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
