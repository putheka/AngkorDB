import { useLayoutEffect, useRef, type KeyboardEvent } from "react";

import { cn } from "@/lib/utils";

/**
 * A choice between a few parts, of which one is in front: Data | Structure, Tree | Raw. The
 * marker slides to what was clicked, and the text changes with it: the chosen look is a second
 * copy of the parts, of which only the chosen one is cut out. From the keyboard, or when
 * something else changes the choice, it is there at once.
 */
export function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
  role = "tabs",
  className,
}: {
  /** What is chosen here, for VoiceOver. */
  label: string;
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  /** `tabs`: it changes what is shown below. `choice`: it changes the thing itself. */
  role?: "tabs" | "choice";
  className?: string;
}) {
  const parts = useRef<HTMLDivElement>(null);
  const marker = useRef<HTMLDivElement>(null);
  const clicked = useRef(false);

  useLayoutEffect(() => {
    const box = parts.current;
    const mark = marker.current;
    if (!box || !mark) return;
    const place = () => {
      const chosen = box.querySelector<HTMLElement>("[data-chosen]");
      const { offsetWidth: width } = box;
      // Not laid out yet, or nothing chosen.
      if (!chosen || width === 0) return;
      const left = (chosen.offsetLeft / width) * 100;
      const right = 100 - ((chosen.offsetLeft + chosen.offsetWidth) / width) * 100;
      mark.style.clipPath = `inset(0 ${right}% 0 ${left}% round 6px)`;
    };
    mark.toggleAttribute("data-slide", clicked.current);
    clicked.current = false;
    place();
    // Other letters or another zoom: the parts are not where they were.
    const watcher = new ResizeObserver(place);
    watcher.observe(box);
    return () => watcher.disconnect();
  }, [value, options]);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (step === 0 || e.metaKey || e.altKey || e.ctrlKey) return;
    e.preventDefault();
    const at = options.findIndex((o) => o.value === value);
    const next = options[(at + step + options.length) % options.length];
    if (!next) return;
    onChange(next.value);
    parts.current?.querySelectorAll("button")[options.indexOf(next)]?.focus();
  };

  const part = "rounded-sm px-2.5 py-0.5 text-xs font-medium whitespace-nowrap";
  const tabs = role === "tabs";
  return (
    <div className={cn("flex w-fit shrink-0 rounded-md bg-muted/60 p-0.5", className)}>
      <div
        ref={parts}
        role={tabs ? "tablist" : "radiogroup"}
        aria-label={label}
        onKeyDown={onKeyDown}
        className="relative flex"
      >
        {options.map((option) => {
          const chosen = option.value === value;
          return (
            <button
              key={option.value}
              type="button"
              role={tabs ? "tab" : "radio"}
              {...(tabs ? { "aria-selected": chosen } : { "aria-checked": chosen })}
              data-chosen={chosen ? "" : undefined}
              // One stop for Tab; the arrow keys move inside.
              tabIndex={chosen ? 0 : -1}
              onClick={(e) => {
                if (chosen) return;
                clicked.current = e.detail > 0;
                onChange(option.value);
              }}
              className={cn(
                part,
                "text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
              )}
            >
              {option.label}
            </button>
          );
        })}
        <div
          ref={marker}
          aria-hidden
          className="pointer-events-none absolute inset-0 flex bg-background text-foreground ease-in-out data-slide:transition-[clip-path] data-slide:duration-[180ms]"
        >
          {options.map((option) => (
            <span key={option.value} className={part}>
              {option.label}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}
