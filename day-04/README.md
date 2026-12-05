# Day 4: Threadline

A mini AI chat harness where any message can branch into its own **side
thread**, so a side question never derails the main train of thought.

Normal chatbots give you one long scroll: ask a tangent and it's in the
context forever, and your main line of thinking is buried under it.
Threadline keeps them apart.

- **Branch from any message.** Hover a message, press **Branch**, and a side
  thread opens beside the main one, quoting the message it came from.
- **Side threads see only what they should.** A side thread gets the main
  conversation *up to the message it branched from*, plus its own messages.
  The main thread never sees the side thread.
- **Branch again.** Side threads can have side threads. The sidebar draws
  the whole tree as coloured rails.
- **Bring it back.** When a tangent is settled, **Bring back** summarizes it
  into a short note at the end of the parent thread, so the main
  conversation learns the conclusion without the detour.
- Replies stream from **Claude Opus 5.5**. Chats are saved to
  `data/threads.json` and survive restarts.

## Run it

Needs Node 20 or newer.

```bash
cd day-04
npm install
ant auth login        # or: export ANTHROPIC_API_KEY=sk-ant-...
npm start             # http://localhost:4004
```

No credentials yet? `npm run mock` runs the whole app with fake streamed
replies, which is enough to try the threading.

| Setting | Default | |
| --- | --- | --- |
| `PORT` | `4004` | |
| `CLAUDE_MODEL` | `claude-opus-5-5` | any Messages API model id |
| `CLAUDE_EFFORT` | `medium` | `low` to `max` |
| `DATA_FILE` | `data/threads.json` | |
| `MOCK` | unset | `1` for fake replies |

`npm test` runs the context-builder tests.

## How it works

```
server.js         node:http server: JSON API + SSE chat stream + static UI
lib/store.js      threads in a JSON file; a chat is a tree of threads
lib/context.js    builds the transcript each thread is allowed to see
lib/claude.js     Messages API streaming (and a mock)
public/           vanilla JS UI, no build step
```

Everything is a thread. A side thread stores `parentId` and
`anchorMessageId`; `lib/context.js` walks up the tree and keeps each
parent's messages only up to the anchor. The side thread's first message is
prefixed with a `[Side thread]` marker that quotes the anchor, so Claude
knows what the tangent is about. Brought-back notes are stored in the parent
and folded into its next user turn.

Only text is stored and replayed, never thinking blocks: a branch forks
the history, and replayed thinking blocks are bound to the exact history
they were produced in. The system prompt is the same for every thread, so
a side thread shares its parent's prefix and gets prompt-cache hits.
Requests also opt into server-side refusal fallback.
