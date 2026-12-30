import { HighlightStyle } from "@codemirror/language";
import { EditorView } from "@codemirror/view";
import { tags } from "@lezer/highlight";

/** Colors come from CSS variables in `globals.css`, so light and dark need no second style. */
export const highlightStyle = HighlightStyle.define([
  { tag: [tags.keyword, tags.operatorKeyword], color: "var(--sql-keyword)", fontWeight: "500" },
  { tag: [tags.string, tags.special(tags.string)], color: "var(--sql-string)" },
  { tag: [tags.number, tags.bool, tags.null], color: "var(--sql-number)" },
  { tag: [tags.typeName, tags.standard(tags.name), tags.propertyName], color: "var(--sql-type)" },
  { tag: [tags.lineComment, tags.blockComment], color: "var(--sql-comment)", fontStyle: "italic" },
]);

export const editorTheme = EditorView.theme({
  "&": {
    height: "100%",
    // Set per editor from the preferences (`--editor-font-size`, `--editor-font`).
    fontSize: "var(--editor-font-size, 13px)",
    backgroundColor: "var(--background)",
    color: "var(--foreground)",
  },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": {
    fontFamily: "var(--editor-font, var(--font-mono))",
    lineHeight: "1.6",
    overflow: "auto",
  },
  ".cm-content": { caretColor: "var(--foreground)", padding: "8px 0" },
  ".cm-cursor, .cm-dropCursor": { borderLeftColor: "var(--foreground)" },
  ".cm-gutters": {
    backgroundColor: "var(--background)",
    color: "var(--muted-foreground)",
    border: "none",
  },
  ".cm-lineNumbers .cm-gutterElement": { padding: "0 8px 0 12px", minWidth: "36px" },
  // The statements' own column, between the numbers and the text.
  ".cm-sql-state .cm-gutterElement": {
    width: "22px",
    display: "flex",
    justifyContent: "center",
    borderRight: "2px solid transparent",
  },
  ".cm-sql-state .cm-gutterElement.cm-sql-current": { borderRightColor: "var(--app-accent)" },
  ".cm-sql-mark": {
    position: "relative",
    width: "16px",
    height: "1.6em",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
  },
  ".cm-sql-mark[data-action]": { cursor: "pointer" },
  ".cm-sql-shape": {
    width: "14px",
    height: "14px",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: "2.25",
    strokeLinecap: "round",
    strokeLinejoin: "round",
  },
  ".cm-sql-shape-done": { color: "var(--success)" },
  ".cm-sql-shape-failed": { color: "var(--danger)" },
  ".cm-sql-shape-running": { color: "var(--info)" },
  ".cm-sql-mark-edited .cm-sql-shape": { color: "var(--muted-foreground)" },
  // The one whose result is in front.
  ".cm-sql-mark-shown .cm-sql-shape": {
    borderRadius: "4px",
    backgroundColor: "color-mix(in oklab, currentColor 22%, transparent)",
  },
  // Play takes the mark's place under the pointer: a click there runs the statement.
  ".cm-sql-shape-play": {
    position: "absolute",
    fill: "currentColor",
    color: "var(--app-accent)",
    opacity: "0",
  },
  ".cm-sql-state .cm-gutterElement:hover .cm-sql-shape-play": { opacity: "1" },
  ".cm-sql-state .cm-gutterElement:hover [data-action=run] .cm-sql-shape:not(.cm-sql-shape-play)": {
    opacity: "0",
  },
  ".cm-sql-said": {
    marginLeft: "2em",
    color: "var(--muted-foreground)",
    fontFamily: "var(--font-sans)",
    fontSize: "11px",
    pointerEvents: "none",
    userSelect: "none",
  },
  ".cm-activeLine": { backgroundColor: "color-mix(in oklab, var(--accent) 45%, transparent)" },
  ".cm-activeLineGutter": { backgroundColor: "transparent", color: "var(--foreground)" },
  ".cm-selectionBackground": {
    backgroundColor: "color-mix(in oklab, var(--app-accent) 28%, transparent) !important",
  },
  "&.cm-focused .cm-selectionBackground": {
    backgroundColor: "color-mix(in oklab, var(--app-accent) 38%, transparent) !important",
  },
  ".cm-matchingBracket": {
    backgroundColor: "color-mix(in oklab, var(--app-accent) 25%, transparent)",
    outline: "1px solid color-mix(in oklab, var(--app-accent) 50%, transparent)",
  },
  // The mode line of vim mode (`-- INSERT --`, `:` commands).
  ".cm-vim-panel": {
    padding: "2px 12px",
    fontFamily: "var(--editor-font, var(--font-mono))",
    fontSize: "12px",
    backgroundColor: "var(--muted)",
    color: "var(--muted-foreground)",
    borderTop: "1px solid var(--border)",
  },
  ".cm-vim-panel input": { color: "var(--foreground)", fontFamily: "inherit" },
  ".cm-fat-cursor": {
    backgroundColor: "color-mix(in oklab, var(--foreground) 70%, transparent) !important",
    color: "var(--background) !important",
  },
  "&:not(.cm-focused) .cm-fat-cursor": {
    background: "none !important",
    outline: "1px solid var(--foreground)",
    color: "inherit !important",
  },
  // Popups (completion and its notes). Without this CodeMirror paints its light ones in dark mode.
  ".cm-tooltip": {
    backgroundColor: "var(--popover)",
    color: "var(--popover-foreground)",
    border: "1px solid var(--border)",
    borderRadius: "8px",
    boxShadow: "0 8px 24px rgb(0 0 0 / 0.25)",
  },
  ".cm-tooltip.cm-tooltip-autocomplete > ul": {
    fontFamily: "var(--editor-font, var(--font-mono))",
    padding: "4px",
    minWidth: "18rem",
    maxWidth: "min(38rem, 90vw)",
    maxHeight: "17rem",
  },
  ".cm-tooltip.cm-tooltip-autocomplete > ul > li": {
    display: "flex",
    alignItems: "center",
    gap: "8px",
    padding: "3px 8px",
    borderRadius: "5px",
  },
  ".cm-sql-icon": {
    width: "14px",
    height: "14px",
    flexShrink: "0",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: "2",
    strokeLinecap: "round",
    strokeLinejoin: "round",
  },
  ".cm-completionLabel": { overflow: "hidden", textOverflow: "ellipsis" },
  ".cm-sql-owner": {
    flexShrink: "0",
    maxWidth: "10rem",
    overflow: "hidden",
    textOverflow: "ellipsis",
    color: "var(--muted-foreground)",
    fontSize: "0.85em",
  },
  ".cm-tooltip.cm-completionInfo": {
    padding: "6px 10px",
    margin: "0 4px",
    maxWidth: "20rem",
    fontSize: "0.9em",
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
  },
  ".cm-tooltip.cm-tooltip-autocomplete > ul > li[aria-selected]": {
    backgroundColor: "color-mix(in oklab, var(--app-accent) 24%, transparent)",
    color: "var(--foreground)",
  },
  ".cm-completionDetail": {
    flex: "1 1 auto",
    marginLeft: "auto",
    paddingLeft: "1.5em",
    textAlign: "right",
    overflow: "hidden",
    textOverflow: "ellipsis",
    color: "var(--muted-foreground)",
    fontSize: "0.85em",
    fontStyle: "normal",
  },
  ".cm-completionMatchedText": {
    color: "var(--info)",
    fontWeight: "600",
    textDecoration: "none",
  },
  ".cm-sql-note": {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "baseline",
    gap: "4px 10px",
    margin: "2px 8px 4px",
    padding: "4px 8px",
    borderLeft: "2px solid var(--destructive)",
    backgroundColor: "color-mix(in oklab, var(--destructive) 10%, transparent)",
    fontFamily: "var(--font-sans)",
    fontSize: "12px",
    whiteSpace: "normal",
  },
  ".cm-sql-note-message": { color: "var(--danger)", fontWeight: "500" },
  ".cm-sql-note-hint": { color: "var(--muted-foreground)" },
  ".cm-sql-note button": {
    padding: "1px 8px",
    border: "1px solid var(--border)",
    borderRadius: "5px",
    backgroundColor: "var(--background)",
    cursor: "pointer",
  },
  ".cm-sql-error": {
    textDecoration: "underline wavy var(--destructive)",
    textUnderlineOffset: "3px",
    backgroundColor: "color-mix(in oklab, var(--destructive) 15%, transparent)",
  },
});
