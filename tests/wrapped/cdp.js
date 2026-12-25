// Check a /wrapped story page in headless Chrome with real mobile emulation
// (exact viewport, pixel density, touch) over the DevTools Protocol.
// Headless Chrome's plain --window-size never goes below 500px wide, so this is
// the only honest phone test. Needs Node 22+ (built-in WebSocket) and Chrome.
//
//   node tests/wrapped/cdp.js <url> <mode> <width> <height> <dpr> [shot-prefix]
//   mode: audit-page | audit-story | gestures | shots
//
// Prints one JSON line. Run tests/wrapped/check.sh for the full device matrix.
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const [url, mode, W, H, DPR, out = path.join(os.tmpdir(), "wrapped")] = process.argv.slice(2);
const AUDIT = fs.readFileSync(path.join(__dirname, "audit.js"), "utf8");
const port = 9300 + Math.floor(Math.random() * 600);
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "wrapped-chrome-"));
const chrome = spawn("google-chrome", ["--headless=new", "--disable-gpu", "--no-sandbox", "--hide-scrollbars",
  "--autoplay-policy=no-user-gesture-required", `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, "about:blank"], { stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ALL = [];

(async () => {
  let ws;
  for (let i = 0; i < 50 && !ws; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      const pg = list.find((t) => t.type === "page");
      if (pg) ws = new WebSocket(pg.webSocketDebuggerUrl);
    } catch (e) { await sleep(200); }
  }
  await new Promise((r) => ws.addEventListener("open", r, { once: true }));
  let id = 0; const pending = new Map();
  ws.addEventListener("message", (m) => {
    const d = JSON.parse(m.data);
    if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); } else if (d.method) ALL.push(d);
  });
  const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  const evaluate = async (expr) => {
    const r = await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.result && r.result.exceptionDetails) throw new Error("[" + expr.slice(0, 80) + "] " + ((r.result.exceptionDetails.exception || {}).description || "").slice(0, 160));
    return r.result && r.result.result ? r.result.result.value : undefined;
  };
  const w = +W, h = +H;
  await send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: +DPR, mobile: w < h, screenWidth: w, screenHeight: h });
  if (w < h) await send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  await send("Page.enable"); await send("Runtime.enable");
  await send("Page.navigate", { url });
  // wait for this page (not about:blank) to be ready
  for (let i = 0; i < 150; i++) { if (await evaluate("!!(window.__story && document.readyState === 'complete')").catch(() => false)) break; await sleep(100); }
  await evaluate("document.fonts.ready.then(() => new Promise(r => setTimeout(r, 400)))");
  const result = { viewport: await evaluate("innerWidth + 'x' + innerHeight") };
  const shot = async (name) => { await sleep(300); const r = await send("Page.captureScreenshot", { format: "png" }); fs.writeFileSync(`${out}-${name}.png`, Buffer.from(r.result.data, "base64")); };
  const touch = async (type, x, y) => send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });
  const tap = async (x, y, holdMs = 60) => { await touch("touchStart", x, y); await sleep(holdMs); await touch("touchEnd", x, y); await sleep(250); };
  const swipe = async (x1, y1, x2, y2) => {
    await touch("touchStart", x1, y1);
    for (let k = 1; k <= 6; k++) { await touch("touchMove", x1 + (x2 - x1) * k / 6, y1 + (y2 - y1) * k / 6); await sleep(16); }
    await touch("touchEnd", x2, y2); await sleep(300);
  };
  const st = () => evaluate("JSON.stringify(window.__story ? window.__story.state() : { gone: true, href: location.href })").then(JSON.parse);
  const centre = (sel) => evaluate(`(() => { const r = document.querySelector('${sel}').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2, r.width, r.height]; })()`);

  if (mode === "audit-page" || mode === "audit-story") {
    if (mode === "audit-story") await evaluate("window.__AUDIT_IMM = true");
    await evaluate("(() => { const s = document.createElement('style'); s.textContent = '*{animation:none!important;transition:none!important}'; document.head.appendChild(s); })()");
    await evaluate(AUDIT);
    for (let i = 0; i < 60; i++) { const t = await evaluate("(document.getElementById('audit') || {}).textContent || ''"); if (t) { result.audit = JSON.parse(t); break; } await sleep(200); }
  } else if (mode === "shots") {
    // freeze entrance animations so screenshots show the finished layout
    await evaluate("(() => { const s = document.createElement('style'); s.textContent = '*{animation:none!important;transition:none!important}'; document.head.appendChild(s); })()");
    await shot("page");
    const fab = await centre("#fab");
    await tap(fab[0], fab[1]);
    const keys = await evaluate("window.__story.keys");
    for (let i = 0; i < keys.length; i++) { await evaluate(`window.__story.show(${i}, true)`); await shot(`story-${String(i + 1).padStart(2, "0")}-${keys[i]}`); }
    await evaluate("window.__story.reveal && window.__story.reveal()");
    for (const k of keys) if (await evaluate(`document.querySelector('#${k}').classList.contains('quiz')`)) { await evaluate(`window.__story.show(window.__story.keys.indexOf('${k}'), true)`); await shot(`story-${k}-revealed`); }
  } else if (mode === "gestures") {
    const log = []; const check = (name, ok, extra) => log.push({ name, ok: !!ok, extra });
    const fab = await centre("#fab");
    check("play button is at least 48px tall and on screen", fab[3] >= 48 && fab[1] + fab[3] / 2 <= h, fab);
    await tap(fab[0], fab[1]);
    let s = await st(); check("tapping Play opens the story", s.immersive && s.idx === 0 && s.playing, s);
    const fr = await centre("#frame"); check("story covers the whole viewport", Math.abs(fr[2] - w) < 2 && Math.abs(fr[3] - h) < 2, fr);
    if (await evaluate("!!document.getElementById('pauseBtn')")) {
      const pb = await centre("#pauseBtn");
      check("pause button is 48x48", pb[2] >= 48 && pb[3] >= 48, pb);
      await tap(pb[0], pb[1]); s = await st(); check("pause button pauses", !s.playing && s.idx === 0, s);
      await tap(pb[0], pb[1]); s = await st(); check("pause button plays again", s.playing && s.idx === 0, s);
    }
    await sleep(1500);
    // actually audible: a file player is playing, or the synth has scheduled notes
    const ms = await evaluate("JSON.stringify(window.__story.music.state())").then(JSON.parse);
    check("music is playing", (ms.playing === true && ms.t > 0) || ms.notes > 0, ms);
    await tap(w * 0.85, h * 0.45); s = await st(); check("tap right goes forward", s.idx === 1, s);
    await tap(w * 0.85, h * 0.45); s = await st(); check("tap right again", s.idx === 2, s);
    await tap(w * 0.12, h * 0.45); s = await st(); check("tap left goes back", s.idx === 1, s);
    await touch("touchStart", w * 0.6, h * 0.45); await sleep(700);
    s = await st(); check("holding pauses", s.held === true, s);
    await touch("touchEnd", w * 0.6, h * 0.45); await sleep(250);
    s = await st(); check("releasing a hold doesn't change card", s.idx === 1 && s.held === false, s);
    await swipe(w * 0.8, h * 0.45, w * 0.2, h * 0.47); s = await st(); check("swipe left goes forward", s.idx === 2, s);
    await swipe(w * 0.5, h * 0.3, w * 0.52, h * 0.75); s = await st(); check("swipe down closes", !s.immersive, s);
    check("page scrolls again after close", await evaluate("!document.body.classList.contains('story-open')"));
    await tap(fab[0], fab[1]); s = await st(); check("reopen right after closing", s.immersive, s);
    await evaluate("history.back()"); await sleep(600); s = await st(); check("back button closes", !s.immersive && !s.gone, s);
    await tap(fab[0], fab[1]);
    const cl = await centre("#close"); check("close button is 48x48", cl[2] >= 48 && cl[3] >= 48, cl);
    await tap(cl[0], cl[1]); s = await st(); check("close button closes", !s.immersive, s);
    await tap(fab[0], fab[1]); await evaluate("window.__story.fast()"); await sleep(3000);
    s = await st(); check("story closes itself after the last card", !s.immersive && s.ended, s);
    check("button then says Watch again", s.fab === "Watch again", s);
    result.gestures = log; result.passed = log.filter((x) => x.ok).length + "/" + log.length;
  }
  result.errors = ALL.filter((x) => x.method === "Runtime.exceptionThrown").map((x) => (x.params.exceptionDetails.exception || {}).description || x.params.exceptionDetails.text);
  console.log(JSON.stringify(result));
  ws.close(); chrome.kill();
  await sleep(500);
  try { fs.rmSync(profile, { recursive: true, force: true }); } catch (e) { /* Chrome may still be writing; tmp gets cleaned */ }
})().catch((e) => { console.log(JSON.stringify({ fatal: String(e).slice(0, 300) })); chrome.kill(); process.exit(1); });
