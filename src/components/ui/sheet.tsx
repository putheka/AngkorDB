import { XIcon } from "lucide-react";
import { Dialog as DialogPrimitive } from "radix-ui";
import * as React from "react";
import { flushSync } from "react-dom";

import { Button } from "@/components/ui/button";
import { slides } from "@/components/ui/sheetSlide";
import { cn } from "@/lib/utils";

type Field = HTMLInputElement | HTMLTextAreaElement;
const isField = (target: EventTarget): target is Field =>
  target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement;

/** What can be scrolled at a point, under the sheet's own layer. */
function scrollerAt(x: number, y: number, layer: Element): Element | null {
  // An open dialog makes the page deaf to the pointer, and so invisible to `elementsFromPoint`.
  const { style } = document.body;
  const pointerEvents = style.pointerEvents;
  style.pointerEvents = "auto";
  const elements = document.elementsFromPoint(x, y);
  style.pointerEvents = pointerEvents;
  for (const element of elements) {
    if (element === layer) continue;
    for (let at: Element | null = element; at; at = at.parentElement) {
      const { overflowX, overflowY } = getComputedStyle(at);
      const down = at.scrollHeight > at.clientHeight && /auto|scroll/.test(overflowY);
      const across = at.scrollWidth > at.clientWidth && /auto|scroll/.test(overflowX);
      if (down || across) return at;
    }
  }
  return null;
}

/** What has the focus. For an item of a menu, which is about to go, the button of that menu. */
function openerNow(): Element | null {
  const focused = document.activeElement;
  const button = focused?.closest("[role=menu]")?.getAttribute("aria-labelledby");
  return (button ? document.getElementById(button) : null) ?? focused;
}

/**
 * A long form at the right side (ANG-220). What is behind it stays in sight and can be scrolled,
 * to look something up while filling it in. The header and the buttons stay; the middle scrolls.
 *
 * Inside go `DialogHeader`, the fields and `DialogFooter`, in a `<form>` or not. Escape, the
 * cross and a click beside it ask first once something was typed; put `data-settled` on the
 * footer when nothing can be lost any more. A short question is a `Dialog`.
 */
function Sheet({
  onClose,
  wide = false,
  children,
}: {
  onClose: () => void;
  /** For forms that are a table themselves; `"extra"` with something beside it. */
  wide?: boolean | "extra";
  children: React.ReactNode;
}) {
  const body = React.useRef<HTMLDivElement>(null);
  /** Before the first field takes the focus. */
  const [opener] = React.useState(openerNow);
  /** What the fields held before they were typed in. */
  const before = React.useRef(new Map<Field, string>());
  const [asking, setAsking] = React.useState(false);
  /** The field that had the focus when the question came. */
  const field = React.useRef<Element | null>(null);
  /** What the wheel scrolls: looked up once per movement, not per event. */
  const scrolling = React.useRef<{ element: Element | null; x: number; y: number; at: number }>(
    null,
  );

  const keep = () => {
    // At once: the form can take the focus only when it is no longer inert.
    flushSync(() => setAsking(false));
    if (field.current instanceof HTMLElement) field.current.focus();
  };
  /** Escape, the cross or a click beside the sheet. While it asks, they mean "keep". */
  const close = () => {
    if (asking) return keep();
    const typed = [...before.current].some(([field, value]) => field.value !== value);
    const settled = body.current?.querySelector("[data-settled]") != null;
    if (typed && !settled) {
      field.current = document.activeElement;
      setAsking(true);
    } else onClose();
  };

  return (
    <DialogPrimitive.Root open onOpenChange={(open) => !open && close()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay
          data-slot="sheet-overlay"
          className="fixed inset-0 z-50"
          onWheel={(e) => {
            const { clientX: x, clientY: y, timeStamp: at } = e;
            const last = scrolling.current;
            const same = last && at - last.at < 300 && last.x === x && last.y === y;
            const element = same ? last.element : scrollerAt(x, y, e.currentTarget);
            scrolling.current = { element, x, y, at };
            element?.scrollBy(e.deltaX, e.deltaY);
          }}
        />
        <DialogPrimitive.Content
          ref={slides}
          data-slot="sheet-content"
          className={cn(
            "fixed top-11 right-2 bottom-8 z-50 flex w-[calc(100%-1rem)] flex-col overflow-hidden rounded-xl border bg-popover text-sm text-popover-foreground shadow-2xl outline-none",
            wide === "extra" ? "max-w-[70rem]" : wide ? "max-w-[45rem]" : "max-w-[30rem]",
          )}
          onCloseAutoFocus={(e) => {
            if (!(opener instanceof HTMLElement)) return;
            if (!opener.isConnected || opener === document.body) return;
            e.preventDefault();
            opener.focus();
          }}
        >
          <div
            ref={body}
            inert={asking}
            onFocusCapture={({ target }) => {
              if (isField(target) && !before.current.has(target)) {
                before.current.set(target, target.value);
              }
            }}
            className={cn(
              "flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain p-4",
              "[&>*]:shrink-0 [&>form]:min-w-0 [&>form]:grow",
              "**:data-[slot=dialog-header]:sticky **:data-[slot=dialog-header]:-top-4 **:data-[slot=dialog-header]:z-10 **:data-[slot=dialog-header]:-mx-4 **:data-[slot=dialog-header]:-mt-4 **:data-[slot=dialog-header]:border-b **:data-[slot=dialog-header]:bg-popover **:data-[slot=dialog-header]:p-4 **:data-[slot=dialog-header]:pr-12",
              "**:data-[slot=dialog-footer]:sticky **:data-[slot=dialog-footer]:-bottom-4 **:data-[slot=dialog-footer]:z-10 **:data-[slot=dialog-footer]:mt-auto **:data-[slot=dialog-footer]:rounded-none **:data-[slot=dialog-footer]:bg-popover",
            )}
          >
            {children}
          </div>
          {!asking && (
            <DialogPrimitive.Close asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label="Close"
                className="absolute top-3 right-3 z-20"
              >
                <XIcon />
              </Button>
            </DialogPrimitive.Close>
          )}
          {asking && (
            <div
              role="alertdialog"
              aria-label="Discard what you typed?"
              className="absolute inset-x-0 bottom-0 z-30 flex items-center justify-end gap-2 border-t bg-popover p-4"
            >
              <p className="mr-auto font-medium">Discard what you typed?</p>
              <Button type="button" variant="outline" autoFocus onClick={keep}>
                Keep editing
              </Button>
              <Button type="button" variant="destructive" onClick={onClose}>
                Discard
              </Button>
            </div>
          )}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

export { Sheet };
