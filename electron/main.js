// SRK Jarvis — Windows 11 desktop app (Electron). The app itself lives in ../www.
// Extra on Windows: lives in the system tray and runs the morning digest + monitors in the background.
const { app, BrowserWindow, ipcMain, shell, Menu, Tray, Notification, dialog, protocol, nativeImage } = require("electron");
const path = require("path");
const fs = require("fs");
const { pathToFileURL } = require("url");

protocol.registerSchemesAsPrivileged([{ scheme: "app", privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } }]);
app.setAppUserModelId("com.shazverse.srkjarvis");
if (!app.requestSingleInstanceLock()) { app.quit(); }

const ROOT = path.join(__dirname, "..", "www");
const ICON = path.join(__dirname, "..", "build", "icon.png");
const MIME = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".png": "image/png", ".json": "application/json", ".svg": "image/svg+xml", ".webmanifest": "application/manifest+json" };
let win, tray, quitting = false;

// ---------------------------------------------------------------- small JSON files in the user folder
const file = (n) => path.join(app.getPath("userData"), n);
const readJson = (n, d) => { try { return JSON.parse(fs.readFileSync(file(n), "utf8")); } catch (e) { return d; } };
const writeJson = (n, v) => { try { fs.writeFileSync(file(n), JSON.stringify(v)); } catch (e) { /* disk full */ } };
const prefs = () => Object.assign({ tray: true, login: false }, readJson("prefs.json", {}));

// ---------------------------------------------------------------- window + tray
function showWindow(tab) {
  if (!win || win.isDestroyed()) createWindow();
  win.show(); win.focus();
  if (tab) win.webContents.executeJavaScript(`window.srkOpen && window.srkOpen(${JSON.stringify(tab)})`).catch(() => {});
}
function createWindow(hidden) {
  win = new BrowserWindow({
    width: 1200, height: 860, minWidth: 380, minHeight: 560, show: !hidden,
    backgroundColor: "#070b14", title: "SRK Jarvis", icon: ICON,
    webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, nodeIntegration: false },
  });
  Menu.setApplicationMenu(null);
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: "deny" }; });
  win.webContents.on("will-navigate", (e, url) => { if (!url.startsWith("app://")) { e.preventDefault(); if (/^https?:/.test(url)) shell.openExternal(url); } });
  win.on("close", (e) => { if (!quitting && prefs().tray) { e.preventDefault(); win.hide(); } });
  win.loadURL("app://srk/index.html");
}
function createTray() {
  tray = new Tray(nativeImage.createFromPath(ICON).resize({ width: 16, height: 16 }));
  tray.setToolTip("SRK Jarvis");
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: "Open SRK Jarvis", click: () => showWindow() },
    { label: "Morning digest", click: () => showWindow("digest") },
    { label: "Monitors", click: () => showWindow("monitor") },
    { label: "Check jobs now", click: () => runDue(true) },
    { type: "separator" },
    { label: "Quit", click: () => { quitting = true; app.quit(); } },
  ]));
  tray.on("click", () => showWindow());
}

// ---------------------------------------------------------------- background scheduler
let busy = false, mods = null;
async function loadMods() {
  if (!mods) mods = { agents: await import(pathToFileURL(path.join(ROOT, "js", "agents.js")).href), llm: await import(pathToFileURL(path.join(ROOT, "js", "llm.js")).href) };
  return mods;
}
function toast(title, body, tab) {
  if (!Notification.isSupported()) return;
  const n = new Notification({ title, body: String(body || "").replace(/[#*_>`]/g, "").replace(/\s+/g, " ").slice(0, 180), icon: ICON });
  n.on("click", () => showWindow(tab));
  n.show();
}
async function runDue(force) {
  if (busy) return; busy = true;
  try {
    const p = readJson("jobs.json", null);
    if (!p || !p.apiKey || !Array.isArray(p.jobs)) return;
    const { agents, llm } = await loadMods();
    const gem = llm.makeGemini({ apiKey: p.apiKey, model: p.model });
    let changed = false;
    for (const spec of p.jobs) {
      if (!agents.isDue(spec)) continue;
      if (!force && spec.lastTry && Date.now() - spec.lastTry < 30 * 60e3) continue; // failed recently, wait a bit
      spec.lastTry = Date.now(); changed = true;
      try {
        const r = await agents.runSpec(spec, gem);
        spec.lastRun = r.at; if (spec.kind === "monitor") spec.lastSummary = r.text;
        const results = readJson("results.json", []); results.push(r); writeJson("results.json", results.slice(-60));
        if (r.kind === "digest") toast("☀️ Your morning digest is ready", r.text, "digest");
        else if (r.changed) toast("📡 " + r.title, r.text, "monitor");
      } catch (e) { spec.lastError = String(e.message || e); }
    }
    if (changed) writeJson("jobs.json", p);
    if (win && !win.isDestroyed()) win.webContents.executeJavaScript("window.srkResume && window.srkResume()").catch(() => {});
  } finally { busy = false; }
}

// ---------------------------------------------------------------- calls from the page
async function saveFile({ name, base64 }) {
  const r = await dialog.showSaveDialog(win, { defaultPath: path.join(app.getPath("documents"), name) });
  if (r.canceled || !r.filePath) return {};
  fs.writeFileSync(r.filePath, Buffer.from(base64, "base64"));
  return { path: r.filePath };
}
async function pdf({ name, html }) {
  const r = await dialog.showSaveDialog(win, { defaultPath: path.join(app.getPath("documents"), name), filters: [{ name: "PDF", extensions: ["pdf"] }] });
  if (r.canceled || !r.filePath) return {};
  const tmp = path.join(app.getPath("temp"), "srk-jarvis-print.html");
  fs.writeFileSync(tmp, html, "utf8");
  const w = new BrowserWindow({ show: false, webPreferences: { javascript: false } });
  try {
    await w.loadFile(tmp);
    fs.writeFileSync(r.filePath, await w.webContents.printToPDF({ pageSize: "A4", printBackground: true }));
    shell.openPath(r.filePath);
    return { path: r.filePath };
  } finally { w.destroy(); try { fs.unlinkSync(tmp); } catch (e) { /* gone */ } }
}
function setJobs({ json }) {
  const next = JSON.parse(json), old = readJson("jobs.json", { jobs: [] });
  for (const j of next.jobs || []) { // keep the newest run info from either side
    const o = (old.jobs || []).find((x) => x.id === j.id);
    if (o && (o.lastRun || 0) > (j.lastRun || 0)) { j.lastRun = o.lastRun; if (o.lastSummary) j.lastSummary = o.lastSummary; }
  }
  writeJson("jobs.json", next);
  return {};
}
ipcMain.handle("srk-native", async (_e, fn, args) => {
  try {
    if (fn === "saveFile") return await saveFile(args);
    if (fn === "pdf") return await pdf(args);
    if (fn === "openUrl") { if (/^https?:/.test(args.url)) shell.openExternal(args.url); return {}; }
    if (fn === "setJobs") return setJobs(args);
    if (fn === "takeResults") { const results = readJson("results.json", []); writeJson("results.json", []); return { results }; }
    if (fn === "notify") { toast(args.title, args.body); return {}; }
    if (fn === "prefs") {
      const p = Object.assign(prefs(), args || {});
      writeJson("prefs.json", p);
      app.setLoginItemSettings({ openAtLogin: !!p.login, args: ["--hidden"] });
      return p;
    }
    return { error: "Unknown call " + fn };
  } catch (e) { return { error: String(e.message || e) }; }
});

app.on("second-instance", () => showWindow());
app.whenReady().then(() => {
  protocol.handle("app", async (req) => {
    const rel = decodeURIComponent(new URL(req.url).pathname).replace(/^\/+/, "") || "index.html";
    const f = path.normalize(path.join(ROOT, rel));
    if (!f.startsWith(ROOT) || !fs.existsSync(f)) return new Response("Not found", { status: 404 });
    return new Response(fs.readFileSync(f), { headers: { "Content-Type": MIME[path.extname(f).toLowerCase()] || "application/octet-stream" } });
  });
  createTray();
  createWindow(process.argv.includes("--hidden"));
  setTimeout(() => runDue(), 20000);
  setInterval(() => runDue(), 5 * 60e3);
});
app.on("before-quit", () => { quitting = true; });
app.on("window-all-closed", () => { if (!prefs().tray) app.quit(); });
