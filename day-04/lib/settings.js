// Local settings, kept out of git: the API key you paste into the app.
//
// The key lives in data/settings.json (data/ is gitignored), written with
// owner-only permissions. It never goes back to the browser: the UI only
// ever sees where the key comes from and its last four characters.

import fs from "node:fs";
import path from "node:path";

const KEY_SHAPE = /^[\x21-\x7e]{20,300}$/; // printable, no spaces

export function cleanKey(input) {
  const key = String(input ?? "").trim();
  if (!key) throw new Error("Paste an API key first.");
  if (!KEY_SHAPE.test(key)) throw new Error("That doesn't look like an API key.");
  return key;
}

export class Settings {
  constructor(file, env = process.env) {
    this.file = file;
    this.env = env;
    this.data = {};
    if (file && fs.existsSync(file)) {
      try {
        this.data = JSON.parse(fs.readFileSync(file, "utf8"));
      } catch {
        this.data = {}; // unreadable settings just mean "nothing saved"
      }
    }
  }

  save() {
    if (!this.file) return; // in-memory (tests)
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, this.file);
    fs.chmodSync(this.file, 0o600);
  }

  // The key to use: one saved in the app wins over the environment.
  apiKey() {
    return this.data.apiKey || this.env.ANTHROPIC_API_KEY || null;
  }

  setApiKey(input) {
    this.data.apiKey = cleanKey(input);
    this.save();
  }

  clearApiKey() {
    delete this.data.apiKey;
    this.save();
  }

  // Safe to send to the browser: never the key itself.
  status() {
    const source = this.data.apiKey ? "app" : this.env.ANTHROPIC_API_KEY ? "env" : "none";
    const key = this.apiKey();
    return { source, hint: key ? `…${key.slice(-4)}` : null };
  }
}
