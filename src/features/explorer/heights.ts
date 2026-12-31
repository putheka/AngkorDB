import type { Density } from "@/features/appearance/prefs";
import type { ExplorerRow } from "@/features/explorer/explorerRows";

const HEIGHTS: Record<ExplorerRow["type"], number> = {
  environment: 32,
  connection: 34,
  database: 28,
  schema: 28,
  group: 28,
  object: 28,
  bookmark: 26,
  note: 28,
};
/** Khmer and Thai still fit in a compact row: 24 px is the least for this size of text. */
const STEP: Record<Density, number> = { compact: -4, normal: 0, comfortable: 4 };

export const rowHeight = (type: ExplorerRow["type"], density: Density): number =>
  Math.max(24, HEIGHTS[type] + STEP[density]);
