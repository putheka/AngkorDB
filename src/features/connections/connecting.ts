import type { ConnectionConfig, ConnectStage } from "@/bindings";
import { words } from "../../lib/words.ts";

/** What opening this connection is waiting for, for the person who is waiting too. */
export function waitingFor(
  connection: Pick<ConnectionConfig, "host" | "port" | "ssh">,
  stage: ConnectStage | null | undefined,
): string {
  switch (stage) {
    case "secrets":
      return words("Reading the password from the Keychain…");
    case "ssh": {
      const ssh = connection.ssh;
      if (!ssh) return "Logging in to the SSH server…";
      const jump = ssh.jump ? ` through ${ssh.jump.host}` : "";
      return `Logging in to ${ssh.host}${jump}…`;
    }
    case "database":
      // A folder with the server's socket in it has no port worth reading.
      return connection.host.startsWith("/")
        ? words("Waiting for the server on this Mac…")
        : `Waiting for ${connection.host}:${connection.port}…`;
    default:
      return "Connecting…";
  }
}
