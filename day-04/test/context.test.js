import { test } from "node:test";
import assert from "node:assert/strict";
import { Store } from "../lib/store.js";
import { buildMessages, bringBackMessages, lineage } from "../lib/context.js";

function chat(store, pairs, parent = {}) {
  const t = store.createThread(parent);
  for (const [q, a] of pairs) {
    store.addMessage(t.id, { role: "user", content: q });
    if (a) store.addMessage(t.id, { role: "assistant", content: a });
  }
  return t;
}

const texts = (turn) => turn.content.map((b) => b.text).join(" | ");

test("a root thread replays its own messages", () => {
  const s = new Store(null);
  const t = chat(s, [["hi", "hello"], ["how are you", "good"]]);
  const msgs = buildMessages(s, t.id);
  assert.deepEqual(msgs.map((m) => m.role), ["user", "assistant", "user", "assistant"]);
  assert.equal(t.title, "hi");
});

test("a side thread sees the parent only up to its anchor", () => {
  const s = new Store(null);
  const main = chat(s, [["q1", "a1"], ["q2", "a2"], ["q3", "a3"]]);
  const anchor = main.messages[3]; // a2
  const side = chat(s, [["what does a2 mean?", "it means..."]], { parentId: main.id, anchorMessageId: anchor.id });

  const line = lineage(s, side.id).map((e) => e.message.content);
  assert.deepEqual(line, ["q1", "a1", "q2", "a2", "what does a2 mean?", "it means..."]);

  const msgs = buildMessages(s, side.id);
  assert.match(texts(msgs[4]), /^\[Side thread\]/);
  assert.match(texts(msgs[4]), /> a2/);
});

test("branching from a user message includes the reply to it", () => {
  const s = new Store(null);
  const main = chat(s, [["q1", "a1"], ["q2", "a2"]]);
  const side = chat(s, [["tangent", null]], { parentId: main.id, anchorMessageId: main.messages[0].id });
  const line = lineage(s, side.id).map((e) => e.message.content);
  assert.deepEqual(line, ["q1", "a1", "tangent"]);
});

test("the main thread never sees side thread messages", () => {
  const s = new Store(null);
  const main = chat(s, [["q1", "a1"]]);
  chat(s, [["secret tangent", "tangent answer"]], { parentId: main.id, anchorMessageId: main.messages[1].id });
  s.addMessage(main.id, { role: "user", content: "q2" });
  const all = buildMessages(s, main.id).map(texts).join("\n");
  assert.doesNotMatch(all, /tangent/);
});

test("nested side threads inherit the whole chain", () => {
  const s = new Store(null);
  const main = chat(s, [["q1", "a1"], ["q2", "a2"]]);
  const side = chat(s, [["s1", "sa1"], ["s2", "sa2"]], { parentId: main.id, anchorMessageId: main.messages[1].id });
  const deeper = chat(s, [["d1", "da1"]], { parentId: side.id, anchorMessageId: side.messages[1].id });
  const line = lineage(s, deeper.id).map((e) => e.message.content);
  assert.deepEqual(line, ["q1", "a1", "s1", "sa1", "d1", "da1"]);
  assert.deepEqual(s.ancestors(deeper.id).map((t) => t.id), [main.id, side.id]);
});

test("notes merge into the next user turn so roles alternate", () => {
  const s = new Store(null);
  const main = chat(s, [["q1", "a1"]]);
  s.addMessage(main.id, { role: "user", kind: "note", content: "summary", meta: { fromTitle: "tangent" } });
  s.addMessage(main.id, { role: "user", content: "q2" });
  const msgs = buildMessages(s, main.id);
  assert.deepEqual(msgs.map((m) => m.role), ["user", "assistant", "user"]);
  assert.match(texts(msgs[2]), /Note from side thread "tangent".*summary \| q2/s);
});

test("deleting a thread deletes its side threads", () => {
  const s = new Store(null);
  const main = chat(s, [["q1", "a1"]]);
  const side = chat(s, [["s1", "sa1"]], { parentId: main.id, anchorMessageId: main.messages[1].id });
  chat(s, [["d1", "da1"]], { parentId: side.id, anchorMessageId: side.messages[1].id });
  assert.equal(s.deleteThread(side.id).length, 2);
  assert.equal(s.all().length, 1);
});

test("a side thread needs a real anchor", () => {
  const s = new Store(null);
  const main = chat(s, [["q1", "a1"]]);
  assert.throws(() => s.createThread({ parentId: main.id, anchorMessageId: "msg_nope" }));
});

test("bring-back asks for a summary as the last user turn", () => {
  const s = new Store(null);
  const main = chat(s, [["q1", "a1"]]);
  const side = chat(s, [["s1", "sa1"]], { parentId: main.id, anchorMessageId: main.messages[1].id });
  const msgs = bringBackMessages(s, side.id);
  assert.equal(msgs.at(-1).role, "user");
  assert.match(texts(msgs.at(-1)), /bring what we figured out back/);
  assert.equal(msgs.length, 5);
});
