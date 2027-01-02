import { pngOf, toRgb } from "@/features/diagram/exportImage";
import { commands } from "@/lib/ipc";
import { pickSavePath } from "@/lib/pickFile";

/**
 * The chart on screen as a picture of its own: the colors of the theme written out, on the
 * background it has here, with a font that other programs know.
 */
function pictureOf(svg: SVGSVGElement) {
  const { width, height } = svg.viewBox.baseVal;
  const copy = svg.cloneNode(true) as SVGSVGElement;
  copy.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  copy.setAttribute("width", String(width));
  copy.setAttribute("height", String(height));
  copy.setAttribute(
    "font-family",
    "-apple-system, 'Segoe UI Variable Text', 'Segoe UI', 'Helvetica Neue', Arial, sans-serif",
  );
  for (const name of ["class", "style", "role", "aria-label", "aria-hidden"])
    copy.removeAttribute(name);
  const back = document.createElementNS("http://www.w3.org/2000/svg", "rect");
  back.setAttribute("width", "100%");
  back.setAttribute("height", "100%");
  back.setAttribute("fill", "var(--background)");
  copy.prepend(back);
  const theme = getComputedStyle(document.documentElement);
  const text = new XMLSerializer()
    .serializeToString(copy)
    .replace(/var\((--[\w-]+)\)/g, (_, name: string) => toRgb(theme.getPropertyValue(name).trim()));
  return { text, width, height };
}

const pngBlob = async (svg: SVGSVGElement): Promise<Blob> => {
  const { text, width, height } = pictureOf(svg);
  const bytes = Uint8Array.from(atob(await pngOf(text, width, height)), (c) => c.charCodeAt(0));
  return new Blob([bytes], { type: "image/png" });
};

/** Puts the chart on the clipboard as a PNG. */
export async function copyChart(svg: SVGSVGElement): Promise<void> {
  // The promise goes in as it is: WebKit only takes what is handed over within the click.
  await navigator.clipboard.write([new ClipboardItem({ "image/png": pngBlob(svg) })]);
}

/** Asks where to, and writes the chart there. `null` when the person cancels. */
export async function saveChart(
  svg: SVGSVGElement,
  format: "png" | "svg",
  name: string,
): Promise<string | null> {
  // A column name can hold characters a file name can't.
  // eslint-disable-next-line no-control-regex
  const safe = name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "-").trim() || "chart";
  const path = await pickSavePath("Save the chart", `${safe}.${format}`, format);
  if (path === null) return null;
  const { text, width, height } = pictureOf(svg);
  const data = format === "svg" ? text : await pngOf(text, width, height);
  const file = path.toLowerCase().endsWith(`.${format}`) ? path : `${path}.${format}`;
  await commands.saveDiagramImage(file, format, data);
  return file;
}
