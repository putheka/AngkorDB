/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";

import { emptyForm, validateForm } from "../form.ts";
import {
  limitsSummary,
  openAtFirst,
  partOfField,
  partsWithErrors,
  sshSummary,
  sslSummary,
} from "./parts.ts";

test("a new connection has nothing open and nothing out of the ordinary", () => {
  assert.deepEqual(openAtFirst(emptyForm), []);
  assert.deepEqual(sslSummary(emptyForm), { text: "Prefer", changed: false });
  assert.deepEqual(sshSummary(emptyForm), { text: "Not used", changed: false });
  assert.deepEqual(limitsSummary(emptyForm, "off"), {
    text: "Reads and writes, no time limit",
    changed: false,
  });
});

test("a closed part says what is not usual in it", () => {
  assert.deepEqual(sslSummary({ ...emptyForm, sslMode: "verify-full", sslRootCert: "/ca.pem" }), {
    text: "Verify full, CA certificate",
    changed: true,
  });
  assert.equal(sslSummary({ ...emptyForm, sslMode: "disable" }).text, "Off");
  const tunnel = { ...emptyForm, useSsh: true, sshHost: "db.example.com", sshUser: "deploy" };
  assert.deepEqual(sshSummary(tunnel), { text: "deploy@db.example.com", changed: true });
  assert.equal(
    sshSummary({ ...tunnel, useJump: true, jumpHost: "bastion" }).text,
    "deploy@db.example.com, through bastion",
  );
  assert.equal(sshSummary({ ...emptyForm, useSsh: true }).text, "No server yet");
  assert.deepEqual(
    limitsSummary({ ...emptyForm, safeMode: "read-only", statementTimeout: "30" }, "off"),
    { text: "Read-only, stops after 30 s", changed: true },
  );
  // The usual safe mode is the person's own setting.
  assert.equal(limitsSummary({ ...emptyForm, safeMode: "confirm" }, "confirm").changed, false);
});

test("a tunnel opens its part", () => {
  assert.deepEqual(openAtFirst({ ...emptyForm, useSsh: true }), ["ssh"]);
});

test("the parts with an error in them are found, each once", () => {
  assert.deepEqual(partsWithErrors(validateForm(emptyForm)), []);
  const form = {
    ...emptyForm,
    useSsh: true,
    useJump: true,
    sslClientCert: "/c.pem",
    statementTimeout: "soon",
  };
  assert.deepEqual(partsWithErrors(validateForm(form)).sort(), ["limits", "ssh", "ssl"]);
});

test("a field a test points at is found in its part", () => {
  assert.equal(partOfField("conn-host"), null);
  assert.equal(partOfField("conn-ssl"), "ssl");
  assert.equal(partOfField("ssh-secret"), "ssh");
  assert.equal(partOfField("jump-host"), "ssh");
  assert.equal(partOfField("conn-timeout"), "limits");
});
