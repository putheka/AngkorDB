import { CheckIcon } from "lucide-react";
import { useState } from "react";

import { BusyLabel } from "@/components/BusyLabel";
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
import { approveSteps, run } from "@/features/closing/collect";
import { useClosing, type ClosingRequest } from "@/features/closing/guard";
import {
  byTab,
  defaultChoices,
  dropAll,
  dropLabel,
  mainLabel,
  stepsOf,
  wordsFor,
  type Choice,
  type Choices,
  type Loss,
} from "@/features/closing/losses";
import { errorDetails, errorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { useTabsStore } from "@/stores/tabs";

/**
 * "Save your work before you …?" One list of everything that would be lost, with a choice for
 * each. Nothing happens until one of the buttons is pressed, so Cancel and Esc leave it all as it
 * was. If something can't be saved the question stays and says which; what was done until then is
 * ticked off and not done twice.
 */
export function ClosingSheet() {
  const request = useClosing((s) => s.request);
  const [busy, setBusy] = useState(false);
  return (
    <AlertDialog
      open={request !== null}
      onOpenChange={(open) => !open && !busy && useClosing.getState().answer(false)}
    >
      <AlertDialogContent className="data-[size=default]:sm:max-w-lg">
        {/* Keyed by the request, so each asking starts with no leftover choice or error. */}
        {request && (
          <Body
            key={request.losses.map((l) => l.id).join()}
            request={request}
            busy={busy}
            onBusy={setBusy}
          />
        )}
      </AlertDialogContent>
    </AlertDialog>
  );
}

function Body({
  request: { connectionId, losses, verb },
  busy,
  onBusy,
}: {
  request: ClosingRequest;
  busy: boolean;
  onBusy: (busy: boolean) => void;
}) {
  const answer = useClosing((s) => s.answer);
  const [choices, setChoices] = useState<Choices>(() => defaultChoices(losses));
  const [done, setDone] = useState<Choices>({});
  /** The one that failed; `null` for the approval before all of them. */
  const [failure, setFailure] = useState<{ id: string | null; error: unknown } | null>(null);

  const left = losses.filter((l) => done[l.id] === undefined);
  const onlyJobs = losses.every((l) => l.kind === "job");
  const savesNothing = stepsOf(left, choices).every((s) => s.choice === "drop");

  const go = async (chosen: Choices) => {
    onBusy(true);
    setFailure(null);
    const steps = stepsOf(left, chosen);
    let current: string | null = null;
    try {
      if (!(await approveSteps(connectionId, steps))) return;
      for (const step of steps) {
        current = step.loss.id;
        if (!(await run(connectionId, step))) return;
        setDone((before) => ({ ...before, [step.loss.id]: step.choice }));
      }
      answer(true);
    } catch (error) {
      setFailure({ id: current, error });
    } finally {
      onBusy(false);
    }
  };

  return (
    <>
      <AlertDialogHeader>
        <AlertDialogTitle>
          {onlyJobs ? `Stop what is running and ${verb}?` : `Save your work before you ${verb}?`}
        </AlertDialogTitle>
        <AlertDialogDescription>
          {left.length < losses.length
            ? "Not everything worked. What is ticked is done, and stays done if you cancel."
            : onlyJobs
              ? "Cancel to let it finish."
              : losses.length === 1
                ? "This would be lost otherwise."
                : `These ${losses.length} would be lost otherwise. Nothing happens to them until you press a button below.`}
        </AlertDialogDescription>
      </AlertDialogHeader>
      <ul className="flex max-h-72 flex-col gap-3 overflow-y-auto text-xs">
        {byTab(losses).map((group) => (
          <li key={group.tabId} className="flex flex-col gap-1.5">
            <span className="truncate font-medium">{group.title}</span>
            {group.losses.map((loss) => (
              <Line
                key={loss.id}
                loss={loss}
                choice={choices[loss.id] ?? "drop"}
                done={done[loss.id]}
                error={failure?.id === loss.id ? failure.error : null}
                // With a single one the buttons below are the choice.
                choosing={losses.length > 1 && !busy}
                onChoose={(choice) => setChoices({ ...choices, [loss.id]: choice })}
                onOpen={() => {
                  answer(false);
                  useTabsStore.getState().activate(loss.tabId);
                }}
              />
            ))}
          </li>
        ))}
      </ul>
      {failure?.id === null && <Failure error={failure.error} />}
      <AlertDialogFooter>
        <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
        {!savesNothing && (
          <Button variant="destructive" disabled={busy} onClick={() => void go(dropAll(left))}>
            {dropLabel(left)}
          </Button>
        )}
        <Button
          variant={savesNothing ? "destructive" : "default"}
          disabled={busy}
          onClick={() => void go(choices)}
        >
          <BusyLabel busy={busy} working="Working…">
            {mainLabel(left, choices, verb)}
          </BusyLabel>
        </Button>
      </AlertDialogFooter>
    </>
  );
}

function Line({
  loss,
  choice,
  done,
  error,
  choosing,
  onChoose,
  onOpen,
}: {
  loss: Loss;
  choice: Choice;
  /** What was already done with it, before another one failed. */
  done: Choice | undefined;
  error: unknown;
  choosing: boolean;
  onChoose: (choice: Choice) => void;
  /** Go there instead of closing. */
  onOpen: () => void;
}) {
  const words = wordsFor(loss.kind);
  const past = loss.kind === "transaction" ? "Committed" : "Saved";
  const pastDropped = loss.kind === "transaction" ? "Rolled back" : "Discarded";
  return (
    <div className="flex flex-col gap-1">
      <div className="flex min-h-7 items-center gap-3">
        <span className="min-w-0 flex-1 text-muted-foreground">{loss.detail}</span>
        {done !== undefined ? (
          <span className="flex shrink-0 items-center gap-1 text-muted-foreground">
            <CheckIcon aria-hidden className="size-3.5" />
            {done === "keep" ? past : pastDropped}
          </span>
        ) : loss.kind === "diagram" ? (
          <Button size="xs" variant="outline" onClick={onOpen}>
            Open to apply
          </Button>
        ) : (
          loss.canKeep &&
          choosing && (
            <div
              role="group"
              aria-label={`${loss.title}: ${loss.detail}`}
              className="flex h-7 shrink-0 rounded-md border p-0.5"
            >
              {(["keep", "drop"] as const).map((option) => (
                <button
                  key={option}
                  type="button"
                  aria-pressed={choice === option}
                  onClick={() => onChoose(option)}
                  className={cn(
                    "rounded px-2 outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    choice !== option
                      ? "text-muted-foreground hover:text-foreground"
                      : option === "keep"
                        ? "bg-primary/20 font-medium text-foreground"
                        : "bg-destructive/20 font-medium text-destructive",
                  )}
                >
                  {words[option]}
                </button>
              ))}
            </div>
          )
        )}
      </div>
      {error !== null && <Failure error={error} />}
    </div>
  );
}

function Failure({ error }: { error: unknown }) {
  return (
    <div role="alert" className="text-xs">
      <p className="font-medium text-destructive">{errorMessage(error)}</p>
      {errorDetails(error).map((line) => (
        <p key={line} className="text-muted-foreground">
          {line}
        </p>
      ))}
    </div>
  );
}
