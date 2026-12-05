// Builds the Messages API transcript for a thread.
//
// The whole point of side threads: a side thread sees its parent's
// conversation *up to the message it branched from*, plus its own messages,
// and nothing else. The parent never sees the side thread (unless you bring
// a summary back on purpose, which lands in the parent as a "note").
//
// Only text is stored and replayed. Thinking blocks are never sent back:
// a side thread forks the history, and a forked transcript is exactly the
// kind of history edit that replayed thinking blocks are bound against.

export const SYSTEM_PROMPT = `You are a thoughtful assistant inside Threadline, a chat app where the user can branch any message into a side thread.

- Answer clearly and directly. Use Markdown when it helps (lists, code blocks), and keep answers as short as the question allows.
- When a user turn starts with a [Side thread] marker, the user has branched off the main conversation to ask a tangent about a specific earlier message. Answer that side question on its own terms and don't steer back to the main topic unless asked.
- When a user turn contains a [Note from side thread] block, it is a summary the user chose to bring back from a side thread. Treat it as context they now want in the main conversation.`;

const MAX_QUOTE = 400;

function quote(text) {
  const t = String(text).trim();
  return t.length > MAX_QUOTE ? `${t.slice(0, MAX_QUOTE)}…` : t;
}

// Messages of `thread` that a child branching at `anchorMessageId` inherits.
// Branching from a user message also takes the reply to it, so the side
// thread starts after a complete exchange.
function inheritedSlice(thread, anchorMessageId) {
  const idx = thread.messages.findIndex((m) => m.id === anchorMessageId);
  if (idx === -1) return [];
  let end = idx;
  if (thread.messages[idx].role === "user" && thread.messages[idx + 1]?.role === "assistant") {
    end = idx + 1;
  }
  return thread.messages.slice(0, end + 1);
}

// The flat list of stored messages a thread's model call sees, oldest first.
// Each entry is { message, threadId }.
export function lineage(store, threadId) {
  const thread = store.get(threadId);
  if (!thread) throw new Error(`No thread ${threadId}`);
  const own = thread.messages.map((message) => ({ message, threadId }));
  if (!thread.parentId) return own;

  const parentLine = lineage(store, thread.parentId);
  const parent = store.get(thread.parentId);
  const allowed = new Set(inheritedSlice(parent, thread.anchorMessageId).map((m) => m.id));
  // Keep everything inherited from further up, and only the parent's own
  // messages up to the anchor.
  const inherited = parentLine.filter(
    (e) => e.threadId !== thread.parentId || allowed.has(e.message.id),
  );
  return [...inherited, ...own];
}

function anchorFor(store, thread) {
  const parent = store.get(thread.parentId);
  return parent?.messages.find((m) => m.id === thread.anchorMessageId) ?? null;
}

// Turns stored messages into API messages: notes and side-thread markers
// become extra text blocks, and consecutive same-role turns are merged so
// roles alternate.
export function buildMessages(store, threadId) {
  const entries = lineage(store, threadId);
  const firstOwnUser = new Map(); // threadId -> id of its first user message

  for (const { message, threadId: tid } of entries) {
    if (message.role === "user" && message.kind === "message" && !firstOwnUser.has(tid)) {
      firstOwnUser.set(tid, message.id);
    }
  }

  const turns = [];
  for (const { message, threadId: tid } of entries) {
    const blocks = [];
    const thread = store.get(tid);

    if (message.kind === "note") {
      blocks.push({ type: "text", text: `[Note from side thread "${message.fromTitle ?? "side thread"}"]\n${message.content}` });
    } else {
      if (thread.parentId && firstOwnUser.get(tid) === message.id) {
        const anchor = anchorFor(store, thread);
        const about = anchor ? `\nIt branches from this ${anchor.role === "assistant" ? "reply of yours" : "message of mine"}:\n> ${quote(anchor.content).replace(/\n/g, "\n> ")}` : "";
        blocks.push({ type: "text", text: `[Side thread]${about}` });
      }
      if (!message.content) continue; // e.g. an empty failed reply
      blocks.push({ type: "text", text: message.content });
    }

    const role = message.kind === "note" ? "user" : message.role;
    const last = turns[turns.length - 1];
    if (last && last.role === role) last.content.push(...blocks);
    else turns.push({ role, content: blocks });
  }

  // The API wants the transcript to start with a user turn.
  while (turns.length && turns[0].role !== "user") turns.shift();
  return turns;
}

export const BRING_BACK_PROMPT = `I'm done with this side thread and want to bring what we figured out back to the conversation it branched from.

Write a short note for that: the conclusions or answers from this side thread only, in 1 to 5 bullet points or a couple of sentences. Write it as plain facts, with no preamble and no mention of "this side thread".`;

// Transcript for summarizing a side thread: its full context plus the ask.
export function bringBackMessages(store, threadId) {
  const turns = buildMessages(store, threadId);
  const ask = { type: "text", text: BRING_BACK_PROMPT };
  const last = turns[turns.length - 1];
  if (last?.role === "user") last.content.push(ask);
  else turns.push({ role: "user", content: [ask] });
  return turns;
}
