import { useState, type FormEvent } from "react";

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
import { MAX_NAME, sameName } from "@/features/bookmarks/bookmark";

/** The name of a bookmark: a new one, or another one for one there is. */
export function BookmarkDialog({
  title,
  verb,
  start,
  about,
  taken,
  onSave,
  onClose,
}: {
  title: string;
  verb: string;
  /** The name to start with. It is selected, so typing replaces it. */
  start: string;
  /** What is kept, line by line. */
  about?: { label: string; text: string }[];
  /** Names of the table's other bookmarks. */
  taken: readonly string[];
  onSave: (name: string) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(start);
  const clash = taken.some((other) => sameName(other, name));

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim() || clash) return;
    onSave(name.trim());
    onClose();
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription className={about ? undefined : "sr-only"}>
              {about
                ? "Keeps how the table is shown, not its rows: opening it reads them again."
                : "Give the bookmark another name."}
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="bookmark-name">Name</Label>
            <Input
              id="bookmark-name"
              autoFocus
              value={name}
              maxLength={MAX_NAME + 20}
              onFocus={(e) => e.target.select()}
              onChange={(e) => setName(e.target.value)}
              aria-invalid={clash}
              aria-describedby={clash ? "bookmark-clash" : undefined}
              spellCheck={false}
              autoComplete="off"
            />
            {clash && (
              <p id="bookmark-clash" role="alert" className="text-xs text-danger">
                This table has a bookmark with that name.
              </p>
            )}
          </div>
          {about && (
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-xs">
              {about.map(({ label, text }) => (
                <div key={label} className="contents">
                  <dt className="text-muted-foreground">{label}</dt>
                  <dd className="line-clamp-3 min-w-0 break-words">{text}</dd>
                </div>
              ))}
            </dl>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={!name.trim() || clash}>
              {verb}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
