import { Dialog } from "radix-ui";
import { useEffect, useState, type ReactNode } from "react";

import { placePalette } from "@/features/palette/place";

const place = () =>
  placePalette(
    document.querySelector("[data-search-field]")?.getBoundingClientRect() ?? null,
    window.innerWidth,
  );

/**
 * What the search is shown in: right on its field in the title bar. It is opened all day, so
 * nothing moves or fades, and the window behind stays as readable as it was. Mount it to open it.
 */
export function PaletteFrame({
  onClose,
  onEscape,
  children,
}: {
  onClose: () => void;
  /** Escape was pressed. `true`: it did something else than close. */
  onEscape: () => boolean;
  children: ReactNode;
}) {
  const [box, setBox] = useState(place);
  useEffect(() => {
    const update = () => setBox(place());
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);

  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        {/* Only there to take the click that closes it. */}
        <Dialog.Overlay className="fixed inset-0 z-50" />
        <Dialog.Content
          style={box}
          onEscapeKeyDown={(event) => {
            if (onEscape()) event.preventDefault();
          }}
          className="fixed z-50 rounded-xl bg-popover text-popover-foreground shadow-2xl ring-1 ring-foreground/15 outline-none"
        >
          <Dialog.Title className="sr-only">Search</Dialog.Title>
          <Dialog.Description className="sr-only">
            Search tables, open tabs, saved queries, notebooks, commands, databases and connections.
          </Dialog.Description>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
