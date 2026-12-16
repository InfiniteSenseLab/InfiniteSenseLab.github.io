// tools/audit.mjs —— 站点体检（真实浏览器里跑，不是 DOM 静态扫描）。
//
// 覆盖：横向溢出（含 10 篇文档 × 390px）、断图、标题层级、重复 id、
// 中英文案是否成对、关键文字对比度（WCAG）、点击目标尺寸、页面体积/请求数。
//
// 用法：
//   python3 -m http.server 8231 &
//   node tools/audit.mjs [http://127.0.0.1:8231]
//
// 结果：控制台摘要 + .cache/audit.json 明细。

// 全站体检：布局溢出 / 断图 / 标题结构 / 重复 id / 中英对称 / 对比度 / 点击区尺寸 / 资源体积
import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";

const BASE = process.argv[2] || "http://127.0.0.1:8231";
const PORT = 9336;
const chrome = spawn("/usr/bin/google-chrome", [
  "--headless=new", "--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage",
  `--remote-debugging-port=${PORT}`, "--user-data-dir=.cache/chrome-audit", "about:blank",
], { stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let wsUrl;
for (let i = 0; i < 60; i++) {
  try { const j = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json(); if (j.webSocketDebuggerUrl) { wsUrl = j.webSocketDebuggerUrl; break; } } catch {}
  await sleep(250);
}
const ws = new WebSocket(wsUrl);
await new Promise((r) => ws.addEventListener("open", r, { once: true }));
let id = 0; const pending = new Map();
ws.addEventListener("message", (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) { const { resolve, reject } = pending.get(m.id); pending.delete(m.id); m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result); }
});
const send = (method, params = {}, sid) => { const i = ++id; const pl = { id: i, method, params }; if (sid) pl.sessionId = sid; ws.send(JSON.stringify(pl)); return new Promise((r, j) => pending.set(i, { resolve: r, reject: j })); };
const { targetId } = await send("Target.createTarget", { url: "about:blank" });
const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
await send("Page.enable", {}, sessionId); await send("Network.enable", {}, sessionId); await send("Runtime.enable", {}, sessionId);
const ev = async (expr) => { const { result } = await send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true }, sessionId); return result.value; };

let bytes = 0, reqs = 0;
ws.addEventListener("message", (e) => {
  const m = JSON.parse(e.data);
  if (m.method === "Network.loadingFinished") { bytes += m.params.encodedDataLength || 0; reqs++; }
});

const AUDIT = `(() => {
  const d = document.documentElement, b = document.body;
  function lum(rgb) {
    const [r, g, bl] = rgb.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  }
  function parse(c) { const m = c.match(/[\\d.]+/g); return m ? m.slice(0, 3).map(Number) : null; }
  function ratio(fg, bg) { const a = lum(fg), bb = lum(bg); const hi = Math.max(a, bb), lo = Math.min(a, bb); return +((hi + 0.05) / (lo + 0.05)).toFixed(2); }
  const bgC = parse(getComputedStyle(b).backgroundColor) || [7, 9, 13];
  function cs(sel, prop) { const el = document.querySelector(sel); return el ? getComputedStyle(el)[prop] : null; }
  const samples = {};
  [["body", b], ["h1", document.querySelector("h1")], ["h2", document.querySelector("main h2")], ["p", document.querySelector("main p")],
   ["muted", document.querySelector(".muted, .section-desc, .caption, .doc-body p")]].forEach(([k, el]) => {
    if (!el) return;
    const c = getComputedStyle(el).color;
    const fg = parse(c);
    if (fg) samples[k] = ratio(fg, bgC);
  });
  const ids = {}; let dupIds = 0;
  document.querySelectorAll("[id]").forEach((el) => { if (ids[el.id]) dupIds++; ids[el.id] = 1; });
  const taps = [...document.querySelectorAll("header a, header button, .product-nav a, .docs-sidebar a, button")].map((el) => el.getBoundingClientRect()).filter((r) => r.width > 0);
  const small = taps.filter((r) => r.height < 34 || r.width < 34).length;
  const zh = document.querySelectorAll(".i18n-zh").length, en = document.querySelectorAll(".i18n-en").length;
  const empties = [...document.querySelectorAll("a[href=''], a:not([href])")].length;
  return JSON.stringify({
    scrollW: d.scrollWidth, clientW: d.clientWidth, overflow: d.scrollWidth > d.clientWidth + 1,
    brokenImgs: [...document.images].filter((i) => i.complete && i.naturalWidth === 0 && i.getAttribute("src")).length,
    imgs: document.images.length,
    headings: { h1: document.querySelectorAll("h1").length, h2: document.querySelectorAll("main h2").length, h3: document.querySelectorAll("main h3").length },
    dupIds, contrast: samples, smallTaps: small, taps: taps.length,
    i18n: { zh, en, ok: zh === en }, emptyLinks: empties,
    domNodes: document.querySelectorAll("*").length,
    fonts: cs("body", "fontFamily"), theme: d.dataset.theme, lang: d.dataset.lang
  });
})()`;

const slugs = ["overview", "firmware", "wiring", "architecture", "mvs", "sdk-usage", "sdk-examples", "python-sdk", "logging", "internals"];
const pages = [
  { name: "home", url: "/index.html", w: 1440, h: 1000 },
  { name: "home-390", url: "/index.html", w: 390, h: 844 },
  { name: "home-light", url: "/index.html", w: 1440, h: 1000, theme: "light" },
  { name: "product", url: "/products/simplesensorsync/index.html", w: 1440, h: 1000 },
  { name: "product-390", url: "/products/simplesensorsync/index.html", w: 390, h: 844 },
  { name: "product-light", url: "/products/simplesensorsync/index.html", w: 1440, h: 1000, theme: "light" },
  { name: "product-en", url: "/products/simplesensorsync/index.html", w: 1440, h: 1000, lang: "en" },
  { name: "wiring", url: "/products/simplesensorsync/wiring.html", w: 1440, h: 1000 },
  { name: "wiring-390", url: "/products/simplesensorsync/wiring.html", w: 390, h: 844 },
  { name: "wiring-light", url: "/products/simplesensorsync/wiring.html", w: 1440, h: 1000, theme: "light" },
  { name: "wiring-en", url: "/products/simplesensorsync/wiring.html?p=lidar", w: 1440, h: 1000, lang: "en" },
  { name: "v5", url: "/products/simplesensorsync-v5/index.html", w: 1440, h: 1000 },
  { name: "v5-390", url: "/products/simplesensorsync-v5/index.html", w: 390, h: 844 },
  { name: "v5-docs", url: "/products/simplesensorsync-v5/docs.html", w: 1440, h: 1000 },
  { name: "v5-studio", url: "/products/simplesensorsync-v5/studio.html", w: 1440, h: 1000 },
  { name: "docs-1440", url: `/products/simplesensorsync/docs.html?doc=${slugs[0]}`, w: 1440, h: 1000 },
  { name: "docs-390", url: `/products/simplesensorsync/docs.html?doc=${slugs[0]}`, w: 390, h: 844 },
  { name: "docs-light", url: `/products/simplesensorsync/docs.html?doc=sdk-usage`, w: 1440, h: 1000, theme: "light" },
  { name: "docs-en", url: `/products/simplesensorsync/docs.html?doc=architecture`, w: 1440, h: 1000, lang: "en" },
  ...slugs.map((s) => ({ name: `doc-${s}-390`, url: `/products/simplesensorsync/docs.html?doc=${s}`, w: 390, h: 844, quiet: true })),
];

const rows = [];
for (const p of pages) {
  await send("Emulation.setDeviceMetricsOverride", { width: p.w, height: p.h, deviceScaleFactor: 1, mobile: p.w < 700 }, sessionId);
  bytes = 0; reqs = 0;
  if (p.theme || p.lang) {
    await send("Page.navigate", { url: BASE + "/index.html" }, sessionId);
    await sleep(500);
    await ev(`localStorage.setItem("isl.theme", ${JSON.stringify(p.theme || "dark")}); localStorage.setItem("isl.lang", ${JSON.stringify(p.lang || "zh")});`);
  }
  await send("Page.navigate", { url: BASE + p.url }, sessionId);
  await sleep(1500);
  await ev("window.scrollTo(0, 400); window.scrollTo(0, 0);");
  await sleep(300);
  const r = JSON.parse(await ev(AUDIT));
  rows.push({ ...p, ...r, weightKB: +(bytes / 1024).toFixed(0), requests: reqs });
  if (!p.quiet) {
    const flags = [r.overflow ? "OVERFLOW" : "", r.brokenImgs ? `BROKEN_IMG:${r.brokenImgs}` : "", r.dupIds ? `DUP_ID:${r.dupIds}` : "", r.i18n.ok ? "" : "I18N_MISMATCH", r.smallTaps ? `SMALL_TAP:${r.smallTaps}` : "", r.emptyLinks ? `EMPTY_LINK:${r.emptyLinks}` : ""].filter(Boolean);
    console.log(`[${p.name}] ${r.scrollW}/${r.clientW} imgs=${r.imgs} contrast=${JSON.stringify(r.contrast)} weight=${(bytes / 1024).toFixed(0)}KB/${reqs}req dom=${r.domNodes} ${flags.join(" ") || "ok"}`);
  } else if (r.overflow || r.brokenImgs) {
    console.log(`[${p.name}] ${r.scrollW}/${r.clientW} broken=${r.brokenImgs} ← 需修`);
  }
}
writeFileSync(".cache/audit.json", JSON.stringify(rows, null, 1));
console.log("\n报告写入 .cache/audit.json");
ws.close(); chrome.kill("SIGKILL");
