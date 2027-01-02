/**
 * Which system the app runs on, for the few things that differ. Pure; no alias imports
 * (unit-tested in Node).
 */

/** The web view names the system in its user agent (`Windows NT 10.0`). */
export const isWindowsAgent = (userAgent: string): boolean => /\bWindows\b/.test(userAgent);

export const WINDOWS = typeof navigator !== "undefined" && isWindowsAgent(navigator.userAgent);

/** The key shortcuts are made with, as `KeyboardEvent.key` calls it: ⌘, and Ctrl on Windows. */
export const MAIN_KEY = WINDOWS ? "Control" : "Meta";

/** Is the main key down? */
export const withMainKey = (
  event: { ctrlKey: boolean; metaKey: boolean },
  windows = WINDOWS,
): boolean => (windows ? event.ctrlKey : event.metaKey);
