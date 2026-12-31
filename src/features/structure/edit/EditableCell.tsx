import { useEffect, useRef, useState, type KeyboardEvent } from "react";

import { TypeField } from "@/features/structure/edit/TypeField";
import { cn } from "@/lib/utils";

interface Props {
  /** What the cell holds now (the staged value, if there is one). */
  value: string;
  /** What to show when it is empty. */
  placeholder?: string;
  label: string;
  mono?: boolean;
  /** It holds a type: search the types while typing. */
  typeSearch?: boolean;
  /** The cell differs from what is saved. */
  changed?: boolean;
  disabled?: boolean;
  onCommit: (text: string) => void;
  className?: string;
}

/**
 * Text that turns into an input when clicked. Enter or leaving it keeps the edit, Esc drops it.
 * Nothing is saved here: the parent stages the value.
 */
export function EditableCell({
  value,
  placeholder = "",
  label,
  mono,
  typeSearch,
  changed,
  disabled,
  onCommit,
  className,
}: Props) {
  const [draft, setDraft] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (draft !== null) {
      input.current?.focus();
      input.current?.select();
    }
    // Only when it opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft === null]);

  const finish = (keep: boolean) => {
    if (keep && draft !== null && draft !== value) onCommit(draft);
    setDraft(null);
  };

  if (draft !== null) {
    const shared = {
      ref: input,
      "aria-label": label,
      value: draft,
      placeholder,
      onBlur: () => finish(true),
      onKeyDown: (e: KeyboardEvent) => {
        if (e.key === "Enter") {
          e.preventDefault();
          finish(true);
        } else if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          finish(false);
        }
      },
    };
    return typeSearch ? (
      <TypeField
        {...shared}
        onChange={setDraft}
        className="h-auto min-w-24 rounded border-ring bg-background px-1.5 py-0.5 text-xs md:text-xs"
      />
    ) : (
      <input
        {...shared}
        onChange={(e) => setDraft(e.target.value)}
        className={cn(
          "w-full min-w-24 rounded border border-ring bg-background px-1.5 py-0.5 outline-none",
          mono && "font-mono",
        )}
      />
    );
  }
  return (
    <button
      type="button"
      aria-label={`${label}: ${value || "empty"}. Edit`}
      disabled={disabled}
      title={value || undefined}
      onClick={() => setDraft(value)}
      className={cn(
        "block w-full max-w-72 min-w-16 truncate rounded px-1.5 py-0.5 text-left enabled:hover:bg-accent/60",
        mono && "font-mono",
        changed && "bg-warning-solid/15",
        !value && "text-muted-foreground",
        className,
      )}
    >
      {value || placeholder || " "}
    </button>
  );
}
