import type { ColorTag } from "@/bindings";

/**
 * The tag shown beside a connection's name: its group in capitals (LOCAL, WORK), coloured like
 * the connection. A connection with no group has no tag. The color alone says "careful" (red).
 */
export function environmentTag(connection: {
  group: string | null;
  color: ColorTag;
}): { label: string; color: ColorTag } | null {
  const label = connection.group?.trim().toUpperCase();
  return label ? { label, color: connection.color } : null;
}
