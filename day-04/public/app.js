import { renderMarkdown } from "./markdown.js";

// ---------- state ----------
const state = {
  threads: [],          // summaries, from GET /api/threads
  full: new Map(),      // id -> full thread view
  mainId: null,
  side: null,           // { id } for an existing thread, or { draft: { parentId, anchorMessageId } }
  streams: new Map(),   // threadId -> { user, text, error }
  model: "",
};

const RAILS = ["#d9480f", "#0c8599", "#ae3ec9", "#2b8a3e", "#e8590c", "#5c7cfa", "#c2255c", "#1098ad"];
const MAIN_RAIL = "#2f5bea";

function railFor(id) {
  const t = summaryOf(id);
  if (!t || !t.parentId) return MAIN_RAIL;
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return RAILS[h % RAILS.length];
}

const summaryOf = (id) => state.threads.find((t) => t.id === id);
const childrenOf = (id) => state.threads.filter((t) => t.parentId === id).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
const rootOf = (id) => {
  let t = summaryOf(id);
  while (t?.parentId) t = summaryOf(t.parentId);
  return t;
};

// ---------- api ----------
async function api(path, options = {}) {
  const res = await fetch(`/api${path}`, {
    headers: { "content-type": "application/json" },
    ...options,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || res.statusText);
  return data;
}

async function refreshList() {
  state.threads = await api("/threads");
}

async function load(id) {
  const thread = await api(`/threads/${id}`);
  state.full.set(id, thread);
  return thread;
}

// ---------- url state ----------
function saveHash() {
  const p = new URLSearchParams();
  if (state.mainId) p.set("main", state.mainId);
  if (state.side?.id) p.set("side", state.side.id);
  history.replaceState(null, "", `#${p}`);
}

// ---------- tiny dom helper ----------
function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "style") for (const [prop, val] of Object.entries(v)) el.style.setProperty(prop, val);
    else if (k === "html") el.innerHTML = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children.flat()) if (c != null && c !== false) el.append(c);
  return el;
}

const branchIcon = () => {
  const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  s.setAttribute("viewBox", "0 0 16 16");
  s.innerHTML = '<path d="M4 2v12M4 8c0-3 3-3 6-3h3"/>';
  return s;
};

// ---------- sidebar tree ----------
function renderTree() {
  const tree = document.getElementById("tree");
  const roots = state.threads.filter((t) => !t.parentId).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const openRoot = state.mainId && rootOf(state.mainId)?.id;
  const visible = new Set([state.mainId, state.side?.id].filter(Boolean));

  const node = (t, depth) => {
    const kids = childrenOf(t.id);
    const expanded = depth > 0 || t.id === openRoot;
    return h("div", { class: "chat", style: { "--c": railFor(t.id), "--pc": t.parentId ? railFor(t.parentId) : MAIN_RAIL } },
      h("button", {
        class: `node ${depth ? "" : "root"} ${visible.has(t.id) ? "active" : ""}`,
        title: t.title,
        onclick: () => (depth ? openSide(t.id) : openMain(t.id)),
      },
        h("span", { class: "dot" }),
        h("span", { class: "label" }, t.title),
        !expanded && kids.length ? h("span", { class: "count" }, `+${countAll(t.id)}`) : null,
      ),
      expanded && kids.length ? h("div", { class: "branches", style: { "--c": railFor(t.id) } }, kids.map((k) => node(k, depth + 1))) : null,
    );
  };
  tree.replaceChildren(...roots.map((r) => node(r, 0)));
  if (!roots.length) tree.append(h("p", { class: "model" }, "No chats yet."));
}

function countAll(id) {
  return childrenOf(id).reduce((n, c) => n + 1 + countAll(c.id), 0);
}

// ---------- lanes ----------
const lanes = {
  main: setupLane(document.getElementById("main-lane"), "main"),
  side: setupLane(document.getElementById("side-lane"), "side"),
};

function setupLane(el, which) {
  el.append(document.getElementById("lane-template").content.cloneNode(true));
  const lane = {
    which,
    el,
    crumbs: el.querySelector(".crumbs"),
    actions: el.querySelector(".lane-actions"),
    scroll: el.querySelector(".scroll"),
    anchor: el.querySelector(".anchor"),
    list: el.querySelector(".messages"),
    empty: el.querySelector(".empty"),
    form: el.querySelector(".composer"),
    input: el.querySelector("textarea"),
    send: el.querySelector(".composer button"),
  };
  lane.input.addEventListener("input", () => autosize(lane.input));
  lane.input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      lane.form.requestSubmit();
    }
  });
  lane.form.addEventListener("submit", (e) => {
    e.preventDefault();
    submit(lane);
  });
  return lane;
}

function autosize(t) {
  t.style.height = "auto";
  t.style.height = `${Math.min(t.scrollHeight, 220)}px`;
}

// The thread a lane shows: { thread } or { draft, parent }.
function laneSubject(which) {
  if (which === "main") return state.mainId ? { thread: state.full.get(state.mainId) } : null;
  if (!state.side) return null;
  if (state.side.draft) return { draft: state.side.draft, parent: state.full.get(state.side.draft.parentId) };
  return { thread: state.full.get(state.side.id) };
}

function render() {
  renderTree();
  renderLane(lanes.main);
  renderLane(lanes.side);
  saveHash();
}

function renderLane(lane) {
  const subject = laneSubject(lane.which);
  if (lane.which === "side") lane.el.hidden = !subject;
  if (!subject) {
    if (lane.which === "main") renderWelcome(lane);
    return;
  }
  const { thread, draft, parent } = subject;
  const id = thread?.id;
  lane.el.style.setProperty("--rail", id ? railFor(id) : RAILS[0]);
  lane.el.dataset.thread = id ?? "";

  // breadcrumbs: ancestors › this
  const chain = thread ? thread.ancestors : [...parent.ancestors, { id: parent.id, title: parent.title }];
  const here = thread ? thread.title : "New side thread";
  lane.crumbs.replaceChildren(
    ...(thread?.parentId || draft ? [h("span", { class: "tag" }, "side")] : []),
    ...chain.flatMap((a) => [
      h("button", { title: a.title, onclick: () => (summaryOf(a.id)?.parentId ? openSide(a.id) : openMain(a.id)) }, a.title),
      h("span", { class: "sep" }, "›"),
    ]),
    h("span", { class: "here", title: here }, here),
  );

  // actions
  lane.actions.replaceChildren(...laneActions(lane, subject));

  // the message this side thread branched from
  const anchorMsg = thread?.anchor ?? (draft && parent.messages.find((m) => m.id === draft.anchorMessageId));
  lane.anchor.hidden = !anchorMsg;
  if (anchorMsg) {
    const parentId = thread?.parentId ?? draft.parentId;
    lane.anchor.style.setProperty("--pc", railFor(parentId));
    lane.anchor.replaceChildren(h("figure", {},
      h("figcaption", {}, `Branched from ${anchorMsg.role === "assistant" ? "Claude" : "you"} in “${summaryOf(parentId)?.title ?? "parent"}”`),
      h("div", { class: "body", html: renderMarkdown(anchorMsg.content) }),
    ));
  }

  // messages
  const messages = thread?.messages ?? [];
  const forks = new Map();
  for (const c of thread ? childrenOf(thread.id) : []) {
    if (!forks.has(c.anchorMessageId)) forks.set(c.anchorMessageId, []);
    forks.get(c.anchorMessageId).push(c);
  }
  const draftAnchor = state.side?.draft?.parentId === id ? state.side.draft.anchorMessageId : null;
  lane.list.replaceChildren(...messages.map((m) => messageEl(m, thread, forks.get(m.id) ?? [], m.id === draftAnchor)));

  const stream = id && state.streams.get(id);
  if (stream) {
    lane.list.append(messageEl({ role: "user", kind: "message", content: stream.user, pending: true }, thread, []));
    lane.list.append(streamEl(stream, id));
  }

  lane.empty.hidden = messages.length > 0 || !!stream;
  lane.empty.replaceChildren(...(draft
    ? [h("h2", {}, "Side question?"), h("p", {}, "Ask about the message above. This thread sees the conversation up to that point, and the main thread never sees it unless you bring it back.")]
    : [h("h2", {}, "What are you thinking about?"), h("p", {}, "Hover any message and press Branch to chase a tangent in its own thread.")]));

  lane.send.disabled = !!stream;
  lane.input.placeholder = draft || thread?.parentId ? "Ask a side question…" : "Message";
  lane.form.hidden = false;
}

function renderWelcome(lane) {
  lane.el.style.setProperty("--rail", MAIN_RAIL);
  lane.el.dataset.thread = "";
  lane.crumbs.replaceChildren(h("span", { class: "here" }, "New chat"));
  lane.actions.replaceChildren();
  lane.anchor.hidden = true;
  lane.list.replaceChildren();
  lane.empty.hidden = false;
  lane.empty.replaceChildren(
    h("h2", {}, "One train of thought at a time."),
    h("p", {}, "Start a chat below. When a side question comes up, branch it off any message into its own thread so the main conversation stays on track."),
  );
  lane.send.disabled = false;
  lane.input.placeholder = "Start a new chat";
}

function laneActions(lane, { thread, draft }) {
  const out = [];
  if (lane.which === "side") {
    if (thread) out.push(bringBackButton(thread));
    if (thread) out.push(h("button", { class: "ghost", title: "Show this thread in the main lane", onclick: () => openMain(thread.id) }, "Expand"));
    out.push(h("button", { class: "ghost icon", title: "Close (Esc)", "aria-label": "Close side thread", onclick: closeSide }, "✕"));
  } else if (thread) {
    if (thread.parentId) {
      out.push(h("button", { class: "ghost", onclick: () => openSideFromMain(thread) }, "Back to parent"));
    }
    out.push(deleteButton(thread));
  }
  return out;
}

// Summarize the side thread into a note at the end of its parent.
function bringBackButton(thread) {
  const hasAnswer = thread.messages.some((m) => m.role === "assistant");
  const label = thread.broughtBackAt ? "Bring back again" : "Bring back";
  const btn = h("button", {
    class: "ghost",
    disabled: !hasAnswer || state.streams.has(thread.id),
    title: `Summarize this thread into a note in “${summaryOf(thread.parentId)?.title ?? "the parent"}”`,
  }, `↩ ${label}`);
  btn.addEventListener("click", async () => {
    btn.disabled = true;
    btn.textContent = "Summarizing…";
    try {
      const { parentId } = await api(`/threads/${thread.id}/bring-back`, { method: "POST" });
      await refreshList();
      await load(thread.id);
      await load(parentId);
      if (state.mainId !== parentId) state.mainId = parentId;
      render();
      scrollToEnd(lanes.main);
    } catch (err) {
      btn.disabled = false;
      btn.textContent = `↩ ${label}`;
      alertIn(lanes.side, err.message);
    }
  });
  return btn;
}

function deleteButton(thread) {
  const btn = h("button", { class: "ghost" }, "Delete");
  let armed = false;
  btn.addEventListener("click", async () => {
    if (!armed) {
      armed = true;
      const n = countAll(thread.id);
      btn.textContent = n ? `Delete with ${n} side thread${n > 1 ? "s" : ""}?` : "Really delete?";
      setTimeout(() => { armed = false; btn.textContent = "Delete"; }, 3000);
      return;
    }
    await api(`/threads/${thread.id}`, { method: "DELETE" });
    const parentId = thread.parentId;
    await refreshList();
    state.side = null;
    state.mainId = null;
    if (parentId) await openMain(parentId);
    else render();
  });
  return btn;
}

function messageEl(m, thread, forks, isDraftAnchor = false) {
  const who = m.kind === "note"
    ? h("button", { class: "note-from", title: "Open the side thread this came from", onclick: () => summaryOf(m.fromThreadId) && openSide(m.fromThreadId) }, `↩ brought back from “${m.fromTitle}”`)
    : m.role === "user" ? "you" : "claude";
  const canBranch = thread && !m.pending && m.kind !== "note";
  const openId = state.side?.id;
  const openFork = forks.find((f) => f.id === openId);
  const anchored = isDraftAnchor || openFork;
  return h("li", {
    class: `msg ${m.role} ${m.kind === "note" ? "note" : ""} ${anchored ? "anchored" : ""}`,
    style: anchored ? { "--c": openFork ? railFor(openFork.id) : RAILS[0] } : {},
  },
    h("div", { class: "who" },
      who,
      canBranch ? h("button", { class: "branch-btn", title: "Branch a side thread from this message", onclick: () => branchFrom(thread.id, m.id) }, branchIcon(), "Branch") : null,
    ),
    m.role === "user" && m.kind === "message"
      ? h("div", { class: "body" }, m.content)
      : h("div", { class: "body", html: renderMarkdown(m.content) }),
    forks.length
      ? h("div", { class: "forks" }, forks.map((f) =>
          h("button", { class: `fork ${f.id === openId ? "open" : ""}`, style: { "--c": railFor(f.id) }, title: f.title, onclick: () => openSide(f.id) },
            h("span", { class: "dot" }), h("span", {}, f.title))))
      : null,
  );
}

function streamEl(stream, threadId) {
  return h("li", { class: "msg assistant", "data-stream": threadId },
    h("div", { class: "who" }, "claude"),
    stream.error
      ? h("div", { class: "error" }, stream.error)
      : h("div", { class: "body typing", html: renderMarkdown(stream.text) }),
  );
}

// Cheap per-frame update of a streaming reply, without re-rendering the lane.
const pendingPaint = new Set();
function paintStream(threadId) {
  if (pendingPaint.has(threadId)) return;
  pendingPaint.add(threadId);
  requestAnimationFrame(() => {
    pendingPaint.delete(threadId);
    const stream = state.streams.get(threadId);
    for (const lane of Object.values(lanes)) {
      const li = lane.list.querySelector(`[data-stream="${threadId}"]`);
      if (!li || !stream) continue;
      const nearBottom = lane.scroll.scrollHeight - lane.scroll.scrollTop - lane.scroll.clientHeight < 80;
      li.replaceWith(streamEl(stream, threadId));
      if (nearBottom) lane.scroll.scrollTop = lane.scroll.scrollHeight;
    }
  });
}

function scrollToEnd(lane) {
  requestAnimationFrame(() => { lane.scroll.scrollTop = lane.scroll.scrollHeight; });
}

// ---------- navigation ----------
async function openMain(id) {
  await load(id);
  state.mainId = id;
  if (state.side?.id === id) state.side = null;
  // A side thread opened from the main lane must hang off the main thread.
  if (state.side?.id && summaryOf(state.side.id)?.parentId !== id) state.side = null;
  if (state.side?.draft && state.side.draft.parentId !== id) state.side = null;
  render();
  scrollToEnd(lanes.main);
}

async function openSide(id) {
  const t = summaryOf(id);
  if (!t?.parentId) return openMain(id);
  await load(id);
  // Make sure the main lane shows something this thread grew out of.
  const lineage = [];
  for (let p = summaryOf(t.parentId); p; p = p.parentId ? summaryOf(p.parentId) : null) lineage.push(p.id);
  if (!lineage.includes(state.mainId)) await load((state.mainId = t.parentId));
  state.side = { id };
  render();
  scrollToEnd(lanes.side);
  lanes.side.input.focus();
}

async function openSideFromMain(thread) {
  // The main lane shows a side thread: move it back into the side lane.
  await load(thread.parentId);
  state.mainId = thread.parentId;
  await openSide(thread.id);
}

function closeSide() {
  state.side = null;
  render();
  lanes.main.input.focus();
}

async function branchFrom(threadId, messageId) {
  // Branching inside the side lane: its thread becomes the parent, so move
  // it to the main lane and open the new branch beside it.
  if (state.side?.id === threadId) {
    await load(threadId);
    state.mainId = threadId;
  }
  state.side = { draft: { parentId: threadId, anchorMessageId: messageId } };
  render();
  lanes.side.input.focus();
}

// ---------- sending ----------
async function submit(lane) {
  const text = lane.input.value.trim();
  if (!text) return;
  let subject = laneSubject(lane.which);

  try {
    let threadId;
    if (!subject) {
      const t = await api("/threads", { method: "POST" });
      state.mainId = threadId = t.id;
      state.full.set(t.id, t);
    } else if (subject.draft) {
      const t = await api(`/threads/${subject.draft.parentId}/branch`, { method: "POST", body: { anchorMessageId: subject.draft.anchorMessageId } });
      state.side = { id: (threadId = t.id) };
      state.full.set(t.id, t);
    } else {
      threadId = subject.thread.id;
    }
    if (state.streams.has(threadId)) return;

    lane.input.value = "";
    autosize(lane.input);
    await refreshList();
    await stream(threadId, text);
  } catch (err) {
    alertIn(lane, err.message);
  }
}

function alertIn(lane, message) {
  lane.list.append(h("li", { class: "msg" }, h("div", { class: "error" }, message)));
  scrollToEnd(lane);
}

async function stream(threadId, text) {
  const s = { user: text, text: "", error: null };
  state.streams.set(threadId, s);
  render();
  for (const lane of Object.values(lanes)) if (lane.el.dataset.thread === threadId) scrollToEnd(lane);

  try {
    const res = await fetch(`/api/threads/${threadId}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: text }),
    });
    if (!res.ok || !res.body) throw new Error((await res.json().catch(() => ({}))).error || res.statusText);

    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let buf = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += value;
      let cut;
      while ((cut = buf.indexOf("\n\n")) !== -1) {
        const raw = buf.slice(0, cut);
        buf = buf.slice(cut + 2);
        const event = raw.match(/^event: (.*)$/m)?.[1];
        const data = JSON.parse(raw.match(/^data: (.*)$/m)?.[1] ?? "null");
        if (event === "delta") s.text += data.text;
        if (event === "error") s.error = data.error;
        paintStream(threadId);
      }
    }
  } catch (err) {
    s.error = err.message;
  }

  const failed = s.error;
  if (!failed) state.streams.delete(threadId);
  await refreshList();
  await load(threadId);
  render();
  if (failed) {
    // Keep the error visible under the saved question.
    state.streams.delete(threadId);
    for (const lane of Object.values(lanes)) if (lane.el.dataset.thread === threadId) alertIn(lane, failed);
  }
}

// ---------- settings ----------
const settingsUi = {
  dialog: document.getElementById("settings"),
  form: document.getElementById("settings-form"),
  input: document.getElementById("api-key"),
  status: document.getElementById("key-status"),
  save: document.getElementById("save-key"),
  remove: document.getElementById("remove-key"),
  dot: document.getElementById("key-dot"),
  label: document.getElementById("key-label"),
  current: null,
};

function describeKey(s) {
  if (s.mock) return "Mock mode: replies are fake, so no key is used.";
  if (s.source === "app") return `Using the key saved here (${s.hint}).`;
  if (s.source === "env") return `Using ANTHROPIC_API_KEY from the environment (${s.hint}). A key saved here takes over from it.`;
  return "No key yet. Paste one to start chatting.";
}

function showSettings(s, message, tone = "") {
  settingsUi.current = s;
  const has = s.mock || s.source !== "none";
  settingsUi.dot.className = `key-dot ${has ? "ok" : "missing"}`;
  settingsUi.label.textContent = has ? "Settings" : "Add API key";
  settingsUi.remove.disabled = s.source !== "app";
  settingsUi.status.className = `key-status ${tone}`;
  settingsUi.status.textContent = message ?? describeKey(s);
}

function openSettings() {
  settingsUi.input.value = "";
  if (settingsUi.current) showSettings(settingsUi.current);
  settingsUi.dialog.showModal();
  settingsUi.input.focus();
}

document.getElementById("open-settings").addEventListener("click", openSettings);

settingsUi.form.addEventListener("submit", async (e) => {
  if (e.submitter?.value !== "save") return; // the close button
  e.preventDefault();
  settingsUi.save.disabled = true;
  settingsUi.status.className = "key-status";
  settingsUi.status.textContent = "Checking the key with Claude…";
  try {
    const s = await api("/settings", { method: "PUT", body: { apiKey: settingsUi.input.value } });
    settingsUi.input.value = "";
    showSettings(s, s.warning ?? `Saved. ${describeKey(s)}`, s.warning ? "" : "good");
  } catch (err) {
    settingsUi.status.className = "key-status bad";
    settingsUi.status.textContent = err.message;
  } finally {
    settingsUi.save.disabled = false;
  }
});

settingsUi.remove.addEventListener("click", async () => {
  try {
    const s = await api("/settings", { method: "DELETE" });
    showSettings(s, `Removed. ${describeKey(s)}`);
  } catch (err) {
    settingsUi.status.className = "key-status bad";
    settingsUi.status.textContent = err.message;
  }
});

// ---------- boot ----------
document.getElementById("new-chat").addEventListener("click", () => {
  state.mainId = null;
  state.side = null;
  render();
  lanes.main.input.focus();
});

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && state.side) closeSide();
});

(async function boot() {
  api("/config").then((c) => { document.getElementById("model").textContent = c.model; });
  api("/settings").then((s) => showSettings(s));
  await refreshList();
  const p = new URLSearchParams(location.hash.slice(1));
  const main = p.get("main");
  const side = p.get("side");
  if (main && summaryOf(main)) await openMain(main);
  else {
    const latest = state.threads.filter((t) => !t.parentId).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
    if (latest) await openMain(latest.id);
    else render();
  }
  if (side && summaryOf(side)) await openSide(side);
})();
