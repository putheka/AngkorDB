/** The folded parts of the connection form, and what each says while closed. Pure (tested in Node). */
import { words } from "../../../lib/words.ts";
import { formatDuration } from "../../../lib/format.ts";
import { emptyForm, SSL_MODES, timeoutMs, type ConnectionForm, type FormErrors } from "../form.ts";
import type { SafeMode } from "../../../bindings.ts";

export type Part = "ssl" | "ssh" | "limits";

export interface PartSummary {
  text: string;
  /** It is not as a new connection starts, so it has to be noticed. */
  changed: boolean;
}

const PART_OF_ERROR: Record<keyof FormErrors, Part | null> = {
  host: null,
  port: null,
  user: null,
  database: null,
  statementTimeout: "limits",
  sshHost: "ssh",
  sshPort: "ssh",
  sshUser: "ssh",
  sshKeyPath: "ssh",
  jumpHost: "ssh",
  jumpPort: "ssh",
  jumpUser: "ssh",
  jumpKeyPath: "ssh",
  sslClientCert: "ssl",
};

/** The parts with something wrong in them: they have to be open for it to be seen. */
export function partsWithErrors(errors: FormErrors): Part[] {
  const keys = Object.keys(errors) as (keyof FormErrors)[];
  return [...new Set(keys.map((key) => PART_OF_ERROR[key]).filter((part) => part !== null))];
}

/** The part a field is in, by the field's id; `null` for the ones always shown. */
export function partOfField(id: string): Part | null {
  if (/^(ssh|jump)-/.test(id)) return "ssh";
  if (id === "conn-ssl" || id.startsWith("ssl-")) return "ssl";
  if (id === "conn-safe" || id === "conn-timeout") return "limits";
  return null;
}

/** What is open to begin with. A tunnel is part of where the database is, so it is shown. */
export const openAtFirst = (form: ConnectionForm): Part[] => (form.useSsh ? ["ssh"] : []);

export function sslSummary(form: ConnectionForm): PartSummary {
  const files = [
    form.sslRootCert.trim() && "CA certificate",
    form.sslClientCert.trim() && "client certificate",
  ].filter(Boolean);
  const mode = SSL_MODES.find((m) => m.value === form.sslMode)?.label ?? form.sslMode;
  return {
    text: [form.sslMode === "disable" ? "Off" : mode, ...files].join(", "),
    changed: form.sslMode !== emptyForm.sslMode || files.length > 0,
  };
}

export function sshSummary(form: ConnectionForm): PartSummary {
  if (!form.useSsh) return { text: "Not used", changed: false };
  const at = (user: string, host: string) =>
    user.trim() ? `${user.trim()}@${host.trim()}` : host.trim();
  const server = at(form.sshUser, form.sshHost) || "No server yet";
  const jump = form.useJump && form.jumpHost.trim() ? `, through ${form.jumpHost.trim()}` : "";
  return { text: server + jump, changed: true };
}

const SAFE: Record<SafeMode, string> = {
  off: "Reads and writes",
  confirm: "Asks before changes",
  "touch-id": words("Touch ID before changes"),
  "read-only": "Read-only",
};

export function limitsSummary(form: ConnectionForm, usual: SafeMode): PartSummary {
  const timeout = timeoutMs(form.statementTimeout);
  const limit = timeout === null ? "no time limit" : `stops after ${formatDuration(timeout)}`;
  return {
    text: `${SAFE[form.safeMode]}, ${limit}`,
    changed: form.safeMode !== usual || timeout !== null,
  };
}
