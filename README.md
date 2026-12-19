# SRK Jarvis

**Your personal AI agents on Android, Windows 11 and the web.**
By Dr. M. Rajkumar · ShazVerse Technologies. Based on [OpenJarvis](https://github.com/open-jarvis/openjarvis) (Apache-2.0, Stanford Hazy Research).

OpenJarvis idea: *personal AI on personal devices*. Run locally when possible and use the cloud only when needed. SRK Jarvis does the same with an **Auto brain**:

- **⚡ Ollama (local)**: private, free and on your own laptop. Used for chat when it's running.
- **☁ Google Gemini**: used when a task needs live web search, or when Ollama isn't reachable. Uses your own free key ([get one](https://aistudio.google.com/apikey)).

You can also lock it to *Gemini only* or *Ollama only* in Settings.

## Agents

| SRK Jarvis | OpenJarvis preset |
|---|---|
| 💬 **Chat** with memory. Say “remember that …” / “forget …”, and saved chats are kept. Web search toggle. | `chat-simple` |
| ☀️ **Morning digest**: weather, news for your topics, a plan from your notes, a tip and a quote, every day at your time | `morning-digest` |
| 🔎 **Deep research**: plans sub-questions, researches each on the web, then writes a report with sources (Quick 3 / Standard 5 / Deep 8 steps) | `deep-research` |
| 📡 **Monitors**: watch anything on a schedule (1 h to weekly) with an optional alert rule. Notifies you only when something is new. | `scheduled-monitor` |
| 📊 **Efficiency**: counts local vs cloud answers and average time | energy/latency tracking |

Export digests, reports and answers to **Word**, **PDF** (large, black, printable text), Markdown, or copy/share them. Backup and restore are in Settings.

### Background jobs
- **Android**: a background worker checks about every 15 minutes, runs due jobs with Gemini and sends a notification, even when the app is closed.
- **Windows**: SRK Jarvis keeps running in the system tray (and can start with Windows), checks every 5 minutes and shows Windows notifications.
- **Web**: jobs run only while the page is open.

## Install

Every push to `main` builds everything in **Actions** and publishes it in **Releases**:
- `SRK-Jarvis.apk` for Android. New builds install over the old one.
- `SRK-Jarvis-Setup.exe` is the Windows 11 installer.
- Web app: `https://<owner>.github.io/SRK-Jarvis/`. Turn it on once in **Settings → Pages → Source: GitHub Actions**.

First launch: **Settings → paste Gemini key → Save & check key**. For local AI, install [Ollama](https://ollama.com/download), run `ollama pull llama3.2`, then tap **Find my models**.

**Phone + laptop Ollama:** on the laptop set `OLLAMA_HOST=0.0.0.0` and `OLLAMA_ORIGINS=*`, restart Ollama, and in the phone app use `http://<laptop-IP>:11434` (same Wi-Fi).

## Develop

```
www/                 the whole app (HTML/CSS/JS, no build step)
  js/llm.js          Gemini + Ollama streaming clients, Auto brain
  js/agents.js       chat memory, digest, research, monitors, schedules
  js/app.js          screens
android/             WebView shell + JobWorker (background jobs, notifications)
electron/            Windows 11 shell: tray, background scheduler, notifications
tests/               node --test tests/agents.test.mjs
```
