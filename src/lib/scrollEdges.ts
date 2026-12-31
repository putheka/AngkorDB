/**
 * Mark what is scrolled (ANG-142): a list with the class `scroll-edge` gets `data-scrolled` while
 * some of it is under the header above it, and its edge there turns soft (globals.css). One
 * listener for the window, also for lists that come later; everything else is left alone.
 */
export function startScrollEdges(): void {
  document.addEventListener(
    "scroll",
    ({ target }) => {
      if (!(target instanceof HTMLElement) || !target.classList.contains("scroll-edge")) return;
      target.toggleAttribute("data-scrolled", target.scrollTop > 0);
    },
    // Scrolling doesn't bubble, but it can be caught on the way down.
    { capture: true, passive: true },
  );
}
