import { Toaster } from "sonner";

/**
 * Where messages appear (ANG-228): bottom right, above the footer of the front tab, whose Save
 * and page buttons stay free. One for the whole window; `notify` fills it.
 *
 * No key to jump to it: Sonner's own (⌥T) types a character in the editor.
 */
export function Toasts() {
  return (
    <Toaster
      position="bottom-right"
      offset={{ right: 20, bottom: 80 }}
      mobileOffset={{ right: 16, left: 16, bottom: 80 }}
      gap={8}
      hotkey={[]}
      containerAriaLabel="Messages"
    />
  );
}
