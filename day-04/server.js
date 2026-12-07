// Threadline server: a JSON API over the thread store, a streaming chat
// endpoint (server-sent events), and the static UI in public/.
//
//   npm start          talk to Claude (needs credentials, see README)
//   npm run mock       fake replies, no API key needed

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Anthropic from "@anthropic-ai/sdk";
import { Store } from "./lib/store.js";
import { buildMessages, bringBackMessages } from "./lib/context.js";
import { streamReply, complete, MODEL, useApiKey, checkApiKey } from "./lib/claude.js";
import { Settings, cleanKey } from "./lib/settings.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 4004;
const store = new Store(process.env.DATA_FILE || path.join(here, "data", "threads.json"));
const settings = new Settings(process.env.SETTINGS_FILE || path.join(here, "data", "settings.json"));
useApiKey(settings.apiKey());

const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml" };

function send(res, status, body) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

async function readJson(req) {
  let raw = "";
  for await (const chunk of req) raw += chunk;
  return raw ? JSON.parse(raw) : {};
}

// What the sidebar needs: every thread without its messages.
function summary(thread) {
  const { messages, ...rest } = thread;
  return { ...rest, messageCount: messages.length };
}

function threadView(thread) {
  const parent = thread.parentId ? store.get(thread.parentId) : null;
  return {
    ...thread,
    ancestors: store.ancestors(thread.id).map((t) => ({ id: t.id, title: t.title })),
    anchor: parent?.messages.find((m) => m.id === thread.anchorMessageId) ?? null,
    children: store.children(thread.id).map(summary),
  };
}

function serveStatic(req, res) {
  const url = new URL(req.url, "http://x");
  const rel = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
  const file = path.join(here, "public", path.normalize(rel));
  if (!file.startsWith(path.join(here, "public")) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404).end("Not found");
    return;
  }
  res.writeHead(200, { "content-type": MIME[path.extname(file)] ?? "application/octet-stream" });
  fs.createReadStream(file).pipe(res);
}

function errorText(err) {
  if (err instanceof Anthropic.AuthenticationError) return "Claude rejected the API key. Open Settings (bottom of the sidebar) and paste a valid key.";
  if (err instanceof Anthropic.RateLimitError) return "Rate limited by the Claude API. Wait a moment and try again.";
  if (err instanceof Anthropic.APIError) return `Claude API error ${err.status ?? ""}: ${err.message}`;
  if (err?.message?.includes("credentials") || err?.message?.includes("apiKey")) {
    return "No API key yet. Open Settings (bottom of the sidebar) and paste your Anthropic API key, or try `npm run mock`.";
  }
  return err?.message ?? String(err);
}

// POST /api/threads/:id/messages  ->  text/event-stream
async function chat(req, res, thread) {
  const { content } = await readJson(req);
  if (!content?.trim()) return send(res, 400, { error: "Message is empty" });

  const userMessage = store.addMessage(thread.id, { role: "user", content: content.trim() });
  res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
  const emit = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  emit("user", { message: userMessage, title: store.get(thread.id).title });

  const abort = new AbortController();
  res.on("close", () => abort.abort());

  let text = "";
  try {
    const gen = streamReply(buildMessages(store, thread.id), { signal: abort.signal });
    let step;
    while (!(step = await gen.next()).done) {
      text += step.value.text;
      emit("delta", { text: step.value.text });
    }
    const assistant = store.addMessage(thread.id, {
      role: "assistant",
      content: step.value.text,
      meta: { model: step.value.model },
    });
    emit("done", { message: assistant });
  } catch (err) {
    if (abort.signal.aborted) {
      // Client went away: keep whatever arrived so the thread stays usable.
      if (text) store.addMessage(thread.id, { role: "assistant", content: `${text}\n\n_(stopped)_` });
      return;
    }
    console.error(err);
    emit("error", { error: errorText(err) });
  }
  res.end();
}

// POST /api/threads/:id/bring-back: summarize a side thread into a note
// at the end of its parent, so the main thread learns what you found.
async function bringBack(req, res, thread) {
  if (!thread.parentId) return send(res, 400, { error: "Only a side thread can be brought back" });
  if (!thread.messages.some((m) => m.role === "assistant")) {
    return send(res, 400, { error: "Ask something in this side thread first" });
  }
  let summary;
  try {
    summary = await complete(bringBackMessages(store, thread.id));
  } catch (err) {
    console.error(err);
    return send(res, 502, { error: errorText(err) });
  }
  const note = store.addMessage(thread.parentId, {
    role: "user",
    kind: "note",
    content: summary,
    meta: { fromThreadId: thread.id, fromTitle: thread.title },
  });
  thread.broughtBackAt = note.createdAt;
  store.save();
  send(res, 201, { note, parentId: thread.parentId });
}

// The settings endpoints only answer the machine Threadline runs on, so
// nobody else on your network can swap in their key or remove yours.
function isLocal(req) {
  const a = req.socket.remoteAddress ?? "";
  return a === "127.0.0.1" || a === "::1" || a === "::ffff:127.0.0.1";
}

function settingsView() {
  return { ...settings.status(), mock: process.env.MOCK === "1" };
}

// PUT /api/settings  { apiKey }: check the key with Claude, then save it.
async function saveSettings(req, res) {
  let key;
  try {
    key = cleanKey((await readJson(req)).apiKey);
  } catch (err) {
    return send(res, 400, { error: err.message });
  }
  let warning = null;
  try {
    await checkApiKey(key);
  } catch (err) {
    if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) {
      return send(res, 400, { error: "Claude rejected that key. Check it and paste it again." });
    }
    // Offline or the API is having a moment: keep the key, but say so.
    warning = "Saved, but the key couldn't be checked right now.";
  }
  settings.setApiKey(key);
  useApiKey(settings.apiKey());
  console.log("API key updated from the app."); // never log the key itself
  send(res, 200, { ...settingsView(), warning });
}

const routes = [
  ["GET", /^\/api\/settings$/, (req, res) => send(res, 200, settingsView())],
  ["PUT", /^\/api\/settings$/, saveSettings],
  ["DELETE", /^\/api\/settings$/, (req, res) => {
    settings.clearApiKey();
    useApiKey(settings.apiKey());
    send(res, 200, settingsView());
  }],
  ["GET", /^\/api\/config$/, (req, res) => send(res, 200, { model: process.env.MOCK === "1" ? "mock" : MODEL })],
  ["GET", /^\/api\/threads$/, (req, res) => send(res, 200, store.all().map(summary))],
  ["POST", /^\/api\/threads$/, async (req, res) => send(res, 201, threadView(store.createThread())) ],
  ["GET", /^\/api\/threads\/([\w]+)$/, (req, res, t) => send(res, 200, threadView(t))],
  ["PATCH", /^\/api\/threads\/([\w]+)$/, async (req, res, t) => send(res, 200, summary(store.rename(t.id, (await readJson(req)).title)))],
  ["DELETE", /^\/api\/threads\/([\w]+)$/, (req, res, t) => send(res, 200, { deleted: store.deleteThread(t.id) })],
  ["POST", /^\/api\/threads\/([\w]+)\/messages$/, chat],
  ["POST", /^\/api\/threads\/([\w]+)\/bring-back$/, bringBack],
  ["POST", /^\/api\/threads\/([\w]+)\/branch$/, async (req, res, t) => {
    const { anchorMessageId } = await readJson(req);
    const side = store.createThread({ title: "Side thread", parentId: t.id, anchorMessageId });
    send(res, 201, threadView(side));
  }],
];

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://x");
    if (!url.pathname.startsWith("/api/")) return serveStatic(req, res);
    for (const [method, pattern, handler] of routes) {
      const m = url.pathname.match(pattern);
      if (!m || req.method !== method) continue;
      if (url.pathname === "/api/settings" && req.method !== "GET" && !isLocal(req)) {
        return send(res, 403, { error: "Settings can only be changed on the machine running Threadline." });
      }
      let thread;
      if (m[1]) {
        thread = store.get(m[1]);
        if (!thread) return send(res, 404, { error: "No such thread" });
      }
      return await handler(req, res, thread);
    }
    send(res, 404, { error: "Not found" });
  } catch (err) {
    console.error(err);
    if (!res.headersSent) send(res, 400, { error: err.message });
    else res.end();
  }
});

server.listen(PORT, () => {
  const mode = process.env.MOCK === "1" ? "mock replies" : MODEL;
  console.log(`Threadline on http://localhost:${PORT}  (${mode})`);
  if (process.env.MOCK !== "1") {
    const where = { app: "saved in the app", env: "from ANTHROPIC_API_KEY", none: "not set, open Settings in the app" };
    console.log(`API key: ${where[settings.status().source]}`);
  }
});
