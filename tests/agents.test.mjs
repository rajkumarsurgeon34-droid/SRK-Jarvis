import test from "node:test";
import assert from "node:assert/strict";
import { isDue, rememberRequest, forgetRequest, parseMonitor, planFromText, runResearch, runJob, jobSpec, fillSpec, runSpec, digestPrompt, scheduleText } from "../www/js/agents.js";
import { pickBrain } from "../www/js/llm.js";

const H = 3600e3;
const at = (h, m = 0, day = 19) => new Date(2026, 11, day, h, m).getTime();

test("daily schedule fires once after its time, not when created after it", () => {
  const j = { enabled: true, schedule: { type: "daily", time: "07:00" }, created: at(5) };
  assert.equal(isDue(j, at(6, 59)), false);
  assert.equal(isDue(j, at(7, 1)), true);
  assert.equal(isDue({ ...j, lastRun: at(7, 2) }, at(9)), false);
  assert.equal(isDue({ ...j, created: at(11) }, at(12)), false, "made at 11 am → first digest tomorrow");
  assert.equal(isDue({ ...j, created: at(11) }, at(7, 5, 20)), true);
  assert.equal(isDue({ ...j, enabled: false }, at(8)), false);
});
test("every-N-hours schedule", () => {
  const j = { enabled: true, schedule: { type: "every", hours: 6 }, created: at(1), lastRun: at(2) };
  assert.equal(isDue(j, at(7)), false);
  assert.equal(isDue(j, at(8)), true);
  assert.equal(scheduleText({ type: "every", hours: 24 }), "Once a day");
  assert.equal(scheduleText({ type: "every", hours: 168 }), "Every 7 days");
});
test("memory commands", () => {
  assert.equal(rememberRequest("Remember that I prefer short answers."), "I prefer short answers");
  assert.equal(rememberRequest("Jarvis, remember: my clinic is 25x40 ft"), "my clinic is 25x40 ft");
  assert.equal(rememberRequest("Do you remember appendicitis signs?"), "");
  assert.equal(forgetRequest("forget that I prefer short answers"), "I prefer short answers");
});
test("monitor reply parsing", () => {
  assert.deepEqual(parseMonitor("STATUS: SAME\nSUMMARY:\n- nothing new"), { changed: false, summary: "- nothing new" });
  assert.equal(parseMonitor("**STATUS: NEW**\nSUMMARY: - date out").changed, true);
  assert.equal(parseMonitor("just text").summary, "just text");
});
test("research plan parsing (JSON, fenced JSON, plain list)", () => {
  assert.deepEqual(planFromText('{"questions":["a long question one","a long question two"]}', 5), ["a long question one", "a long question two"]);
  assert.deepEqual(planFromText('```json\n["first sub question", "second sub question"]\n```', 1), ["first sub question"]);
  assert.deepEqual(planFromText("1. What is the evidence?\n2. What are the risks?", 5), ["What is the evidence?", "What are the risks?"]);
});
test("deep research runs plan → steps → report with merged sources", async () => {
  const calls = [];
  const llm = async (o) => {
    calls.push(o);
    if (o.json) return { text: '{"questions":["Sub one about X","Sub two about X"]}' };
    if (/lead writer/.test(o.system)) { o.onToken && o.onToken("# R", "# Report"); return { text: "# Report" }; }
    return { text: "finding", sources: [{ title: "S", url: "https://a" }] };
  };
  const steps = [];
  const r = await runResearch({ llm, question: "X?", depth: "quick", onStep: (s) => steps.push(s.type + (s.status ? ":" + s.status : "")) });
  assert.equal(r.findings.length, 2);
  assert.equal(r.sources.length, 1, "duplicate sources merged");
  assert.match(r.report, /## Sources\n\n1\. \[S\]\(https:\/\/a\)/);
  assert.deepEqual(calls[1].tools, ["google_search"]);
  assert.ok(steps.includes("report:done"));
});
test("digest prompt has the chosen sections", () => {
  const p = digestPrompt({ city: "Ramanathapuram", topics: ["AI news"], notes: "OPD 9-1", extras: { weather: true, quote: false, tip: false } }, new Date(2026, 11, 19));
  assert.match(p.user, /Ramanathapuram/); assert.match(p.user, /AI news/); assert.match(p.user, /OPD 9-1/); assert.doesNotMatch(p.user, /quote/);
  assert.match(p.system, /19 December 2026/);
});
test("job specs for background schedulers fill date and last summary", async () => {
  const mon = { id: "m1", kind: "monitor", watch: "NEET PG date", enabled: true, schedule: { type: "every", hours: 6 }, lastSummary: "- old news" };
  const spec = jobSpec(mon);
  assert.match(spec.user, /\{\{LAST\}\}/);
  assert.match(fillSpec(spec.user, spec), /- old news/);
  let seen;
  const r = await runSpec(spec, async (o) => { seen = o; return { text: "STATUS: SAME\nSUMMARY: - still old" }; }, new Date(2026, 11, 19));
  assert.match(seen.system, /19 December 2026/); assert.deepEqual(seen.tools, ["google_search"]);
  assert.equal(r.changed, false); assert.equal(r.jobId, "m1");
  const first = await runJob({ ...mon, lastSummary: "" }, async () => ({ text: "STATUS: SAME\nSUMMARY: - x" }));
  assert.equal(first.changed, true, "first check is always shown");
});
test("auto brain: web tasks go to Gemini, others to Ollama only if reachable", async () => {
  const real = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error("offline"); };
  try {
    assert.equal((await pickBrain({ brain: "auto", apiKey: "k", ollamaModel: "llama3.2", ollamaUrl: "http://x:1" }, { needsWeb: true })).kind, "gemini");
    const b = await pickBrain({ brain: "auto", apiKey: "k", ollamaModel: "llama3.2", ollamaUrl: "http://x:1" });
    assert.equal(b.kind, "gemini"); assert.match(b.note, /not reachable/);
    globalThis.fetch = async () => new Response(JSON.stringify({ models: [{ name: "llama3.2" }] }));
    assert.equal((await pickBrain({ brain: "auto", apiKey: "k", ollamaModel: "llama3.2", ollamaUrl: "http://y:2" })).kind, "ollama");
    await assert.rejects(pickBrain({ brain: "auto" }), /No AI brain/);
  } finally { globalThis.fetch = real; }
});
