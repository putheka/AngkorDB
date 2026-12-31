import { useQuery } from "@tanstack/react-query";
import { AlertTriangleIcon } from "lucide-react";
import { useMemo, useState } from "react";

import type { DbObject, ObjectOperation } from "@/bindings";
import { HoldButton } from "@/components/HoldButton";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useConnections } from "@/features/connections/useConnections";
import { confirmationMatches, needsTypedConfirmation } from "@/features/objects/createTable";
import { runObjectOperation } from "@/features/objects/runObjectOperation";
import { SqlText } from "@/features/query/SqlText";
import { TypeToConfirm } from "@/features/safety/TypeToConfirm";
import { useWriteApproval } from "@/features/safety/approval";
import { errorDetails, errorMessage } from "@/lib/errors";
import { cutText } from "@/lib/cutText";
import { commands } from "@/lib/ipc";

export type ObjectAction = "rename" | "truncate" | "drop" | "refresh";

const KIND_WORDS: Partial<Record<DbObject["kind"], string>> = {
  table: "table",
  partitionedTable: "table",
  foreignTable: "foreign table",
  view: "view",
  materializedView: "materialized view",
};

interface Props {
  connectionId: string;
  action: ObjectAction;
  object: DbObject;
  onClose: () => void;
}

/**
 * Rename, truncate or drop one table or view: the options, the SQL it will run, and (on a red
 * connection) the name to type before something is thrown away.
 */
export function ObjectActionDialog({ connectionId, action, object, onClose }: Props) {
  const { name: connectionName, approve } = useWriteApproval(connectionId);
  const { data: connections = [] } = useConnections();
  const color = connections.find((c) => c.id === connectionId)?.color ?? "none";

  const [newName, setNewName] = useState(object.name);
  const [restartIdentity, setRestartIdentity] = useState(false);
  const [cascade, setCascade] = useState(false);
  const [typed, setTyped] = useState("");
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const word = KIND_WORDS[object.kind] ?? "object";
  const destructive = action === "truncate" || action === "drop";
  const mustType = needsTypedConfirmation(color, destructive);

  const operation = useMemo<ObjectOperation>(() => {
    const target = { schema: object.schema, name: object.name };
    if (action === "rename") {
      return { kind: "rename", ...target, objectKind: object.kind, newName: newName.trim() };
    }
    if (action === "truncate") return { kind: "truncate", ...target, restartIdentity, cascade };
    if (action === "refresh") {
      return {
        kind: "refreshMaterializedView",
        ...target,
        concurrently: cascade,
        withNoData: restartIdentity,
      };
    }
    return { kind: "drop", ...target, objectKind: object.kind, cascade };
  }, [action, object, newName, restartIdentity, cascade]);

  const preview = useQuery({
    queryKey: ["object-preview", connectionId, JSON.stringify(operation)],
    queryFn: () => commands.previewObjectOperation(connectionId, operation),
    retry: false,
  });

  const matches = confirmationMatches(typed, object.name);
  const ready = !!preview.data && (!mustType || matches);
  const title =
    action === "rename"
      ? `Rename ${object.name}`
      : action === "truncate"
        ? `Truncate ${object.name}?`
        : action === "refresh"
          ? `Refresh ${object.name}`
          : `Drop ${object.name}?`;
  const verb =
    action === "rename"
      ? "Rename"
      : action === "truncate"
        ? "Truncate"
        : action === "refresh"
          ? "Refresh"
          : "Drop";

  /** On the button; the title has the whole name. */
  const doIt = `${verb} ${cutText(object.name, 28)}`;

  /** `held`: the button was held down, so nothing has to be typed. */
  const run = async (held = false) => {
    if (running || !(ready || (held && preview.data))) return;
    setRunning(true);
    setError(null);
    try {
      const approved = await approve({
        title: `${verb} ${object.schema}.${object.name} on ${connectionName}?`,
        lines: preview.data?.statements.map((s) => s.sql) ?? [],
        confirm: `${verb} ${object.name}`,
        reason: `${verb.toLowerCase()} ${object.name} on ${connectionName}`,
      });
      if (!approved) return;
      await runObjectOperation(connectionId, operation);
      onClose();
    } catch (e) {
      setError(e);
    } finally {
      setRunning(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void run();
          }}
        >
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>
              {object.schema}.{object.name} is a {word}.
              {action === "truncate" && " Every row is deleted at once; the table stays."}
              {action === "drop" && ` The ${word} and everything in it is deleted.`}
            </DialogDescription>
          </DialogHeader>

          {action === "rename" && (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="new-name">New name</Label>
              <Input
                id="new-name"
                autoFocus
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
              />
            </div>
          )}
          {action === "refresh" && (
            <>
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  className="mt-1"
                  checked={cascade}
                  disabled={restartIdentity}
                  onChange={(e) => setCascade(e.target.checked)}
                />
                <span>
                  Concurrently
                  <span className="block text-xs text-muted-foreground">
                    Readers keep the old rows while it refreshes. Needs a unique index on the view.
                  </span>
                </span>
              </label>
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  className="mt-1"
                  checked={restartIdentity}
                  disabled={cascade}
                  onChange={(e) => setRestartIdentity(e.target.checked)}
                />
                <span>
                  With no data
                  <span className="block text-xs text-muted-foreground">
                    Empties it instead of filling it again; it can't be read until the next refresh.
                  </span>
                </span>
              </label>
            </>
          )}
          {action === "truncate" && (
            <>
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  className="mt-1"
                  checked={restartIdentity}
                  onChange={(e) => setRestartIdentity(e.target.checked)}
                />
                <span>
                  Restart identity
                  <span className="block text-xs text-muted-foreground">
                    The sequences of its identity and serial columns start again at 1.
                  </span>
                </span>
              </label>
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  className="mt-1"
                  checked={cascade}
                  onChange={(e) => setCascade(e.target.checked)}
                />
                <span>
                  Cascade
                  <span className="block text-xs text-muted-foreground">
                    Also empty the tables that have a foreign key to this one. Without it,
                    PostgreSQL refuses when there are any.
                  </span>
                </span>
              </label>
            </>
          )}
          {action === "drop" && (
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                className="mt-1"
                checked={cascade}
                onChange={(e) => setCascade(e.target.checked)}
              />
              <span>
                Cascade
                <span className="block text-xs text-muted-foreground">
                  Also drop what depends on it: views, and the foreign keys of other tables. Without
                  it, PostgreSQL refuses when something does.
                </span>
              </span>
            </label>
          )}

          {destructive && (
            <p
              role="status"
              className="flex items-start gap-2 rounded-md bg-warning-solid/10 px-3 py-2 text-xs text-warning"
            >
              <AlertTriangleIcon className="mt-0.5 size-3.5 shrink-0" />
              <span>This can't be undone: the data is gone for good.</span>
            </p>
          )}

          {preview.isError && (
            <p role="alert" className="text-xs font-medium text-destructive">
              {errorMessage(preview.error)}
            </p>
          )}
          {preview.data && (
            <pre
              aria-label="SQL"
              className="overflow-auto rounded-md border bg-muted/30 p-3 text-xs leading-relaxed select-text"
            >
              <SqlText code={preview.data.sql} />
            </pre>
          )}

          {mustType && (
            <TypeToConfirm
              id="type-name"
              word={object.name}
              hold={doIt}
              value={typed}
              onChange={setTyped}
            />
          )}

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

          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            {mustType && !matches ? (
              <HoldButton
                typeId="type-name"
                disabled={!preview.data || running}
                onConfirm={() => void run(true)}
              >
                {doIt}
              </HoldButton>
            ) : (
              <Button
                type="submit"
                variant={destructive ? "destructive" : "default"}
                disabled={!ready || running}
              >
                {running ? `${verb}…` : doIt}
              </Button>
            )}
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
