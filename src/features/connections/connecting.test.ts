import assert from "node:assert/strict";
import { test } from "node:test";

import { waitingFor } from "./connecting.ts";

const plain = { host: "db.example.com", port: 5432, ssh: null };

test("says who the connection is waiting for", () => {
  assert.equal(waitingFor(plain, "database"), "Waiting for db.example.com:5432…");
  assert.equal(
    waitingFor({ ...plain, host: "/tmp" }, "database"),
    "Waiting for the server on this Mac…",
  );
  assert.match(waitingFor(plain, "secrets"), /Keychain/);
  assert.equal(waitingFor(plain, null), "Connecting…");
});

test("names the SSH server, and the one before it", () => {
  const ssh = {
    host: "bastion",
    port: 22,
    user: "me",
    auth: { kind: "password" as const },
    hasSecret: true,
    jump: null,
  };
  assert.equal(waitingFor({ ...plain, ssh }, "ssh"), "Logging in to bastion…");
  const jump = { ...ssh, host: "gate" };
  assert.equal(
    waitingFor({ ...plain, ssh: { ...ssh, jump } }, "ssh"),
    "Logging in to bastion through gate…",
  );
});
