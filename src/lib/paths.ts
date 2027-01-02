/**
 * The parts of a file's path. Windows writes `C:\\Users\\me\\a.csv` and takes `/` too; on a Mac `\\`
 * is a letter like any other. Pure; no alias imports (unit-tested in Node).
 */
import { WINDOWS } from "./platform.ts";

/** The last part of a path: the file's name. */
export function fileName(path: string, windows = WINDOWS): string {
  const whole = path.replace(windows ? /[\\/]+$/ : /\/+$/, "");
  const cut = Math.max(whole.lastIndexOf("/"), windows ? whole.lastIndexOf("\\") : -1);
  return whole.slice(cut + 1);
}

/** Names Windows keeps for devices, whatever comes after the first dot. */
const DEVICE = /^(con|prn|aux|nul|com\d|lpt\d)(?=\.|$)/i;

/** A name to suggest for a file, without what Windows refuses in one. */
export function allowedName(name: string, windows = WINDOWS): string {
  if (!windows) return name;
  const clean = name
    // eslint-disable-next-line no-control-regex -- exactly the characters that are refused
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_")
    .replace(/[. ]+$/, "");
  return DEVICE.test(clean) ? `_${clean}` : clean || "file";
}
