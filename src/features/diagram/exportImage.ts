import { diagramSvg, type Palette } from "@/features/diagram/exportSvg";
import type { Card, Link, Point } from "@/features/diagram/layout";
import { commands } from "@/lib/ipc";
import { pickSavePath } from "@/lib/pickFile";

export type ImageFormat = "png" | "svg";

/** The longest side a PNG is drawn at: a huge diagram is scaled down, not refused. */
const MAX_SIDE = 16000;
const MAX_PIXELS = 100_000_000;

/**
 * A CSS color as `rgb(...)`, whatever the theme wrote (`oklch`, `color-mix`…): painted on one
 * pixel and read back, because other viewers can't read all of what the page can.
 */
export function toRgb(css: string): string {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return "#808080";
  ctx.clearRect(0, 0, 1, 1);
  ctx.fillStyle = css;
  ctx.fillRect(0, 0, 1, 1);
  const [r = 128, g = 128, b = 128] = ctx.getImageData(0, 0, 1, 1).data;
  return `rgb(${r},${g},${b})`;
}

/** The colors of the theme in use now, read from the page's own variables. */
export function currentPalette(): Palette {
  const probe = document.createElement("div");
  probe.style.display = "none";
  document.body.appendChild(probe);
  try {
    const color = (expression: string) => {
      probe.style.color = "";
      probe.style.color = expression;
      return toRgb(getComputedStyle(probe).color);
    };
    const dark = document.documentElement.classList.contains("dark");
    return {
      background: color("var(--background)"),
      card: color("var(--card)"),
      header: color("color-mix(in oklch, var(--muted) 50%, var(--card))"),
      stub: color("color-mix(in oklch, var(--muted) 60%, var(--card))"),
      text: color("var(--foreground)"),
      muted: color("var(--muted-foreground)"),
      border: color("var(--border)"),
      line: color("var(--muted-foreground)"),
      primaryKey: dark ? "rgb(251,191,36)" : "rgb(217,119,6)",
      foreignKey: dark ? "rgb(56,189,248)" : "rgb(2,132,199)",
    };
  } finally {
    probe.remove();
  }
}

function loadImage(svg: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("The picture could not be drawn."));
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  });
}

/** The SVG drawn to a canvas at `scale`, as the base64 of a PNG. */
export async function pngOf(svg: string, width: number, height: number): Promise<string> {
  const fit = Math.min(
    1,
    MAX_SIDE / Math.max(width, height),
    Math.sqrt(MAX_PIXELS / (width * height)),
  );
  const scale = Math.min(2, Math.max(window.devicePixelRatio || 1, 1)) * fit;
  const image = await loadImage(svg);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("The picture could not be drawn.");
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  const url = canvas.toDataURL("image/png");
  const comma = url.indexOf(",");
  if (comma === -1 || url.length - comma < 100) throw new Error("The picture could not be drawn.");
  return url.slice(comma + 1);
}

/**
 * Ask where to save, then write the whole diagram there. `null` when the person cancels,
 * otherwise the file.
 */
export async function exportDiagram(
  format: ImageFormat,
  schema: string,
  cards: Card[],
  links: Link[],
  positions: ReadonlyMap<string, Point>,
): Promise<string | null> {
  const path = await pickSavePath(
    `Export the diagram of ${schema}`,
    `${schema}-diagram.${format}`,
    format,
  );
  if (path === null) return null;
  const withExtension = path.toLowerCase().endsWith(`.${format}`) ? path : `${path}.${format}`;
  const { svg, width, height } = diagramSvg(cards, links, positions, currentPalette());
  const data = format === "svg" ? svg : await pngOf(svg, width, height);
  await commands.saveDiagramImage(withExtension, format, data);
  return withExtension;
}
