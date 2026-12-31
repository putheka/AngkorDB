import { useState, type ReactNode } from "react";

import type { ObjectKind, TableHealth, TableStructure } from "@/bindings";
import { Button } from "@/components/ui/button";
import { SizeBar } from "@/features/structure/health/HealthSummary";
import { InfoPanel } from "@/features/structure/InfoPanel";
import { formatBytes, formatRowCount } from "@/lib/format";

/** A plain table is not worth saying. */
const KINDS: Partial<Record<ObjectKind, string>> = {
  partitionedTable: "partitioned table",
  foreignTable: "foreign table",
  view: "view",
  materializedView: "materialized view",
};

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline gap-1.5">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="tabular-nums select-text">{children}</dd>
    </div>
  );
}

/** What the table is, in two lines: its name and comment, then its numbers. The rest on request. */
export function TableHeader({
  structure,
  health,
  children,
}: {
  structure: TableStructure;
  health?: TableHealth | undefined;
  /** What is wrong with it. */
  children?: ReactNode;
}) {
  const [all, setAll] = useState(false);
  const { info, kind } = structure;
  const stored = kind !== "view" && kind !== "partitionedTable";
  return (
    <div className="flex flex-col gap-1 px-3 pt-2 pb-1.5">
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 select-text">
        <h2 tabIndex={-1} className="text-base font-semibold outline-none">
          {structure.name}
        </h2>
        <span className="text-xs text-muted-foreground">
          {[KINDS[kind], `in ${structure.schema}`].filter(Boolean).join(" ")}
        </span>
        {info.comment && <p className="text-xs">{info.comment}</p>}
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
        <dl className="contents">
          {kind !== "view" && (
            <Fact label="Rows">
              {info.rowEstimate === null
                ? "unknown"
                : formatRowCount(info.rowEstimate, false).replace(/ rows?$/, "")}
            </Fact>
          )}
          {stored && <Fact label="Size">{formatBytes(info.totalBytes)}</Fact>}
          <Fact label="Owner">{info.owner}</Fact>
          {info.persistence !== "permanent" && (
            <Fact label="Kept">
              {info.persistence === "unlogged" ? "unlogged, not crash-safe" : "for this session"}
            </Fact>
          )}
          {info.partitionKey && <Fact label="Partitioned by">{info.partitionKey}</Fact>}
          {info.populated === false && <Fact label="Filled">no</Fact>}
          {info.rowSecurity && <Fact label="Row security">on</Fact>}
        </dl>
        <Button size="xs" variant="ghost" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? "Less" : "All details"}
        </Button>
      </div>
      {stored && <SizeBar info={info} />}
      {children}
      {all && (
        <div className="rounded-lg border bg-muted/30">
          <InfoPanel structure={structure} health={health} />
        </div>
      )}
    </div>
  );
}
