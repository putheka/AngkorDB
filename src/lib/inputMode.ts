/**
 * Note on <html> whether the last thing pressed was a key or the pointer (`data-input`). What a
 * key opens appears at once; what the pointer opens may grow from it (ANG-230).
 */
export function startInputMode(): void {
  const { dataset } = document.documentElement;
  const note = (mode: "keys" | "pointer") => () => {
    if (dataset["input"] !== mode) dataset["input"] = mode;
  };
  // Before anything reacts to the press, so the menu it opens already knows.
  window.addEventListener("keydown", note("keys"), { capture: true });
  window.addEventListener("pointerdown", note("pointer"), { capture: true });
}
