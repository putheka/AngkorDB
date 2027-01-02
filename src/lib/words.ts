/**
 * What the system calls the things the app's texts name. The texts are written for a Mac;
 * `words` says the same for the system the app runs on. Pure; no alias imports (unit-tested in
 * Node).
 */
import { WINDOWS } from "./platform.ts";

/** Longer phrases first: "Touch ID" alone would take the start of the one that explains it. */
const ON_WINDOWS: readonly (readonly [RegExp, string])[] = [
  [/Touch ID or your Mac password/g, "Windows Hello or your Windows password"],
  [/Touch ID/g, "Windows Hello"],
  [/Show in Finder/g, "Show in File Explorer"],
  [/(?:the macOS |the |your )?Keychain/g, "Credential Manager"],
  [/Homebrew, Postgres\.app, the EDB installer, PATH/g, "the PostgreSQL installer, PATH"],
  [/brew install postgresql@(\d+)/g, "version $1 from postgresql.org/download/windows"],
  [/AngkorDB ▸ Check for Updates/g, "The menu ▸ Check for updates"],
  [/macOS/g, "Windows"],
  [/\bMac\b/g, "PC"],
];

export function words(text: string, windows = WINDOWS): string {
  if (!windows) return text;
  return ON_WINDOWS.reduce((said, [mac, here]) => said.replace(mac, here), text);
}
