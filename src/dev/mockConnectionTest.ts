/**
 * Fake `test_connection` for the in-browser mock backend: the same stages and words as
 * `src-tauri/src/db/probe.rs`. The host decides what fails: `nohost`, `bad` (nothing listens) or
 * `nossl` in it; so do the password `wrong` and the database `missing`.
 */
import type {
  AppError,
  ConnectionConfig,
  ConnectionTest,
  TestFailure,
  TestStage,
  TestStep,
} from "@/bindings";

const error = (code: string, message: string, pgCode: string | null = null): AppError => ({
  code,
  message,
  pgCode,
  detail: null,
  hint: null,
  position: null,
  place: null,
});

const isAddress = (host: string) => /^[\d.]+$/.test(host) || host.includes(":");

function stagesOf(config: ConnectionConfig): TestStage[] {
  return [
    ...(config.ssh ? (["ssh"] as const) : isAddress(config.host) ? [] : (["host"] as const)),
    "port",
    ...(config.sslMode === "disable" ? [] : (["ssl"] as const)),
    "signIn",
    "database",
  ];
}

/** What stops this connection, if anything. `thrown`: what the SSH or TLS part of the mock said. */
function stop(
  { host, port, user, database, sslMode }: ConnectionConfig,
  password: string | null,
  thrown: { stage: TestStage; error: AppError } | null,
): { stage: TestStage; failure: TestFailure } | null {
  const at = (
    stage: TestStage,
    cause: string,
    advice: string,
    field: TestFailure["field"],
    raw: AppError,
  ) => ({ stage, failure: { cause, advice, field, error: raw } });

  if (thrown?.stage === "ssh") {
    return thrown.error.code.startsWith("SSH_HOST")
      ? at("ssh", thrown.error.message, "", null, thrown.error)
      : at(
          "ssh",
          "The SSH server can't be reached.",
          "Check the SSH host and port, and your network or VPN.",
          "sshHost",
          thrown.error,
        );
  }
  if (host.includes("nohost")) {
    return at(
      "host",
      `There is no server called ${host}.`,
      "Check the spelling, and that you are on the right network or VPN.",
      "host",
      error(
        "CONNECTION",
        "error connecting to server: failed to lookup address information: nodename nor servname provided, or not known",
      ),
    );
  }
  if (host.includes("bad")) {
    return at(
      "port",
      `${host} answers, but nothing listens on port ${port}.`,
      "Check the port (PostgreSQL uses 5432 unless told otherwise) and that the server runs.",
      "port",
      error("CONNECTION", "error connecting to server: Connection refused (os error 61)"),
    );
  }
  if (thrown?.stage === "ssl") {
    const [cause = "", ...rest] = thrown.error.message.replace("TLS: ", "").split(". ");
    return at("ssl", `${cause}.`, rest.join(". "), "ssl", thrown.error);
  }
  if (host.includes("nossl") && sslMode !== "disable" && sslMode !== "prefer") {
    return at(
      "ssl",
      "The server does not offer SSL.",
      "Set SSL to Prefer, or turn SSL on in the server.",
      "ssl",
      error(
        "CONNECTION",
        "The server does not support TLS. Set SSL to Disable or Prefer, or turn TLS on in the server.",
      ),
    );
  }
  if (password === "wrong") {
    return at(
      "signIn",
      `The server refused the password of ${user}.`,
      "Type the password again. If it is right, check the user name.",
      "password",
      error("POSTGRES", `password authentication failed for user "${user}"`, "28P01"),
    );
  }
  if (database.includes("missing")) {
    return at(
      "database",
      `There is no database called ${database} on this server.`,
      "Check the name. A database called postgres is almost always there.",
      "database",
      error("POSTGRES", `database "${database}" does not exist`, "3D000"),
    );
  }
  return null;
}

export function mockConnectionTest(
  config: ConnectionConfig,
  password: string | null,
  thrown: { stage: TestStage; error: AppError } | null,
): ConnectionTest {
  const stages = stagesOf(config);
  const stopped = stop(config, password, thrown);
  const failedAt = stopped ? stages.indexOf(stopped.stage) : stages.length;
  return {
    steps: stages.map((stage, i): TestStep => {
      const status = i < failedAt ? "ok" : i === failedAt ? "failed" : "notRun";
      return { stage, status, note: stage === "ssl" && status === "ok" ? "TLSv1.3" : null };
    }),
    info: stopped ? null : { serverVersion: "16.4", latencyMs: 12 },
    failure: stopped?.failure ?? null,
  };
}
