/** The editor's margin: which statement ⌘Return runs, and what became of each one (ANG-197). */
import { StateEffect, StateField, type EditorState, type Extension } from "@codemirror/state";
import {
  Decoration,
  EditorView,
  gutter,
  GutterMarker,
  ViewPlugin,
  WidgetType,
  type ViewUpdate,
} from "@codemirror/view";

import type { StatementSpan } from "@/bindings";
import {
  actionOf,
  describeMark,
  markOf,
  moveMarks,
  NO_MARKS,
  settleMarks,
  spanAt,
  type Change,
  type MarkAction,
  type Marks,
  type StatementMark,
} from "@/features/query/statementMarks";

/** The text is split again when the typing pauses this long; until then the marks only move. */
const SPLIT_AFTER_MS = 150;

interface Margin {
  spans: readonly StatementSpan[];
  marks: Marks;
  /** Which statement of the last run has its result in front. */
  shown: number | null;
  /** What ⌘Return runs: the selection, or the statement at the cursor. */
  current: Change | null;
}

const setSpans = StateEffect.define<readonly StatementSpan[]>();
export const setMarks = StateEffect.define<{ marks: Marks; shown: number | null }>();

function currentOf(state: EditorState, spans: readonly StatementSpan[]): Change | null {
  const { from, to } = state.selection.main;
  if (to > from) return { from, to };
  const span = spanAt(spans, from);
  return span && { from: span.start, to: span.end };
}

export const marginField = StateField.define<Margin>({
  create: () => ({ spans: [], marks: NO_MARKS, shown: null, current: null }),
  update(value, transaction) {
    let { spans, marks, shown } = value;
    if (transaction.docChanged) {
      const { changes } = transaction;
      const edits: Change[] = [];
      changes.iterChangedRanges((from, to) => edits.push({ from, to }));
      marks = moveMarks(marks, edits, (position, side) => changes.mapPos(position, side));
      spans = spans
        .map((s) => ({
          start: changes.mapPos(s.start, -1),
          code: changes.mapPos(s.code, 1),
          end: changes.mapPos(s.end, 1),
          terminatedEnd: changes.mapPos(s.terminatedEnd, 1),
        }))
        .filter((s) => s.end > s.start);
    }
    for (const effect of transaction.effects) {
      if (effect.is(setSpans)) {
        spans = effect.value;
        marks = settleMarks(marks, spans, (from, to) => transaction.state.sliceDoc(from, to));
      } else if (effect.is(setMarks)) {
        ({ marks, shown } = effect.value);
      }
    }
    const same = spans === value.spans && marks === value.marks && shown === value.shown;
    if (same && !transaction.selection) return value;
    return { spans, marks, shown, current: currentOf(transaction.state, spans) };
  },
  provide: (field) => EditorView.decorations.from(field, said),
});

/** "20 rows, 57 ms" behind the line a statement starts on. */
class SaidWidget extends WidgetType {
  private readonly text: string;
  constructor(text: string) {
    super();
    this.text = text;
  }
  override eq(other: SaidWidget) {
    return other.text === this.text;
  }
  override toDOM() {
    const element = document.createElement("span");
    element.className = "cm-sql-said";
    element.textContent = this.text;
    return element;
  }
}

function said({ marks }: Margin) {
  return (view: EditorView) => {
    const { doc } = view.state;
    const ranges = [];
    let line = -1;
    for (const mark of marks) {
      // A failure has its own note under the line. Gray marks keep theirs for the tooltip.
      if (mark.state !== "done" || mark.edited || mark.from > doc.length) continue;
      const end = doc.lineAt(mark.from).to;
      if (end === line) continue;
      line = end;
      ranges.push(Decoration.widget({ widget: new SaidWidget(mark.text), side: 1 }).range(end));
    }
    return Decoration.set(ranges);
  };
}

const SVG = "http://www.w3.org/2000/svg";
/** Lucide's shapes, on a 24 px grid. */
const SHAPES = {
  play: "M7 4.5v15l12-7.5z",
  running: "M12 7v5l3 2M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18",
  done: "M5 12.5l4.5 4.5L19 7.5",
  failed: "M6.5 6.5l11 11M17.5 6.5l-11 11",
};

function icon(shape: keyof typeof SHAPES): SVGSVGElement {
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("class", `cm-sql-shape cm-sql-shape-${shape}`);
  const path = svg.appendChild(document.createElementNS(SVG, "path"));
  path.setAttribute("d", SHAPES[shape]);
  return svg;
}

class StateMarker extends GutterMarker {
  override elementClass: string;
  /** What there is to click, if a statement starts on this line. */
  private readonly look: {
    state: StatementMark["state"] | null;
    title: string;
    action: MarkAction;
    tone: "" | "edited" | "shown";
  } | null;
  constructor(current: boolean, look: StateMarker["look"]) {
    super();
    this.elementClass = current ? "cm-sql-current" : "";
    this.look = look;
  }
  override eq(other: StateMarker) {
    return (
      other.elementClass === this.elementClass &&
      other.look?.state === this.look?.state &&
      other.look?.title === this.look?.title &&
      other.look?.action === this.look?.action &&
      other.look?.tone === this.look?.tone
    );
  }
  override toDOM() {
    const box = document.createElement("span");
    if (!this.look) return box;
    const { state, title, action, tone } = this.look;
    box.className = `cm-sql-mark ${tone ? `cm-sql-mark-${tone}` : ""}`;
    box.title = title;
    if (state) box.append(icon(state));
    if (action === "run") box.append(icon("play"));
    if (action) box.dataset["action"] = action;
    return box;
  }
}

/** The statement whose place in the margin is on this line: the worst off, if there are more. */
function onLine({ spans, marks }: Margin, from: number, to: number) {
  let low = 0;
  let high = spans.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((spans[middle]?.code ?? 0) < from) low = middle + 1;
    else high = middle;
  }
  const weight = { failed: 3, running: 2, done: 1 };
  let best: { span: StatementSpan; mark: StatementMark | null } | null = null;
  for (let i = low; i < spans.length; i++) {
    const span = spans[i];
    if (!span || span.code > to) break;
    const mark = markOf(marks, span);
    if (!best || (mark ? weight[mark.state] : 0) > (best.mark ? weight[best.mark.state] : 0)) {
      best = { span, mark };
    }
  }
  return best;
}

const isBusy = (marks: Marks) => marks.some((m) => m.state === "running");

function markerFor(state: EditorState, from: number, to: number): GutterMarker | null {
  const margin = state.field(marginField);
  const { current, marks, shown } = margin;
  const inCurrent = current !== null && from <= current.to && to >= current.from;
  const found = onLine(margin, from, to);
  if (!found) return inCurrent ? new StateMarker(true, null) : null;
  const { mark } = found;
  const action = actionOf(mark, isBusy(marks));
  const tone = mark?.edited ? "edited" : mark?.latest && mark.index === shown ? "shown" : "";
  return new StateMarker(inCurrent, {
    state: mark?.state ?? null,
    title: describeMark(mark, action),
    action,
    tone,
  });
}

/** Where every statement of a text is. */
type Split = (sql: string) => Promise<StatementSpan[]>;

const splitter = (split: Split) =>
  ViewPlugin.fromClass(
    class {
      private timer: ReturnType<typeof setTimeout> | undefined;
      private gone = false;
      private readonly view: EditorView;
      constructor(view: EditorView) {
        this.view = view;
        void this.read();
      }
      update(update: ViewUpdate) {
        if (!update.docChanged) return;
        clearTimeout(this.timer);
        this.timer = setTimeout(() => void this.read(), SPLIT_AFTER_MS);
      }
      private async read() {
        const { doc } = this.view.state;
        const spans = await split(doc.toString()).catch(() => null);
        // Edited in the meantime: another answer is on its way.
        if (!spans || this.gone || this.view.state.doc !== doc) return;
        this.view.dispatch({ effects: setSpans.of(spans) });
      }
      destroy() {
        this.gone = true;
        clearTimeout(this.timer);
      }
    },
  );

export interface MarginHandlers {
  /** What was known when the editor was last open. */
  marks: Marks;
  shown: number | null;
  split: Split;
  /** Run the statement at `from`..`to`. */
  onRun: (from: number, to: number) => void;
  /** Show what a statement of the last run gave. */
  onOpen: (index: number) => void;
}

export function statementMargin({ marks, shown, split, onRun, onOpen }: MarginHandlers): Extension {
  return [
    marginField.init(() => ({ spans: [], marks, shown, current: null })),
    splitter(split),
    gutter({
      class: "cm-sql-state",
      lineMarker: (view, block) => {
        const line = view.state.doc.lineAt(block.from);
        return markerFor(view.state, line.from, line.to);
      },
      lineMarkerChange: (update) =>
        update.startState.field(marginField) !== update.state.field(marginField),
      initialSpacer: () => new StateMarker(false, null),
      domEventHandlers: {
        mousedown: (view, block, event) => {
          if (!(event instanceof MouseEvent) || event.button !== 0) return false;
          const line = view.state.doc.lineAt(block.from);
          const margin = view.state.field(marginField);
          const found = onLine(margin, line.from, line.to);
          if (!found) return false;
          const { span, mark } = found;
          const action = actionOf(mark, isBusy(margin.marks));
          event.preventDefault();
          if (action === "open" && mark) onOpen(mark.index);
          if (action === "run") {
            // The cursor goes there too, so the bar and ⌘Return stay on what was just run.
            view.dispatch({ selection: { anchor: span.code } });
            view.focus();
            onRun(span.start, span.end);
          }
          return true;
        },
      },
    }),
  ];
}
