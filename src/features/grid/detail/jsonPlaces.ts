/**
 * Which places of a JSON column are open or closed by hand, so the next row shows the same ones.
 * For as long as the app runs. A place is named by its keys, as another row has them elsewhere.
 */
type Places = ReadonlyMap<string, boolean>;

const NONE: Places = new Map();
const byColumn = new Map<string, Places>();

export const placeKey = (names: readonly (string | number)[]) => JSON.stringify(names);

export const openPlaces = (column: string): Places => byColumn.get(column) ?? NONE;

export function rememberPlace(column: string, place: string, open: boolean): Places {
  const next = new Map(openPlaces(column)).set(place, open);
  byColumn.set(column, next);
  return next;
}
