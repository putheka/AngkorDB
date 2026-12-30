/**
 * How a sheet comes and goes (ANG-231): in from the right edge in 260 ms, out the same way in
 * 200 ms, and from wherever it is when it is turned around halfway.
 *
 * What opens a sheet also takes it away, at once: the app behind is there to be used again. So
 * what slides out is only a picture of the sheet, and the next sheet starts where that one is.
 * Like everywhere, what a key opens or closes doesn't move, unless it is already moving.
 */
const OUT_MS = 200;
/** Its own width, its distance to the window's edge, and its shadow. */
const AWAY = "translateX(calc(100% + 3.5rem))";
const FADE_MS = 150;

let leaving: { picture: HTMLElement; timer: number } | null = null;

const root = () => document.documentElement.dataset;
const byKey = () => root()["input"] === "keys";
const lessMotion = () => root()["motion"] === "less";

/** Where it is right now, also halfway: `null` when it is at its place. */
function shift(element: Element): number | null {
  const { transform } = getComputedStyle(element);
  const x = transform === "none" ? 0 : new DOMMatrix(transform).m41;
  return x < 1 ? null : x;
}

function takePictureAway() {
  if (!leaving) return;
  clearTimeout(leaving.timer);
  leaving.picture.remove();
  leaving = null;
}

/** A copy that looks the same and does nothing. */
function pictureOf(sheet: HTMLElement): HTMLElement {
  const picture = sheet.cloneNode(true) as HTMLElement;
  picture.inert = true;
  picture.setAttribute("aria-hidden", "true");
  picture.style.pointerEvents = "none";
  const copies = picture.querySelectorAll("*");
  const scrolled: [Element, Element][] = [];
  sheet.querySelectorAll("*").forEach((original, i) => {
    const copy = copies[i];
    if (!copy) return;
    if (original instanceof HTMLSelectElement && copy instanceof HTMLSelectElement) {
      copy.selectedIndex = original.selectedIndex;
    }
    if (original.scrollTop > 0 || original.scrollLeft > 0) scrolled.push([original, copy]);
  });
  // Nobody may find the picture when looking for the sheet or a field of it.
  for (const element of [picture, ...copies]) {
    for (const name of ["id", "role", "name"]) element.removeAttribute(name);
  }
  document.body.append(picture);
  for (const [original, copy] of scrolled) copy.scrollTo(original.scrollLeft, original.scrollTop);
  return picture;
}

function move(element: HTMLElement, from: Partial<CSSStyleDeclaration>, how: string) {
  element.style.transition = "none";
  Object.assign(element.style, from);
  element.getBoundingClientRect(); // so that it starts there
  element.style.transition = how;
}

function slideIn(sheet: HTMLElement) {
  const from = leaving && shift(leaving.picture);
  const halfway = leaving !== null;
  takePictureAway();
  if (byKey() && !halfway) return;
  if (lessMotion()) {
    move(sheet, { opacity: "0" }, `opacity ${FADE_MS}ms ease`);
    sheet.style.opacity = "";
    return;
  }
  const start = halfway ? `translateX(${from ?? 0}px)` : AWAY;
  move(sheet, { transform: start }, "transform var(--sheet) var(--ease-drawer)");
  sheet.style.transform = "";
}

function slideOut(sheet: HTMLElement) {
  const at = shift(sheet);
  const less = lessMotion();
  takePictureAway();
  if (byKey() && at === null) return;
  const picture = pictureOf(sheet);
  if (less) {
    move(picture, { opacity: getComputedStyle(sheet).opacity }, `opacity ${FADE_MS}ms ease`);
    picture.style.opacity = "0";
  } else {
    move(
      picture,
      { transform: `translateX(${at ?? 0}px)` },
      `transform ${OUT_MS}ms var(--ease-drawer)`,
    );
    picture.style.transform = AWAY;
  }
  leaving = { picture, timer: window.setTimeout(takePictureAway, less ? FADE_MS : OUT_MS) };
}

/** For the sheet's `ref`: it slides in when it is put there, and out when it is taken away. */
export function slides(sheet: HTMLElement | null) {
  if (!sheet) return;
  slideIn(sheet);
  return () => slideOut(sheet);
}
