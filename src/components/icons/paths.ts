/**
 * The signs of the app's own things (ANG-141), as outlines on a 24 × 24 box: one place for the
 * explorer, the tabs, the command field, the diagram, the suggestions and the grid's canvas. Pure.
 */
import type { ObjectKind } from "../../bindings.ts";
import type { TypeKind } from "../../features/grid/columnHeader.ts";

export const OBJECT_PATHS: Record<ObjectKind, string> = {
  table: "M4 4h16v16H4ZM4 9.5h16M10.5 9.5V20",
  // In two parts.
  partitionedTable: "M4 4h16v6.5H4ZM4 13.5h16V20H4ZM10.5 4v6.5M10.5 13.5V20",
  // It leads somewhere else.
  foreignTable: "M20 10V4H4v16h6M4 9.5h16M10.5 9.5V20M14 21l7-7M15.5 14H21v5.5",
  view: "M2.5 12C6 5.5 18 5.5 21.5 12 18 18.5 6 18.5 2.5 12ZM12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5Z",
  // A view with something kept under it.
  materializedView:
    "M3 9.5C6.5 4 17.5 4 21 9.5 17.5 15 6.5 15 3 9.5ZM12 8a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3ZM5 18h14M8 21.5h8",
  function: "M4 4h16v16H4ZM9 17c3.5 0 2.5-10 6-10M9.5 12h5",
  procedure: "M4 4h16v16H4ZM10 8.5v7l5.5-3.5Z",
  // Steps: the number sign is for columns with numbers.
  sequence: "M4 19.5h5v-5h5v-5h5v-5",
  enumType: "M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01",
};

export const TYPE_PATHS: Record<TypeKind, string> = {
  number: "M5 9h15M4 15h15M10 4 8 20M16 4l-2 16",
  text: "M5 7V5h14v2M9 19h6M12 5v14",
  boolean: "M8 7h8a5 5 0 0 1 0 10H8A5 5 0 0 1 8 7Zm8 3a2 2 0 1 0 0 4 2 2 0 0 0 0-4Z",
  time: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm0 4v5l3 2",
  json: "M8 4H7a2 2 0 0 0-2 2v4l-2 2 2 2v4a2 2 0 0 0 2 2h1M16 4h1a2 2 0 0 1 2 2v4l2 2-2 2v4a2 2 0 0 1-2 2h-1",
  uuid: "M4 6h16v12H4ZM8 10v4M12 10v4M16 10v4",
  binary: "M5 4h5v6H5ZM14 14h5v6h-5ZM16 4v6M8 14v6",
  network: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18",
  array: "M8 4H5v16h3M16 4h3v16h-3",
  custom: "M4 12V4h8l8 8-8 8ZM8.5 8.5h.01",
  other: "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z",
};

export const KEY_PATH = "M7 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Zm4 4h10m-3 0v4m-3-4v3";
/** A list with a pointer into it. */
export const INDEX_PATH = "M4 6h16M4 12h7M4 18h7M20 18h-5M17.5 11v7M15 13.5l2.5-2.5 2.5 2.5";
/** One of a kind: a 1 in a circle. */
export const UNIQUE_PATH = "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM10 9.5l2.5-1.5v8";
export const LINK_PATH =
  "M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1";
