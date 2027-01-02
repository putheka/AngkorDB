import { Suspense } from "react";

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
import { HostKeyDialog } from "@/features/connections/HostKeyDialog";
import { useConnections, useDeleteConnection } from "@/features/connections/useConnections";
import { errorMessage } from "@/lib/errors";
import { lazyNamed } from "@/lib/lazyNamed";
import { words } from "@/lib/words";
import { useWelcome } from "@/stores/welcome";

const ConnectionDialog = lazyNamed(
  () => import("@/features/connections/ConnectionDialog"),
  "ConnectionDialog",
);

/** Create, edit and delete a saved connection, and trust a new SSH host: over any screen. */
export function ConnectionDialogs() {
  const { data: connections = [] } = useConnections();
  const { dialog, start, atSafeMode, deleting, done, setProblem } = useWelcome();
  const remove = useDeleteConnection();
  const groups = [...new Set(connections.flatMap((c) => (c.group ? [c.group] : [])))].sort();

  return (
    <>
      <HostKeyDialog />
      <Suspense fallback={null}>
        {dialog !== null && (
          <ConnectionDialog
            connection={dialog === "new" ? null : dialog}
            start={start}
            atSafeMode={atSafeMode}
            groups={groups}
            onClose={done}
          />
        )}
      </Suspense>
      <AlertDialog open={deleting !== null} onOpenChange={(open) => !open && done()}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete “{deleting?.name}”?</AlertDialogTitle>
            <AlertDialogDescription>
              This removes the connection
              {deleting?.hasPassword ? words(" and its saved password from your Keychain") : ""}.
              The database itself is not touched.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() =>
                deleting &&
                remove.mutate(deleting.id, { onError: (e) => setProblem(errorMessage(e)) })
              }
            >
              Delete connection
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
