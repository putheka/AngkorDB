import {
  booleanCellRenderer,
  ImageWindowLoaderImpl,
  loadingCellRenderer,
  markerCellRenderer,
  textCellRenderer,
  type AllCellRenderers,
  type GridCell,
  type InnerGridCell,
} from "@glideapps/glide-data-grid";

/** A cell with the words VoiceOver has for it. */
export type SpokenCell = GridCell & { spoken?: string };

/**
 * The grid is a picture with a table behind it for VoiceOver. By itself that table holds the
 * value alone, and nothing at all for NULL; here it holds what `getCellContent` says (ANG-239).
 */
const wordsOf = (cell: InnerGridCell) => ("spoken" in cell ? String(cell.spoken) : "");

/** The kinds of cells we use, in place of all those the grid knows. */
export const CELL_RENDERERS = [
  { ...textCellRenderer, getAccessibilityString: wordsOf },
  { ...booleanCellRenderer, getAccessibilityString: wordsOf },
  { ...loadingCellRenderer, getAccessibilityString: () => "loading" },
  markerCellRenderer,
] as typeof AllCellRenderers;

/** We show no images, but the grid wants something that could load them. */
export const IMAGE_LOADER = new ImageWindowLoaderImpl();
