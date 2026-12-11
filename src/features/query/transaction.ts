/**
 * What a query tab's transaction looks like to the person: the words on the badge and the
 * notes about it. Pure; no alias imports (unit-tested in Node).
 */

/** Where a tab's transaction stands, as the server reports it (`TxState` in the bindings). */
export type TransactionState = "idle" | "open" | "failed";

/** Is there a transaction to end? An open one holds its locks; a failed one only accepts a rollback. */
export const holdsTransaction = (state: TransactionState): boolean => state !== "idle";

/** What can end it: `COMMIT` only makes sense while it is open; a failed one can only roll back. */
export const canCommit = (state: TransactionState): boolean => state === "open";

/** The badge's words, or `null` when there is nothing to show. */
export function transactionLabel(state: TransactionState): string | null {
  switch (state) {
    case "open":
      return "Transaction open";
    case "failed":
      return "Transaction failed: roll back";
    case "idle":
      return null;
  }
}

/** The tooltip of the badge: what is going on and what it costs. */
export function transactionHint(state: TransactionState): string | null {
  switch (state) {
    case "open":
      return "Nothing you ran since BEGIN is saved until you commit, and the rows it touched stay locked for others.";
    case "failed":
      return "A statement failed inside the transaction. Nothing runs until you roll back.";
    case "idle":
      return null;
  }
}

/** The warning shown when the connection was replaced while a transaction was open. */
export const TRANSACTION_LOST =
  "The connection was lost, so the transaction you had open was rolled back. What you run now is not part of it.";
