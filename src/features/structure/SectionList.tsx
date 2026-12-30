import { SECTION_LABELS, SECTIONS, type Section } from "@/features/structure/sections";
import { cn } from "@/lib/utils";

/** The sections of the page, to jump to: a column beside it, or a row above it when it is narrow. */
export function SectionList({
  current,
  counts,
  onJump,
}: {
  current: Section;
  counts: Partial<Record<Section, number>>;
  onJump: (section: Section) => void;
}) {
  return (
    <nav
      aria-label="Sections"
      className="flex shrink-0 [scrollbar-width:none] gap-0.5 overflow-x-auto border-b p-1.5 text-xs @[44rem]/structure:w-36 @[44rem]/structure:flex-col @[44rem]/structure:border-r @[44rem]/structure:border-b-0 @[44rem]/structure:p-2"
    >
      {SECTIONS.map((id) => (
        <button
          key={id}
          type="button"
          aria-current={current === id ? "location" : undefined}
          onClick={() => onJump(id)}
          className={cn(
            "flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring",
            current === id
              ? "bg-accent font-medium text-accent-foreground"
              : "text-muted-foreground hover:bg-accent/50 hover:text-foreground",
          )}
        >
          {SECTION_LABELS[id]}
          {counts[id] !== undefined && (
            <span className="ml-auto text-[11px] font-normal text-muted-foreground tabular-nums">
              {counts[id]}
            </span>
          )}
        </button>
      ))}
    </nav>
  );
}
