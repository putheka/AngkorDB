import {
  parseNotebook,
  serializeNotebook,
  titleFromPath,
  type Notebook,
} from "@/features/notebook/notebookFile";
import { useRecentNotebooks } from "@/features/notebook/notebookRecentsStore";
import { commands } from "@/lib/ipc";
import { pickNotebookFile, pickSavePath } from "@/lib/pickFile";

/** What opening a notebook file gave: the notebook and what was left out of it, or why not. */
export type OpenedNotebook =
  | { ok: true; path: string; notebook: Notebook; skippedCells: number; droppedResults: number }
  | { ok: false; path: string; error: string; missing: boolean };

/** Read and check the notebook at `path`. A file that is gone is forgotten from the recent list. */
export async function openNotebookAt(path: string): Promise<OpenedNotebook> {
  let text: string;
  try {
    text = await commands.readNotebookFile(path);
  } catch (e) {
    const code = typeof e === "object" && e !== null && "code" in e ? e.code : null;
    const message =
      typeof e === "object" && e !== null && "message" in e && typeof e.message === "string"
        ? e.message
        : "The notebook could not be opened.";
    if (code === "NOT_FOUND") useRecentNotebooks.getState().forget(path);
    return { ok: false, path, error: message, missing: code === "NOT_FOUND" };
  }
  const parsed = parseNotebook(text);
  if (!parsed.ok) return { ok: false, path, error: parsed.error, missing: false };
  useRecentNotebooks.getState().add(path, parsed.notebook.title || titleFromPath(path));
  return {
    ok: true,
    path,
    notebook: parsed.notebook,
    skippedCells: parsed.skippedCells,
    droppedResults: parsed.droppedResults,
  };
}

/** Ask which notebook to open, then open it. `null` when they cancel. */
export async function chooseAndOpenNotebook(): Promise<OpenedNotebook | null> {
  const path = await pickNotebookFile();
  return path === null ? null : openNotebookAt(path);
}

/** Write the notebook to `path`, and remember it as a recent one. */
export async function saveNotebookAt(path: string, notebook: Notebook): Promise<void> {
  await commands.writeNotebookFile(path, serializeNotebook(notebook));
  useRecentNotebooks.getState().add(path, notebook.title);
}

/** Ask where to save a notebook. `null` when they cancel. */
export async function chooseNotebookPath(title: string): Promise<string | null> {
  // The title can hold characters a file name can't.
  // eslint-disable-next-line no-control-regex
  const name = title.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "-").trim() || "Untitled";
  const path = await pickSavePath(
    "Save the notebook",
    `${name}.angkordb-notebook`,
    "angkordb-notebook",
  );
  return path === null || path.toLowerCase().endsWith(".angkordb-notebook")
    ? path
    : `${path}.angkordb-notebook`;
}
