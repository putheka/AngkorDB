import type { ReactNode } from "react";

import { SECTION_LABELS, type Section } from "@/features/structure/sections";

/** A part of the Structure page. Its name stays in view while its rows scroll by. */
export function PageSection(props: {
  id: Section;
  /** How many there are. Without any, the section is one quiet line. */
  count?: number;
  action?: ReactNode;
  children: ReactNode;
}) {
  const { id, count, action, children } = props;
  return (
    <section data-section={id} aria-labelledby={`structure-${id}`} className="border-t">
      <div className="sticky top-0 z-20 flex h-7 items-center gap-2 bg-background px-3 text-xs">
        <h3
          id={`structure-${id}`}
          tabIndex={-1}
          className={
            count === 0
              ? "text-muted-foreground outline-none"
              : "rounded font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring"
          }
        >
          {SECTION_LABELS[id]}
        </h3>
        {count !== undefined && (
          <span className="text-muted-foreground tabular-nums">{count === 0 ? "none" : count}</span>
        )}
        <div className="ml-auto flex items-center gap-2">{action}</div>
      </div>
      {children}
    </section>
  );
}
