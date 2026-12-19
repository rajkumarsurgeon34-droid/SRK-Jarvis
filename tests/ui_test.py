# UI smoke test: python3 tests/ui_test.py  (needs playwright; fakes Gemini + Ollama)
import json, threading, http.server, functools, os, sys, re
from playwright.sync_api import sync_playwright

ROOT = os.path.join(os.path.dirname(__file__), "..", "www")
srv = http.server.ThreadingHTTPServer(("127.0.0.1", 8765), functools.partial(http.server.SimpleHTTPRequestHandler, directory=ROOT))
threading.Thread(target=srv.serve_forever, daemon=True).start()
SHOTS = os.path.join(os.path.dirname(__file__), "shots"); os.makedirs(SHOTS, exist_ok=True)

def sse(text, sources=False):
    c = {"content": {"parts": [{"text": text}]}}
    if sources: c["groundingMetadata"] = {"groundingChunks": [{"web": {"uri": "https://www.thehindu.com/x", "title": "The Hindu"}}, {"web": {"uri": "https://pib.gov.in/y", "title": "PIB"}}]}
    return "data: " + json.dumps({"candidates": [c]}) + "\n\n"

def gemini(route):
    req = route.request
    if req.method == "GET":
        return route.fulfill(json={"models": [{"name": "models/gemini-2.5-flash", "displayName": "Gemini 2.5 Flash", "supportedGenerationMethods": ["generateContent"]}]})
    b = json.loads(req.post_data); u = b["contents"][-1]["parts"][0]["text"]; sysi = b.get("systemInstruction", {}).get("parts", [{}])[0].get("text", "")
    if b.get("generationConfig", {}).get("responseMimeType") == "application/json":
        t = json.dumps({"questions": ["What does ICG cholangiography show during lap chole?", "How does it compare with intraoperative cholangiogram?", "What are the costs and limitations in India?"]})
    elif "morning briefing" in sysi:
        t = "Good morning, Dr. Rajkumar! ☀️\n\n## 🌤 Weather\nChennai: 29°C, light rain after 4 pm — carry an umbrella.\n\n## 📰 Tamil Nadu news\n- State announces new PHC posts.\n- Northeast monsoon eases.\n\n## ✅ My day\n1. OPD 9–1\n2. Thesis chapter review\n\n## ✨ Thought for the day\n> “Wherever the art of medicine is loved, there is also a love of humanity.” — Hippocrates"
    elif "monitoring agent" in sysi:
        t = "STATUS: NEW\nSUMMARY:\n- 18 Dec 2026: NBE notice — NEET PG 2027 likely in June.\n- Official date not yet fixed."
    elif "lead writer" in sysi:
        t = "# ICG cholangiography in laparoscopic cholecystectomy\n\n## Summary\n- Shows biliary anatomy in real time without radiation.\n- Higher CVS achievement.\n\n| Feature | ICG | IOC |\n|---|---|---|\n| Radiation | No | Yes |\n| Time | ~2 min | ~15 min |\n\n## Bottom line\nUseful adjunct; not a replacement for CVS."
    elif "research agent" in sysi:
        t = "- Finding about: " + u.split("\n")[-1][:60]
    else:
        t = "Here is a short answer for you:\n\n1. **Point one**\n2. Point two\n\n| A | B |\n|---|---|\n| 1 | 2 |"
    route.fulfill(status=200, headers={"Content-Type": "text/event-stream"}, body=sse(t[:20]) + sse(t[20:], sources=bool(b.get("tools"))))

def ollama(route):
    if route.request.url.endswith("/api/tags"):
        return route.fulfill(json={"models": [{"name": "llama3.2:latest", "details": {"parameter_size": "3.2B"}}]}, headers={"Access-Control-Allow-Origin": "*"})
    lines = [json.dumps({"message": {"content": p}}) for p in ["Local ", "answer ", "from **Llama**."]] + [json.dumps({"done": True})]
    route.fulfill(body="\n".join(lines) + "\n", headers={"Access-Control-Allow-Origin": "*", "Content-Type": "application/x-ndjson"})

errors = []
with sync_playwright() as p:
    br = p.chromium.launch()
    pg = br.new_page(viewport={"width": 412, "height": 900}, device_scale_factor=2)
    pg.on("pageerror", lambda e: errors.append(str(e)))
    pg.on("console", lambda m: m.type == "error" and errors.append(m.text))
    pg.route(re.compile(r"https://generativelanguage\.googleapis\.com/.*"), gemini)
    pg.route(re.compile(r"http://localhost:11434/.*"), ollama)
    pg.goto("http://127.0.0.1:8765/index.html")
    pg.wait_for_timeout(700)
    pg.screenshot(path=f"{SHOTS}/1-chat-empty.png")

    # settings: key + ollama
    pg.click("#tabs [data-tab=settings]")
    pg.fill("#key", "AIzaFAKE"); pg.click("#checkG"); pg.wait_for_selector("text=Key works")
    pg.click("#checkO"); pg.wait_for_selector("text=Found 1 models")
    pg.screenshot(path=f"{SHOTS}/6-settings.png", full_page=True)

    # chat, auto brain → local
    pg.click("#tabs [data-tab=chat]")
    pg.fill("#input", "Remember that I work at Ramanathapuram GH"); pg.click("#send"); pg.wait_for_selector("text=Saved to memory")
    pg.fill("#input", "Hi Jarvis, what can you do?"); pg.click("#send"); pg.wait_for_selector("text=from Llama")
    assert "⚡" in pg.inner_text("#brainChip"), pg.inner_text("#brainChip")
    pg.click("#web"); pg.fill("#input", "Latest TN health news?"); pg.click("#send"); pg.wait_for_selector("text=Point one")
    pg.wait_for_timeout(300)
    assert "☁" in pg.inner_text("#brainChip")
    pg.screenshot(path=f"{SHOTS}/2-chat.png")

    # digest
    pg.click("#tabs [data-tab=digest]"); pg.click("#run"); pg.wait_for_selector("text=Thought for the day", timeout=8000); pg.wait_for_timeout(300)
    pg.screenshot(path=f"{SHOTS}/3-digest.png", full_page=True)
    pg.click("text=Digest settings"); pg.check("#on"); pg.click("#saveD"); pg.wait_for_selector("text=Every day at")

    # research
    pg.click("#tabs [data-tab=research]"); pg.fill("#q", "ICG cholangiography in laparoscopic cholecystectomy"); pg.select_option("#depth", "quick"); pg.click("#go")
    pg.wait_for_selector("text=Bottom line", timeout=10000); pg.wait_for_timeout(400)
    pg.screenshot(path=f"{SHOTS}/4-research.png", full_page=True)
    pg.click("#backBtn"); pg.wait_for_selector("text=Saved reports")

    # monitor
    pg.click("#tabs [data-tab=monitor]"); pg.click("#add"); pg.fill("#w", "NEET PG 2027 exam date announcements"); pg.fill("#c", "a date is announced"); pg.click("#ok")
    pg.wait_for_selector(".mon .md >> text=NBE notice", timeout=8000); pg.wait_for_timeout(300)
    pg.screenshot(path=f"{SHOTS}/5-monitor.png", full_page=True)

    st = pg.evaluate("JSON.parse(localStorage['srkj.stats'])")
    print("stats", st)
    assert st["local"] == 1 and st["cloud"] >= 4, st
    pg.set_viewport_size({"width": 1280, "height": 820}); pg.click("#tabs [data-tab=chat]"); pg.wait_for_timeout(300)
    pg.screenshot(path=f"{SHOTS}/7-desktop.png")
    br.close()
srv.shutdown()
print("errors:", errors)
assert not [e for e in errors if "favicon" not in e], errors
print("UI OK")
