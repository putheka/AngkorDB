import { useEffect, useRef, useState, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const HOLD_MS = 2000;

/**
 * A red button that has to be held down for two seconds, for what can't be undone on production
 * (ANG-190). It fills while it is held; letting go, leaving it or leaving the app stops it.
 *
 * A key, a switch or VoiceOver can't hold it. Pressing it that way goes to the field where the
 * same thing is confirmed by typing (`typeId`).
 */
export function HoldButton({
  children,
  typeId,
  disabled,
  onConfirm,
}: {
  children: ReactNode;
  typeId: string;
  disabled: boolean;
  onConfirm: () => void;
}) {
  /** Whole seconds to go, while it is held. */
  const [left, setLeft] = useState<number | null>(null);
  const timers = useRef<number[]>([]);

  const stop = () => {
    timers.current.forEach(clearTimeout);
    timers.current = [];
    setLeft(null);
  };
  const start = () => {
    stop();
    setLeft(HOLD_MS / 1000);
    timers.current = [
      window.setTimeout(() => setLeft(1), HOLD_MS - 1000),
      window.setTimeout(() => {
        stop();
        onConfirm();
      }, HOLD_MS),
    ];
  };
  useEffect(() => {
    window.addEventListener("blur", stop);
    return () => {
      window.removeEventListener("blur", stop);
      timers.current.forEach(clearTimeout);
    };
  }, []);

  const holding = left !== null;
  return (
    <Button
      type="button"
      variant="destructive"
      disabled={disabled}
      aria-describedby={`${typeId}-label`}
      onPointerDown={(e) => {
        if (e.button === 0 && !e.ctrlKey) start();
      }}
      onPointerUp={stop}
      onPointerLeave={stop}
      onPointerCancel={stop}
      onClick={(e) => {
        // No pointer pressed it (its count of clicks is 0): offer the way that needs no holding.
        if (e.detail === 0) document.getElementById(typeId)?.focus();
      }}
      className="relative touch-none overflow-hidden select-none"
    >
      <span className={cn(holding && "motion-reduce:invisible")}>{children}</span>
      <span
        aria-hidden
        style={{ clipPath: holding ? "inset(0)" : "inset(0 100% 0 0)" }}
        className={cn(
          "absolute inset-0 grid place-items-center bg-destructive text-background transition-[clip-path] motion-reduce:hidden",
          holding ? "duration-[2000ms] ease-linear" : "duration-200 ease-out",
        )}
      >
        {children}
      </span>
      {holding && (
        // With less motion nothing fills: the seconds are counted down instead.
        <span className="absolute inset-0 hidden place-items-center tabular-nums motion-reduce:grid">
          {left}
        </span>
      )}
    </Button>
  );
}
