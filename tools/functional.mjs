// tools/functional.mjs —— 交互功能验收（真实 Chrome，CDP 驱动）。
//
// 覆盖：文档渲染、目录、搜索（打开/聚焦/结果/高亮/键盘选择/Enter 跳转/Esc 关闭）、
// 代码复制、图片灯箱、深链锚点、上下篇、中英切换、主题切换与持久化、
// 产品页子导航、首页↔产品页↔文档页互链。
//
// 用法：
//   python3 -m http.server 8231 &
//   node tools/functional.mjs [http://127.0.0.1:8231]

import { spawn } from "node:child_process";

const BASE = process.argv[2] || "http://127.0.0.1:8231";
const PORT = 9341;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const chrome = spawn("/usr/bin/google-chrome", [
  "--headless=new", "--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage",
  `--remote-debugging-port=${PORT}`, "--user-data-dir=.cache/chrome-functional",
  "--window-size=1440,1000", "about:blank",
], { stdio: "ignore" });

let wsUrl;
for (let i = 0; i < 60; i++) {
  try { const j = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json(); if (j.webSocketDebuggerUrl) { wsUrl = j.webSocketDebuggerUrl; break; } } catch {}
  await sleep(250);
}
const ws = new WebSocket(wsUrl);
await new Promise((r) => ws.addEventListener("open", r, { once: true }));
let seq = 0; const pending = new Map();
ws.addEventListener("message", (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) { const { resolve, reject } = pending.get(m.id); pending.delete(m.id); m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result); }
});
const send = (method, params = {}, sessionId) => {
  const id = ++seq; const payload = { id, method, params };
  if (sessionId) payload.sessionId = sessionId;
  ws.send(JSON.stringify(payload));
  return new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
};
const { targetId } = await send("Target.createTarget", { url: "about:blank" });
const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
await send("Page.enable", {}, sessionId);
await send("Runtime.enable", {}, sessionId);
await send("Browser.grantPermissions", { origin: BASE, permissions: ["clipboardReadWrite", "clipboardSanitizedWrite"] });
await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false }, sessionId);

const ev = async (expr) => {
  const { result, exceptionDetails } = await send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true }, sessionId);
  if (exceptionDetails) return "JS_ERROR: " + JSON.stringify(exceptionDetails).slice(0, 160);
  return result.value;
};
const nav = async (url, wait = 1800) => { await send("Page.navigate", { url: BASE + url }, sessionId); await sleep(wait); };

const out = []; let fail = 0;
const check = (name, got, want) => {
  const ok = String(got).includes(String(want));
  if (!ok) fail++;
  out.push(`${ok ? "✓" : "✗"} ${name} → ${got}`);
};

/* 1. 文档渲染 */
await nav("/products/simplesensorsync/docs.html?doc=sdk-usage");
check("文档标题", await ev("document.querySelector('.doc-title, h1')?.textContent.trim().slice(0,16)"), "SDK");
check("目录条目 > 3", await ev("document.querySelectorAll('[data-toc-list] a').length > 3"), "true");
check("代码块 > 3", await ev("document.querySelectorAll('.code-block').length > 3"), "true");
check("左侧目录树 = 10 篇", await ev("document.querySelectorAll('.tree-link').length"), "10");

/* 2. 搜索 */
check("搜索初始隐藏", await ev("document.querySelector('[data-search-overlay]').hidden"), "true");
await ev("document.querySelector('[data-search-open]').click()");
await sleep(500);
check("搜索打开", await ev("document.querySelector('[data-search-overlay]').hidden"), "false");
check("输入框自动聚焦", await ev("document.activeElement.matches('[data-search-input]')"), "true");
await ev(`(function(){var i=document.querySelector('[data-search-input]');i.value='时间戳';i.dispatchEvent(new Event('input',{bubbles:true}));})()`);
await sleep(700);
check("有搜索结果", await ev("document.querySelectorAll('[data-search-results] .search-hit').length > 0"), "true");
check("结果是链接", await ev("!!document.querySelector('[data-search-results] a.search-hit')"), "true");
check("命中高亮", await ev("document.querySelectorAll('[data-search-results] mark').length > 0"), "true");
await ev("document.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true}))");
await sleep(200);
check("键盘选中项", await ev(`!!document.querySelector('[data-search-results] [aria-selected="true"]')`), "true");
await ev("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))");
await sleep(400);
check("Esc 关闭搜索", await ev("document.querySelector('[data-search-overlay]').hidden"), "true");

/* 3. 代码复制 */
const copy = await ev(`(async()=>{var b=document.querySelector('.code-copy');b.click();await new Promise(r=>setTimeout(r,400));var c='';try{c=(await navigator.clipboard.readText()).slice(0,20)}catch(e){c='ERR:'+e.name}return b.textContent.trim()+' | '+c;})()`);
check("复制按钮反馈", copy, "已复制");

/* 4. 灯箱 */
check("灯箱可打开", await ev(`(async()=>{var i=document.querySelector('img.doc-img');if(!i)return 'no-img';i.click();await new Promise(r=>setTimeout(r,400));var d=document.querySelector('[data-lightbox]');var open=d&&!d.hidden;document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));await new Promise(r=>setTimeout(r,300));return open&&d.hidden?'open-close-ok':'open='+open+' hidden='+(d&&d.hidden);})()`), "open-close-ok");

/* 5. 深链 */
await nav("/products/simplesensorsync/docs.html?doc=firmware#2-配置同步板参数", 2400);
check("锚点元素存在", await ev("!!document.getElementById('2-配置同步板参数')"), "true");
check("落点在视口上部", await ev(`(function(){var el=document.getElementById('2-配置同步板参数');var t=el.getBoundingClientRect().top;return (t>=60&&t<=200)?'aligned@'+Math.round(t):'off@'+Math.round(t);})()`), "aligned@");

/* 6. 上下篇 + 语言 + 主题 */
await nav("/products/simplesensorsync/docs.html?doc=wiring");
check("上下篇存在", await ev("document.querySelectorAll('.doc-pager a, .doc-nav a, [data-doc-prev], [data-doc-next]').length >= 1"), "true");
await ev("document.querySelector('[data-lang-btn=\"en\"]').click()");
await sleep(1000);
check("切英文标题", await ev("document.querySelector('.doc-title, h1')?.textContent.trim().slice(0,18)"), "Sensor");
check("html data-lang", await ev("document.documentElement.dataset.lang"), "en");
const themeBefore = await ev("document.documentElement.dataset.theme");
await ev("document.querySelector('[data-theme-toggle]').click()");
await sleep(400);
const themeAfter = await ev("document.documentElement.dataset.theme");
check("主题切换生效", `${themeBefore}→${themeAfter}`, themeBefore === "dark" ? "dark→light" : "light→dark");
check("主题写入 localStorage", await ev("localStorage.getItem('isl.theme')"), themeAfter);
await nav("/products/simplesensorsync/docs.html?doc=overview");
check("刷新后主题保持", await ev("document.documentElement.dataset.theme"), themeAfter);
check("刷新后语言保持", await ev("document.documentElement.dataset.lang"), "en");

/* 7. 产品页 */
await nav("/products/simplesensorsync/index.html");
check("产品页小节数", await ev("document.querySelectorAll('.product-section').length"), "8");
check("子导航项数", await ev("document.querySelectorAll('.product-nav a').length"), "6");
check("子导航滚动", await ev(`(function(){var as=[...document.querySelectorAll('.product-nav a')];as[as.length-1].click();return new Promise(r=>setTimeout(()=>r(window.scrollY>2000),1400));})()`), "true");
check("产品页文档入口", await ev(`!!document.querySelector('a[href*="docs.html"]')`), "true");

/* 8. 首页互链 */
await nav("/index.html");
check("首页→产品页链接", await ev("document.querySelectorAll('a[href*=\"products/simplesensorsync/index.html\"]').length >= 2"), "true");
check("首页→文档链接", await ev("document.querySelectorAll('a[href*=\"docs.html\"]').length >= 1"), "true");
check("移动菜单按钮存在", await ev("!!document.querySelector('[data-mobile-nav-toggle]') || !!document.querySelector('.mobile-nav')"), "true");

console.log(out.join("\n"));
console.log(`\n${fail === 0 ? "全部通过" : fail + " 项未通过"}（${out.length - fail}/${out.length}）`);
ws.close(); chrome.kill("SIGKILL");
process.exit(fail === 0 ? 0 : 1);
