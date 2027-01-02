import { useEffect } from "react";

/** What a sample can be made to look like without touching it: `data-show="hover"`. */
const SHOWN = { hover: "hover", active: "press", "focus-visible": "focus" } as const;
export const SHOWS = Object.values(SHOWN);

/**
 * The page's own styles once more, where `:hover` also means `data-show="hover"`, and so on. All
 * of them, so the order between them stays the same: the gallery draws what the app would.
 */
export function shownStyles(css: string): string {
  // Not in the name of a class (`.hover\:bg-muted`), and not `:focus` or `:focus-within`.
  return css.replace(
    /(^|[^\\:])((?:::?[\w-]+(?:\([^()]*\))?)*?):(hover|active|focus-visible)(?![\w-])/g,
    (_, before: string, rest: string, state: keyof typeof SHOWN) =>
      `${before}${rest}:is(:${state}, [data-show="${SHOWN[state]}"])`,
  );
}

export function useShownStates() {
  useEffect(() => {
    const css = [...document.styleSheets]
      .flatMap((sheet) => [...sheet.cssRules].map((rule) => rule.cssText))
      .join("\n");
    const style = document.createElement("style");
    style.textContent = shownStyles(css);
    document.head.append(style);
    return () => style.remove();
  }, []);
}
