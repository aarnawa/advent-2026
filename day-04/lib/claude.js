// Talks to Claude. `streamReply` yields text deltas and returns the full text.

import Anthropic from "@anthropic-ai/sdk";
import { SYSTEM_PROMPT } from "./context.js";

export const MODEL = process.env.CLAUDE_MODEL || "claude-opus-5-5";
const EFFORT = process.env.CLAUDE_EFFORT || "medium";
const MOCK = process.env.MOCK === "1";

// The API key comes from the app's settings (or the environment). When it
// changes, the next request builds a fresh client with the new key. With no
// key at all, the SDK falls back to its own credential lookup (`ant auth login`).
let apiKey = null;
let client;

export function useApiKey(key) {
  if (key === apiKey && client) return;
  apiKey = key || null;
  client = null;
}

const getClient = () => (client ??= new Anthropic(apiKey ? { apiKey } : {}));

// Cheapest authenticated call there is: list one model. Throws the SDK's
// AuthenticationError for a bad key.
export async function checkApiKey(key) {
  if (MOCK) return;
  await new Anthropic({ apiKey: key, maxRetries: 0, timeout: 15000 }).models.list({ limit: 1 });
}

function requestFor(messages, extra = {}) {
  return {
    model: MODEL,
    max_tokens: 64000,
    system: SYSTEM_PROMPT,
    messages,
    // Adaptive thinking; effort is the knob (Opus 5.5 defaults to medium).
    thinking: { type: "adaptive" },
    output_config: { effort: EFFORT },
    // Side threads share their parent's prefix, so caching pays off.
    cache_control: { type: "ephemeral" },
    // If a safety classifier declines, let the API retry on a fallback model.
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    ...extra,
  };
}

// Yields { type: "text", text } chunks, then returns { text, model, stopReason }.
export async function* streamReply(messages, { signal } = {}) {
  if (MOCK) return yield* mockReply(messages, signal);

  const stream = getClient().beta.messages.stream(requestFor(messages), { signal });
  let text = "";
  for await (const event of stream) {
    if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
      text += event.delta.text;
      yield { type: "text", text: event.delta.text };
    }
  }
  const final = await stream.finalMessage();
  if (final.stop_reason === "refusal") {
    const note = "\n\n_(Claude declined to continue this reply.)_";
    text += note;
    yield { type: "text", text: note };
  }
  return { text, model: final.model, stopReason: final.stop_reason };
}

// One-shot call for short internal jobs (summaries).
export async function complete(messages, { maxTokens = 4000 } = {}) {
  if (MOCK) {
    const last = messages.at(-1).content.map((b) => b.text).join(" ");
    return `Mock summary of the side thread (${last.length} chars of prompt).`;
  }
  const response = await getClient().beta.messages.create(
    requestFor(messages, { max_tokens: maxTokens, output_config: { effort: "low" } }),
  );
  if (response.stop_reason === "refusal") throw new Error("Claude declined to summarize this thread.");
  return response.content.filter((b) => b.type === "text").map((b) => b.text).join("").trim();
}

// MOCK=1: fake, streamed replies so the UI can be tried without an API key.
async function* mockReply(messages, signal) {
  const last = messages.at(-1);
  const asked = last.content.map((b) => b.text).join("\n");
  const side = asked.startsWith("[Side thread]");
  const reply =
    `**Mock reply** (no API call). I can see ${messages.length} turn${messages.length === 1 ? "" : "s"} of context` +
    (side ? ", and this is a side thread, so I only see the main thread up to where you branched." : ".") +
    `\n\nYou said:\n\n> ${asked.split("\n").at(-1).slice(0, 200)}\n\nRun without \`MOCK=1\` to talk to ${MODEL}.`;
  let text = "";
  for (const word of reply.split(/(?<=\s)/)) {
    if (signal?.aborted) break;
    await new Promise((r) => setTimeout(r, 15));
    text += word;
    yield { type: "text", text: word };
  }
  return { text, model: "mock", stopReason: "end_turn" };
}
