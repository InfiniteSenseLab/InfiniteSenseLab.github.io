/* ==========================================================================
   studio-shell.js — 固件版本外壳
   一个 studio.html 承载两套配置面板（V4-2026 / V4-2027）。面板 DOM 放在
   <template data-panel="2026|2027"> 里，切换时先 unmount 旧模块、清空宿主、
   克隆新模板、再 mount；两套面板的 id 完全同名，所以任何时刻只存在一套。

   模块约定：window.StudiOS["2026"|"2027"] = { mount(root), unmount() }
   root 是 .studio 容器，模块内部用 root.querySelector 取元素。
   ========================================================================== */
(function () {
  "use strict";

  var FIRMWARES = ["2026", "2027"];
  var DEFAULT_FW = "2026";

  var host = null;
  var current = null;
  var panelRoot = null;

  function isEnglish() {
    return document.documentElement.dataset.lang === "en";
  }

  function readFw() {
    var m = /[?&]fw=(2026|2027)\b/.exec(window.location.search);
    return m ? m[1] : DEFAULT_FW;
  }

  /* 模板里的中文是默认文案；data-en / data-en-html / data-en-ph 是英文版。
     首次调用时把手上的中文存进 dataset，切回中文时还原。 */
  function applyI18n(root) {
    if (!root) return;
    var en = isEnglish();

    Array.prototype.forEach.call(root.querySelectorAll("[data-en], [data-en-html]"), function (el) {
      var hasHtml = el.hasAttribute("data-en-html");
      if (hasHtml && el.dataset.zhHtml === undefined) el.dataset.zhHtml = el.innerHTML;
      if (el.dataset.zh === undefined) el.dataset.zh = el.textContent;
      if (en) {
        if (hasHtml) el.innerHTML = el.getAttribute("data-en-html");
        else el.textContent = el.getAttribute("data-en");
      } else {
        if (hasHtml) el.innerHTML = el.dataset.zhHtml;
        else el.textContent = el.dataset.zh;
      }
    });

    Array.prototype.forEach.call(root.querySelectorAll("[data-en-ph]"), function (el) {
      if (el.dataset.zhPh === undefined) el.dataset.zhPh = el.getAttribute("placeholder") || "";
      el.setAttribute("placeholder", en ? el.getAttribute("data-en-ph") : el.dataset.zhPh);
    });

    Array.prototype.forEach.call(root.querySelectorAll("[data-en-aria]"), function (el) {
      if (el.dataset.zhAria === undefined) el.dataset.zhAria = el.getAttribute("aria-label") || "";
      el.setAttribute("aria-label", en ? el.getAttribute("data-en-aria") : el.dataset.zhAria);
    });
  }

  function teardown() {
    var mod = current && window.StudiOS && window.StudiOS[current];
    if (mod && typeof mod.unmount === "function") {
      try { mod.unmount(); } catch (e) { /* 模块自身异常不应卡住切换 */ }
    }
    current = null;
    panelRoot = null;
    if (host) host.innerHTML = "";
  }

  function mountFw(fw) {
    var tpl = document.querySelector('template[data-panel="' + fw + '"]');
    if (!tpl || !host) return;

    teardown();   // 先卸载旧面板：两套面板 id 同名，绝不能并存

    var wrap = document.createElement("div");
    wrap.className = "studio";
    wrap.setAttribute("data-fw", fw);
    wrap.appendChild(tpl.content.cloneNode(true));
    host.appendChild(wrap);

    panelRoot = wrap;
    current = fw;
    applyI18n(wrap);

    var mod = window.StudiOS && window.StudiOS[fw];
    if (mod && typeof mod.mount === "function") {
      try { mod.mount(wrap); } catch (e) { console.error("[studio] mount " + fw + " 失败", e); }
    }
  }

  function syncBar(fw) {
    document.documentElement.dataset.fw = fw;
    Array.prototype.forEach.call(document.querySelectorAll("[data-fw-btn]"), function (btn) {
      var on = btn.getAttribute("data-fw-btn") === fw;
      btn.setAttribute("aria-pressed", on ? "true" : "false");
      btn.classList.toggle("is-active", on);
    });
  }

  function setTitle(fw) {
    // 标签页标题跟着固件版本走，收藏/多开时能分清是哪个版本
    document.title = (isEnglish() ? "SimpleSensorSync Config Studio " : "SimpleSensorSync 配置工具 ") + fw + " · InfiniteSenseLab";
  }

  function go(fw) {
    if (FIRMWARES.indexOf(fw) < 0) fw = DEFAULT_FW;
    syncBar(fw);
    mountFw(fw);
    setTitle(fw);
    try {
      window.history.replaceState({ fw: fw }, "", window.location.pathname + "?fw=" + fw + (window.location.hash || ""));
    } catch (e) { /* file:// 下 replaceState 可能被拒，忽略 */ }
  }

  function init() {
    host = document.querySelector("[data-studio-host]");
    if (!host) return;

    document.addEventListener("click", function (e) {
      var btn = e.target.closest("[data-fw-btn]");
      if (!btn) return;
      e.preventDefault();
      var fw = btn.getAttribute("data-fw-btn");
      if (fw !== current) go(fw);
    });

    document.addEventListener("isl:lang", function () {
      applyI18n(panelRoot);
      if (current) setTitle(current);
    });

    window.addEventListener("popstate", function () { go(readFw()); });

    go(readFw());
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
