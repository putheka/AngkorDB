import { useQuery } from "@tanstack/react-query";
import { Maximize2Icon } from "lucide-react";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
} from "react";

import type { ColumnInfo } from "@/bindings";
import { Button } from "@/components/ui/button";
import { JsonRaw } from "@/features/grid/detail/JsonRaw";
import type { CellValue } from "@/features/grid/editing/changes";
import { checkValue } from "@/features/grid/editing/checkValue";
import { isDateKind, settle } from "@/features/grid/editing/dateWords";
import { editorKindOf, normalize, type EditorKind } from "@/features/grid/editing/editorKind";
import {
  booleanOfKey,
  isLong,
  matchingLabels,
  placeOver,
} from "@/features/grid/editing/editorRules";
import { DateBox } from "@/features/grid/editing/editors/DateBox";
import { LabelList } from "@/features/grid/editing/editors/LabelList";
import { LinkedList } from "@/features/grid/editing/editors/LinkedList";
import type { LinkedChoice } from "@/features/grid/editing/editors/useLinkedRows";
import { useLinkedRows } from "@/features/grid/editing/editors/useLinkedRows";
import { YesNo } from "@/features/grid/editing/editors/YesNo";
import { nowFor } from "@/features/grid/editing/moments";
import type { ForeignKeyGroup } from "@/features/grid/foreignKeys";
import { keyText } from "@/features/shortcuts/keys";
import { commands } from "@/lib/ipc";
import { formatJson, tryParseJson } from "@/lib/json";
import { cn } from "@/lib/utils";

/** A rectangle in window coordinates: where the cell being edited is. */
export interface Bounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CellEditorProps {
  connectionId: string;
  column: ColumnInfo;
  /** The cell as it is now, with edits already staged. */
  current: CellValue;
  /** A key the user typed to start editing: it replaces the text instead of editing it. */
  typed?: string;
  bounds: Bounds;
  /** The foreign key the column is part of: its rows can be searched. */
  group?: ForeignKeyGroup | undefined;
  onCommit: (value: CellValue) => void;
  /** A row of the linked table was picked: a value for every column of the key. */
  onCommitKey: (values: Record<string, CellValue>) => void;
  onCancel: () => void;
  /** It covers the window now, so what happens to the grid behind it doesn't matter. */
  onLarge: () => void;
}

/** How long the typing has to rest before a half-written value is called wrong. */
const TELL_AFTER = 500;

const NUMBERS: EditorKind[] = ["integer", "decimal"];
const NO_LABELS: string[] = [];
const NO_KEY: ForeignKeyGroup = { constraint: "", schema: "", table: "", pairs: [] };

const BOX =
  "w-full rounded-md border border-input bg-transparent px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40";
const WRONG = "border-danger focus-visible:border-danger";

/** JSON on one line is written out for the large view; anything else stays as it is. */
const written = (kind: EditorKind, text: string) =>
  kind === "json" && !text.includes("\n") && tryParseJson(text).ok ? formatJson(text, 2) : text;

/**
 * The popup for editing one cell, picked by the column's type (ANG-193): a text box, a date with
 * a calendar and words like `tomorrow`, yes / no, the labels of an enum, a search in the table a
 * foreign key points at, and a large view for long text and JSON. NULL (⌘⌫) and DEFAULT are at
 * the same place in each. Return saves, Esc cancels, and clicking away saves what was changed.
 * A value the server would refuse is told here (ANG-192); Return once more keeps it, to be put
 * right later.
 */
export function CellEditor({
  connectionId,
  column,
  current,
  typed,
  bounds,
  group,
  onCommit: commit,
  onCommitKey: commitKey,
  onCancel: cancel,
  onLarge,
}: CellEditorProps) {
  const kind = editorKindOf(column);
  const root = useRef<HTMLDivElement>(null);
  const listId = useId();

  // A user-made type is an enum when the catalog has labels for it.
  const enumQuery = useQuery({
    queryKey: ["schema", connectionId, "enum", column.typeOid],
    queryFn: () => commands.listEnumValues(connectionId, column.typeOid),
    enabled: kind === "userType",
    staleTime: 60_000,
  });
  const labels = enumQuery.data ?? NO_LABELS;
  const canGrow = !group && (kind === "text" || kind === "json" || kind === "userType");

  const startText = current.kind === "value" ? current.text : "";
  const [large, setLarge] = useState(() => canGrow && typed === undefined && isLong(startText));
  /** The text that counts as "nothing changed". */
  const [base, setBase] = useState(() => (large ? written(kind, startText) : startText));
  const [text, setText] = useState(typed ?? base);
  const [touched, setTouched] = useState(typed !== undefined);
  const [error, setError] = useState<string | null>(null);
  /** The item of the list the arrows or the pointer went to. */
  const [point, setPoint] = useState<number | null>(null);
  const [yesNo, setYesNo] = useState<CellValue>(() => {
    const key = typed === undefined ? null : booleanOfKey(typed);
    return key === null ? current : { kind: "value", text: key };
  });
  const [opened] = useState(() => new Date());

  const body = group
    ? "linked"
    : kind === "bool"
      ? "bool"
      : labels.length > 0
        ? "enum"
        : kind === "userType" && enumQuery.isPending
          ? "wait"
          : isDateKind(kind)
            ? "date"
            : canGrow
              ? large
                ? "large"
                : "lines"
              : "line";

  const linked = useLinkedRows(connectionId, group ?? NO_KEY, column.name, text, touched);
  const shownLabels = useMemo(
    () => matchingLabels(labels, touched ? text : ""),
    [labels, text, touched],
  );
  const at =
    body === "enum"
      ? (point ?? (touched ? 0 : Math.max(0, shownLabels.indexOf(startText))))
      : (point ?? (touched && linked.fresh && linked.rows?.length ? 0 : -1));

  const settleText = (value: string, now: Date) =>
    isDateKind(kind) ? settle(kind, value, startText, now) : value;
  const dirty = text !== base;
  const settled = settleText(text, opened);
  const problem = useMemo(
    () =>
      body === "bool" || body === "enum" || body === "wait"
        ? null
        : checkValue(kind, column, normalize(kind, settled)),
    [body, kind, column, settled],
  );
  /** The text that was looked at: nobody wants to hear that "20" is not a date yet. */
  const [rested, setRested] = useState<string | null>(typed === undefined ? base : null);
  /** The text Enter was pressed on: pressing it again keeps it. */
  const [warned, setWarned] = useState<string | null>(null);
  useEffect(() => {
    const timer = setTimeout(() => setRested(text), TELL_AFTER);
    return () => clearTimeout(timer);
  }, [text]);
  // An empty box that was empty before is just not filled in yet. In a search, a name is no
  // wrong key: that is only said once Return is pressed.
  const told =
    problem !== null &&
    ((rested === text && body !== "linked") || warned === text) &&
    (dirty || text !== "");
  const message = error ?? (told ? problem : null);

  const type = (next: string) => {
    setText(next);
    setTouched(true);
    setPoint(null);
    setError(null);
  };

  // Closing moves focus to the grid, which looks like "clicked away" to onBlur. Whatever
  // closes the editor first (save or cancel) is the only thing that counts.
  const finished = useRef(false);
  const once = (close: () => void) => {
    if (finished.current) return;
    finished.current = true;
    close();
  };
  const onCommit = (value: CellValue) => once(() => commit(value));
  const onCancel = () => once(cancel);
  const pickRow = ({ values }: LinkedChoice) =>
    once(() =>
      commitKey(
        Object.fromEntries(
          Object.entries(values).map(([name, value]) => [
            name,
            value === null ? { kind: "null" } : { kind: "value", text: value },
          ]),
        ),
      ),
    );

  // Put the cursor in: all text selected when editing, at the end when a typed key started it.
  // Again when another kind of box takes its place.
  useEffect(() => {
    const field = root.current?.querySelector<HTMLInputElement | HTMLTextAreaElement>(
      "input, textarea",
    );
    if (!field) {
      if (!root.current?.contains(document.activeElement)) root.current?.focus();
      return;
    }
    field.focus();
    if (body === "large") field.setSelectionRange(0, 0);
    else if (typed === undefined) field.select();
    else field.setSelectionRange(field.value.length, field.value.length);
  }, [body, typed]);

  useEffect(() => {
    if (large) onLarge();
    // Told once, when it becomes large.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [large]);
  const grow = () => {
    const next = written(kind, text);
    if (!dirty) setBase(next);
    setText(next);
    setLarge(true);
  };

  const valueOf = (value: string): CellValue => ({
    kind: "value",
    text: normalize(kind, settleText(value, new Date())),
  });
  const save = (value: string) => {
    // Written out for reading, and nothing else happened to it.
    if (large && !dirty) return onCancel();
    if (problem !== null && value === text && warned !== value) {
      setWarned(value);
      return;
    }
    onCommit(valueOf(value));
  };

  const setNull = () => {
    if (!column.nullable) {
      setError(`${column.name} can't be NULL.`);
      return;
    }
    onCommit({ kind: "null" });
  };

  /** Return in a box with a list under it. */
  const pickFromList = () => {
    if (body === "enum") {
      const label = shownLabels[at];
      if (label === undefined) setError(`${column.typeName} has no value like that.`);
      else onCommit({ kind: "value", text: label });
      return;
    }
    const row = linked.fresh ? linked.rows?.[at] : undefined;
    // Typed in full and nothing chosen: only this column, if the key has more of them.
    if (row && point === null && row.key === text.trim()) return save(text);
    // A key can be typed faster than it is found; a name has to be found.
    if (!row && !linked.fresh && kind !== "integer" && kind !== "uuid" && dirty) return;
    if (row) pickRow(row);
    else save(text);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return;
    const command = e.metaKey || e.ctrlKey;
    const inList = body === "enum" || body === "linked";
    const count = body === "enum" ? shownLabels.length : (linked.rows?.length ?? 0);
    const inField = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement;
    if (e.key === "Escape") {
      e.preventDefault();
      onCancel();
    } else if (command && e.key === "Backspace" && body !== "large") {
      // In the large view it deletes to the start of the line, as in every text.
      e.preventDefault();
      setNull();
    } else if (inList && inField && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      e.preventDefault();
      if (count > 0) {
        const from = at === -1 && e.key === "ArrowUp" ? 0 : at;
        setPoint((from + (e.key === "ArrowDown" ? 1 : -1) + count) % count);
      }
    } else if (e.key === "Enter" && inField) {
      if (inList) {
        e.preventDefault();
        pickFromList();
      } else if (body === "lines" && e.altKey) {
        e.preventDefault();
        grow();
      } else if (body === "lines" || body === "large") {
        // Text: Enter saves, Shift+Enter is a new line. JSON: Enter is a new line, ⌘Enter saves.
        if (kind === "json" || body === "large" ? command : !e.shiftKey) {
          e.preventDefault();
          save(text);
        }
      } else {
        e.preventDefault();
        save(text);
      }
    }
  };
  // ⌘↩ is a new line to the JSON editor, so it has to be taken before it gets there.
  const onKeyDownCapture = (e: KeyboardEvent) => {
    if (body !== "large" || e.key !== "Enter" || !(e.metaKey || e.ctrlKey)) return;
    e.preventDefault();
    e.stopPropagation();
    save(text);
  };

  // Clicking outside keeps a changed text, also a wrong one: it is marked in the grid, and what
  // was typed is not lost. An emptied number or date was more likely given up on, and so was a
  // search that found nothing.
  const onBlur = ({ target, relatedTarget }: FocusEvent) => {
    if (relatedTarget instanceof Node) {
      if (!root.current?.contains(relatedTarget)) leave();
      return;
    }
    // Clicked where nothing takes the focus. Or the box was swapped for a larger one with the
    // focus in it, or the window lost it: a moment later that can be told apart.
    setTimeout(() => {
      const inside = root.current?.contains(document.activeElement) ?? true;
      if (target.isConnected && !inside && document.hasFocus()) leave();
    });
  };
  const leave = () => {
    if (body === "enum" || body === "wait") return onCancel();
    if (body === "bool") return yesNo === current ? onCancel() : onCommit(yesNo);
    const givenUp = problem !== null && (text.trim() === "" || body === "linked");
    if (dirty && !givenUp) onCommit(valueOf(text));
    else onCancel();
  };

  // As large as it is, wherever the cell is: all of it stays in the window.
  const [height, setHeight] = useState(0);
  useLayoutEffect(() => {
    const box = root.current;
    if (!box) return;
    const measure = () => setHeight(box.offsetHeight);
    measure();
    const watcher = new ResizeObserver(measure);
    watcher.observe(box);
    return () => watcher.disconnect();
  }, []);
  const area = { width: window.innerWidth, height: window.innerHeight };
  const width = Math.min(Math.max(bounds.width, body === "linked" ? 360 : 300), area.width - 16);
  const place = placeOver(bounds, { width, height }, area);

  const hint = {
    linked: "↑↓ choose · ↵ select · esc cancel",
    enum: "↑↓ choose · ↵ select · esc cancel",
    bool: "space next · ↵ save · esc cancel",
    wait: "esc cancel",
    date: kind === "time" ? "↵ save · esc cancel" : "↵ save · ↓ calendar · esc cancel",
    line: "↵ save · esc cancel",
    lines: keyText(kind === "json" ? "⌘↵ save · esc cancel" : "↵ save · ⇧↵ new line · esc cancel"),
    large: keyText("⌘↵ save · esc cancel"),
  }[body];

  const field = {
    value: text,
    onChange: (e: { target: { value: string } }) => type(e.target.value),
    spellCheck: false,
    dir: "auto",
    placeholder:
      current.kind === "null"
        ? "NULL"
        : current.kind === "default"
          ? "DEFAULT"
          : body === "date"
            ? kind === "time"
              ? "now, +2h"
              : "tomorrow, now, +3d"
            : "",
    "aria-label": column.name,
    "aria-invalid": message !== null,
    "aria-describedby": message === null ? undefined : `${listId}-problem`,
  };
  const isNumber = NUMBERS.includes(kind) && body === "line";
  const line = (
    <input
      {...field}
      autoComplete="off"
      {...(body === "enum" || body === "linked"
        ? {
            role: "combobox",
            "aria-expanded": true,
            "aria-controls": listId,
            "aria-autocomplete": "list" as const,
            "aria-activedescendant": at === -1 ? undefined : `${listId}-${at}`,
          }
        : {})}
      className={cn(BOX, "h-8", message !== null && WRONG, isNumber && "text-right tabular-nums")}
    />
  );

  return (
    <>
      {large && <div aria-hidden className="fixed inset-0 z-50 bg-black/40" />}
      <div
        ref={root}
        role="dialog"
        data-cell-editor=""
        aria-label={`Edit ${column.name}`}
        tabIndex={-1}
        onKeyDown={onKeyDown}
        onKeyDownCapture={onKeyDownCapture}
        onBlur={onBlur}
        style={large ? undefined : { ...place, width }}
        className={cn(
          "fixed z-50 flex flex-col gap-2 rounded-lg border bg-popover p-2 text-popover-foreground shadow-md outline-none select-text",
          large
            ? "inset-0 m-auto h-[min(40rem,calc(100%-3rem))] w-[min(56rem,calc(100%-3rem))] p-3"
            : "overflow-y-auto",
        )}
      >
        <div className="flex items-center justify-between gap-2 text-2xs text-muted-foreground">
          <span className="truncate font-medium text-foreground">{column.name}</span>
          <span className="ml-auto shrink-0">
            {column.typeName}
            {group && ` → ${group.table}`}
          </span>
          {body === "lines" && (
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label={keyText("Larger editor (⌥↵)")}
              title={keyText("Larger editor (⌥↵)")}
              onClick={grow}
            >
              <Maximize2Icon />
            </Button>
          )}
        </div>

        {body === "bool" && (
          <YesNo
            name={column.name}
            value={yesNo}
            nullable={column.nullable}
            onPoint={setYesNo}
            onPick={onCommit}
          />
        )}
        {(body === "line" || body === "enum" || body === "linked") && line}
        {body === "enum" && (
          <LabelList
            id={listId}
            name={column.name}
            labels={shownLabels}
            at={at}
            current={current.kind === "value" ? current.text : null}
            onPoint={setPoint}
            onPick={(label) => onCommit({ kind: "value", text: label })}
          />
        )}
        {body === "linked" && group && (
          <LinkedList
            id={listId}
            table={group.table}
            rows={linked.rows}
            error={linked.error}
            fresh={linked.fresh}
            at={at}
            current={current.kind === "value" ? current.text : null}
            onPoint={setPoint}
            onPick={pickRow}
          />
        )}
        {body === "date" && isDateKind(kind) && (
          <DateBox
            kind={kind}
            text={text}
            settled={settled}
            now={opened}
            quiet={message !== null}
            onText={type}
            onDone={(value) => onCommit({ kind: "value", text: value })}
          >
            {line}
          </DateBox>
        )}
        {body === "lines" && (
          <textarea
            {...field}
            rows={Math.min(Math.max(text.split("\n").length, 2), 10)}
            className={cn(
              BOX,
              "shrink-0 resize-y py-1",
              message !== null && WRONG,
              kind === "json" && "font-mono text-xs",
            )}
          />
        )}
        {body === "large" &&
          (kind === "json" ? (
            <div className="min-h-0 flex-1 overflow-hidden rounded-md border">
              <JsonRaw text={text} onChange={type} readOnly={false} forCell />
            </div>
          ) : (
            <textarea
              {...field}
              className={cn(BOX, "min-h-0 flex-1 resize-none py-1.5", message !== null && WRONG)}
            />
          ))}

        {message && (
          <p id={`${listId}-problem`} role="alert" className="text-xs text-danger">
            {message}
            {error === null && warned === text && (
              <span className="text-muted-foreground">
                {" "}
                Press {keyText(large || kind === "json" ? "⌘↵" : "↵")} again to keep it anyway.
              </span>
            )}
          </p>
        )}

        <div className="flex flex-wrap items-center gap-1">
          <Button
            size="xs"
            variant="ghost"
            disabled={!column.nullable}
            title={
              column.nullable
                ? `Set NULL${large ? "" : keyText(" (⌘⌫)")}`
                : `${column.name} can't be NULL`
            }
            onClick={setNull}
          >
            Set NULL
          </Button>
          <Button size="xs" variant="ghost" onClick={() => onCommit({ kind: "default" })}>
            Set DEFAULT
          </Button>
          {kind === "uuid" && !group && (
            <Button size="xs" variant="outline" onClick={() => type(crypto.randomUUID())}>
              Generate
            </Button>
          )}
          {body === "date" && (
            <Button size="xs" variant="outline" onClick={() => type(nowFor(kind))}>
              Now
            </Button>
          )}
          {body === "large" && kind === "json" && (
            <Button
              size="xs"
              variant="outline"
              disabled={problem !== null}
              onClick={() => type(formatJson(text, 2))}
            >
              Format
            </Button>
          )}
          <span className="ml-auto text-2xs text-muted-foreground">{hint}</span>
        </div>
      </div>
    </>
  );
}
