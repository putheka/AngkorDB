import type { Section } from "./sections.ts";

/** Where a section starts, from the top of the page. In order. */
export interface SectionTop {
  id: Section;
  top: number;
}

/** The section being read: the last one that has reached the top; the last of all at the end. */
export function sectionAt(
  tops: readonly SectionTop[],
  scroll: { top: number; view: number; page: number },
): Section | null {
  if (scroll.page > scroll.view && scroll.top + scroll.view >= scroll.page - 1) {
    return tops[tops.length - 1]?.id ?? null;
  }
  let found = tops[0]?.id ?? null;
  for (const { id, top } of tops) if (top <= scroll.top + 1) found = id;
  return found;
}
