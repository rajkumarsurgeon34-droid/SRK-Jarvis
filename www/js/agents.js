// SRK Jarvis — the agents (no screen code here, so the Windows background scheduler and tests can use it too).
// Modelled on OpenJarvis presets: chat-simple, morning-digest, deep-research, scheduled-monitor.

export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

export function todayText(d = new Date()) {
  if (typeof d === "string") return d; // already text (or the {{DATE}} marker for background jobs)
  return d.toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
}

// ------------------------------------------------------------------ Chat with memory
export function chatSystem({ name = "", facts = [], persona = "", date = new Date() } = {}) {
  let s = `You are SRK Jarvis, a personal AI assistant made by ShazVerse Technologies for ${name || "the user"}. ` +
    `Today is ${todayText(date)}. Be clear, warm and practical. Use short paragraphs, lists and tables when they help. ` +
    `Answer in the language the user writes in.`;
  if (persona) s += `\n\nExtra instructions from the user: ${persona}`;
  if (facts.length) s += `\n\nThings the user asked you to remember about them:\n` + facts.map((f) => "- " + f.text).join("\n");
  return s;
}

/** "remember that I prefer tea" -> "I prefer tea". Returns "" when the message isn't a remember request. */
export function rememberRequest(msg) {
  const m = /^\s*(?:jarvis[,:]?\s*)?(?:please\s+)?(?:remember|note down|save to memory)(?:\s+that)?[:\s]+(.{3,400})$/i.exec(String(msg || ""));
  return m ? m[1].trim().replace(/[.\s]+$/, "") : "";
}
/** "forget that I prefer tea" -> "I prefer tea" */
export function forgetRequest(msg) {
  const m = /^\s*(?:jarvis[,:]?\s*)?(?:please\s+)?forget(?:\s+that)?[:\s]+(.{2,400})$/i.exec(String(msg || ""));
  return m ? m[1].trim().replace(/[.\s]+$/, "") : "";
}

/** Short title for a conversation from its first message. */
export function titleFrom(text) {
  const t = String(text || "").replace(/\s+/g, " ").trim();
  return t.length > 48 ? t.slice(0, 46) + "…" : t || "New chat";
}

// ------------------------------------------------------------------ Schedules
// schedule: {type:"daily", time:"07:00"} | {type:"every", hours:6}
export function isDue(job, now = Date.now()) {
  if (!job || !job.enabled || !job.schedule) return false;
  const since = job.lastRun || job.created || 0;
  const sc = job.schedule;
  if (sc.type === "every") {
    const h = Math.max(1, Number(sc.hours) || 24);
    return now - since >= h * 3600e3;
  }
  if (sc.type === "daily") {
    const [hh, mm] = String(sc.time || "07:00").split(":").map(Number);
    const t = new Date(now); t.setHours(hh || 0, mm || 0, 0, 0);
    return now >= t.getTime() && since < t.getTime();
  }
  return false;
}

export function scheduleText(sc) {
  if (!sc) return "";
  if (sc.type === "daily") {
    const [h, m] = String(sc.time || "07:00").split(":").map(Number);
    const d = new Date(); d.setHours(h, m, 0, 0);
    return "Every day at " + d.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
  }
  const h = Number(sc.hours) || 24;
  return h === 1 ? "Every hour" : h % 24 === 0 ? (h === 24 ? "Once a day" : `Every ${h / 24} days`) : `Every ${h} hours`;
}

// ------------------------------------------------------------------ Morning digest
export const DEFAULT_DIGEST = {
  name: "Dr. Rajkumar",
  city: "Chennai",
  topics: ["Tamil Nadu news", "India medical and health news", "AI and technology", "NSE market outlook (Nifty, Bank Nifty)"],
  notes: "",
  extras: { weather: true, quote: true, tip: true },
};

export function digestPrompt(cfg, date = new Date(), live = true) {
  const c = Object.assign({}, DEFAULT_DIGEST, cfg || {});
  const ex = Object.assign({}, DEFAULT_DIGEST.extras, c.extras || {});
  const parts = [];
  if (ex.weather && c.city) parts.push(`## 🌤 Weather — today's weather for ${c.city} (temperature, rain chance, what to carry)`);
  (c.topics || []).filter(Boolean).forEach((t) => parts.push(`## 📰 ${t} — the 3 to 5 most important new items from the last 24 hours, one or two lines each`));
  if (c.notes && c.notes.trim()) parts.push(`## ✅ My day — turn these notes into a short, ordered plan for today:\n${c.notes.trim()}`);
  if (ex.tip) parts.push("## 💡 One useful tip — one practical idea for the day");
  if (ex.quote) parts.push("## ✨ Thought for the day — one short motivating quote with its author");
  const system = `You are SRK Jarvis writing the morning briefing for ${c.name || "the user"}. Today is ${todayText(date)}. ` +
    (live ? "Use Google Search for every news and weather section so the facts are from today. Do not invent news. "
          : "You have no internet access now, so skip news and weather you can't know and say they need a live connection. ") +
    "Write in clean Markdown, short and easy to scan on a phone. Start with a one-line greeting.";
  const user = `Make my morning digest with these sections, in this order:\n\n${parts.join("\n\n")}`;
  return { system, user };
}

// ------------------------------------------------------------------ Scheduled monitor
export function monitorPrompt(mon, date = new Date()) {
  const system = `You are SRK Jarvis, a watchful monitoring agent. Today is ${todayText(date)}. ` +
    "Use Google Search to check the latest information. Be factual and brief. Never invent updates.";
  const user = `Watch this for me: ${mon.watch}\n` +
    (mon.condition ? `Alert me only when: ${mon.condition}\n` : "") +
    (mon.lastSummary ? `\nWhat you told me last time:\n${mon.lastSummary}\n` : "\nThis is the first check.\n") +
    "\nReply in exactly this format:\nSTATUS: NEW or SAME\n(NEW if there is something important that I have not been told yet" +
    (mon.condition ? " and it meets my alert rule" : "") + ", otherwise SAME)\n" +
    "SUMMARY: the current situation in 2 to 6 short bullet points, newest first, with dates.";
  return { system, user };
}

export function parseMonitor(text) {
  const t = String(text || "").trim();
  const st = /STATUS:\s*\**\s*(NEW|SAME)/i.exec(t);
  let summary = t.replace(/^[\s\S]*?SUMMARY:\s*/i, "");
  if (summary === t) summary = t.replace(/STATUS:\s*\**\s*(NEW|SAME)\**/i, "").trim();
  return { changed: st ? st[1].toUpperCase() === "NEW" : true, summary: summary.trim() };
}

/** Run one scheduled job with an llm. Returns a result record. Used by the app, the web timer and Windows. */
export async function runJob(job, llm, { live = true, date = new Date(), signal, onToken } = {}) {
  if (job.kind === "digest") {
    const p = digestPrompt(job.config, date, live);
    const r = await llm({ system: p.system, messages: [{ role: "user", text: p.user }], tools: live ? ["google_search"] : [], signal, onToken });
    return { id: uid(), jobId: job.id, kind: "digest", title: "Morning digest — " + date.toLocaleDateString("en-IN", { day: "numeric", month: "short" }), at: Date.now(), text: r.text, sources: r.sources || [], changed: true, unread: true };
  }
  const p = monitorPrompt(job, date);
  const r = await llm({ system: p.system, messages: [{ role: "user", text: p.user }], tools: live ? ["google_search"] : [], signal, onToken });
  const m = parseMonitor(r.text);
  return { id: uid(), jobId: job.id, kind: "monitor", title: job.title || job.watch, at: Date.now(), text: m.summary, sources: r.sources || [], changed: m.changed || !job.lastSummary, unread: m.changed || !job.lastSummary };
}

// ------------------------------------------------------------------ Background job specs
// The phone (Java) and Windows (Node) schedulers can't run this file's screen code, so each job is
// sent as ready-made prompts with two markers they fill in at run time: {{DATE}} and {{LAST}}.
export const DATE_MARK = "{{DATE}}", LAST_MARK = "{{LAST}}";

export function jobSpec(job) {
  const base = { id: job.id, kind: job.kind, title: job.title || "", enabled: !!job.enabled, schedule: job.schedule,
    created: job.created || 0, lastRun: job.lastRun || 0, lastSummary: job.lastSummary || "" };
  if (job.kind === "digest") return Object.assign(base, digestPrompt(job.config, DATE_MARK, true));
  return Object.assign(base, monitorPrompt(Object.assign({}, job, { lastSummary: LAST_MARK }), DATE_MARK));
}

export function fillSpec(text, spec, date = new Date()) {
  return String(text).split(DATE_MARK).join(todayText(date)).split(LAST_MARK).join(spec.lastSummary || "(nothing yet — this is the first check)");
}

/** Run a job spec (used by the Windows background scheduler; the Android worker does the same in Java). */
export async function runSpec(spec, llm, date = new Date()) {
  const r = await llm({ system: fillSpec(spec.system, spec, date), messages: [{ role: "user", text: fillSpec(spec.user, spec, date) }], tools: ["google_search"] });
  if (spec.kind === "digest") return { id: uid(), jobId: spec.id, kind: "digest", title: "Morning digest — " + date.toLocaleDateString("en-IN", { day: "numeric", month: "short" }), at: Date.now(), text: r.text, sources: r.sources || [], changed: true, unread: true };
  const m = parseMonitor(r.text);
  const changed = m.changed || !spec.lastSummary;
  return { id: uid(), jobId: spec.id, kind: "monitor", title: spec.title, at: Date.now(), text: m.summary, sources: r.sources || [], changed, unread: changed };
}

// ------------------------------------------------------------------ Deep research
export const DEPTHS = { quick: 3, standard: 5, deep: 8 };

function parseJsonLoose(text) {
  const t = String(text || "").replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "").trim();
  try { return JSON.parse(t); } catch (e) { /* fall through */ }
  const m = /[[{][\s\S]*[\]}]/.exec(t);
  if (m) { try { return JSON.parse(m[0]); } catch (e) { /* no */ } }
  return null;
}

export function planFromText(text, n) {
  const j = parseJsonLoose(text);
  let qs = Array.isArray(j) ? j : j && (j.questions || j.subquestions || j.plan);
  if (!Array.isArray(qs)) qs = String(text || "").split("\n").map((l) => l.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, "").trim()).filter((l) => l.length > 8 && /[a-z]/i.test(l));
  qs = qs.map((q) => (typeof q === "string" ? q : q && (q.question || q.q || q.text) || "")).map((q) => String(q).trim()).filter(Boolean);
  return [...new Set(qs)].slice(0, n);
}

/**
 * Plan -> research each sub-question -> write the report.
 * onStep({type:"plan"|"step"|"report", ...}) lets the screen show progress.
 */
export async function runResearch({ llm, question, depth = "standard", live = true, onStep = () => {}, signal }) {
  const n = DEPTHS[depth] || 5;
  const date = todayText();
  const plan = await llm({
    system: `You are the planner of SRK Jarvis Deep Research. Today is ${date}.`,
    messages: [{ role: "user", text: `Break this research question into ${n} focused sub-questions that together answer it fully. ` +
      `Reply with JSON only: {"questions": ["...", "..."]}\n\nResearch question: ${question}` }],
    json: true, signal,
  });
  let qs = planFromText(plan.text, n);
  if (!qs.length) qs = [question];
  onStep({ type: "plan", questions: qs });

  const findings = [];
  for (let i = 0; i < qs.length; i++) {
    if (signal && signal.aborted) throw new DOMException("Stopped", "AbortError");
    onStep({ type: "step", index: i, status: "running", question: qs[i] });
    const r = await llm({
      system: `You are a careful research agent in SRK Jarvis. Today is ${date}. ` +
        (live ? "Search the web and base every claim on what you find. Include numbers, dates and names." : "You have no internet; answer from your knowledge and say where facts may be out of date."),
      messages: [{ role: "user", text: `Main question: ${question}\n\nResearch this part in detail (150–300 words, bullet points are fine):\n${qs[i]}` }],
      tools: live ? ["google_search"] : [], signal,
    });
    findings.push({ question: qs[i], text: r.text, sources: r.sources || [] });
    onStep({ type: "step", index: i, status: "done", question: qs[i], text: r.text, sources: r.sources || [] });
  }

  const allSources = [];
  const seen = new Set();
  for (const f of findings) for (const s of f.sources) if (!seen.has(s.url)) { seen.add(s.url); allSources.push(s); }
  onStep({ type: "report", status: "running" });
  const notes = findings.map((f, i) => `### Finding ${i + 1}: ${f.question}\n${f.text}`).join("\n\n");
  const rep = await llm({
    system: `You are the lead writer of SRK Jarvis Deep Research. Today is ${date}. Write a complete, well-organised report in Markdown. ` +
      "Use only the findings given. Structure: # Title, ## Summary (5 key points), then themed sections with headings, a comparison table if useful, " +
      "## What is uncertain, and ## Bottom line. Do not add a sources list — the app adds it.",
    messages: [{ role: "user", text: `Research question: ${question}\n\nFindings from the research agents:\n\n${notes}` }],
    signal, onToken: (p, all) => onStep({ type: "report", status: "running", text: all }),
  });
  const report = rep.text + (allSources.length ? "\n\n## Sources\n\n" + allSources.map((s, i) => `${i + 1}. [${s.title}](${s.url})`).join("\n") : "");
  onStep({ type: "report", status: "done", text: report });
  return { id: uid(), question, depth, at: Date.now(), plan: qs, findings, report, sources: allSources };
}
