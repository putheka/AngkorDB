import { allowedName } from "@/lib/paths";

/** Ask the person for a file with the system's file dialog. `null` when they cancel. */
export async function pickFile(title: string): Promise<string | null> {
  const { open } = await import("@tauri-apps/plugin-dialog");
  const chosen = await open({ title, multiple: false, directory: false });
  return typeof chosen === "string" ? chosen : null;
}

/** Ask where to save a file, with the system's dialog. `null` when they cancel. */
export async function pickSavePath(
  title: string,
  defaultName: string,
  extension: string,
): Promise<string | null> {
  const { save } = await import("@tauri-apps/plugin-dialog");
  return save({
    title,
    defaultPath: allowedName(defaultName),
    filters: [{ name: extension, extensions: [extension] }],
  });
}

/** Ask for a folder. `null` when they cancel. */
export async function pickFolder(title: string): Promise<string | null> {
  const { open } = await import("@tauri-apps/plugin-dialog");
  const chosen = await open({ title, multiple: false, directory: true });
  return typeof chosen === "string" ? chosen : null;
}

/** Ask for a data file to import, with the system's dialog. `null` when they cancel. */
export async function pickDataFile(title: string): Promise<string | null> {
  const { open } = await import("@tauri-apps/plugin-dialog");
  const chosen = await open({
    title,
    multiple: false,
    directory: false,
    filters: [{ name: "Data files", extensions: ["csv", "tsv", "txt", "json", "ndjson", "jsonl"] }],
  });
  return typeof chosen === "string" ? chosen : null;
}

/** Ask for a backup: a file, or (a directory backup) a folder. `null` when they cancel. */
export async function pickBackup(title: string, folder: boolean): Promise<string | null> {
  const { open } = await import("@tauri-apps/plugin-dialog");
  const chosen = await open({ title, multiple: false, directory: folder });
  return typeof chosen === "string" ? chosen : null;
}

/** Ask for a connections file to read. `null` when they cancel. */
export async function pickConnectionFile(title: string): Promise<string | null> {
  const { open } = await import("@tauri-apps/plugin-dialog");
  const chosen = await open({
    title,
    multiple: false,
    directory: false,
    filters: [{ name: "AngkorDB connections", extensions: ["json"] }],
  });
  return typeof chosen === "string" ? chosen : null;
}

/** Ask for a notebook file to open. `null` when they cancel. */
export async function pickNotebookFile(): Promise<string | null> {
  const { open } = await import("@tauri-apps/plugin-dialog");
  const chosen = await open({
    title: "Open a notebook",
    multiple: false,
    directory: false,
    filters: [{ name: "Notebooks", extensions: ["angkordb-notebook"] }],
  });
  return typeof chosen === "string" ? chosen : null;
}
