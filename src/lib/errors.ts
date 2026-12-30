import { isAppError } from "@/lib/ipc";

/** One readable message from anything a command can reject with. */
export function errorMessage(error: unknown): string {
  if (isAppError(error)) return error.message;
  return error instanceof Error ? error.message : String(error);
}

/** The server could not be asked at all, as opposed to it saying no. */
export const isConnectionLost = (error: unknown): boolean =>
  isAppError(error) && (error.code === "CONNECTION" || error.code === "SSH");

/**
 * What to show instead of what a query read, if anything. When only the connection is gone, what
 * was read before stays on screen (the bar at the top says why it is old).
 */
export function blockingError(query: { error: unknown; data: unknown }): unknown {
  if (query.data !== undefined && isConnectionLost(query.error)) return null;
  return query.error;
}

/** Extra lines worth showing under the message: Postgres' detail and hint. */
export function errorDetails(error: unknown): string[] {
  if (!isAppError(error)) return [];
  const lines: string[] = [];
  const rule = error.place?.rule;
  if (rule) lines.push(`${rule.name}: ${rule.definition}`);
  if (error.detail) lines.push(error.detail);
  if (error.hint) lines.push(`Hint: ${error.hint}`);
  return lines;
}
