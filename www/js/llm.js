// SRK Jarvis — AI brains: Google Gemini (cloud) and Ollama (local), with an "Auto" switch
// that prefers the local model like OpenJarvis ("local first, cloud only when needed").
// Works in the browser, the Android WebView and Node/Electron (uses fetch + streams only).
const BASE = "https://generativelanguage.googleapis.com/v1beta";

export const DEFAULT_MODEL = "gemini-2.5-flash";

function toolList(tools = []) {
  const out = [];
  if (tools.includes("google_search")) out.push({ google_search: {} });
  if (tools.includes("code_execution")) out.push({ code_execution: {} });
  if (tools.includes("url_context")) out.push({ url_context: {} });
  return out;
}

function partsText(parts = []) {
  let t = "";
  for (const p of parts) {
    if (p.text && !p.thought) t += p.text;
    else if (p.executableCode) t += "\n```" + (p.executableCode.language || "python").toLowerCase() + "\n" + p.executableCode.code + "\n```\n";
    else if (p.codeExecutionResult) t += "\n```output\n" + (p.codeExecutionResult.output || "") + "\n```\n";
  }
  return t;
}

function sourcesOf(cand) {
  const g = cand && cand.groundingMetadata;
  if (!g || !g.groundingChunks) return [];
  return g.groundingChunks.filter((c) => c.web).map((c) => ({ title: c.web.title || c.web.uri, url: c.web.uri }));
}

/** List the models this key can use for text generation. */
export async function listModels(apiKey) {
  const r = await fetch(`${BASE}/models?pageSize=200&key=${encodeURIComponent(apiKey)}`);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((j.error && j.error.message) || "HTTP " + r.status);
  return (j.models || [])
    .filter((m) => (m.supportedGenerationMethods || []).includes("generateContent") && /gemini/i.test(m.name))
    .map((m) => ({ id: m.name.replace(/^models\//, ""), label: m.displayName || m.name }));
}

/**
 * Make an LLM function for the engine.
 * llm({system, messages:[{role:'user'|'model', text}], tools, json, onToken, signal}) -> {text, sources}
 */
export function makeGemini({ apiKey, model = DEFAULT_MODEL, temperature = 0.7 }) {
  return async function llm({ system, messages, tools = [], json = false, onToken, signal }) {
    if (!apiKey) throw new Error("Add your Gemini API key in Settings first.");
    const body = {
      contents: messages.map((m) => ({ role: m.role === "model" ? "model" : "user", parts: [{ text: m.text }] })),
      generationConfig: { temperature },
    };
    if (system) body.systemInstruction = { parts: [{ text: system }] };
    let t = json ? [] : toolList(tools);
    if (t.length) body.tools = t;
    if (json) body.generationConfig.responseMimeType = "application/json";

    const attempt = async (b) => {
      const url = `${BASE}/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse&key=${encodeURIComponent(apiKey)}`;
      const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b), signal });
      if (!r.ok) {
        const j = await r.json().catch(() => ({}));
        const msg = (j.error && j.error.message) || "HTTP " + r.status;
        const e = new Error(msg); e.status = r.status; throw e;
      }
      let text = "", sources = [], buf = "";
      const reader = r.body.getReader(), dec = new TextDecoder();
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
          if (!line.startsWith("data:")) continue;
          let ev; try { ev = JSON.parse(line.slice(5)); } catch (e) { continue; }
          if (ev.error) throw new Error(ev.error.message || "Gemini error");
          const c = ev.candidates && ev.candidates[0];
          if (!c) continue;
          const piece = partsText(c.content && c.content.parts);
          if (piece) { text += piece; if (onToken) onToken(piece, text); }
          const s = sourcesOf(c); if (s.length) sources = s;
          if (c.finishReason === "SAFETY") text += "\n\n_(Gemini stopped this answer for safety reasons.)_";
        }
      }
      return { text: text.trim(), sources };
    };

    try {
      return await attempt(body);
    } catch (e) {
      // Some models refuse certain tool combinations — retry once without tools.
      if (e.status === 400 && body.tools) { delete body.tools; return await attempt(body); }
      if (e.status === 429) throw new Error("Gemini rate limit reached (free key). Wait a minute and try again, or pick a lighter model in Settings.");
      throw e;
    }
  };
}

// ------------------------------------------------------------------ Ollama (local)
export const DEFAULT_OLLAMA = "http://localhost:11434";
const trimUrl = (u) => String(u || DEFAULT_OLLAMA).trim().replace(/\/+$/, "");

function withTimeout(ms, outer) {
  const c = new AbortController();
  const t = setTimeout(() => c.abort(), ms);
  if (outer) outer.addEventListener("abort", () => c.abort(), { once: true });
  return { signal: c.signal, done: () => clearTimeout(t) };
}

/** List models installed in Ollama. Throws if Ollama can't be reached. */
export async function listOllamaModels(baseUrl, timeoutMs = 4000) {
  const w = withTimeout(timeoutMs);
  try {
    const r = await fetch(trimUrl(baseUrl) + "/api/tags", { signal: w.signal });
    if (!r.ok) throw new Error("HTTP " + r.status);
    const j = await r.json();
    return (j.models || []).map((m) => ({ id: m.name, label: m.name + (m.details && m.details.parameter_size ? " · " + m.details.parameter_size : "") }));
  } catch (e) {
    throw new Error(e.name === "AbortError" ? "Ollama did not answer at " + trimUrl(baseUrl) : "Can't reach Ollama at " + trimUrl(baseUrl) + " (" + e.message + ")");
  } finally { w.done(); }
}

export function makeOllama({ baseUrl, model, temperature = 0.7 }) {
  return async function llm({ system, messages, json = false, onToken, signal }) {
    if (!model) throw new Error("Pick an Ollama model in Settings first.");
    const body = {
      model, stream: true, options: { temperature },
      messages: [...(system ? [{ role: "system", content: system }] : []),
        ...messages.map((m) => ({ role: m.role === "model" ? "assistant" : "user", content: m.text }))],
    };
    if (json) body.format = "json";
    let r;
    try {
      r = await fetch(trimUrl(baseUrl) + "/api/chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal });
    } catch (e) {
      if (e.name === "AbortError") throw e;
      throw new Error("Can't reach Ollama at " + trimUrl(baseUrl) + ". Is it running?");
    }
    if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error("Ollama: " + (j.error || "HTTP " + r.status)); }
    let text = "", buf = "";
    const reader = r.body.getReader(), dec = new TextDecoder();
    const eat = (line) => {
      line = line.trim(); if (!line) return;
      let ev; try { ev = JSON.parse(line); } catch (e) { return; }
      if (ev.error) throw new Error("Ollama: " + ev.error);
      const piece = ev.message && ev.message.content;
      if (piece) { text += piece; if (onToken) onToken(piece, text); }
    };
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i; while ((i = buf.indexOf("\n")) >= 0) { eat(buf.slice(0, i)); buf = buf.slice(i + 1); }
    }
    eat(buf);
    // strip <think> blocks some local reasoning models print
    return { text: text.replace(/<think>[\s\S]*?<\/think>/g, "").trim(), sources: [] };
  };
}

// ------------------------------------------------------------------ Auto brain
let upCache = { url: "", ok: false, at: 0 };
export async function ollamaUp(baseUrl, maxAgeMs = 60000) {
  const url = trimUrl(baseUrl);
  if (upCache.url === url && Date.now() - upCache.at < maxAgeMs) return upCache.ok;
  let ok = false;
  try { ok = (await listOllamaModels(url, 1500)).length > 0; } catch (e) { ok = false; }
  upCache = { url, ok, at: Date.now() };
  return ok;
}
export function forgetOllamaStatus() { upCache.at = 0; }

/**
 * Decide which brain answers.
 * settings.brain: "auto" | "gemini" | "ollama".  needsWeb: the task needs live internet facts.
 * Returns {kind:"gemini"|"ollama", model, llm, note}. note explains a fallback, if any.
 */
export async function pickBrain(settings, { needsWeb = false } = {}) {
  const s = settings || {};
  const gem = () => ({ kind: "gemini", model: s.model || DEFAULT_MODEL, llm: makeGemini({ apiKey: s.apiKey, model: s.model || DEFAULT_MODEL, temperature: Number(s.temperature) || 0.7 }) });
  const oll = () => ({ kind: "ollama", model: s.ollamaModel, llm: makeOllama({ baseUrl: s.ollamaUrl, model: s.ollamaModel, temperature: Number(s.temperature) || 0.7 }) });
  const brain = s.brain || "auto";
  if (brain === "gemini") return Object.assign(gem(), { note: "" });
  if (brain === "ollama") return Object.assign(oll(), { note: needsWeb ? "Local model has no live internet — answer is from its own knowledge." : "" });
  // auto: local first, cloud when needed
  if (needsWeb && s.apiKey) return Object.assign(gem(), { note: "" });
  if (s.ollamaModel && (await ollamaUp(s.ollamaUrl))) return Object.assign(oll(), { note: needsWeb ? "No Gemini key, so the local model answered without live internet." : "" });
  if (s.apiKey) return Object.assign(gem(), { note: s.ollamaModel ? "Ollama is not reachable — using Gemini." : "" });
  throw new Error("No AI brain ready. Add a Gemini API key or connect Ollama in Settings.");
}
