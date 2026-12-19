// Bridges to the phone (Android WebView: window.SRKNative) and Windows (Electron: window.srkDesktop).
const A = () => (typeof window !== "undefined" && window.SRKNative) || null;
const D = () => (typeof window !== "undefined" && window.srkDesktop) || null;

export const platform = () => (A() ? "android" : D() ? "windows" : "web");

function b64(bytes) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
export const textToB64 = (t) => b64(new TextEncoder().encode(t));
export async function blobToB64(blob) { return b64(new Uint8Array(await blob.arrayBuffer())); }

export async function saveFile(name, base64, mime) {
  if (A()) return A().saveFile(name, base64, mime);
  if (D()) { const r = await D().call("saveFile", { name, base64 }); return r.error ? "Not saved: " + r.error : r.path ? "Saved: " + r.path : "Cancelled"; }
  const bin = atob(base64), u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([u], { type: mime }));
  a.download = name; document.body.appendChild(a); a.click(); a.remove();
  return "Downloaded " + name;
}

export async function savePdf(name, html) {
  if (A()) { A().printHtml(name, html); return "Choose “Save as PDF” in the print screen"; }
  if (D()) { const r = await D().call("pdf", { name, html }); return r.error ? "Not saved: " + r.error : r.path ? "Saved: " + r.path : "Cancelled"; }
  const w = window.open("", "_blank");
  if (!w) return "Allow pop-ups to print";
  w.document.write(html); w.document.close(); w.focus(); setTimeout(() => w.print(), 300);
  return "Use “Save as PDF” in the print window";
}

export async function share(title, text) {
  if (A()) { A().share(title, text); return ""; }
  if (navigator.share) { try { await navigator.share({ title, text }); return ""; } catch (e) { /* cancelled */ } }
  await copy(text); return "Copied";
}

export async function copy(text) {
  if (A()) { A().copy(text); return "Copied"; }
  try { await navigator.clipboard.writeText(text); } catch (e) {
    const t = document.createElement("textarea"); t.value = text; document.body.appendChild(t); t.select(); document.execCommand("copy"); t.remove();
  }
  return "Copied";
}

export function pickTextFile(accept = ".json,.txt") {
  return new Promise((resolve) => {
    const i = document.createElement("input");
    i.type = "file"; i.accept = accept;
    i.onchange = async () => { const f = i.files && i.files[0]; resolve(f ? { name: f.name, text: await f.text() } : null); };
    i.click();
  });
}

export function openUrl(url) {
  if (A()) return A().openUrl(url);
  if (D()) return D().call("openUrl", { url });
  window.open(url, "_blank", "noopener");
}

// ------------------------------------------------------------ background jobs (digest + monitors)
/** True when the phone or PC keeps running jobs while the app is closed. */
export const hasBackground = () => !!(A() || D());

/** Give the background scheduler the latest jobs and Gemini key. */
export async function syncJobs(payload) {
  const json = JSON.stringify(payload);
  if (A()) return A().setJobs(json);
  if (D()) return D().call("setJobs", { json });
}

/** Results finished in the background since last time (removed from the native side). */
export async function pullResults() {
  try {
    if (A()) return JSON.parse(A().takeResults() || "[]");
    if (D()) { const r = await D().call("takeResults", {}); return r.results || []; }
  } catch (e) { /* none */ }
  return [];
}

/** Ask to show notifications. Returns "granted" | "denied" | "default". */
export async function askNotifications() {
  if (A()) return A().askNotifications();
  if (D()) return "granted";
  if (typeof Notification === "undefined") return "denied";
  if (Notification.permission !== "default") return Notification.permission;
  return Notification.requestPermission();
}

export function notify(title, body) {
  if (A()) return A().showNotice(title, body);
  if (D()) return D().call("notify", { title, body });
  try { if (typeof Notification !== "undefined" && Notification.permission === "granted") new Notification(title, { body, icon: "icon.png" }); } catch (e) { /* ignore */ }
}

/** Windows: keep running in the tray and start with Windows. */
export async function desktopPrefs(p) { if (D()) return D().call("prefs", p || {}); return {}; }
