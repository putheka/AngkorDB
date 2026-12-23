import { useId, useState } from "react";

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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { RefAction } from "@/bindings";
import { defaultForeignKeyName } from "@/features/diagram/edit/diagramEdits";
import { REF_ACTIONS, type KeyEnd } from "@/features/diagram/edit/foreignKeyDraft";

export interface KeyForm {
  name: string;
  onDelete: RefAction;
  onUpdate: RefAction;
}

/** The last step of drawing a foreign key: its name and what happens to the rows that use it. */
export function ForeignKeyDialog({
  from,
  to,
  onSubmit,
  onClose,
}: {
  from: KeyEnd;
  to: KeyEnd;
  /** The reason the key can't be queued, or `null` once it is. */
  onSubmit: (form: KeyForm) => string | null;
  onClose: () => void;
}) {
  const id = useId();
  const [name, setName] = useState(defaultForeignKeyName(from.table, [from.column]));
  const [onDelete, setOnDelete] = useState<RefAction>("noAction");
  const [onUpdate, setOnUpdate] = useState<RefAction>("noAction");
  const [error, setError] = useState<string | null>(null);

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            const reason = onSubmit({ name, onDelete, onUpdate });
            if (reason !== null) setError(reason);
          }}
        >
          <DialogHeader>
            <DialogTitle>Add a foreign key</DialogTitle>
            <DialogDescription className="font-mono text-xs">
              {from.table} ({from.column}) → {to.table} ({to.column})
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${id}-name`}>Constraint name</Label>
            <Input
              id={`${id}-name`}
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="font-mono text-xs"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <ActionField label="ON DELETE" value={onDelete} onChange={setOnDelete} />
            <ActionField label="ON UPDATE" value={onUpdate} onChange={setOnUpdate} />
          </div>
          <p className="text-xs text-muted-foreground">
            Nothing runs yet: the key is added to the pending changes.
          </p>
          {error !== null && (
            <p role="alert" className="text-xs text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit">Add foreign key</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function ActionField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: RefAction;
  onChange: (value: RefAction) => void;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label className="text-xs">{label}</Label>
      <Select value={value} onValueChange={(v) => onChange(v as RefAction)}>
        <SelectTrigger size="sm" aria-label={label} className="w-full text-xs">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {REF_ACTIONS.map((a) => (
            <SelectItem key={a.value} value={a.value}>
              {a.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
