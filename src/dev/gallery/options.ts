import { createContext, useContext } from "react";

import type { ColorTag } from "@/bindings";
import { useAppearance } from "@/stores/appearance";

/** What the switches at the top say, for every sample on the page. */
export interface GalleryOptions {
  environment: ColorTag;
  /** Very long names everywhere, to see what gives way. */
  long: boolean;
}

export const GalleryContext = createContext<GalleryOptions>({ environment: "green", long: false });

const LONG = "customer_subscription_invoice_line_item_adjustments_archive_ស្ត្រី_2026";

/** `text`, or something far too long to fit when that switch is on. */
export function useText(): (text: string) => string {
  const { long } = useContext(GalleryContext);
  return (text) => (long ? `${text} ${LONG}` : text);
}

/** Its switches are its own: trying them must not change how the app looks in dev mode. */
export async function keepApart(): Promise<void> {
  useAppearance.persist.setOptions({ name: "angkordb.gallery" });
  await useAppearance.persist.rehydrate();
}
