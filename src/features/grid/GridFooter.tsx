import type { ReactNode } from "react";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  DatabaseZapIcon,
  DownloadIcon,
  UploadIcon,
  MoreHorizontalIcon,
} from "lucide-react";

import type { ResultColumn } from "@/bindings";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { ColumnLayout } from "@/features/grid/columns";
import { ColumnsMenu } from "@/features/grid/ColumnsMenu";
import { PAGE_SIZES } from "@/features/grid/tableViews";
import { formatCompact, formatDuration } from "@/lib/format";
import { cn } from "@/lib/utils";

const number = new Intl.NumberFormat("en-US");

export interface GridFooterProps {
  /** Where one is in a table that is scrolled as a whole: then there are no pages. */
  position?: ReactNode;
  page: number;
  pageSize: number;
  /** Rows on this page. */
  rowCount: number;
  hasMore: boolean;
  /** `exact: false` is the planner's guess. `null` while unknown. */
  total: { count: number; exact: boolean } | null;
  /** How long the rows of this page took to load, in milliseconds. */
  queryMs: number | null;
  /** Edits waiting to be saved: a chip between the pager and the buttons. */
  pending?: ReactNode;
  columns: ResultColumn[];
  layout: ColumnLayout;
  onPage: (page: number) => void;
  onPageSize: (size: number) => void;
  onLayoutChange: (layout: ColumnLayout) => void;
  /** Ask for the real count; shown next to an estimate, or when a filter makes it unknown. */
  onCountExactly: () => void;
  /** Export the rows of this table (what the filter matches) to a file. */
  onExport?: () => void;
  /** Import a CSV or JSON file into this table. Left out for a view. */
  onImport?: () => void;
  /** Make test rows for this table. Left out for a view. */
  onGenerate?: () => void;
}

/** `‹ 1–500 of ~1.2M ›`, page size, column visibility and import / export. */
export function GridFooter(props: GridFooterProps) {
  const { page, pageSize, rowCount, hasMore, total, layout, columns } = props;
  const first = page * pageSize + 1;
  const range =
    rowCount === 0 ? "No rows" : `${number.format(first)}–${number.format(first + rowCount - 1)}`;
  const totalText = total
    ? `${total.exact ? "" : "~"}${total.exact ? number.format(total.count) : formatCompact(total.count)}`
    : "";

  return (
    // The footer is a container: its buttons drop their words when it is narrow (a small window,
    // the details panel open). As a last resort it scrolls sideways, so nothing is cut off.
    <footer className="@container/footer flex h-9 shrink-0 [scrollbar-width:none] items-center justify-between gap-3 overflow-x-auto border-t px-2 text-xs">
      <div
        className={cn(
          "flex shrink-0 items-center gap-1",
          // In half a window there is no room for both, and Save has to be in sight.
          props.pending && "@max-[28rem]/footer:hidden",
        )}
      >
        {props.position ?? (
          <>
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label="Previous page"
              disabled={page === 0}
              onClick={() => props.onPage(page - 1)}
            >
              <ChevronLeftIcon />
            </Button>
            <span className="min-w-28 text-center tabular-nums @max-[28rem]/footer:min-w-0">
              {range}
              {rowCount > 0 && totalText !== "" && <> of {totalText}</>}
            </span>
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label="Next page"
              disabled={!hasMore}
              onClick={() => props.onPage(page + 1)}
            >
              <ChevronRightIcon />
            </Button>
          </>
        )}
        {props.queryMs !== null && (
          <span className="text-muted-foreground tabular-nums @max-[28rem]/footer:hidden">
            {formatDuration(props.queryMs)}
          </span>
        )}
        {/* A guess can be made exact; with a filter there is no guess until someone counts. */}
        {((total && !total.exact) || (!total && hasMore)) && (
          <Button
            variant="ghost"
            size="xs"
            className="@max-[28rem]/footer:hidden"
            onClick={props.onCountExactly}
          >
            {total ? "Count exactly" : "Count rows"}
          </Button>
        )}
      </div>

      {props.pending && (
        // Never narrower than its buttons: the footer scrolls sideways before Save is cut off.
        <div className="flex min-w-[17rem] flex-1 justify-center overflow-hidden">
          {props.pending}
        </div>
      )}

      <div className="flex shrink-0 items-center gap-1">
        {(props.onImport || props.onExport || props.onGenerate) && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label="Import and export"
                title="Import and export"
              >
                <MoreHorizontalIcon />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent side="top" align="start">
              {props.onImport && (
                <DropdownMenuItem onSelect={props.onImport}>
                  <UploadIcon />
                  Import…
                </DropdownMenuItem>
              )}
              {props.onGenerate && (
                <DropdownMenuItem onSelect={props.onGenerate}>
                  <DatabaseZapIcon />
                  Generate rows…
                </DropdownMenuItem>
              )}
              {props.onExport && (
                <DropdownMenuItem onSelect={props.onExport}>
                  <DownloadIcon />
                  Export…
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        {!props.position && (
          <Select value={String(pageSize)} onValueChange={(v) => props.onPageSize(Number(v))}>
            <SelectTrigger size="sm" className="h-6 gap-1 px-2 text-xs" aria-label="Rows per page">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {PAGE_SIZES.map((size) => (
                <SelectItem key={size} value={String(size)}>
                  {size} rows
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}

        <ColumnsMenu columns={columns} layout={layout} onLayoutChange={props.onLayoutChange} />
      </div>
    </footer>
  );
}
