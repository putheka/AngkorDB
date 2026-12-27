import { BusyLabel } from "@/components/BusyLabel";
import { useState } from "react";

import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  endTransactions,
  useTransactionGuard,
  type TransactionRequest,
} from "@/features/query/transactionGuard";
import { canCommitAll, describeOpenTransactions } from "@/features/query/transactionTabs";
import { errorDetails, errorMessage } from "@/lib/errors";

/**
 * "End the open transaction before you …?" Commit saves what the tabs did, Roll back throws it
 * away, Cancel and Esc stay where you are. If a commit fails the dialog stays, with the reason.
 */
export function TransactionDialog() {
  const request = useTransactionGuard((s) => s.request);
  const answer = useTransactionGuard((s) => s.answer);
  return (
    <AlertDialog open={request !== null} onOpenChange={(open) => !open && answer(false)}>
      <AlertDialogContent>
        {/* Keyed by the request, so each asking starts with no leftover error. */}
        {request && <Body key={request.tabs.map((t) => t.tabId).join()} request={request} />}
      </AlertDialogContent>
    </AlertDialog>
  );
}

function Body({ request }: { request: TransactionRequest }) {
  const answer = useTransactionGuard((s) => s.answer);
  const [busy, setBusy] = useState<"commit" | "rollback" | null>(null);
  const [error, setError] = useState<unknown>(null);

  const end = async (commit: boolean) => {
    setBusy(commit ? "commit" : "rollback");
    setError(null);
    try {
      await endTransactions(request, commit);
      answer(true);
    } catch (e) {
      setError(e);
      setBusy(null);
    }
  };

  return (
    <>
      <AlertDialogHeader>
        <AlertDialogTitle>End the open transaction before you {request.verb}?</AlertDialogTitle>
        <AlertDialogDescription>{describeOpenTransactions(request.tabs)}</AlertDialogDescription>
      </AlertDialogHeader>
      <ul className="max-h-48 list-disc space-y-1 overflow-y-auto rounded-md border bg-muted/30 py-2 pr-3 pl-6 text-xs">
        {request.tabs.map((t) => (
          <li key={t.tabId}>
            <span className="font-medium">{t.title}</span>
            <span className="text-muted-foreground">
              {" "}
              · {t.state === "failed" ? "failed, needs a rollback" : "open"}
            </span>
          </li>
        ))}
      </ul>
      {error !== null && (
        <div role="alert" className="text-xs">
          <p className="font-medium text-destructive">{errorMessage(error)}</p>
          {errorDetails(error).map((line) => (
            <p key={line} className="text-muted-foreground">
              {line}
            </p>
          ))}
        </div>
      )}
      <AlertDialogFooter>
        <AlertDialogCancel disabled={busy !== null}>Cancel</AlertDialogCancel>
        <Button variant="destructive" disabled={busy !== null} onClick={() => void end(false)}>
          <BusyLabel busy={busy === "rollback"} working="Rolling back…">
            Roll back
          </BusyLabel>
        </Button>
        {canCommitAll(request.tabs) && (
          <Button disabled={busy !== null} onClick={() => void end(true)}>
            <BusyLabel busy={busy === "commit"} working="Committing…">
              Commit
            </BusyLabel>
          </Button>
        )}
      </AlertDialogFooter>
    </>
  );
}
