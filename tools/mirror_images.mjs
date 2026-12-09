// tools/mirror_images.mjs —— 用浏览器网络栈把 image-map.json 里仍缺失的远程图抓回本地。
//
// 为什么不用 curl：GitHub 的 user-attachments 直连很慢且会中途超时，
// 但浏览器栈能完整拿到（GFW/代理环境下尤其明显）。做法是导航到图片 URL，
// 再用 Network.getResponseBody 取原始字节，绕开 CORS 与同源限制。
//
// 用法：
//   node tools/mirror_images.mjs            # 抓取 tools/image-map.json 中缺失的条目
//   node tools/mirror_images.mjs --list     # 只列出缺失项
//
// 依赖：本机有 /usr/bin/google-chrome；Node ≥ 22（原生 WebSocket）。

import { spawn } from "node:child_process";
import { writeFileSync, readFileSync, existsSync, statSync } from "node:fs";

const PORT = 9337;
const REPO = process.cwd();
const map = JSON.parse(readFileSync("tools/image-map.json", "utf8"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const targets = Object.entries(map)
  .filter(([, rel]) => !existsSync(rel) || statSync(rel).size < 512)
  .filter(([url]) => !url.includes("private-user-images"));
console.log("待抓:", targets.length);

const chrome = spawn("/usr/bin/google-chrome", [
  "--headless=new", "--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage",
  `--remote-debugging-port=${PORT}`, "--user-data-dir=.cache/chrome-mirror", "--disable-web-security", "about:blank",
], { stdio: "ignore" });

let wsUrl;
for (let i = 0; i < 60; i++) {
  try { const j = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json(); if (j.webSocketDebuggerUrl) { wsUrl = j.webSocketDebuggerUrl; break; } } catch {}
  await sleep(250);
}
const ws = new WebSocket(wsUrl);
await new Promise((r) => ws.addEventListener("open", r, { once: true }));
let id = 0; const pending = new Map();
const byUrl = new Map();   // url -> {requestId, mime}
const done = new Set();    // 已完成加载的 requestId
ws.addEventListener("message", (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) {
    const { resolve, reject } = pending.get(m.id); pending.delete(m.id);
    m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result);
    return;
  }
  if (m.method === "Network.requestWillBeSent") {
    // 用「请求 URL」建索引：GitHub 会 302 到 objects.githubusercontent.com，响应 URL 会变
    byUrl.set(m.params.request.url, { requestId: m.params.requestId, mime: "", status: 0 });
  }
  if (m.method === "Network.responseReceived") {
    const r = m.params.response;
    const known = byUrl.get(m.params.documentURL || "") || null;
    byUrl.set(r.url, { requestId: m.params.requestId, mime: r.mimeType, status: r.status });
  }
  if (m.method === "Network.loadingFinished") done.add(m.params.requestId);
});
const send = (method, params = {}, sid) => { const i = ++id; const pl = { id: i, method, params }; if (sid) pl.sessionId = sid; ws.send(JSON.stringify(pl)); return new Promise((r, j) => pending.set(i, { resolve: r, reject: j })); };

const { targetId } = await send("Target.createTarget", { url: "about:blank" });
const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
await send("Network.enable", {}, sessionId);
await send("Page.enable", {}, sessionId);

let ok = 0, fail = 0;
for (const [url, rel] of targets) {
  process.stdout.write(`→ ${rel} `);
  byUrl.delete(url);
  await send("Page.navigate", { url }, sessionId).catch(() => null);
  let hit = null;
  for (let i = 0; i < 240; i++) {
    const cand = byUrl.get(url);
    if (cand && done.has(cand.requestId)) { hit = cand; break; }
    await sleep(250);
  }
  if (!hit) { console.log("超时/未拿到响应"); fail++; continue; }
  if (hit.status >= 400) { console.log(`HTTP ${hit.status}`); fail++; continue; }
  const reqId = hit.requestId;
  try {
    const { body, base64Encoded } = await send("Network.getResponseBody", { requestId: reqId }, sessionId);
    const buf = Buffer.from(body, base64Encoded ? "base64" : "utf8");
    if (buf.length < 512) { console.log(`太小 ${buf.length}B`); fail++; continue; }
    writeFileSync(rel, buf);
    console.log(`${(buf.length / 1024).toFixed(0)}KB ✓`);
    ok++;
  } catch (err) {
    console.log("取 body 失败", String(err).slice(0, 80));
    fail++;
  }
}
console.log(`\n成功 ${ok} / 失败 ${fail}`);
ws.close(); chrome.kill("SIGKILL");
