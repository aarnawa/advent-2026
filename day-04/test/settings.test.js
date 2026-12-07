import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Settings, cleanKey } from "../lib/settings.js";

const KEY = "sk-ant-api03-test-key-0123456789abcd";
const tmpFile = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "threadline-")), "settings.json");

test("with nothing saved, the environment key is used", () => {
  const s = new Settings(null, { ANTHROPIC_API_KEY: "sk-ant-from-env-000000000wxyz" });
  assert.equal(s.apiKey(), "sk-ant-from-env-000000000wxyz");
  assert.deepEqual(s.status(), { source: "env", hint: "…wxyz" });
});

test("a key saved in the app wins over the environment", () => {
  const s = new Settings(null, { ANTHROPIC_API_KEY: "sk-ant-from-env-000000000wxyz" });
  s.setApiKey(`  ${KEY}\n`);
  assert.equal(s.apiKey(), KEY);
  assert.deepEqual(s.status(), { source: "app", hint: "…abcd" });
});

test("status never contains the key", () => {
  const s = new Settings(null, {});
  s.setApiKey(KEY);
  assert.ok(!JSON.stringify(s.status()).includes(KEY.slice(0, -4)));
});

test("no key anywhere", () => {
  assert.deepEqual(new Settings(null, {}).status(), { source: "none", hint: null });
});

test("removing the saved key falls back to the environment", () => {
  const s = new Settings(null, { ANTHROPIC_API_KEY: "sk-ant-from-env-000000000wxyz" });
  s.setApiKey(KEY);
  s.clearApiKey();
  assert.equal(s.status().source, "env");
});

test("the key survives a restart and the file is owner-only", () => {
  const file = tmpFile();
  new Settings(file, {}).setApiKey(KEY);
  assert.equal(new Settings(file, {}).apiKey(), KEY);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
});

test("a broken settings file is treated as empty", () => {
  const file = tmpFile();
  fs.writeFileSync(file, "{not json");
  assert.equal(new Settings(file, {}).status().source, "none");
});

test("cleanKey rejects empty and malformed input", () => {
  assert.throws(() => cleanKey(""), /Paste an API key/);
  assert.throws(() => cleanKey("sk-ant with spaces in the middle"), /doesn't look like/);
  assert.throws(() => cleanKey("short"), /doesn't look like/);
  assert.equal(cleanKey(` ${KEY} `), KEY);
});
