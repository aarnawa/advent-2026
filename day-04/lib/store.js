// A tiny JSON-file store for threads.
//
// Everything is a thread. A "chat" is a root thread (parentId === null).
// A side thread hangs off one message (anchorMessageId) of its parent thread,
// so a chat is really a tree of threads.

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

export const newId = (prefix) => `${prefix}_${crypto.randomBytes(6).toString("hex")}`;

const TITLE_MAX = 60;

export function titleFrom(text) {
  const oneLine = String(text).replace(/\s+/g, " ").trim();
  return oneLine.length > TITLE_MAX ? `${oneLine.slice(0, TITLE_MAX - 1)}…` : oneLine || "Untitled";
}

export class Store {
  constructor(file) {
    this.file = file;
    this.data = { threads: {} };
    if (file && fs.existsSync(file)) {
      this.data = JSON.parse(fs.readFileSync(file, "utf8"));
    }
  }

  save() {
    if (!this.file) return; // in-memory store (tests)
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2));
    fs.renameSync(tmp, this.file);
  }

  get(id) {
    return this.data.threads[id] ?? null;
  }

  all() {
    return Object.values(this.data.threads);
  }

  children(threadId) {
    return this.all().filter((t) => t.parentId === threadId);
  }

  createThread({ title = "New chat", parentId = null, anchorMessageId = null } = {}) {
    if (parentId) {
      const parent = this.get(parentId);
      if (!parent) throw new Error(`No thread ${parentId}`);
      if (!parent.messages.some((m) => m.id === anchorMessageId)) {
        throw new Error(`Message ${anchorMessageId} is not in thread ${parentId}`);
      }
    }
    const now = new Date().toISOString();
    const thread = {
      id: newId("thr"),
      title,
      parentId,
      anchorMessageId,
      createdAt: now,
      updatedAt: now,
      messages: [],
    };
    this.data.threads[thread.id] = thread;
    this.save();
    return thread;
  }

  addMessage(threadId, { role, content, kind = "message", meta = {} }) {
    const thread = this.get(threadId);
    if (!thread) throw new Error(`No thread ${threadId}`);
    const message = {
      id: newId("msg"),
      role,
      kind,
      content,
      createdAt: new Date().toISOString(),
      ...meta,
    };
    thread.messages.push(message);
    thread.updatedAt = message.createdAt;
    // Name a thread after its first question.
    if (role === "user" && kind === "message" && thread.messages.filter((m) => m.role === "user").length === 1) {
      thread.title = titleFrom(content);
    }
    this.save();
    return message;
  }

  rename(threadId, title) {
    const thread = this.get(threadId);
    if (!thread) throw new Error(`No thread ${threadId}`);
    thread.title = titleFrom(title);
    this.save();
    return thread;
  }

  // Deletes a thread and every side thread under it.
  deleteThread(threadId) {
    const doomed = [threadId];
    for (let i = 0; i < doomed.length; i++) {
      for (const child of this.children(doomed[i])) doomed.push(child.id);
    }
    for (const id of doomed) delete this.data.threads[id];
    this.save();
    return doomed;
  }

  // [root, ..., parent] for a thread.
  ancestors(threadId) {
    const chain = [];
    let current = this.get(threadId);
    while (current?.parentId) {
      current = this.get(current.parentId);
      if (!current) break;
      chain.unshift(current);
    }
    return chain;
  }
}
