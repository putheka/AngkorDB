import { useId, useState, type ComponentProps, type KeyboardEvent } from "react";

import { Input } from "@/components/ui/input";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { matchTypes, PG_TYPES, windowOf } from "@/features/structure/edit/pgTypes";
import { withMainKey } from "@/lib/platform";
import { cn } from "@/lib/utils";

const SHOWN = 8;

type Props = Omit<ComponentProps<"input">, "value" | "onChange" | "list" | "type"> & {
  value: string;
  onChange: (typeName: string) => void;
  /** Types of this database, such as its enums. */
  extra?: readonly string[];
  "data-column-type"?: number;
};

/**
 * The type of a column: any text, with a list that searches while typing (also on "string" or
 * "datetime"). The arrows open it and move in it, Return takes the marked one, Escape closes it.
 */
export function TypeField({
  value,
  onChange,
  extra,
  onKeyDown,
  onBlur,
  className,
  ...rest
}: Props) {
  const id = useId();
  const [open, setOpen] = useState(false);
  /** `-1`: none, and Return belongs to the form. */
  const [active, setActive] = useState(-1);

  const found = open ? matchTypes(value, extra ? [...PG_TYPES, ...extra] : PG_TYPES) : [];
  const shown = open && found.length > 0;
  const [from, to] = windowOf(found.length, active, SHOWN);

  const close = () => {
    setOpen(false);
    setActive(-1);
  };
  const pick = (type: string) => {
    onChange(type);
    close();
  };

  const keys = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const step = e.key === "ArrowDown" ? 1 : -1;
      if (!shown) {
        setOpen(true);
        setActive(0);
      } else setActive((active + step + found.length) % found.length);
      return;
    }
    const marked = found[active];
    if (shown && e.key === "Enter" && !withMainKey(e) && marked !== undefined) {
      e.preventDefault();
      pick(marked);
      return;
    }
    if (shown && e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close();
      return;
    }
    onKeyDown?.(e);
  };

  return (
    <Popover open={shown} onOpenChange={(next) => !next && close()}>
      <PopoverAnchor asChild>
        <Input
          {...rest}
          role="combobox"
          aria-expanded={shown}
          aria-controls={shown ? id : undefined}
          aria-autocomplete="list"
          aria-activedescendant={shown && active >= 0 ? `${id}-${active}` : undefined}
          autoComplete="off"
          spellCheck={false}
          value={value}
          onChange={(e) => {
            onChange(e.target.value);
            setOpen(true);
            setActive(-1);
          }}
          onKeyDown={keys}
          onBlur={(e) => {
            close();
            onBlur?.(e);
          }}
          className={cn("font-mono", className)}
        />
      </PopoverAnchor>
      {/* Gone at once when closed: there is nothing left in it to fade. */}
      {shown && (
        <PopoverContent
          id={id}
          role="listbox"
          aria-label="Types"
          align="start"
          className="w-52 gap-0 p-1"
          onOpenAutoFocus={(e) => e.preventDefault()}
          onCloseAutoFocus={(e) => e.preventDefault()}
          // The field closes it, so that Escape doesn't reach the form around it.
          onEscapeKeyDown={(e) => e.preventDefault()}
          // The focus stays in the field.
          onMouseDown={(e) => e.preventDefault()}
        >
          {found.slice(from, to).map((type, i) => (
            <div
              key={type}
              id={`${id}-${from + i}`}
              role="option"
              aria-selected={from + i === active}
              onPointerMove={() => setActive(from + i)}
              onClick={() => pick(type)}
              className={cn(
                "truncate rounded-md px-2 py-1 font-mono text-xs",
                from + i === active && "bg-accent text-accent-foreground",
              )}
            >
              {type}
            </div>
          ))}
          {found.length > SHOWN && (
            <p className="px-2 pt-1 text-2xs text-muted-foreground">
              {found.length} types. Type to search.
            </p>
          )}
        </PopoverContent>
      )}
    </Popover>
  );
}
