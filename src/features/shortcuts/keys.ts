/**
 * Key chords (ANG-52): how a shortcut is written, read from a key press, shown to people, and
 * handed to CodeMirror. Pure; no alias imports (unit-tested in Node).
 *
 * A chord is `Cmd+Shift+KeyP`: modifiers in a fixed order (Ctrl, Alt, Shift, Cmd), then the
 * physical key as `KeyboardEvent.code`. `code` rather than `key`, so that a shortcut is the same
 * place on every keyboard layout (⇧[ types `{` on a US layout and something else elsewhere).
 *
 * `Cmd` is the main key of the system: ⌘ on a Mac, Ctrl on Windows. So one list of shortcuts
 * serves both, and `Ctrl` (⌃) is only there on a Mac.
 */
import { WINDOWS } from "../../lib/platform.ts";

export interface Chord {
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
  cmd: boolean;
  /** `KeyboardEvent.code` of the key: "KeyP", "Digit0", "Enter", "BracketLeft", ... */
  code: string;
}

/** The part of a keyboard event that matters; a real `KeyboardEvent` has it. */
export interface KeyLike {
  code: string;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  metaKey: boolean;
  getModifierState?: (key: string) => boolean;
}

const MODIFIER_CODES = new Set([
  "ShiftLeft",
  "ShiftRight",
  "ControlLeft",
  "ControlRight",
  "AltLeft",
  "AltRight",
  "MetaLeft",
  "MetaRight",
  "CapsLock",
  "Fn",
]);

/** `Ctrl+Alt+Shift+Cmd+Code`, in that order. */
export function formatChordId(chord: Chord): string {
  return [
    chord.ctrl ? "Ctrl" : "",
    chord.alt ? "Alt" : "",
    chord.shift ? "Shift" : "",
    chord.cmd ? "Cmd" : "",
    chord.code,
  ]
    .filter(Boolean)
    .join("+");
}

const MODIFIERS: Record<string, keyof Omit<Chord, "code">> = {
  Ctrl: "ctrl",
  Alt: "alt",
  Shift: "shift",
  Cmd: "cmd",
};

/** The keys a chord can be made of (`KeyboardEvent.code` values). */
const KNOWN_CODE =
  /^(Key[A-Z]|Digit[0-9]|Numpad[0-9]|NumpadEnter|F([1-9]|1[0-9]|20)|Arrow(Up|Down|Left|Right)|Enter|Backspace|Delete|Tab|Escape|Space|Period|Comma|Slash|Backslash|IntlBackslash|BracketLeft|BracketRight|Minus|Equal|Semicolon|Quote|Backquote|Home|End|PageUp|PageDown)$/;

/** The chord written as `text`, or `null` when it isn't one (unknown modifier or key, no key). */
export function parseChord(text: string): Chord | null {
  const parts = text.split("+");
  const code = parts.pop();
  if (!code || !KNOWN_CODE.test(code)) return null;
  const chord: Chord = { ctrl: false, alt: false, shift: false, cmd: false, code };
  for (const part of parts) {
    const flag = MODIFIERS[part];
    if (!flag || chord[flag]) return null;
    chord[flag] = true;
  }
  return chord;
}

/** The canonical spelling of a chord that may have been written in another order. */
export function normalizeChord(text: string): string | null {
  const chord = parseChord(text);
  return chord ? formatChordId(chord) : null;
}

/** The chord a key press makes; `null` for a modifier on its own (nothing to bind yet). */
export function chordOf(event: KeyLike, windows = WINDOWS): Chord | null {
  if (!event.code || event.code === "Unidentified" || MODIFIER_CODES.has(event.code)) return null;
  if (windows) {
    // The Windows key is the system's. AltGr says it is Ctrl+Alt, but types: AltGr+E is € on a
    // German keyboard.
    if (event.metaKey || event.getModifierState?.("AltGraph")) return null;
    return {
      ctrl: false,
      alt: event.altKey,
      shift: event.shiftKey,
      cmd: event.ctrlKey,
      code: event.code,
    };
  }
  return {
    ctrl: event.ctrlKey,
    alt: event.altKey,
    shift: event.shiftKey,
    cmd: event.metaKey,
    code: event.code,
  };
}

export const chordIdOf = (event: KeyLike, windows = WINDOWS): string | null => {
  const chord = chordOf(event, windows);
  return chord ? formatChordId(chord) : null;
};

const SYMBOLS: Record<string, string> = {
  Enter: "↩",
  NumpadEnter: "⌤",
  Backspace: "⌫",
  Delete: "⌦",
  Tab: "⇥",
  Escape: "⎋",
  Space: "Space",
  ArrowUp: "↑",
  ArrowDown: "↓",
  ArrowLeft: "←",
  ArrowRight: "→",
  Period: ".",
  Comma: ",",
  Slash: "/",
  Backslash: "\\",
  BracketLeft: "[",
  BracketRight: "]",
  Minus: "-",
  Equal: "=",
  Semicolon: ";",
  Quote: "'",
  Backquote: "`",
  PageUp: "⇞",
  PageDown: "⇟",
  Home: "↖",
  End: "↘",
};

/** What Windows writes where a Mac has a sign of its own. */
const WINDOWS_NAMES: Record<string, string> = {
  Enter: "Enter",
  NumpadEnter: "Num Enter",
  Backspace: "Backspace",
  Delete: "Del",
  Tab: "Tab",
  Escape: "Esc",
  PageUp: "PgUp",
  PageDown: "PgDn",
  Home: "Home",
  End: "End",
};

/** The key as printed on a keycap: `KeyP` → P, `Digit0` → 0, `BracketLeft` → [. */
export function keyLabel(code: string, windows = WINDOWS): string {
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit[0-9]$/.test(code)) return code.slice(5);
  if (/^Numpad[0-9]$/.test(code)) return `Num ${code.slice(6)}`;
  return (windows ? WINDOWS_NAMES[code] : undefined) ?? SYMBOLS[code] ?? code;
}

/**
 * How a chord is shown. As on a Mac menu: `⌃⌥⇧⌘` then the key (`Cmd+Shift+KeyP` → ⇧⌘P); on
 * Windows in words (Ctrl+Shift+P).
 */
export function displayChord(chordText: string, windows = WINDOWS): string {
  const chord = parseChord(chordText);
  if (!chord) return chordText;
  if (windows) {
    return [
      chord.cmd || chord.ctrl ? "Ctrl" : "",
      chord.alt ? "Alt" : "",
      chord.shift ? "Shift" : "",
      keyLabel(chord.code, true),
    ]
      .filter(Boolean)
      .join("+");
  }
  return `${chord.ctrl ? "⌃" : ""}${chord.alt ? "⌥" : ""}${chord.shift ? "⇧" : ""}${chord.cmd ? "⌘" : ""}${keyLabel(chord.code, false)}`;
}

const SIGN_NAMES: Record<string, string> = {
  "⌘": "Ctrl",
  "⌃": "Ctrl",
  "⌥": "Alt",
  "⇧": "Shift",
  "⌫": "Backspace",
  "⌦": "Del",
  "↩": "Enter",
  "⎋": "Esc",
};
const MODIFIER_ORDER = ["⌘", "⌃", "⌥", "⇧"];

/**
 * A text with keys in it as a Mac writes them ("Save (⌘S)"), for the system the app runs on
 * ("Save (Ctrl+S)"). ↵ stays: it is printed on the keyboards of both.
 */
export function keyText(text: string, windows = WINDOWS): string {
  if (!windows) return text;
  return text
    .replace(/\bReturn\b/g, "Enter")
    .replace(
      /([⌘⌃⌥⇧]*)([⌫⌦↩↵⎋]|(?<=[⌘⌃⌥⇧])(?:-?[a-z]+|[A-Z][a-z]*|[0-9]))|[⌘⌃⌥⇧]/g,
      (all: string, signs = "", key = "") =>
        key === ""
          ? (SIGN_NAMES[all] ?? all)
          : [
              ...MODIFIER_ORDER.filter((sign) => signs.includes(sign)).map((s) => SIGN_NAMES[s]),
              SIGN_NAMES[key] ?? key.replace(/^-/, ""),
            ].join("+"),
    );
}

const CM_KEYS: Record<string, string> = {
  Period: ".",
  Comma: ",",
  Slash: "/",
  Backslash: "\\",
  BracketLeft: "[",
  BracketRight: "]",
  Minus: "-",
  Equal: "=",
  Semicolon: ";",
  Quote: "'",
  Backquote: "`",
  Space: "Space",
};

/**
 * The chord in CodeMirror's spelling (`Mod-Shift-f`), or `null` for a key it can't name.
 * `Mod` is the main key there too: ⌘ on a Mac, Ctrl elsewhere.
 */
export function toCodeMirrorKey(chordText: string): string | null {
  const chord = parseChord(chordText);
  if (!chord) return null;
  let key: string;
  if (/^Key[A-Z]$/.test(chord.code)) key = chord.code.slice(3).toLowerCase();
  else if (/^Digit[0-9]$/.test(chord.code)) key = chord.code.slice(5);
  else if (/^F([1-9]|1[0-2])$/.test(chord.code)) key = chord.code;
  else if (
    /^(Enter|Backspace|Delete|Tab|Escape|Arrow(Up|Down|Left|Right)|Home|End|PageUp|PageDown)$/.test(
      chord.code,
    )
  ) {
    key = chord.code;
  } else if (chord.code in CM_KEYS) key = CM_KEYS[chord.code] as string;
  else return null;
  return [
    chord.ctrl ? "Ctrl" : "",
    chord.alt ? "Alt" : "",
    chord.shift ? "Shift" : "",
    chord.cmd ? "Mod" : "",
    key,
  ]
    .filter(Boolean)
    .join("-");
}

/**
 * Chords that can't be given to a command: macOS or the native menu owns them, or a bare
 * letter would make typing impossible.
 */
const RESERVED = new Set([
  "Cmd+KeyQ", // quit
  "Cmd+KeyH", // hide
  "Alt+Cmd+KeyH",
  "Cmd+KeyM", // minimize
  "Cmd+KeyC", // copy, cut, paste, undo, redo, select all: the text fields need them
  "Cmd+KeyX",
  "Cmd+KeyV",
  "Cmd+KeyZ",
  "Shift+Cmd+KeyZ",
  "Cmd+KeyA",
  "Cmd+Comma", // settings, by macOS convention
  "Ctrl+Cmd+KeyF", // full screen
]);

const RESERVED_ON_WINDOWS = new Set([
  "Cmd+KeyC", // copy, cut, paste, undo, redo, select all
  "Cmd+KeyX",
  "Cmd+KeyV",
  "Cmd+KeyZ",
  "Cmd+KeyY",
  "Shift+Cmd+KeyZ",
  "Cmd+KeyA",
  "Cmd+Comma", // settings
  "Alt+F4", // close the window
  "Alt+Space", // the window's own menu
  "Cmd+Escape", // the Start menu
  "Shift+Cmd+Escape", // the Task Manager
  "Alt+Tab",
  "Alt+Cmd+Delete",
]);

/**
 * What the web view of Windows does by itself with a key, as a browser would: load the page again
 * (and lose every unsaved change), print it, search it, go back. Never wanted in the app.
 */
const BROWSER_KEYS = new Set([
  "F3",
  "Shift+F3",
  "F5",
  "Shift+F5",
  "Cmd+F5",
  "Cmd+KeyR",
  "Shift+Cmd+KeyR",
  "Cmd+KeyP",
  "Cmd+KeyF",
  "Cmd+KeyG",
  "Shift+Cmd+KeyG",
  "Cmd+KeyS",
  "Cmd+KeyU",
  "Cmd+KeyJ",
  "F7",
  "Alt+ArrowLeft",
  "Alt+ArrowRight",
  "Cmd+Equal",
  "Cmd+Minus",
  "Cmd+Digit0",
]);

/** Does the web view have to be kept from acting on this chord? */
export const isBrowserKey = (chordId: string, windows = WINDOWS): boolean =>
  windows && BROWSER_KEYS.has(chordId);

/** Why a chord can't be used, or `null` when it can. */
export function whyNotAllowed(chordText: string, windows = WINDOWS): string | null {
  const chord = parseChord(chordText);
  if (!chord) return "That is not a key combination.";
  if ((windows ? RESERVED_ON_WINDOWS : RESERVED).has(formatChordId(chord))) {
    return windows ? "Windows or the menu uses this one." : "macOS or the menu bar uses this one.";
  }
  const typesText =
    !chord.cmd &&
    !chord.ctrl &&
    !chord.alt &&
    (/^(Key[A-Z]|Digit[0-9]|Space|Numpad[0-9])$/.test(chord.code) ||
      chord.code in CM_KEYS ||
      chord.code === "Enter" ||
      chord.code === "Backspace" ||
      chord.code === "Delete");
  if (typesText) {
    return `Add ${windows ? "Ctrl or Alt" : "⌘, ⌃ or ⌥"}: a plain key has to stay for typing.`;
  }
  return null;
}

/** Codes the menu spells like the keyboard event does (the rest are letters and digits). */
const MENU_CODES =
  /^(Enter|Backspace|Delete|Tab|Escape|Space|Arrow(Up|Down|Left|Right)|Home|End|PageUp|PageDown|F([1-9]|1[0-9]|20)|Period|Comma|Slash|Backslash|BracketLeft|BracketRight|Minus|Equal|Semicolon|Quote|Backquote)$/;

/**
 * The chord as the native menu spells a key equivalent (`Shift+Cmd+E`, `Cmd+Equal`), or `null`
 * for a key it can't have (the numeric keypad, a key only some layouts have).
 */
export function toMenuAccelerator(chordText: string, windows = WINDOWS): string | null {
  const chord = parseChord(chordText);
  if (!chord) return null;
  let key: string;
  if (/^Key[A-Z]$/.test(chord.code)) key = chord.code.slice(3);
  else if (/^Digit[0-9]$/.test(chord.code)) key = chord.code;
  else if (MENU_CODES.test(chord.code)) key = chord.code;
  else return null;
  return [
    chord.ctrl || (chord.cmd && windows) ? "Ctrl" : "",
    chord.alt ? "Alt" : "",
    chord.shift ? "Shift" : "",
    chord.cmd && !windows ? "Cmd" : "",
    key,
  ]
    .filter(Boolean)
    .join("+");
}
