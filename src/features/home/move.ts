/** Where an item is on the screen. */
export interface Place {
  x: number;
  y: number;
}

/**
 * The item an arrow key goes to, or `null` when the key is not about moving. Up and down follow
 * the reading order, column after column; left and right go to the item beside this one.
 */
export function nextPlace(places: readonly Place[], from: number, key: string): number | null {
  const last = places.length - 1;
  switch (key) {
    case "ArrowDown":
      return Math.min(from + 1, last);
    case "ArrowUp":
      return Math.max(from - 1, 0);
    case "Home":
      return 0;
    case "End":
      return last;
    case "ArrowLeft":
    case "ArrowRight": {
      const here = places[from];
      if (!here) return from;
      const side = key === "ArrowRight" ? 1 : -1;
      let best = from;
      let distance = Infinity;
      places.forEach((place, i) => {
        if ((place.x - here.x) * side <= 0) return;
        const away = Math.abs(place.y - here.y);
        if (away < distance) [best, distance] = [i, away];
      });
      return best;
    }
    default:
      return null;
  }
}
