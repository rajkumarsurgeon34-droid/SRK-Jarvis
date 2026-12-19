// SRK Jarvis — app screens. Personal AI agents for Dr. M. Rajkumar · ShazVerse Technologies.
// Modelled on OpenJarvis (open-jarvis/openjarvis, Apache-2.0): local-first, cloud only when needed.
import { listModels, listOllamaModels, pickBrain, forgetOllamaStatus, DEFAULT_MODEL, DEFAULT_OLLAMA } from "./llm.js";
import { uid, chatSystem, rememberRequest, forgetRequest, titleFrom, isDue, scheduleText, DEFAULT_DIGEST, runJob, jobSpec, runResearch, DEPTHS } from "./agents.js";
import { mdToHtml, exportDocx, exportPdf, exportMarkdown } from "./export.js";
import { saveFile, textToB64, share, copy, pickTextFile, platform, hasBackground, syncJobs, pullResults, askNotifications, notify, desktopPrefs } from "./native.js";

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const view = $("#view");
const APP = "SRK Jarvis";

// ------------------------------------------------------------ storage
const store = {
  get(k, d) { try { const v = localStorage.getItem("srkj." + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem("srkj." + k, JSON.stringify(v)); } catch (e) { toast("Storage is full — delete some old chats or reports."); } },
};
const S = {
  settings: Object.assign({
    brain: "auto", apiKey: "", model: DEFAULT_MODEL, models: [],
    ollamaUrl: DEFAULT_OLLAMA, ollamaModel: "", ollamaModels: [],
    temperature: 0.7, font: "large", theme: "dark", name: "Dr. Rajkumar", persona: "", webInChat: false,
  }, store.get("settings", {})),
  facts: store.get("facts", []),
  chats: store.get("chats", []),
  chatId: store.get("chatId", ""),
  jobs: store.get("jobs", null),
  inbox: store.get("inbox", []),
  reports: store.get("reports", []),
  stats: Object.assign({ local: 0, cloud: 0, localMs: 0, cloudMs: 0, chars: 0 }, store.get("stats", {})),
};
if (!S.jobs) {
  S.jobs = [{ id: uid(), kind: "digest", title: "Morning digest", config: Object.assign({}, DEFAULT_DIGEST), schedule: { type: "daily", time: "07:00" }, enabled: false, created: Date.now() }];
}
const save = {
  settings: () => store.set("settings", S.settings),
  facts: () => store.set("facts", S.facts),
  chats: () => { S.chats = S.chats.slice(0, 40); S.chats.forEach((c) => (c.messages = c.messages.slice(-80))); store.set("chats", S.chats); store.set("chatId", S.chatId); },
  jobs: () => { store.set("jobs", S.jobs); pushJobs(); },
  inbox: () => { S.inbox = S.inbox.slice(0, 120); store.set("inbox", S.inbox); },
  reports: () => { S.reports = S.reports.slice(0, 30); store.set("reports", S.reports); },
  stats: () => store.set("stats", S.stats),
};

// ------------------------------------------------------------ look + small helpers
function applyLook() {
  document.body.classList.toggle("light", S.settings.theme === "light");
  document.body.classList.toggle("fs-large", S.settings.font === "large");
  document.body.classList.toggle("fs-xl", S.settings.font === "xl");
  updateChip();
}
function updateChip(kind, model) {
  const c = $("#brainChip");
  const mode = S.settings.brain;
  if (kind) { c.textContent = (kind === "ollama" ? "⚡ " : "☁ ") + model; c.className = "chip " + (kind === "ollama" ? "local" : "cloud"); return; }
  c.textContent = mode === "auto" ? "Auto brain" : mode === "ollama" ? "⚡ Local" : "☁ Gemini";
  c.className = "chip";
}
let toastT;
function toast(msg) { if (!msg) return; const t = $("#toast"); t.textContent = msg; t.classList.remove("hidden"); clearTimeout(toastT); toastT = setTimeout(() => t.classList.add("hidden"), 3400); }
function sheet(html, bind) {
  const s = $("#sheet"), b = $(".sheet-body", s);
  b.innerHTML = html; s.classList.remove("hidden");
  s.onclick = (e) => { if (e.target === s) closeSheet(); };
  if (bind) bind(b);
}
function closeSheet() { $("#sheet").classList.add("hidden"); }
function sourcesHtml(src) {
  if (!src || !src.length) return "";
  return `<details class="sources"><summary>Sources (${src.length})</summary>${src.slice(0, 12).map((s) => `<a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.title)}</a>`).join("")}</details>`;
}
function ago(t) {
  if (!t) return "never";
  const s = (Date.now() - t) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return Math.round(s / 60) + " min ago";
  if (s < 86400) return Math.round(s / 3600) + " h ago";
  return new Date(t).toLocaleDateString("en-IN", { day: "numeric", month: "short" }) + " " + new Date(t).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
}
function brainMeta(b, ms, note) {
  const icon = b.kind === "ollama" ? "⚡ Local" : "☁ Gemini";
  return `<div class="meta">${icon} · ${esc(b.model)}${ms ? " · " + (ms / 1000).toFixed(1) + " s" : ""}${note ? `<br><span class="warn">${esc(note)}</span>` : ""}</div>`;
}
function record(kind, ms, text) {
  if (kind === "ollama") { S.stats.local++; S.stats.localMs += ms; } else { S.stats.cloud++; S.stats.cloudMs += ms; }
  S.stats.chars += (text || "").length; save.stats();
}
async function brainFor(needsWeb) {
  try { const b = await pickBrain(S.settings, { needsWeb }); updateChip(b.kind, b.model); return b; }
  catch (e) { toast(e.message); go("settings"); return null; }
}
/** Render markdown into an element at most once per frame while text streams in. */
function streamer(el) {
  let pending = "", raf = 0;
  return (text) => { pending = text; if (!raf) raf = requestAnimationFrame(() => { raf = 0; el.innerHTML = mdToHtml(pending); }); };
}
function exportBar(title, getMd) {
  const id = uid();
  setTimeout(() => {
    const bar = document.getElementById(id); if (!bar) return;
    bar.onclick = async (e) => {
      const k = e.target.dataset.x; if (!k) return;
      const md = getMd();
      try {
        if (k === "docx") toast(await exportDocx(title, md));
        else if (k === "pdf") toast(await exportPdf(title, md));
        else if (k === "md") toast(await exportMarkdown(title, md));
        else if (k === "copy") toast(await copy(md));
        else if (k === "share") toast(await share(title, md));
      } catch (err) { toast("Could not export: " + err.message); }
    };
  });
  return `<div class="row export" id="${id}"><button class="btn sm" data-x="docx">📄 Word</button><button class="btn sm" data-x="pdf">🖨 PDF</button><button class="btn sm" data-x="md">⬇ .md</button><button class="btn sm" data-x="copy">📋 Copy</button><button class="btn sm" data-x="share">↗ Share</button></div>`;
}

// ------------------------------------------------------------ navigation
let stack = [], current = "chat", active = null; // active = AbortController of a running task
function go(tab) {
  stack = []; view.onclick = null;
  $$("#tabs button").forEach((b) => b.classList.toggle("on", b.dataset.tab === tab));
  current = tab;
  ({ chat: renderChat, digest: renderDigest, research: renderResearch, monitor: renderMonitors, settings: renderSettings }[tab])();
  setBack();
}
function push(fn) { view.onclick = null; stack.push(fn); fn(); setBack(); }
function back() {
  if (!$("#sheet").classList.contains("hidden")) { closeSheet(); return true; }
  if (stack.length > 1) { stack.pop(); stack[stack.length - 1](); setBack(); return true; }
  if (stack.length === 1) { stack = []; go(current); return true; }
  return false;
}
function setBack() { $("#backBtn").classList.toggle("hidden", stack.length === 0); if (!stack.length) $("#title").textContent = APP; view.scrollTop = 0; }
window.srkBack = back;
window.srkOpen = (tab) => { if (["chat", "digest", "research", "monitor", "settings"].includes(tab)) go(tab); };
$("#backBtn").onclick = back;
$$("#tabs button").forEach((b) => (b.onclick = () => go(b.dataset.tab)));

// ============================================================ CHAT
function currentChat() {
  let c = S.chats.find((x) => x.id === S.chatId);
  if (!c) { c = { id: uid(), title: "New chat", messages: [], at: Date.now() }; S.chats.unshift(c); S.chatId = c.id; }
  return c;
}
function msgHtml(m, i) {
  if (m.role === "user") return `<div class="msg user">${esc(m.text)}</div>`;
  if (m.role === "note") return `<div class="msg note">${esc(m.text)}</div>`;
  return `<div class="msg model" data-i="${i}"><div class="md">${mdToHtml(m.text)}</div>${sourcesHtml(m.sources)}` +
    (m.brain ? brainMeta({ kind: m.brain, model: m.model }, m.ms, m.note) : "") +
    `<div class="row acts"><button class="link" data-a="copy">Copy</button><button class="link" data-a="share">Share</button></div></div>`;
}
function renderChat() {
  const c = currentChat();
  const web = S.settings.webInChat;
  view.innerHTML = `
    <div class="row toolbar">
      <button class="btn sm" id="newChat">＋ New</button>
      <button class="btn sm" id="chats">🕘 Chats</button>
      <button class="btn sm ${web ? "on" : ""}" id="web" title="Live web search (Gemini)">🌐 Web ${web ? "on" : "off"}</button>
      <button class="btn sm" id="mem">🧠 Memory (${S.facts.length})</button>
    </div>
    <div class="chat" id="chat">${c.messages.length ? c.messages.map(msgHtml).join("") : `
      <div class="hello">
        <img src="icon.png" alt="" class="big-logo">
        <h2>Hello${S.settings.name ? ", " + esc(S.settings.name) : ""}!</h2>
        <p class="muted">I'm SRK Jarvis. Ask me anything. Say <b>“remember that …”</b> and I'll keep it in memory.</p>
        <div class="grid2 starters">
          ${["Plan my day: OPD in the morning, 2 surgeries in the afternoon", "Explain the Alvarado score simply", "Write a polite leave letter to my DDHS", "Remember that I prefer answers in short bullet points"].map((s) => `<button class="tile">${esc(s)}</button>`).join("")}
        </div>
      </div>`}
    </div>
    <div class="composer">
      <textarea id="input" placeholder="Message SRK Jarvis…" rows="1"></textarea>
      <button class="btn primary" id="send">Send</button>
    </div>`;
  const input = $("#input");
  const box = $("#chat");
  view.scrollTop = view.scrollHeight;
  input.oninput = () => { input.style.height = "auto"; input.style.height = Math.min(input.scrollHeight, 180) + "px"; };
  input.onkeydown = (e) => { if (e.key === "Enter" && !e.shiftKey && platform() !== "android") { e.preventDefault(); sendChat(); } };
  $("#send").onclick = () => (active ? stopActive() : sendChat());
  $$(".starters .tile").forEach((b) => (b.onclick = () => { input.value = b.textContent; sendChat(); }));
  $("#newChat").onclick = () => { S.chatId = ""; currentChat(); save.chats(); renderChat(); };
  $("#chats").onclick = chatList;
  $("#web").onclick = () => { S.settings.webInChat = !S.settings.webInChat; save.settings(); renderChat(); toast(S.settings.webInChat ? "Web search on — Gemini will answer with live facts" : "Web search off — local model is used when available"); };
  $("#mem").onclick = memorySheet;
  box.onclick = async (e) => {
    const a = e.target.dataset.a; if (!a) return;
    const m = c.messages[+e.target.closest(".msg").dataset.i];
    toast(a === "copy" ? await copy(m.text) : await share(APP, m.text));
  };
}
function stopActive() { if (active) active.abort(); }

async function sendChat() {
  const input = $("#input");
  const text = input.value.trim();
  if (!text || active) return;
  const c = currentChat();
  if (!c.messages.length) c.title = titleFrom(text);
  c.at = Date.now();
  input.value = ""; input.style.height = "";

  // memory commands are handled right here, no AI call needed
  const rem = rememberRequest(text), fog = forgetRequest(text);
  if (rem || fog) {
    c.messages.push({ role: "user", text });
    if (rem) { S.facts.push({ id: uid(), text: rem, at: Date.now() }); c.messages.push({ role: "note", text: "🧠 Saved to memory: " + rem }); }
    else {
      const k = fog.toLowerCase(); const before = S.facts.length;
      S.facts = S.facts.filter((f) => !f.text.toLowerCase().includes(k) && !k.includes(f.text.toLowerCase()));
      c.messages.push({ role: "note", text: before > S.facts.length ? "🧠 Removed from memory." : "🧠 I couldn't find that in memory — open Memory to see what's saved." });
    }
    save.facts(); save.chats(); renderChat(); return;
  }

  const b = await brainFor(S.settings.webInChat);
  if (!b) return;
  c.messages.push({ role: "user", text });
  save.chats(); renderChat();
  const box = $("#chat");
  const el = document.createElement("div");
  el.className = "msg model";
  el.innerHTML = `<div class="md"><span class="spinner"></span> Thinking…</div>`;
  box.appendChild(el); view.scrollTop = view.scrollHeight;
  const md = $(".md", el), paint = streamer(md);
  active = new AbortController(); $("#send").textContent = "Stop"; $("#send").classList.add("danger");
  const t0 = performance.now();
  const history = c.messages.filter((m) => m.role === "user" || m.role === "model").slice(-24).map((m) => ({ role: m.role, text: m.text }));
  try {
    const r = await b.llm({
      system: chatSystem({ name: S.settings.name, facts: S.facts, persona: S.settings.persona }),
      messages: history, tools: S.settings.webInChat ? ["google_search", "url_context"] : [], signal: active.signal,
      onToken: (_p, all) => { paint(all); if (view.scrollHeight - view.scrollTop - view.clientHeight < 160) view.scrollTop = view.scrollHeight; },
    });
    const ms = Math.round(performance.now() - t0);
    record(b.kind, ms, r.text);
    c.messages.push({ role: "model", text: r.text || "_(no answer)_", sources: r.sources, brain: b.kind, model: b.model, ms, note: b.note });
  } catch (e) {
    if (e.name === "AbortError") c.messages.push({ role: "note", text: "Stopped." });
    else c.messages.push({ role: "note", text: "⚠ " + e.message });
    if (b.kind === "ollama") forgetOllamaStatus();
  } finally {
    active = null; save.chats();
    if (current === "chat" && !stack.length) renderChat();
  }
}

function chatList() {
  sheet(`<h3>Conversations</h3>${S.chats.filter((c) => c.messages.length).map((c) => `
      <div class="list-item" data-id="${c.id}"><div class="grow"><b>${esc(c.title)}</b><div class="muted small">${ago(c.at)} · ${c.messages.length} messages</div></div><button class="link danger" data-del="${c.id}">Delete</button></div>`).join("") || `<p class="empty">No saved chats yet.</p>`}
    <button class="btn block" id="close">Close</button>`, (b) => {
    $("#close", b).onclick = closeSheet;
    b.onclick = (e) => {
      const del = e.target.dataset.del;
      if (del) { S.chats = S.chats.filter((c) => c.id !== del); if (S.chatId === del) S.chatId = ""; save.chats(); chatList(); return; }
      const it = e.target.closest(".list-item");
      if (it) { S.chatId = it.dataset.id; save.chats(); closeSheet(); renderChat(); }
    };
  });
}

function memorySheet() {
  sheet(`<h3>🧠 Jarvis memory</h3>
    <p class="muted small">Jarvis reads these in every chat. Add facts, or say “remember that …” in chat. Kept only on this device.</p>
    ${S.facts.map((f) => `<div class="list-item"><div class="grow">${esc(f.text)}</div><button class="link danger" data-del="${f.id}">Delete</button></div>`).join("") || `<p class="empty">Nothing saved yet.</p>`}
    <label>Add a fact</label><div class="row"><input type="text" id="fact" placeholder="e.g. I work at Ramanathapuram GH" class="grow"><button class="btn primary" id="add">Add</button></div>
    <button class="btn block" id="close" style="margin-top:12px">Done</button>`, (b) => {
    $("#close", b).onclick = () => { closeSheet(); if (current === "chat") renderChat(); };
    $("#add", b).onclick = () => { const v = $("#fact", b).value.trim(); if (v) { S.facts.push({ id: uid(), text: v, at: Date.now() }); save.facts(); memorySheet(); } };
    b.onclick = (e) => { const d = e.target.dataset.del; if (d) { S.facts = S.facts.filter((f) => f.id !== d); save.facts(); memorySheet(); } };
  });
}

// ============================================================ MORNING DIGEST
const digestJob = () => S.jobs.find((j) => j.kind === "digest");
function renderDigest() {
  const j = digestJob(), c = Object.assign({}, DEFAULT_DIGEST, j.config);
  const ex = Object.assign({}, DEFAULT_DIGEST.extras, c.extras);
  const past = S.inbox.filter((r) => r.kind === "digest");
  const latest = past[0];
  if (latest && latest.unread) { latest.unread = false; save.inbox(); badges(); }
  view.innerHTML = `
    <div class="card hero">
      <div class="row"><h3 class="grow">☀️ Morning digest</h3><button class="btn primary" id="run">Run now</button></div>
      <p class="muted small">${j.enabled ? "On · " + esc(scheduleText(j.schedule)) + (hasBackground() ? " — arrives as a notification" : " — while this page is open") : "Off — turn it on below to get it every morning"}</p>
    </div>
    <div id="digestOut">${latest ? `<div class="card result"><div class="muted small">${esc(latest.title)} · ${ago(latest.at)}</div><div class="md">${mdToHtml(latest.text)}</div>${sourcesHtml(latest.sources)}${exportBar(latest.title, () => latest.text)}</div>` : `<div class="card empty">No digest yet. Tap <b>Run now</b> to make one.</div>`}</div>
    <details class="card" ${latest ? "" : "open"}><summary><b>⚙️ Digest settings</b></summary>
      <label class="toggle big"><input type="checkbox" id="on" ${j.enabled ? "checked" : ""}> Send me a digest every morning</label>
      <div class="grid2">
        <div><label>Time</label><input type="time" id="time" value="${esc(j.schedule.time || "07:00")}"></div>
        <div><label>Weather city</label><input type="text" id="city" value="${esc(c.city)}"></div>
      </div>
      <label>Call me</label><input type="text" id="name" value="${esc(c.name)}">
      <label>News topics (one per line)</label><textarea id="topics" rows="4">${esc((c.topics || []).join("\n"))}</textarea>
      <label>My notes for today (Jarvis turns them into a plan)</label><textarea id="notes" rows="3" placeholder="e.g. OPD 9–1, review thesis chapter, call contractor about clinic ramp">${esc(c.notes || "")}</textarea>
      <div class="row"><label class="toggle"><input type="checkbox" id="xw" ${ex.weather ? "checked" : ""}> Weather</label><label class="toggle"><input type="checkbox" id="xt" ${ex.tip ? "checked" : ""}> Tip</label><label class="toggle"><input type="checkbox" id="xq" ${ex.quote ? "checked" : ""}> Quote</label></div>
      <button class="btn primary block" id="saveD">Save</button>
    </details>
    ${past.length > 1 ? `<h3 class="section">Earlier digests</h3>${past.slice(1, 15).map((r) => `<div class="list-item" data-id="${r.id}"><div class="grow"><b>${esc(r.title)}</b><div class="muted small">${ago(r.at)}</div></div><span>›</span></div>`).join("")}` : ""}`;
  const read = () => {
    j.config = { name: $("#name").value.trim(), city: $("#city").value.trim(), topics: $("#topics").value.split("\n").map((s) => s.trim()).filter(Boolean), notes: $("#notes").value, extras: { weather: $("#xw").checked, tip: $("#xt").checked, quote: $("#xq").checked } };
    j.schedule = { type: "daily", time: $("#time").value || "07:00" };
    const was = j.enabled; j.enabled = $("#on").checked;
    if (j.enabled && !was) j.created = Date.now();
    save.jobs();
    return j.enabled && !was;
  };
  $("#saveD").onclick = async () => { const turnedOn = read(); if (turnedOn) await askNotifications(); toast("Saved"); renderDigest(); };
  $("#run").onclick = () => { read(); runNow(j, $("#digestOut")); };
  $$(".list-item[data-id]").forEach((it) => (it.onclick = () => showResult(S.inbox.find((r) => r.id === it.dataset.id))));
}

function showResult(r) {
  if (!r) return;
  push(() => {
    $("#title").textContent = r.kind === "digest" ? "Digest" : "Monitor update";
    view.innerHTML = `<div class="card result"><div class="muted small">${esc(r.title)} · ${ago(r.at)}</div><div class="md">${mdToHtml(r.text)}</div>${sourcesHtml(r.sources)}${exportBar(r.title, () => r.text)}</div>`;
  });
}

/** Run a digest or monitor now, streaming into `box`. */
async function runNow(job, box) {
  if (active) { toast("Wait for the current task to finish, or stop it."); return; }
  const b = await brainFor(true);
  if (!b) return;
  const live = b.kind === "gemini";
  box.innerHTML = `<div class="card result running"><div class="muted small"><span class="spinner"></span> ${live ? "Searching the web and writing…" : "Writing with the local model (no live web)…"}</div><div class="md"></div></div>`;
  const md = $(".md", box), paint = streamer(md);
  active = new AbortController();
  const t0 = performance.now();
  try {
    const res = await runJob(job, b.llm, { live, signal: active.signal, onToken: (_p, all) => paint(job.kind === "monitor" ? all.replace(/^[\s\S]*?SUMMARY:\s*/i, "") : all) });
    record(b.kind, Math.round(performance.now() - t0), res.text);
    res.unread = false;
    mergeResults([res]);
  } catch (e) {
    box.innerHTML = `<div class="card error">⚠ ${esc(e.name === "AbortError" ? "Stopped" : e.message)}</div>`;
    return;
  } finally { active = null; }
  if (b.note) toast(b.note);
  if (current === "digest" && !stack.length) renderDigest();
  else if (current === "monitor") renderMonitors();
}

// ============================================================ DEEP RESEARCH
function renderResearch() {
  view.innerHTML = `
    <div class="card hero">
      <h3>🔎 Deep research</h3>
      <p class="muted small">Jarvis plans sub-questions, researches each one on the web, then writes a full report with sources.</p>
      <textarea id="q" rows="3" placeholder="e.g. Latest evidence on ICG fluorescent cholangiography in laparoscopic cholecystectomy"></textarea>
      <div class="row" style="margin-top:8px">
        <select id="depth" class="grow">${Object.entries(DEPTHS).map(([k, n]) => `<option value="${k}" ${k === "standard" ? "selected" : ""}>${k[0].toUpperCase() + k.slice(1)} — ${n} research steps</option>`).join("")}</select>
        <button class="btn primary" id="go">Start</button>
      </div>
    </div>
    ${S.reports.length ? `<h3 class="section">Saved reports</h3>` + S.reports.map((r) => `<div class="list-item" data-id="${r.id}"><div class="grow"><b>${esc(titleFrom(r.question))}</b><div class="muted small">${ago(r.at)} · ${r.findings.length} steps · ${r.sources.length} sources</div></div><button class="link danger" data-del="${r.id}">Delete</button></div>`).join("") : ""}`;
  $("#go").onclick = startResearch;
  view.onclick = (e) => {
    const d = e.target.dataset.del;
    if (d) { S.reports = S.reports.filter((r) => r.id !== d); save.reports(); renderResearch(); return; }
    const it = e.target.closest(".list-item[data-id]");
    if (it) openReport(S.reports.find((r) => r.id === it.dataset.id));
  };
}

async function startResearch() {
  const question = $("#q").value.trim(), depth = $("#depth").value;
  if (!question) { toast("Type a research question first"); return; }
  if (active) { toast("Another task is running"); return; }
  const b = await brainFor(true);
  if (!b) return;
  view.onclick = null;
  push(() => { /* live view below; Back returns to the list */ });
  $("#title").textContent = "Researching…";
  view.innerHTML = `<div class="card"><b>${esc(question)}</b>${brainMeta(b, 0, b.note)}<button class="btn danger sm" id="stop">Stop</button></div><div id="plan"><div class="card"><span class="spinner"></span> Planning the research…</div></div><div id="rep"></div>`;
  active = new AbortController();
  $("#stop").onclick = stopActive;
  const t0 = performance.now();
  let paint;
  try {
    const res = await runResearch({
      llm: b.llm, question, depth, live: b.kind === "gemini", signal: active.signal,
      onStep: (s) => {
        if (s.type === "plan") $("#plan").innerHTML = s.questions.map((q, i) => `<div class="card step" id="st${i}"><div class="head"><b>${i + 1}. ${esc(q)}</b><span class="state">waiting</span></div><div class="body hidden"></div></div>`).join("");
        if (s.type === "step") {
          const el = $("#st" + s.index); if (!el) return;
          el.classList.toggle("running", s.status === "running");
          $(".state", el).innerHTML = s.status === "running" ? `<span class="spinner"></span>` : "✓";
          if (s.text) { const body = $(".body", el); body.innerHTML = `<div class="md">${mdToHtml(s.text)}</div>${sourcesHtml(s.sources)}`; $(".head", el).onclick = () => body.classList.toggle("hidden"); }
        }
        if (s.type === "report") {
          if (!paint) { $("#rep").innerHTML = `<div class="card final"><div class="md"><span class="spinner"></span> Writing the report…</div></div>`; paint = streamer($("#rep .md")); }
          if (s.text) paint(s.text);
        }
      },
    });
    record(b.kind, Math.round(performance.now() - t0), res.report);
    S.reports.unshift(res); save.reports();
    stack = [renderResearch];
    openReport(res);
  } catch (e) {
    const box = $("#rep"); if (box) box.innerHTML = `<div class="card error">⚠ ${esc(e.name === "AbortError" ? "Research stopped." : e.message)}</div>`;
  } finally { active = null; }
}

function openReport(r) {
  if (!r) return;
  push(() => {
    $("#title").textContent = "Report";
    view.onclick = null;
    view.innerHTML = `<div class="card final"><div class="md">${mdToHtml(r.report)}</div>${exportBar(titleFrom(r.question), () => r.report)}</div>
      <details class="card"><summary><b>Research steps (${r.findings.length})</b></summary>${r.findings.map((f, i) => `<h4>${i + 1}. ${esc(f.question)}</h4><div class="md">${mdToHtml(f.text)}</div>`).join("")}</details>`;
  });
}

// ============================================================ SCHEDULED MONITORS
const FREQS = [1, 3, 6, 12, 24, 72, 168];
function renderMonitors() {
  const mons = S.jobs.filter((j) => j.kind === "monitor");
  view.innerHTML = `
    <div class="card hero"><div class="row"><h3 class="grow">📡 Monitors</h3><button class="btn primary" id="add">＋ New monitor</button></div>
      <p class="muted small">Jarvis checks the web on a schedule and alerts you only when something new happens${hasBackground() ? ", even when the app is closed" : " (while this page is open)"}.</p></div>
    <div id="monOut"></div>
    ${mons.length ? mons.map((m) => {
      const hist = S.inbox.filter((r) => r.jobId === m.id);
      const unread = hist.filter((r) => r.unread).length;
      return `<div class="card mon ${m.enabled ? "" : "off"}" data-id="${m.id}">
        <div class="row"><b class="grow">${esc(m.title || m.watch)}</b>${unread ? `<span class="badge">${unread} new</span>` : ""}</div>
        <div class="muted small">${m.enabled ? esc(scheduleText(m.schedule)) : "Paused"} · last check ${ago(m.lastRun)}${m.condition ? "<br>Alert when: " + esc(m.condition) : ""}</div>
        ${m.lastSummary ? `<div class="md small-md">${mdToHtml(m.lastSummary)}</div>` : ""}
        <div class="row acts"><button class="btn sm" data-a="check">Check now</button><button class="btn sm" data-a="hist">History (${hist.length})</button><button class="btn sm" data-a="edit">Edit</button><button class="btn sm" data-a="toggle">${m.enabled ? "Pause" : "Resume"}</button></div>
      </div>`;
    }).join("") : `<div class="card empty">No monitors yet.<br><br>Ideas: <i>NEET PG 2027 exam date announcements</i> · <i>TN health department transfer orders</i> · <i>Nifty falls below 24,000</i> · <i>TNMOA service PG case hearing in Madras High Court</i></div>`}`;
  $("#add").onclick = () => editMonitor(null);
  view.onclick = async (e) => {
    const a = e.target.dataset.a; if (!a) return;
    const m = S.jobs.find((j) => j.id === e.target.closest(".mon").dataset.id);
    if (a === "check") runNow(m, $("#monOut"));
    if (a === "edit") editMonitor(m);
    if (a === "toggle") { m.enabled = !m.enabled; if (m.enabled) m.created = Date.now(); save.jobs(); renderMonitors(); }
    if (a === "hist") monitorHistory(m);
  };
}
function editMonitor(m) {
  const isNew = !m;
  m = m || { kind: "monitor", watch: "", condition: "", title: "", schedule: { type: "every", hours: 6 }, enabled: true };
  sheet(`<h3>${isNew ? "New monitor" : "Edit monitor"}</h3>
    <label>What should Jarvis watch?</label><textarea id="w" rows="2" placeholder="e.g. NBE notices about DNB final exam results">${esc(m.watch)}</textarea>
    <label>Alert me only when… (optional)</label><input type="text" id="c" value="${esc(m.condition)}" placeholder="e.g. a date or result is announced">
    <label>Short name (optional)</label><input type="text" id="t" value="${esc(m.title)}" placeholder="e.g. DNB results">
    <label>Check</label><select id="f">${FREQS.map((h) => `<option value="${h}" ${h === m.schedule.hours ? "selected" : ""}>${esc(scheduleText({ type: "every", hours: h }))}</option>`).join("")}</select>
    <div class="row" style="margin-top:14px"><button class="btn primary grow" id="ok">${isNew ? "Create & check now" : "Save"}</button>${isNew ? "" : `<button class="btn danger" id="del">Delete</button>`}</div>`, (b) => {
    $("#ok", b).onclick = async () => {
      const w = $("#w", b).value.trim(); if (!w) { toast("Say what to watch"); return; }
      Object.assign(m, { watch: w, condition: $("#c", b).value.trim(), title: $("#t", b).value.trim() || titleFrom(w), schedule: { type: "every", hours: +$("#f", b).value } });
      if (isNew) { m.id = uid(); m.created = Date.now(); S.jobs.push(m); }
      save.jobs(); closeSheet(); renderMonitors();
      if (isNew) { await askNotifications(); runNow(m, $("#monOut")); }
    };
    if (!isNew) $("#del", b).onclick = () => { if (!confirm("Delete this monitor and its history?")) return; S.jobs = S.jobs.filter((j) => j.id !== m.id); S.inbox = S.inbox.filter((r) => r.jobId !== m.id); save.jobs(); save.inbox(); closeSheet(); renderMonitors(); badges(); };
  });
}
function monitorHistory(m) {
  const hist = S.inbox.filter((r) => r.jobId === m.id);
  hist.forEach((r) => (r.unread = false)); save.inbox(); badges();
  push(() => {
    $("#title").textContent = m.title || "Monitor";
    view.onclick = null;
    view.innerHTML = hist.length ? hist.map((r) => `<div class="card ${r.changed ? "final" : ""}"><div class="muted small">${ago(r.at)} · ${r.changed ? "🔔 New" : "No change"}</div><div class="md">${mdToHtml(r.text)}</div>${sourcesHtml(r.sources)}</div>`).join("") : `<div class="card empty">No checks yet.</div>`;
  });
}

// ============================================================ SETTINGS
function renderSettings() {
  const s = S.settings, st = S.stats;
  const avg = (ms, n) => (n ? (ms / n / 1000).toFixed(1) + " s" : "—");
  const pf = platform();
  view.innerHTML = `
    <div class="card"><h3>🧠 AI brain</h3>
      ${[["auto", "Auto — local first", "Uses Ollama on your laptop when it's running; Gemini for web search or when Ollama is off. (OpenJarvis style.)"], ["gemini", "Gemini only", "Cloud. Works anywhere, has live web search."], ["ollama", "Ollama only", "Private and free, but no live web."]].map(([v, t, d]) => `
        <label class="radio"><input type="radio" name="brain" value="${v}" ${s.brain === v ? "checked" : ""}><span><b>${t}</b><br><span class="muted small">${d}</span></span></label>`).join("")}
    </div>
    <div class="card"><h3>☁ Google Gemini</h3>
      <label>API key <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener" class="small">(get a free key)</a></label>
      <input type="password" id="key" value="${esc(s.apiKey)}" placeholder="AIza…" autocomplete="off">
      <label>Model</label><select id="model">${(s.models.length ? s.models : [{ id: s.model, label: s.model }]).map((m) => `<option value="${esc(m.id)}" ${m.id === s.model ? "selected" : ""}>${esc(m.label)}</option>`).join("")}</select>
      <button class="btn block" id="checkG" style="margin-top:10px">Save & check key</button>
    </div>
    <div class="card"><h3>⚡ Ollama (local)</h3>
      <label>Ollama address</label><input type="text" id="ourl" value="${esc(s.ollamaUrl)}" placeholder="${DEFAULT_OLLAMA}">
      <label>Model</label><select id="omodel"><option value="">— choose —</option>${s.ollamaModels.map((m) => `<option value="${esc(m.id)}" ${m.id === s.ollamaModel ? "selected" : ""}>${esc(m.label)}</option>`).join("")}</select>
      <button class="btn block" id="checkO" style="margin-top:10px">Find my models</button>
      <details class="help"><summary>How to set up Ollama</summary>
        <ol><li>Install Ollama on your Windows laptop from <a href="https://ollama.com/download" target="_blank" rel="noopener">ollama.com</a>.</li>
        <li>Open Command Prompt and run <code>ollama pull llama3.2</code> (small, fast) or <code>ollama pull qwen3:8b</code> (smarter).</li>
        <li>On the laptop app keep the address <code>http://localhost:11434</code>.</li>
        <li>To use it from your phone on the same Wi-Fi: on the laptop set environment variables <code>OLLAMA_HOST=0.0.0.0</code> and <code>OLLAMA_ORIGINS=*</code>, restart Ollama, then put <code>http://LAPTOP-IP:11434</code> here (find the IP with <code>ipconfig</code>).</li></ol></details>
    </div>
    <div class="card"><h3>👤 About you</h3>
      <label>Your name</label><input type="text" id="name" value="${esc(s.name)}">
      <label>How Jarvis should answer (optional)</label><textarea id="persona" rows="2" placeholder="e.g. Short answers. Use Indian guidelines for medical topics.">${esc(s.persona)}</textarea>
      <button class="btn block" id="memB" style="margin-top:10px">🧠 Memory (${S.facts.length} facts)</button>
    </div>
    <div class="card"><h3>🔔 Background</h3>
      <p class="muted small">${pf === "android" ? "Digest and monitors run in the background (Android checks about every 15 minutes, so a 7:00 digest may arrive a little later). Background jobs use Gemini." : pf === "windows" ? "SRK Jarvis keeps running in the system tray to deliver your digest and monitor alerts. Background jobs use Gemini." : "In the web app, the digest and monitors run only while this page is open. Install the Android or Windows app for background alerts."}</p>
      <button class="btn block" id="notif">Allow notifications</button>
      ${pf === "windows" ? `<label class="toggle"><input type="checkbox" id="tray"> Keep running in the tray when I close the window</label><label class="toggle"><input type="checkbox" id="login"> Start SRK Jarvis when Windows starts</label>` : ""}
    </div>
    <div class="card"><h3>🎨 Look</h3>
      <div class="grid2"><div><label>Text size</label><select id="font"><option value="normal">Normal</option><option value="large">Large</option><option value="xl">Extra large</option></select></div>
      <div><label>Theme</label><select id="theme"><option value="dark">Dark</option><option value="light">Light</option></select></div></div>
    </div>
    <div class="card"><h3>📊 Efficiency</h3>
      <div class="grid2 stats"><div><b>${st.local}</b><span>local answers · avg ${avg(st.localMs, st.local)}</span></div><div><b>${st.cloud}</b><span>cloud answers · avg ${avg(st.cloudMs, st.cloud)}</span></div></div>
      <p class="muted small">${st.local + st.cloud ? Math.round((100 * st.local) / (st.local + st.cloud)) + "% of answers stayed on your own device." : "Like OpenJarvis, SRK Jarvis tracks how much work stays local."}</p>
    </div>
    <div class="card"><h3>💾 Backup</h3><div class="row"><button class="btn grow" id="exp">Export backup</button><button class="btn grow" id="imp">Restore backup</button></div>
      <p class="muted small">Backup includes chats, memory, monitors, reports and settings, but not your API key.</p></div>
    <p class="muted small center">SRK Jarvis v<span id="ver">1.0</span> · Dr. M. Rajkumar · ShazVerse Technologies<br>Based on OpenJarvis (Apache-2.0) by Stanford Hazy Research</p>`;
  $("#font").value = s.font; $("#theme").value = s.theme;
  const ver = (window.SRKNative && window.SRKNative.version && window.SRKNative.version()) || (window.srkDesktop && window.srkDesktop.version);
  if (ver) $("#ver").textContent = ver;
  const keep = () => {
    s.brain = ($("input[name=brain]:checked") || {}).value || "auto";
    s.apiKey = $("#key").value.trim(); s.model = $("#model").value || DEFAULT_MODEL;
    s.ollamaUrl = $("#ourl").value.trim() || DEFAULT_OLLAMA; s.ollamaModel = $("#omodel").value;
    s.name = $("#name").value.trim(); s.persona = $("#persona").value.trim();
    s.font = $("#font").value; s.theme = $("#theme").value;
    save.settings(); applyLook(); pushJobs(); forgetOllamaStatus();
  };
  $$("input,select,textarea", view).forEach((el) => el.addEventListener("change", keep));
  $("#checkG").onclick = async () => {
    keep(); if (!s.apiKey) { toast("Paste your Gemini key first"); return; }
    $("#checkG").textContent = "Checking…";
    try { s.models = await listModels(s.apiKey); if (!s.models.some((m) => m.id === s.model)) s.model = (s.models.find((m) => m.id === DEFAULT_MODEL) || s.models[0] || { id: DEFAULT_MODEL }).id; save.settings(); pushJobs(); toast("✓ Key works — " + s.models.length + " models"); renderSettings(); }
    catch (e) { toast("Key problem: " + e.message); $("#checkG").textContent = "Save & check key"; }
  };
  $("#checkO").onclick = async () => {
    keep(); $("#checkO").textContent = "Looking…";
    try { s.ollamaModels = await listOllamaModels(s.ollamaUrl); if (!s.ollamaModel && s.ollamaModels[0]) s.ollamaModel = s.ollamaModels[0].id; save.settings(); forgetOllamaStatus(); toast(s.ollamaModels.length ? "✓ Found " + s.ollamaModels.length + " models" : "Ollama is running but has no models — run ollama pull llama3.2"); renderSettings(); }
    catch (e) { toast(e.message); $("#checkO").textContent = "Find my models"; }
  };
  $("#memB").onclick = memorySheet;
  $("#notif").onclick = async () => toast("Notifications: " + (await askNotifications()));
  if (pf === "windows") {
    desktopPrefs().then((p) => { $("#tray").checked = p.tray !== false; $("#login").checked = !!p.login; });
    $("#tray").onchange = $("#login").onchange = () => desktopPrefs({ tray: $("#tray").checked, login: $("#login").checked });
  }
  $("#exp").onclick = async () => {
    const data = { app: "srk-jarvis", v: 1, at: Date.now(), settings: Object.assign({}, S.settings, { apiKey: "" }), facts: S.facts, chats: S.chats, jobs: S.jobs, inbox: S.inbox, reports: S.reports };
    toast(await saveFile("SRK Jarvis backup " + new Date().toISOString().slice(0, 10) + ".json", textToB64(JSON.stringify(data)), "application/json"));
  };
  $("#imp").onclick = async () => {
    const f = await pickTextFile(".json"); if (!f) return;
    try {
      const d = JSON.parse(f.text); if (d.app !== "srk-jarvis") throw new Error("Not an SRK Jarvis backup");
      Object.assign(S.settings, d.settings || {}, { apiKey: S.settings.apiKey });
      for (const k of ["facts", "chats", "jobs", "inbox", "reports"]) if (Array.isArray(d[k])) S[k] = d[k];
      Object.keys(save).forEach((k) => save[k]()); applyLook(); toast("Backup restored"); renderSettings();
    } catch (e) { toast("Could not restore: " + e.message); }
  };
}

// ============================================================ background jobs
function pushJobs() {
  if (!hasBackground()) return;
  syncJobs({ apiKey: S.settings.apiKey, model: S.settings.model || DEFAULT_MODEL, jobs: S.jobs.map(jobSpec) });
}
function mergeResults(results) {
  if (!results || !results.length) return;
  for (const r of results) {
    if (S.inbox.some((x) => x.id === r.id)) continue;
    S.inbox.unshift(r);
    const j = S.jobs.find((x) => x.id === r.jobId);
    if (j) { j.lastRun = Math.max(j.lastRun || 0, r.at); if (j.kind === "monitor" && r.text) j.lastSummary = r.text; }
  }
  S.inbox.sort((a, b) => b.at - a.at);
  save.inbox(); save.jobs(); badges();
}
function badges() {
  const d = S.inbox.filter((r) => r.kind === "digest" && r.unread).length, m = S.inbox.filter((r) => r.kind === "monitor" && r.unread).length;
  $("#tabs [data-tab=digest]").classList.toggle("dot", d > 0);
  $("#tabs [data-tab=monitor]").classList.toggle("dot", m > 0);
}
let ticking = false;
async function tick() {
  if (ticking) return; ticking = true;
  try {
    const got = await pullResults();
    if (got.length) { mergeResults(got); if (!stack.length && (current === "digest" || current === "monitor") && !active) go(current); }
    if (!hasBackground() && !active) { // web: run due jobs while the page is open
      for (const j of S.jobs.filter((x) => isDue(x))) {
        let b; try { b = await pickBrain(S.settings, { needsWeb: true }); } catch (e) { break; }
        try {
          const res = await runJob(j, b.llm, { live: b.kind === "gemini" });
          mergeResults([res]);
          if (res.kind === "digest" || res.changed) notify(res.kind === "digest" ? "☀️ Your morning digest is ready" : "📡 " + res.title, res.text.replace(/[#*_>`-]/g, "").slice(0, 140));
        } catch (e) { j.lastRun = Date.now(); save.jobs(); }
      }
      if (!stack.length && (current === "digest" || current === "monitor") && !active) go(current);
    }
  } finally { ticking = false; }
}

// ============================================================ start
applyLook();
pushJobs();
badges();
const startTab = (location.hash || "").replace("#", "");
go(["digest", "research", "monitor", "settings"].includes(startTab) ? startTab : "chat");
if (!S.settings.apiKey && !S.settings.ollamaModel) setTimeout(() => toast("Welcome! Add a Gemini key or connect Ollama in Settings to begin."), 600);
tick();
setInterval(tick, 60000);
document.addEventListener("visibilitychange", () => { if (!document.hidden) tick(); });
window.srkResume = tick;
