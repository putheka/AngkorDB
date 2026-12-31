import {
  acceptCompletion,
  autocompletion,
  closeCompletion,
  completionStatus,
  currentCompletions,
  moveCompletionSelection,
  startCompletion,
  type CompletionSource,
} from "@codemirror/autocomplete";
import { PostgreSQL, keywordCompletionSource } from "@codemirror/lang-sql";
import { Prec, StateEffect, StateField, type Extension } from "@codemirror/state";
import { keymap, type Command, type EditorView } from "@codemirror/view";

import type { SavedQuery } from "@/bindings";
import { returnAccepts } from "@/features/query/completion/accept";
import { analyze } from "@/features/query/completion/analyze";
import { renderIcon, renderOwner, type SqlCompletion } from "@/features/query/completion/render";
import { slashAt, slashOptions, textFor } from "@/features/query/completion/slash";
import { suggest, type SchemaIndex, type Suggestion } from "@/features/query/completion/suggest";

/** How the text around the cursor is quoted, so that accepting doesn't quote it twice. */
interface Quotes {
  /** Quote characters already typed before the word. */
  before: number;
  /** The closing one that is there already. */
  after: number;
}

function toCompletion(s: Suggestion, quotes: Quotes): SqlCompletion {
  return {
    label: s.label,
    kind: s.type,
    ...(s.detail === undefined ? {} : { detail: s.detail }),
    ...(s.owner === undefined ? {} : { owner: s.owner }),
    ...(s.note === undefined ? {} : { info: s.note }),
    ...(s.boost === undefined ? {} : { boost: s.boost }),
    apply: (view, _completion, from, to) => {
      const start = from - quotes.before;
      // A function: write the call and put the cursor inside the parentheses.
      const text = s.call ? `${s.insert}()` : s.insert;
      view.dispatch({
        changes: { from: start, to: to + quotes.after, insert: text },
        selection: { anchor: start + text.length - (s.call === "args" ? 1 : 0) },
        userEvent: "input.complete",
      });
    },
  };
}

/** Saved queries, after a `/` where a statement can begin. */
function savedSource(getSaved: () => readonly SavedQuery[]): CompletionSource {
  return (context) => {
    const text = context.state.doc.toString();
    const from = slashAt(text, context.pos);
    if (from === null) return null;
    const options = slashOptions(getSaved()).map(({ label, folder, note, sql }): SqlCompletion => ({
      label,
      displayLabel: label.slice(1),
      kind: "saved",
      info: note,
      ...(folder ? { owner: folder } : {}),
      apply: (view, _completion, start, to) => {
        const insert = textFor(sql, view.state.doc.toString(), start);
        view.dispatch({
          changes: { from: start, to, insert },
          selection: { anchor: start + insert.length },
          userEvent: "input.complete",
        });
      },
    }));
    return options.length === 0 ? null : { from, options, validFor: /^\/(?:[^\s/*][^/*\n]*)?$/ };
  };
}

/** `source`, but not while a `/name` is typed: that is no SQL. */
const unlessSlash =
  (source: CompletionSource): CompletionSource =>
  (context) =>
    slashAt(context.state.doc.toString(), context.pos) === null ? source(context) : null;

/** Names from the schema: tables after FROM, columns after `alias.`, columns and functions elsewhere. */
export function schemaSource(getIndex: () => SchemaIndex | null): CompletionSource {
  return (context) => {
    const index = getIndex();
    if (!index) return null;
    const text = context.state.doc.toString();
    const found = analyze(text, context.pos);
    if (found.kind === "none") return null;
    if (found.kind === "value") {
      const quotes = { before: 1, after: found.closed ? 1 : 0 };
      const options = suggest(index, found).map((s) => toCompletion(s, quotes));
      return options.length === 0 ? null : { from: found.from, options, validFor: /^[^']*$/ };
    }
    // Typing opens the list once there is a word, or right where a short list says it all: after
    // a dot, a JOIN, an ON, or a comparison with an enum. Ctrl-Space opens it anywhere.
    let suggestions = suggest(index, found);
    if (!context.explicit && found.prefix === "" && found.kind !== "member") {
      suggestions = suggestions.filter((s) => s.type === "join" || s.type === "value");
    }
    if (suggestions.length === 0) return null;
    const quoted = found.prefix.startsWith('"');
    const quotes = {
      before: quoted ? 1 : 0,
      after: quoted && text.charAt(context.pos) === '"' ? 1 : 0,
    };
    return {
      from: found.from + quotes.before,
      options: suggestions.map((s) => toCompletion(s, quotes)),
      // An empty word shows only the short list: ask again at the first letter.
      validFor:
        found.prefix === "" && !context.explicit && found.kind !== "member"
          ? /^$/
          : quoted
            ? /^[^"]*$/
            : /^[\w$]*$/,
    };
  };
}

/** The words of SQL, after everything that has a name. Not where only a table can follow. */
const keywords: CompletionSource = (context) => {
  const found = analyze(context.state.doc.toString(), context.pos);
  if (found.kind !== "expression") return null;
  if (found.prefix === "" && !context.explicit) return null;
  const result = keywordCompletionSource(PostgreSQL, false)(context);
  if (!result || result instanceof Promise) return result;
  return { ...result, options: result.options.map((o) => ({ ...o, boost: -50 })) };
};

const walked = StateEffect.define();

/** Has the person gone through the open list with the arrow keys? */
const moved = StateField.define<boolean>({
  create: () => false,
  update: (value, transaction) => {
    if (transaction.effects.some((e) => e.is(walked))) return true;
    return transaction.docChanged || transaction.selection ? false : value;
  },
});

const walk =
  (forward: boolean, by?: "page"): Command =>
  (view) => {
    if (!moveCompletionSelection(forward, by)(view)) return false;
    view.dispatch({ effects: walked.of(null) });
    return true;
  };

/** Return: take the entry when it was chosen, else close the list and start the new line. */
function acceptOnReturn(view: EditorView): boolean {
  if (completionStatus(view.state) !== "active") return false;
  const { state } = view;
  // A `/name` is no SQL: whoever types it wants the query.
  if (slashAt(state.doc.toString(), state.selection.main.head) !== null) {
    return acceptCompletion(view);
  }
  const accepts = returnAccepts({
    moved: state.field(moved),
    context: analyze(state.doc.toString(), state.selection.main.head),
    labels: currentCompletions(state).map((c) => c.label),
  });
  if (accepts) return acceptCompletion(view);
  closeCompletion(view);
  return false;
}

/** The editor extension: our schema-aware source, the PostgreSQL keywords and saved queries. */
export function sqlAutocomplete(
  getIndex: () => SchemaIndex | null,
  getSaved: () => readonly SavedQuery[],
): Extension {
  return [
    moved,
    autocompletion({
      override: [savedSource(getSaved), unlessSlash(schemaSource(getIndex)), unlessSlash(keywords)],
      activateOnTyping: true,
      activateOnTypingDelay: 10,
      maxRenderedOptions: 60,
      defaultKeymap: false,
      icons: false,
      addToOptions: [
        { render: renderIcon, position: 20 },
        { render: renderOwner, position: 90 },
      ],
    }),
    Prec.highest(
      keymap.of([
        { key: "Ctrl-Space", run: startCompletion },
        { key: "Escape", run: closeCompletion },
        { key: "ArrowDown", run: walk(true) },
        { key: "ArrowUp", run: walk(false) },
        { key: "PageDown", run: walk(true, "page") },
        { key: "PageUp", run: walk(false, "page") },
        { key: "Enter", run: acceptOnReturn },
        { key: "Tab", run: acceptCompletion },
      ]),
    ),
  ];
}
