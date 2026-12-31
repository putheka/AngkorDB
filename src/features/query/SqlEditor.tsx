import {
  copyLineDown,
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
  toggleComment,
} from "@codemirror/commands";
import { PostgreSQL, sql } from "@codemirror/lang-sql";
import { bracketMatching, indentUnit, syntaxHighlighting } from "@codemirror/language";
import { selectNextOccurrence } from "@codemirror/search";
import { Compartment, EditorState, Prec, type Extension } from "@codemirror/state";
import {
  EditorView,
  crosshairCursor,
  drawSelection,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
  type KeyBinding,
  rectangularSelection,
} from "@codemirror/view";
import { vim } from "@replit/codemirror-vim";
import { marginField, setMarks, statementMargin } from "@/features/query/statementMargin";
import type { Marks } from "@/features/query/statementMarks";
import type { SavedQuery } from "@/bindings";
import { sqlAutocomplete } from "@/features/query/completion/source";
import type { SchemaIndex } from "@/features/query/completion/suggest";
import { editorTheme, highlightStyle } from "@/features/query/editorTheme";
import { errorMarks, setError, type ErrorNote } from "@/features/query/errorNote";
import { FormatError, formatSql } from "@/features/query/format";
import { fieldAt } from "@/features/query/fields/fields";
import { FONT_CHOICES } from "@/features/query/prefs";
import { bindingsOf } from "@/features/shortcuts/bindings";
import { commands } from "@/lib/ipc";
import { COMMANDS } from "@/features/shortcuts/commands";
import { toCodeMirrorKey } from "@/features/shortcuts/keys";
import { useShortcuts } from "@/stores/shortcuts";
import { useEditorPrefs } from "@/stores/editorPrefs";
import {
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  type CSSProperties,
  type Ref,
} from "react";

export type RunMode = "current" | "all";

/**
 * The editor's own commands on the keys the registry says (`commands.ts`), above everything
 * else, vim included.
 */
function appKeymap(
  runKey: (mode: RunMode) => () => boolean,
  formatRef: { current: () => void },
): Extension {
  const handlers: Record<string, (view: EditorView) => boolean> = {
    "editor.run": runKey("current"),
    "editor.runAll": runKey("all"),
    "editor.format": () => {
      formatRef.current();
      return true;
    },
    "editor.comment": toggleComment,
    "editor.duplicateLine": copyLineDown,
    "editor.selectNext": selectNextOccurrence,
  };
  const { overrides } = useShortcuts.getState();
  const bindings: KeyBinding[] = [];
  for (const def of COMMANDS) {
    const run = handlers[def.id];
    if (!run) continue;
    for (const chord of bindingsOf(def, overrides)) {
      const key = toCodeMirrorKey(chord);
      if (key) bindings.push({ key, run, preventDefault: true });
    }
  }
  return Prec.highest(keymap.of(bindings));
}

/** What the tab around the editor can ask of it. */
export interface SqlEditorHandle {
  focus: () => void;
  /** Move the cursor to `offset`, underline the word there and say what is wrong under it. */
  showError: (offset: number, note?: ErrorNote) => void;
  /** Take that away: the text is run again. */
  clearError: () => void;
  /** Replace the selection (or insert at the cursor) with `text`, and focus the editor. */
  insertText: (text: string) => void;
  /** Lay out the selection, or everything when nothing is selected. */
  format: () => void;
  /** The text as it is now, and where the cursor or selection is. */
  snapshot: () => { text: string; from: number; to: number };
}

export interface EditorMargin {
  /** What became of the statements; the marks move with the text. */
  marks: Marks;
  onMarksChange: (marks: Marks) => void;
  /** The statement of the last run whose result is in front. */
  shown: number | null;
  /** A click: run that statement, or show what it gave. */
  onRun: (from: number, to: number) => void;
  onOpen: (index: number) => void;
}

interface SqlEditorProps {
  ref?: Ref<SqlEditorHandle>;
  initialText: string;
  initialSelection: { anchor: number; head: number };
  onTextChange: (text: string) => void;
  onSelectionChange: (selection: { anchor: number; head: number }) => void;
  /** ⌘↵ runs the selection or the statement at the cursor; ⌘⇧↵ runs everything. */
  onRun: (mode: RunMode) => void;
  /** The schema to complete names from (ANG-30); `null` until it has loaded. */
  completion: SchemaIndex | null;
  /** Written with `/name`. */
  savedQueries?: readonly SavedQuery[] | undefined;
  /** The statements' column. Without it there is none (a notebook cell runs as a whole). */
  margin?: EditorMargin;
  /** The text could not be formatted; this says why. */
  onFormatError?: (message: string) => void;
}

/** Vim keys on or off. High precedence: vim has to see keys before the other bindings. */
const vimExtension = (on: boolean): Extension => (on ? Prec.high(vim({ status: true })) : []);
const numbersExtension = (on: boolean): Extension => (on ? lineNumbers() : []);
const wrapExtension = (on: boolean): Extension => (on ? EditorView.lineWrapping : []);
const tabExtension = (size: number): Extension => [
  EditorState.tabSize.of(size),
  indentUnit.of(" ".repeat(size)),
];

/**
 * CodeMirror 6 with the PostgreSQL dialect. The document lives in the editor while it is open;
 * the parent hears about changes and keeps the text, so it survives the editor being unmounted
 * when another tab comes to the front.
 */
export function SqlEditor({
  ref,
  initialText,
  initialSelection,
  onTextChange,
  onSelectionChange,
  onRun,
  completion,
  savedQueries,
  margin,
  onFormatError,
}: SqlEditorProps) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  // The editor is created once; these always point at the latest props.
  const latest = {
    onTextChange,
    onSelectionChange,
    onRun,
    completion,
    savedQueries,
    margin,
    onFormatError,
  };
  const callbacks = useRef(latest);
  useLayoutEffect(() => {
    callbacks.current = latest;
  });

  // The preferences (ANG-34). The parts CodeMirror owns are swapped in place, without recreating
  // the editor (that would lose the undo history); the font goes through CSS variables.
  const prefs = useEditorPrefs();
  const latestPrefs = useRef(prefs);
  useEffect(() => {
    latestPrefs.current = prefs;
  });
  const parts = useRef({
    vim: new Compartment(),
    numbers: new Compartment(),
    wrap: new Compartment(),
    tabs: new Compartment(),
    shortcuts: new Compartment(),
  });

  /** Format the selection, or all of the text; the cursor stays about where it was. */
  const formatText = () => {
    const editor = view.current;
    if (!editor) return;
    const { from, to } = editor.state.selection.main;
    const whole = from === to;
    const start = whole ? 0 : from;
    const end = whole ? editor.state.doc.length : to;
    const before = editor.state.sliceDoc(start, end);
    try {
      const after = formatSql(before, {
        keywordCase: latestPrefs.current.keywordCase,
        tabWidth: latestPrefs.current.tabSize,
      });
      if (after === before) return;
      editor.dispatch({
        changes: { from: start, to: end, insert: after },
        selection: whole
          ? { anchor: Math.min(from, after.length) }
          : { anchor: start, head: start + after.length },
        scrollIntoView: true,
        userEvent: "input.format",
      });
    } catch (error) {
      const message = error instanceof FormatError ? error.message : "Could not format this SQL.";
      callbacks.current.onFormatError?.(message);
    }
  };
  const formatRef = useRef(formatText);
  useEffect(() => {
    formatRef.current = formatText;
  });

  useImperativeHandle(ref, () => ({
    focus: () => view.current?.focus(),
    showError: (offset, note) => {
      const editor = view.current;
      if (!editor) return;
      const at = Math.min(Math.max(offset, 0), editor.state.doc.length);
      // Postgres points at the start of `u.emial`; the word at fault may come after it.
      const wrong = note?.fix?.wrong;
      const near = editor.state.sliceDoc(at, at + 200);
      const found = wrong ? near.toLowerCase().indexOf(wrong.toLowerCase()) : -1;
      // Gone from there (the text was edited since): don't offer to replace something else.
      const shown = note && found < 0 ? { ...note, fix: null } : note;
      const field = fieldAt(near, 0);
      const word = field ? { from: at, to: at + 1 + field.length } : editor.state.wordAt(at);
      const from = found >= 0 ? at + found : word ? word.from : at;
      const to =
        found >= 0 && wrong
          ? from + wrong.length
          : word
            ? word.to
            : Math.min(at + 1, editor.state.doc.length);
      editor.dispatch({
        selection: { anchor: from },
        effects: [
          setError.of({ from, to, note: shown ?? null }),
          EditorView.scrollIntoView(from, { y: "center" }),
        ],
      });
    },
    clearError: () => view.current?.dispatch({ effects: setError.of(null) }),
    format: () => formatRef.current(),
    insertText: (text) => {
      const editor = view.current;
      if (!editor) return;
      const { from, to } = editor.state.selection.main;
      editor.dispatch({
        changes: { from, to, insert: text },
        selection: { anchor: from + text.length },
        scrollIntoView: true,
        userEvent: "input.paste",
      });
      editor.focus();
    },
    snapshot: () => {
      const editor = view.current;
      const main = editor?.state.selection.main;
      return { text: editor?.state.doc.toString() ?? "", from: main?.from ?? 0, to: main?.to ?? 0 };
    },
  }));

  useEffect(() => {
    if (!host.current) return;
    const runKey = (mode: RunMode) => () => {
      callbacks.current.onRun(mode);
      return true;
    };
    const length = initialText.length;
    const state = EditorState.create({
      doc: initialText,
      selection: {
        anchor: Math.min(initialSelection.anchor, length),
        head: Math.min(initialSelection.head, length),
      },
      extensions: [
        parts.current.vim.of(vimExtension(latestPrefs.current.vim)),
        parts.current.numbers.of(numbersExtension(latestPrefs.current.lineNumbers)),
        parts.current.wrap.of(wrapExtension(latestPrefs.current.wordWrap)),
        parts.current.tabs.of(tabExtension(latestPrefs.current.tabSize)),
        // Several cursors: ⌘-click adds one, ⌥-drag makes a column, ⌘D picks the next match.
        EditorState.allowMultipleSelections.of(true),
        rectangularSelection(),
        crosshairCursor(),
        highlightActiveLineGutter(),
        highlightActiveLine(),
        drawSelection(),
        history(),
        bracketMatching(),
        sql({ dialect: PostgreSQL, upperCaseKeywords: false }),
        sqlAutocomplete(
          () => callbacks.current.completion,
          () => callbacks.current.savedQueries ?? [],
        ),
        syntaxHighlighting(highlightStyle),
        errorMarks,
        margin
          ? statementMargin({
              marks: margin.marks,
              shown: margin.shown,
              split: (text) => commands.splitSql(text),
              onRun: (from, to) => callbacks.current.margin?.onRun(from, to),
              onOpen: (index) => callbacks.current.margin?.onOpen(index),
            })
          : [],
        editorTheme,
        // The app's own shortcuts come before vim, which would swallow ⌘-keys in normal mode.
        // Their keys are the registry's, so changing one applies to the open editors too.
        parts.current.shortcuts.of(appKeymap(runKey, formatRef)),
        keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab]),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) callbacks.current.onTextChange(update.state.doc.toString());
          const moved = update.state.field(marginField, false)?.marks;
          const before = update.startState.field(marginField, false)?.marks;
          const known = callbacks.current.margin;
          if (moved && moved !== before && moved !== known?.marks) known?.onMarksChange(moved);
          if (update.selectionSet || update.docChanged) {
            const { anchor, head } = update.state.selection.main;
            callbacks.current.onSelectionChange({ anchor, head });
          }
        }),
      ],
    });
    const editor = new EditorView({ state, parent: host.current });
    view.current = editor;
    return () => {
      editor.destroy();
      view.current = null;
    };
    // Created once per mount. The text and selection it starts with are the saved ones.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const marks = margin?.marks;
  const shown = margin?.shown ?? null;
  // Marks from a run (they may have changed while another tab was in front).
  useLayoutEffect(() => {
    const editor = view.current;
    if (!editor) return;
    const now = editor.state.field(marginField, false);
    if (!now || !marks) return;
    if (now.marks !== marks || now.shown !== shown) {
      editor.dispatch({ effects: setMarks.of({ marks, shown }) });
    }
  }, [marks, shown]);

  // Shortcuts the person changes while the editor is open.
  const overrides = useShortcuts((s) => s.overrides);
  useEffect(() => {
    const editor = view.current;
    if (!editor) return;
    const runKey = (mode: RunMode) => () => {
      callbacks.current.onRun(mode);
      return true;
    };
    editor.dispatch({
      effects: parts.current.shortcuts.reconfigure(appKeymap(runKey, formatRef)),
    });
  }, [overrides]);

  // Preferences that change while the editor is open.
  useEffect(() => {
    const editor = view.current;
    if (!editor) return;
    editor.dispatch({
      effects: [
        parts.current.vim.reconfigure(vimExtension(prefs.vim)),
        parts.current.numbers.reconfigure(numbersExtension(prefs.lineNumbers)),
        parts.current.wrap.reconfigure(wrapExtension(prefs.wordWrap)),
        parts.current.tabs.reconfigure(tabExtension(prefs.tabSize)),
      ],
    });
  }, [prefs.vim, prefs.lineNumbers, prefs.wordWrap, prefs.tabSize]);
  useEffect(() => {
    view.current?.requestMeasure();
  }, [prefs.fontFamily, prefs.fontSize]);

  const fonts = {
    "--editor-font": FONT_CHOICES[prefs.fontFamily].css,
    "--editor-font-size": `${prefs.fontSize}px`,
  } as CSSProperties;
  return <div ref={host} style={fonts} className="h-full min-h-0" />;
}
