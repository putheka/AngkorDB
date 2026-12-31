/**
 * Text of any script, cut and measured the way a reader sees it (ANG-241). Pure; no alias imports
 * (unit-tested in Node).
 */

/** Between these two there is no gap: marks, joiners, stacked Khmer consonants, half an emoji. */
const JOINED_BEFORE = /\p{M}|\u200d|\ufe0f|\p{Emoji_Modifier}|[\u0e33\u0eb3]/u;
const JOINS_NEXT = new Set(["\u200d", "\u17d2"]);
const isHalf = (code: number) => code >= 0xdc00 && code <= 0xdfff;
const FLAG = /\p{Regional_Indicator}/u;

/** Whether `text` can be cut at `at` without splitting something that is one letter to a reader. */
export function canCut(text: string, at: number): boolean {
  if (at <= 0 || at >= text.length) return true;
  // Nothing before the first combining mark joins.
  if (text.charCodeAt(at) < 0x300 && text.charCodeAt(at - 1) < 0x300) return true;
  if (isHalf(text.charCodeAt(at))) return false;
  const next = String.fromCodePoint(text.codePointAt(at) ?? 0);
  if (JOINED_BEFORE.test(next) || JOINS_NEXT.has(text.charAt(at - 1))) return false;
  if (!FLAG.test(next)) return true;
  // A flag is two of these letters: it can be cut after an even number of them.
  let before = 0;
  for (let i = at - 2; i >= 0 && FLAG.test(text.slice(i, i + 2)); i -= 2) before++;
  return before % 2 === 0;
}

/** The last place at or before `at` where `text` can be cut. */
export function cutPlace(text: string, at: number): number {
  let place = Math.min(at, text.length);
  while (!canCut(text, place)) place--;
  return place;
}

/** Text longer than `longest`, cut to its first `kept` characters with an ellipsis. */
export const cutText = (text: string, longest: number, kept = longest): string =>
  text.length <= longest ? text : `${text.slice(0, cutPlace(text, kept)).trimEnd()}…`;

const PLAIN = /^[\0-\u02ff]*$/;
const NO_WIDTH = /\p{M}|\u200d|\p{Emoji_Modifier}/u;
const WIDE =
  /\p{Script=Han}|\p{Script=Hiragana}|\p{Script=Katakana}|\p{Script=Hangul}|[\u3000-\u303f\uff01-\uff60]/u;
const PICTURE = /\p{Emoji_Presentation}|\p{Extended_Pictographic}/u;

/** About how many Latin letters wide `text` is. */
export function textCells(text: string): number {
  if (PLAIN.test(text)) return text.length;
  let cells = 0;
  let joined = false;
  for (const char of text) {
    if (char === "\u200d") joined = true;
    else if (NO_WIDTH.test(char)) continue;
    else if (joined) joined = false;
    // Two halves of a flag are as wide as one picture.
    else if (FLAG.test(char)) cells += 1.1;
    else cells += PICTURE.test(char) ? 2.2 : WIDE.test(char) ? 1.8 : 1;
  }
  return cells;
}

const RIGHT_TO_LEFT =
  /[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}]/u;

/** Whether `text` starts on the right: its first letter says so. */
export function isRightToLeft(text: string): boolean {
  if (PLAIN.test(text)) return false;
  const first = /\p{L}/u.exec(text);
  return first !== null && RIGHT_TO_LEFT.test(first[0]);
}
