import { ChevronDownIcon, ChevronUpIcon, Maximize2Icon, SearchIcon } from "lucide-react";
import { useMemo, useState } from "react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { JsonRaw } from "@/features/grid/detail/JsonRaw";
import { JsonTree } from "@/features/grid/detail/JsonTree";
import { formatJson, stringifyJson, tryParseJson, type JsonNode } from "@/lib/json";
import { findInJson } from "@/lib/jsonFind";
import { cn } from "@/lib/utils";

/** Lines of the tree in view: beside the table, and in the wide view. */
const ROOM = 15;
const WIDE_ROOM = 28;

const number = new Intl.NumberFormat("en-US");

interface JsonEditorProps {
  /** The JSON text as it is now. */
  value: string;
  /** Called with every valid text: after each tree edit, and while typing as soon as it parses. */
  onChange: (text: string) => void;
  readOnly: boolean;
  /** The column's name, for the paths of its values. */
  column: string;
  /** Names the column among all others: the places opened in it stay open in the next row. */
  memory: string;
  onFilter?: ((where: string) => void) | undefined;
}

/**
 * Edit a json / jsonb value as a tree or as text (Raw). Whatever is shown as valid has already
 * been passed on, so there is nothing to apply; text that does not parse stays here, with the
 * error, until it is fixed. Numbers keep every digit.
 */
export function JsonEditor(props: JsonEditorProps) {
  const { value, onChange, column } = props;
  const [mode, setMode] = useState<"tree" | "raw">("tree");
  const [draft, setDraft] = useState(value);
  const [query, setQuery] = useState("");
  const [wide, setWide] = useState(false);
  /** Back from the wide view: the focus goes to the button that opened it. */
  const [returned, setReturned] = useState(false);
  // A value that arrives from outside (Revert, another row) replaces what is typed here.
  const [seen, setSeen] = useState(value);
  if (value !== seen) {
    setSeen(value);
    setDraft(value);
  }

  const apply = (text: string) => {
    setDraft(text);
    // Only a text that is passed on counts as "seen": an invalid draft must not be replaced by
    // the last valid value that the parent still holds.
    if (tryParseJson(text).ok) {
      setSeen(text);
      onChange(text);
    }
  };

  const shared = { ...props, mode, onMode: setMode, draft, apply, query, onQuery: setQuery };
  if (!wide) return <JsonBody {...shared} onWiden={() => setWide(true)} returned={returned} />;
  return (
    <>
      <p className="rounded-md border border-dashed p-2 text-xs text-muted-foreground">
        Open in the wide view.
      </p>
      <Dialog
        open
        onOpenChange={(open) => {
          setWide(open);
          setReturned(true);
        }}
      >
        <DialogContent
          aria-describedby={undefined}
          // The keys pressed in here are not for the field this was opened from.
          onKeyDown={(e) => e.stopPropagation()}
          className="flex h-[85vh] flex-col gap-3 sm:max-w-5xl"
        >
          <DialogTitle className="truncate pr-8">{column}</DialogTitle>
          <JsonBody {...shared} />
        </DialogContent>
      </Dialog>
    </>
  );
}

interface JsonBodyProps extends JsonEditorProps {
  mode: "tree" | "raw";
  onMode: (mode: "tree" | "raw") => void;
  draft: string;
  apply: (text: string) => void;
  query: string;
  onQuery: (query: string) => void;
  /** Open the wide view; without it, this is the wide view. */
  onWiden?: () => void;
  returned?: boolean;
}

function JsonBody({
  readOnly,
  column,
  memory,
  onFilter,
  mode,
  onMode,
  draft,
  apply,
  query,
  onQuery,
  onWiden,
  returned = false,
}: JsonBodyProps) {
  const isWide = onWiden === undefined;
  const parsed = useMemo(() => tryParseJson(draft), [draft]);
  const [at, setAt] = useState(0);
  const { matches, more } = useMemo(
    () => (parsed.ok ? findInJson(parsed.node, query) : { matches: [], more: false }),
    [parsed, query],
  );
  const current = Math.min(at, Math.max(0, matches.length - 1));
  const step = (by: number) => {
    if (matches.length > 0) setAt((current + by + matches.length) % matches.length);
  };

  const applyNode = (node: JsonNode) => apply(stringifyJson(node));
  const reformat = (indent: number | null, spaced = true) => {
    if (parsed.ok) apply(formatJson(draft, indent, spaced));
  };

  return (
    <div className={cn("flex flex-col gap-1.5", isWide && "min-h-0 flex-1")}>
      <div className="flex items-center gap-1">
        <div role="tablist" aria-label="JSON view" className="flex rounded-md border p-0.5 text-xs">
          {(["tree", "raw"] as const).map((m) => (
            <button
              key={m}
              type="button"
              role="tab"
              aria-selected={mode === m}
              onClick={() => onMode(m)}
              className={cn(
                "rounded px-2 py-0.5",
                mode === m
                  ? "bg-background text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {m === "tree" ? "Tree" : "Raw"}
            </button>
          ))}
        </div>
        <div className="ml-auto flex gap-1">
          {!readOnly && (
            <>
              <Button size="xs" variant="ghost" disabled={!parsed.ok} onClick={() => reformat(2)}>
                Format
              </Button>
              <Button
                size="xs"
                variant="ghost"
                disabled={!parsed.ok}
                onClick={() => reformat(null, false)}
              >
                Minify
              </Button>
            </>
          )}
          {onWiden && (
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label="Wide view"
              title="Wide view"
              autoFocus={returned}
              onClick={onWiden}
            >
              <Maximize2Icon />
            </Button>
          )}
        </div>
      </div>

      {mode === "tree" ? (
        parsed.ok ? (
          <div
            className={cn(
              "flex flex-col overflow-hidden rounded-md border bg-muted/20",
              isWide && "min-h-0 flex-1",
            )}
          >
            <div className="flex h-7 shrink-0 items-center gap-1.5 border-b px-2">
              <SearchIcon className="size-3 shrink-0 text-muted-foreground" />
              <input
                autoFocus={isWide}
                value={query}
                onChange={(e) => {
                  onQuery(e.target.value);
                  setAt(0);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    e.stopPropagation();
                    step(e.shiftKey ? -1 : 1);
                  } else if (e.key === "Escape" && query !== "") {
                    e.preventDefault();
                    e.stopPropagation();
                    onQuery("");
                  }
                }}
                placeholder="Find a key or value"
                aria-label="Find a key or value"
                spellCheck={false}
                autoComplete="off"
                className="h-5 min-w-0 flex-1 bg-transparent text-xs outline-none placeholder:text-muted-foreground"
              />
              {query.trim() !== "" && (
                <>
                  <span
                    role="status"
                    className="shrink-0 text-xs text-muted-foreground tabular-nums"
                  >
                    {matches.length === 0
                      ? "Not found"
                      : `${number.format(current + 1)} of ${number.format(matches.length)}${more ? "+" : ""}`}
                  </span>
                  {matches.length > 1 && (
                    <>
                      <Button
                        size="icon-xs"
                        variant="ghost"
                        aria-label="Previous match"
                        onClick={() => step(-1)}
                      >
                        <ChevronUpIcon />
                      </Button>
                      <Button
                        size="icon-xs"
                        variant="ghost"
                        aria-label="Next match"
                        onClick={() => step(1)}
                      >
                        <ChevronDownIcon />
                      </Button>
                    </>
                  )}
                </>
              )}
            </div>
            <div className={cn("overflow-auto p-1.5", isWide ? "min-h-0 flex-1" : "max-h-80")}>
              <JsonTree
                node={parsed.node}
                onChange={applyNode}
                readOnly={readOnly}
                column={column}
                memory={memory}
                room={isWide ? WIDE_ROOM : ROOM}
                query={query.trim()}
                matches={matches}
                current={current}
                onFilter={onFilter}
              />
            </div>
          </div>
        ) : (
          <p className="rounded-md border border-dashed p-2 text-xs text-muted-foreground">
            The text is not valid JSON, so there is no tree. Fix it in Raw.
          </p>
        )
      ) : (
        <div
          className={cn("overflow-hidden rounded-md border", isWide ? "min-h-0 flex-1" : "h-60")}
        >
          <JsonRaw text={draft} onChange={apply} readOnly={readOnly} />
        </div>
      )}

      {parsed.ok ? (
        <p className="text-xs text-muted-foreground">Valid JSON</p>
      ) : (
        <p role="alert" className="text-xs text-destructive">
          Line {parsed.error.line}, column {parsed.error.column}: {parsed.error.message}. The value
          stays as it was until this is valid.
        </p>
      )}
    </div>
  );
}
