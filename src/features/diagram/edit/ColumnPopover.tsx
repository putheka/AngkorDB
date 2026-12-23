import { useId, useState, type FormEvent, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { PG_TYPES, type ColumnForm } from "@/features/diagram/edit/editSupport";
import { suggestUsing } from "@/features/structure/edit/structureEdits";

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * A small form on a card to add a column or change one: name, type (with suggestions), NOT NULL,
 * default, and `USING` when the type of an existing column changes. Nothing runs: it stages a change.
 */
export function ColumnPopover({
  title,
  initial,
  isNew,
  onSubmit,
  children,
}: {
  title: string;
  initial: ColumnForm;
  /** A column that does not exist yet: it can be a primary key and has no `USING`. */
  isNew: boolean;
  /** The reason it can't be done, or `null` when it was staged. */
  onSubmit: (form: ColumnForm) => string | null;
  /** The button that opens the form. */
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent className="nodrag nopan nowheel w-72 p-3" align="start">
        <ColumnFields
          title={title}
          initial={initial}
          isNew={isNew}
          onSubmit={onSubmit}
          onDone={() => setOpen(false)}
        />
      </PopoverContent>
    </Popover>
  );
}

function ColumnFields({
  title,
  initial,
  isNew,
  onSubmit,
  onDone,
}: {
  title: string;
  initial: ColumnForm;
  isNew: boolean;
  onSubmit: (form: ColumnForm) => string | null;
  onDone: () => void;
}) {
  const id = useId();
  const [form, setForm] = useState(initial);
  const [usingEdited, setUsingEdited] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const change = (patch: Partial<ColumnForm>) => setForm((f) => ({ ...f, ...patch }));

  const typeChanged = !isNew && !same(form.typeName, initial.typeName);
  const using = usingEdited ? form.using : suggestUsing(initial.name, form.typeName);

  function submit(e: FormEvent) {
    e.preventDefault();
    if (form.name.trim() === "") return setError("Give the column a name.");
    if (form.typeName.trim() === "") return setError("Give the column a type.");
    const reason = onSubmit({ ...form, using: typeChanged ? using : "" });
    if (reason === null) onDone();
    else setError(reason);
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-2.5 text-xs">
      <p className="text-sm font-medium">{title}</p>
      <div className="flex flex-col gap-1">
        <Label htmlFor={`${id}-name`} className="text-xs">
          Name
        </Label>
        <Input
          id={`${id}-name`}
          autoFocus
          value={form.name}
          onChange={(e) => change({ name: e.target.value })}
          className="h-7 text-xs"
        />
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor={`${id}-type`} className="text-xs">
          Type
        </Label>
        <Input
          id={`${id}-type`}
          list={`${id}-types`}
          value={form.typeName}
          onChange={(e) => change({ typeName: e.target.value })}
          className="h-7 font-mono text-xs"
        />
        <datalist id={`${id}-types`}>
          {PG_TYPES.map((t) => (
            <option key={t} value={t} />
          ))}
        </datalist>
      </div>
      {typeChanged && (
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-using`} className="text-xs">
            USING (how the old values become the new type)
          </Label>
          <Input
            id={`${id}-using`}
            value={using}
            onChange={(e) => {
              setUsingEdited(true);
              change({ using: e.target.value });
            }}
            className="h-7 font-mono text-xs"
          />
        </div>
      )}
      <div className="flex flex-col gap-1">
        <Label htmlFor={`${id}-default`} className="text-xs">
          Default
        </Label>
        <Input
          id={`${id}-default`}
          value={form.defaultValue}
          onChange={(e) => change({ defaultValue: e.target.value })}
          placeholder={isNew ? "none" : "unchanged"}
          className="h-7 font-mono text-xs"
        />
      </div>
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          checked={!form.nullable}
          disabled={form.primaryKey}
          onChange={(e) => change({ nullable: !e.target.checked })}
        />
        NOT NULL
      </label>
      {isNew && (
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={form.primaryKey}
            onChange={(e) => change({ primaryKey: e.target.checked, nullable: false })}
          />
          Primary key
        </label>
      )}
      {error !== null && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button type="button" size="sm" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" size="sm">
          {isNew ? "Add column" : "Apply"}
        </Button>
      </div>
    </form>
  );
}
