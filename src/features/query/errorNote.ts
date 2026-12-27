/** The note under the line a statement failed on, and its underline (ANG-198). */
import { StateEffect, StateField, type EditorState, type Range } from "@codemirror/state";
import { Decoration, EditorView, WidgetType, type DecorationSet } from "@codemirror/view";

import { asIdentifier, type Misspelled } from "@/features/query/errorFix";

export interface ErrorNote {
  message: string;
  hint: string | null;
  fix: Misspelled | null;
}

interface Shown {
  from: number;
  to: number;
  note: ErrorNote | null;
}

export const setError = StateEffect.define<Shown | null>();

/** Replace the underlined word with the suggested one, quoting it when it has to be. */
function applyFix(view: EditorView, from: number, to: number, right: string) {
  // The underline covers the word only, so quotes typed around it stay.
  const quoted = view.state.sliceDoc(Math.max(0, from - 1), from) === '"';
  const insert = quoted ? right.replaceAll('"', '""') : asIdentifier(right);
  view.dispatch({
    changes: { from, to, insert },
    selection: { anchor: from + insert.length },
    userEvent: "input.complete",
  });
  view.focus();
}

class NoteWidget extends WidgetType {
  private readonly shown: Shown;
  constructor(shown: Shown) {
    super();
    this.shown = shown;
  }
  override eq(other: NoteWidget) {
    return other.shown === this.shown;
  }
  override toDOM(view: EditorView) {
    const { note, from, to } = this.shown;
    const box = document.createElement("div");
    box.className = "cm-sql-note";
    box.setAttribute("role", "status");
    // `textContent` only: the server's words are never read as markup.
    const line = (text: string, className: string) => {
      const element = box.appendChild(document.createElement("span"));
      element.className = className;
      element.textContent = text;
    };
    line(note?.message ?? "", "cm-sql-note-message");
    if (note?.hint) line(`Hint: ${note.hint}`, "cm-sql-note-hint");
    if (note?.fix) {
      const { wrong, right } = note.fix;
      const button = box.appendChild(document.createElement("button"));
      button.type = "button";
      button.textContent = `Change to ${right}`;
      button.setAttribute("aria-label", `Change ${wrong} to ${right}`);
      button.addEventListener("click", () => applyFix(view, from, to, right));
    }
    return box;
  }
  override ignoreEvent() {
    return true;
  }
}

function decorate(state: EditorState, shown: Shown): DecorationSet {
  const ranges: Range<Decoration>[] = [
    Decoration.mark({ class: "cm-sql-error" }).range(shown.from, shown.to),
  ];
  if (shown.note) {
    const end = state.doc.lineAt(shown.from).to;
    ranges.push(
      Decoration.widget({ widget: new NoteWidget(shown), block: true, side: 1 }).range(end),
    );
  }
  return Decoration.set(ranges, true);
}

/** Stays until the line the error is on is edited; edits elsewhere only move it along. */
export const errorMarks = StateField.define<{ shown: Shown | null; marks: DecorationSet }>({
  create: () => ({ shown: null, marks: Decoration.none }),
  update(value, transaction) {
    for (const effect of transaction.effects) {
      if (effect.is(setError)) {
        const shown = effect.value;
        return {
          shown,
          marks: shown ? decorate(transaction.state, shown) : Decoration.none,
        };
      }
    }
    const { shown } = value;
    if (!shown || !transaction.docChanged) return value;
    const line = transaction.startState.doc.lineAt(shown.from);
    if (transaction.changes.touchesRange(line.from, line.to)) {
      return { shown: null, marks: Decoration.none };
    }
    const moved = {
      ...shown,
      from: transaction.changes.mapPos(shown.from),
      to: transaction.changes.mapPos(shown.to),
    };
    return { shown: moved, marks: decorate(transaction.state, moved) };
  },
  provide: (field) => EditorView.decorations.from(field, (value) => value.marks),
});
