import type { ColorTag } from "@/bindings";

/**
 * The tag shown beside a connection's name: its group in capitals (LOCAL, WORK), coloured like
 * the connection. Without a group it is the environment's own name, so that is always there in
 * words and not only as a color (ANG-224). With neither there is no tag.
 */
export function environmentTag(connection: {
  group: string | null;
  color: ColorTag;
}): { label: string; color: ColorTag } | null {
  const label = connection.group?.trim().toUpperCase();
  if (label) return { label, color: connection.color };
  if (connection.color === "none") return null;
  const own = ENVIRONMENTS.find((e) => e.value === connection.color);
  return own ? { label: own.label.toUpperCase(), color: connection.color } : null;
}

/**
 * A connection to be careful with: the colour red says so (production). The toolbar draws a red
 * line under itself while it is in front.
 */
export const isCareful = (connection: { color: ColorTag }): boolean => connection.color === "red";

/**
 * The environments a person can pick. Each is kept as a color tag, so connections saved with the
 * old colors are already in their environment.
 */
export const ENVIRONMENTS: readonly { value: ColorTag; label: string }[] = [
  { value: "none", label: "None" },
  { value: "green", label: "Local" },
  { value: "yellow", label: "Staging" },
  { value: "red", label: "Production" },
];

/** `prod` or `stg` as a word of its own: `db-prod-1` yes, `products` no. */
const PRODUCTION = /(?<![a-z])(prod|prd|production)(?![a-z])/i;
const STAGING = /(?<![a-z])(staging|stage|stg)(?![a-z])/i;
const THIS_MAC = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

/**
 * What the server's address and the name suggest, or `null`. Only ever offered, never applied:
 * a tunnel can make production look like this Mac.
 */
export function suggestEnvironment(connection: {
  name: string;
  host: string;
  /** The connection goes through SSH, so `localhost` means the far machine. */
  tunnelled: boolean;
}): ColorTag | null {
  const texts = [connection.host, connection.name];
  if (texts.some((t) => PRODUCTION.test(t))) return "red";
  if (texts.some((t) => STAGING.test(t))) return "yellow";
  return !connection.tunnelled && THIS_MAC.has(connection.host.trim().toLowerCase())
    ? "green"
    : null;
}
