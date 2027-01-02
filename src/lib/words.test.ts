/// <reference types="node" />
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";

import { isWindowsAgent } from "./platform.ts";
import { words } from "./words.ts";

test("the system is read from what the web view says it is", () => {
  assert.equal(isWindowsAgent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) Edg/143.0"), true);
  assert.equal(isWindowsAgent("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)"), false);
});

test("a text names what the system has", () => {
  const shown = {
    "Show in Finder": "Show in File Explorer",
    "Touch ID: ask for Touch ID or your Mac password":
      "Windows Hello: ask for Windows Hello or your Windows password",
    "stored in the macOS Keychain, never in a file":
      "stored in Credential Manager, never in a file",
    "Goes to your Keychain, nowhere else": "Goes to Credential Manager, nowhere else",
    "Look for servers on this Mac": "Look for servers on this PC",
    "This Mac's time zone": "This PC's time zone",
    "Match macOS": "Match Windows",
    "(brew install postgresql@17)": "(version 17 from postgresql.org/download/windows)",
    "Make a machine": "Make a machine",
  };
  for (const [mac, windows] of Object.entries(shown)) {
    assert.equal(words(mac, true), windows);
    assert.equal(words(mac, false), mac);
  }
});

// A Mac word typed into the interface without `words` would be shown on Windows as it is.
test("no Mac word is typed into the interface without words", () => {
  const typed = readdirSync("src", { recursive: true, encoding: "utf8" })
    .filter((file) => /\.tsx?$/.test(file) && !/\.test\.ts$|^dev\/|^bindings\.ts$/.test(file))
    .filter((file) => !["lib/words.ts", "features/shortcuts/keys.ts"].includes(file))
    .flatMap((file) => {
      const code = readFileSync(`src/${file}`, "utf8")
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/(^|\s)\/\/.*$/gm, "")
        .replace(/words\((?:[^()]|\([^()]*\))*\)/g, "");
      const found = /\bMac\b|macOS|Finder|Keychain|Touch ID|brew install/.exec(code);
      return found ? [`${file}: ${found[0]}`] : [];
    });
  assert.deepEqual(typed, []);
});
