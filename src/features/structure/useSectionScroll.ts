import { useCallback, useLayoutEffect, useRef } from "react";

import { sectionAt, type SectionTop } from "@/features/structure/sectionAt";
import type { Section } from "@/features/structure/sections";

/** One page of sections: jump to one, and know which one is being read. */
export function useSectionScroll(section: Section, onSection: (section: Section) => void) {
  const page = useRef<HTMLDivElement>(null);
  /** Where the last jump ended: a short section near the end can't come to the top. */
  const jumped = useRef<number | null>(null);

  const go = useCallback((id: Section) => {
    const scroller = page.current;
    const target = scroller?.querySelector<HTMLElement>(`[data-section="${id}"]`);
    if (!scroller || !target) return null;
    scroller.scrollTop += target.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
    jumped.current = scroller.scrollTop;
    return target;
  }, []);

  // Back where the tab was. "Columns" is where every table starts: that is the top.
  const start = useRef(section);
  useLayoutEffect(() => {
    if (start.current !== "columns" && start.current !== "info") go(start.current);
  }, [go]);

  const jump = (id: Section) => {
    onSection(id);
    go(id)?.querySelector<HTMLElement>("h2, h3")?.focus({ preventScroll: true });
  };

  const onScroll = () => {
    const scroller = page.current;
    if (!scroller || scroller.scrollTop === jumped.current) return;
    jumped.current = null;
    const origin = scroller.getBoundingClientRect().top - scroller.scrollTop;
    const tops = [...scroller.querySelectorAll<HTMLElement>("[data-section]")].map(
      (element): SectionTop => ({
        id: element.dataset["section"] as Section,
        top: element.getBoundingClientRect().top - origin,
      }),
    );
    const now = sectionAt(tops, {
      top: scroller.scrollTop,
      view: scroller.clientHeight,
      page: scroller.scrollHeight,
    });
    if (now && now !== section) onSection(now);
  };

  return { page, jump, onScroll };
}
