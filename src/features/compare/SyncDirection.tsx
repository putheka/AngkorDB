import { ArrowLeftIcon, ArrowRightIcon } from "lucide-react";
import { useState } from "react";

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
import { Button } from "@/components/ui/button";
import type { Ends } from "@/features/compare/compareModel";
import type { Direction } from "@/features/compare/syncScript";

/**
 * The arrow between the two sides points at the one that Sync writes to. Turning it around makes
 * the other one change, so that is asked first.
 */
export function SyncDirection({
  ends,
  direction,
  disabled = false,
  onChange,
}: {
  ends: Ends;
  direction: Direction;
  disabled?: boolean;
  onChange: (direction: Direction) => void;
}) {
  const [asking, setAsking] = useState(false);
  const toTarget = direction === "toTarget";
  const writes = toTarget ? ends.target : ends.source;
  const other = toTarget ? ends.source : ends.target;
  const label = `Sync writes to ${writes}. Turn around…`;
  return (
    <>
      <Button
        type="button"
        size="icon-sm"
        variant="outline"
        disabled={disabled}
        aria-label={label}
        title={label}
        onClick={() => setAsking(true)}
      >
        {toTarget ? <ArrowRightIcon /> : <ArrowLeftIcon />}
      </Button>
      <AlertDialog open={asking} onOpenChange={setAsking}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Write to {other} instead?</AlertDialogTitle>
            <AlertDialogDescription>
              Sync would then change the rows of {other} to match {writes}, and leave {writes} as it
              is. Nothing is written before you run the script.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep writing to {writes}</AlertDialogCancel>
            <AlertDialogAction onClick={() => onChange(toTarget ? "toSource" : "toTarget")}>
              Write to {other}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
