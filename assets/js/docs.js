/* ==========================================================================
   InfiniteSenseLab — 文档阅读页脚本（SimpleSensorSync Docs）
   - 路由：?doc=<slug>#<anchor>（pushState / popstate）
   - 数据：../../assets/data/docs/{index,search}.json 与 <slug>.<lang>.json
   - 功能：目录树、按标题滚动高亮、阅读进度、代码复制、图片灯箱、
           全文搜索（⌘K / Ctrl+K）、语言切换、上一篇/下一篇
   全部逻辑收在 IIFE 内，不污染全局。
   ========================================================================== */
(function () {
  "use strict";

  /* ------------------------------------------------------------------ 常量 */
  var DATA_BASE = "../../assets/data/docs/";
  var DEFAULT_SLUG = "overview";

  /* 固件版本：同一站点要同时容纳 V4-2026 与 V4-2027 两套文档。
     缺省 2026（与既有链接、搜索引擎收录保持一致） */
  var DEFAULT_FW = "2026";
  var FW_LABELS = { "2026": "V4-2026", "2027": "V4-2027" };

  /* index.json 之外的旧链接/别名（首页里出现过的写法） */
  var SLUG_ALIASES = {
    "sdk-operation": "sdk-usage",
    "log-guide": "logging",
    "logs": "logging",
    "home": "overview",
    "intro": "overview"
  };

  var MAX_RESULTS = 40;

  /* ------------------------------------------------------------------ DOM */
  var root = document.documentElement;
  var elContent = document.querySelector("[data-content]");
  var elTree = document.querySelector("[data-doc-tree]");
  var elTocList = document.querySelector("[data-toc-list]");
  var elTocInline = document.querySelector("[data-toc-inline]");
  var elTocInlineList = document.querySelector("[data-toc-inline-list]");
  var elProgress = document.querySelector("[data-progress-bar]");
  var elSidebar = document.querySelector("[data-sidebar]") || document.querySelector(".docs-sidebar");
  var elShell = document.querySelector(".docs-shell");
  var NAV_KEY = "isl:docs-nav-collapsed";
  var elScrim = document.querySelector("[data-scrim]");
  var elHeader = document.querySelector(".site-header");

  var elOverlay = document.querySelector("[data-search-overlay]");
  var elInput = document.querySelector("[data-search-input]");
  var elResults = document.querySelector("[data-search-results]");
  var elSearchLang = document.querySelector("[data-search-lang]");

  var elLightbox = document.querySelector("[data-lightbox]");
  var elLightboxImg = document.querySelector("[data-lightbox-img]");
  var elLightboxCap = document.querySelector("[data-lightbox-cap]");

  /* ------------------------------------------------------------------ 状态 */
  var state = {
    fw: DEFAULT_FW, // 当前固件版本（"2026" / "2027"）
    index: null, // 规范化后的 index.json
    slug: null, // 当前文档 slug
    fragment: null, // 当前片段 JSON
    headings: [], // [{id, text, level, el}]
    activeId: null,
    pendingAnchor: "",
    reqSeq: 0,
    search: null, // {zh:[], en:[]}
    searchLoading: false,
    searchPromise: null,
    searchError: null,
    hits: [], // 扁平化后的可选中结果 [{doc,id,el}]
    hitIndex: -1,
    lastFocus: null,
    drawerOpen: false,
    lightboxOpen: false,
    overlayOpen: false
  };

  var jsonCache = {};
  var reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  var prefersReduced = function () {
    return reducedMotion.matches;
  };

  /* ------------------------------------------------------------------ 工具 */
  function lang() {
    return root.dataset.lang === "en" ? "en" : "zh";
  }

  function t(zh, en) {
    return lang() === "en" ? en : zh;
  }

  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function escRe(s) {
    return String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  function pick(obj, l) {
    if (!obj) return "";
    if (typeof obj === "string") return obj;
    var v = obj[l];
    if (v == null || v === "") v = obj.zh;
    if (v == null || v === "") v = obj.en;
    return v == null ? "" : v;
  }

  function headerH() {
    return elHeader ? elHeader.offsetHeight : 68;
  }

  /* 资源版本：把 docs.js 自身的 ?v= 透传给数据请求。
     bump 页面里的 ?v= 时，数据 URL 也跟着变，浏览器旧缓存条目自然失效。 */
  var ASSET_V = (function () {
    var s = document.currentScript || document.querySelector('script[src*="docs.js"]');
    var m = s && s.src && /[?&]v=([^&#]+)/.exec(s.src);
    return m ? decodeURIComponent(m[1]) : "";
  })();

  function fetchJSON(url) {
    if (jsonCache[url]) return jsonCache[url];
    // cache: "no-cache" —— GitHub Pages 给 JSON 带 max-age，改了文档内容刷新看不到更新，
    // 这里每次走协商缓存（304 很便宜），保证正文/搜索结果始终是最新数据。
    var reqUrl = ASSET_V ? url + (url.indexOf("?") < 0 ? "?" : "&") + "v=" + encodeURIComponent(ASSET_V) : url;
    var p = fetch(reqUrl, { credentials: "same-origin", cache: "no-cache" }).then(function (res) {
      if (!res.ok) {
        var err = new Error("HTTP " + res.status + " · " + url);
        err.status = res.status;
        throw err;
      }
      return res.json();
    });
    p.catch(function () {
      delete jsonCache[url]; // 失败不缓存，允许重试
    });
    jsonCache[url] = p;
    return p;
  }

  function reduce(querySelector) {
    return Array.prototype.slice.call(document.querySelectorAll(querySelector));
  }

  function scrollInstant(top) {
    try {
      window.scrollTo({ top: top, behavior: "instant" });
    } catch (e) {
      window.scrollTo(0, top);
    }
  }

  /* ================================================================== 路由 */
  function parseFw(value) {
    var fw = String(value || "").trim();
    return FW_LABELS[fw] ? fw : DEFAULT_FW;
  }

  function parseLoc() {
    var params = new URLSearchParams(location.search);
    var fw = parseFw(params.get("fw"));
    var raw = params.get("doc");
    var slug = raw ? String(raw).trim() : DEFAULT_SLUG;
    if (SLUG_ALIASES[slug]) slug = SLUG_ALIASES[slug];
    var hash = "";
    if (location.hash && location.hash.length > 1) {
      try {
        hash = decodeURIComponent(location.hash.slice(1));
      } catch (e) {
        hash = location.hash.slice(1);
      }
    }
    return { slug: slug, anchor: hash, fw: fw };
  }

  function urlFor(slug, anchor, fw) {
    var version = fw || state.fw;
    return (
      "?doc=" +
      encodeURIComponent(slug) +
      (version !== DEFAULT_FW ? "&fw=" + version : "") +
      (anchor ? "#" + anchor : "")
    );
  }

  /* 跳到某篇文档时该用哪个固件版本：当前版本适用就用当前，否则用它自己的版本 */
  function fwForDoc(slug) {
    var meta = findDoc(slug);
    if (!meta) return state.fw;
    return isApplicable(meta, state.fw) ? state.fw : docFw(meta)[0];
  }

  /* 该篇文档是否适用于当前固件版本 */
  function docFw(doc) {
    if (!doc) return [];
    if (Array.isArray(doc.fw) && doc.fw.length) return doc.fw;
    return [DEFAULT_FW];
  }

  function isApplicable(doc, fw) {
    return docFw(doc).indexOf(fw || state.fw) >= 0;
  }

  function findDoc(slug) {
    if (!state.index || !state.index.docs) return null;
    for (var i = 0; i < state.index.docs.length; i++) {
      if (state.index.docs[i].slug === slug) return state.index.docs[i];
    }
    return null;
  }

  /* ================================================================== 初始化 */
  function boot() {
    if (!elContent || !elTree) return; // 不是文档页
    state.fw = parseLoc().fw;
    bindChrome();
    bindFwSwitch();
    bindSearch();
    bindLightbox();
    bindDrawer();
    bindContentDelegates();
    bindKeyboard();
    bindScroll();

    document.addEventListener("isl:lang", onLangChange);
    window.addEventListener("popstate", function () {
      applyRoute({ fromHistory: true });
    });

    setKbdHint();
    updateSearchLang();
    loadIndex();
  }

  function loadIndex() {
    return fetchJSON(DATA_BASE + "index.json")
      .then(function (raw) {
        state.index = normalizeIndex(raw);
        renderTree();
        applyRoute({ initial: true });
      })
      .catch(function (err) {
        showTreeError(err);
        showContentError(err, "index.json");
      });
  }

  function normalizeIndex(raw) {
    var data = raw && typeof raw === "object" ? raw : {};
    var groups = Array.isArray(data.groups) ? data.groups : [];
    var docs = Array.isArray(data.docs) ? data.docs : [];
    docs = docs.filter(function (d) {
      return d && typeof d.slug === "string" && d.slug;
    });
    return { generated: data.generated || "", groups: groups, docs: docs };
  }

  /* ---------------------------------------------------------------- 路由执行 */
  function applyRoute(opts) {
    var route = parseLoc();
    var meta = findDoc(route.slug);

    if (!meta) {
      if (!state.index || !state.index.docs.length) {
        showEmpty();
        return;
      }
      // 未知 slug：给出明确的空状态，而不是静默跳到别的页面
      state.slug = null;
      renderToc([]);
      updateTreeActive(null);
      showNotFound(route.slug);
      return;
    }

    state.pendingAnchor = route.anchor || "";

    if (meta.slug === state.slug && state.fragment) {
      if (route.anchor) scrollToAnchor(route.anchor, false);
      return;
    }

    loadDoc(meta.slug, {
      push: false,
      replace: !!opts.initial,
      anchor: route.anchor,
      resetScroll: !!opts.fromHistory || !!opts.initial
    });
  }

  /* ================================================================== 文档加载 */
  function loadDoc(slug, opts) {
    opts = opts || {};
    var L = lang();
    var seq = ++state.reqSeq;
    var meta = findDoc(slug);

    state.slug = slug;
    updateTreeActive(slug);
    setLoading();

    var url = DATA_BASE + slug + "." + L + ".json";

    loadFragment(url)
      .catch(function (err) {
        // 防御：英文片段缺失但中文存在时，退回中文并显示回退提示
        if (L !== "zh" && err && err.status === 404) {
          return loadFragment(DATA_BASE + slug + ".zh.json").then(function (frag) {
            frag.fallbackLang = frag.fallbackLang || "zh";
            return frag;
          });
        }
        throw err;
      })
      .then(function (frag) {
        if (seq !== state.reqSeq) return; // 已切换到别的文档
        applyFragment(frag, meta, opts);
      })
      .catch(function (err) {
        if (seq !== state.reqSeq) return;
        showContentError(err, slug);
      });
  }

  function loadFragment(url) {
    return fetchJSON(url).then(function (frag) {
      if (!frag || typeof frag !== "object") throw new Error("empty fragment: " + url);
      return frag;
    });
  }

  function applyFragment(frag, meta, opts) {
    state.fragment = frag;
    renderDoc(frag, meta);

    var anchor = opts.anchor || state.pendingAnchor || "";
    state.pendingAnchor = "";

    if (opts.push) {
      history.pushState({ doc: state.slug, anchor: anchor }, "", urlFor(state.slug, anchor));
    } else if (opts.replace) {
      history.replaceState({ doc: state.slug, anchor: anchor }, "", urlFor(state.slug, anchor));
    } else if (anchor && location.hash.slice(1) !== anchor) {
      history.replaceState({ doc: state.slug, anchor: anchor }, "", urlFor(state.slug, anchor));
    }

    if (anchor) {
      // 等一帧让布局稳定再滚动
      requestAnimationFrame(function () {
        scrollToAnchor(anchor, false);
      });
      // 图片解码会改变上方元素高度，落点会偏移；再对齐一次
      setTimeout(function () {
        if (parseLoc().anchor === anchor) scrollToAnchor(anchor, false);
      }, 420);
    } else if (opts.resetScroll !== false) {
      scrollInstant(0);
    }

    updateProgress();
  }

  /* ================================================================== 渲染正文 */
  function renderDoc(frag, meta) {
    var L = lang();
    var wrap = document.createDocumentFragment();

    /* ---- 文档头 ---- */
    var head = document.createElement("header");
    head.className = "doc-head";

    var group = findGroup(meta ? meta.group : null);
    var eyebrow = document.createElement("span");
    eyebrow.className = "doc-eyebrow";
    eyebrow.textContent = group ? pick(group.title, L) : "SimpleSensorSync";
    head.appendChild(eyebrow);

    var h1 = document.createElement("h1");
    h1.className = "doc-title";
    h1.textContent = frag.title || pick(meta && meta.title, L) || state.slug;
    head.appendChild(h1);

    var desc = pick(meta && meta.desc, L);
    if (desc) {
      var p = document.createElement("p");
      p.className = "doc-desc";
      p.textContent = desc;
      head.appendChild(p);
    }

    var chips = document.createElement("div");
    chips.className = "doc-headmeta";
    if (meta && meta.updated) {
      chips.appendChild(makeChip(t("更新于 ", "Updated ") + meta.updated));
    }
    var minutes = docMinutes(frag, meta);
    if (minutes) {
      chips.appendChild(makeChip(t(minutes + " 分钟读完", minutes + " min read")));
    }
    if (meta && meta.hasLang && meta.hasLang[L] === false) {
      chips.appendChild(makeChip(L === "en" ? "No English version" : "暂无该语言版本"));
    }
    var fwList = docFw(meta);
    if (fwList.length === 1) {
      var fwChip = makeChip(FW_LABELS[fwList[0]] + (L === "en" ? " firmware" : " 固件"));
      fwChip.className = "chip chip--fw";
      chips.appendChild(fwChip);
    }
    head.appendChild(chips);
    wrap.appendChild(head);

    /* ---- 版本不匹配提示 ---- */
    if (meta && !isApplicable(meta, state.fw)) {
      wrap.appendChild(buildFwBanner(meta));
    }

    /* ---- 语言回退提示 ---- */
    if (frag.fallbackLang && frag.fallbackLang !== L) {
      wrap.appendChild(buildFallbackBanner(frag.fallbackLang));
    }

    /* ---- 正文 ---- */
    var body = document.createElement("div");
    body.className = "doc-body";
    body.setAttribute("data-doc-body", "");
    body.innerHTML = typeof frag.html === "string" ? frag.html : "";
    applyFwToStudioLinks(body);
    enhanceBody(body);
    wrap.appendChild(body);

    /* ---- 文档脚 ---- */
    wrap.appendChild(buildFoot(frag, meta));

    /* ---- 上/下一页 ---- */
    var pager = buildPager(meta);
    if (pager) wrap.appendChild(pager);

    elContent.innerHTML = "";
    elContent.appendChild(wrap);
    elContent.classList.remove("is-loading");
    elContent.setAttribute("aria-busy", "false");

    // 150ms 淡入
    if (!prefersReduced()) {
      elContent.classList.add("is-entering");
      requestAnimationFrame(function () {
        requestAnimationFrame(function () {
          elContent.classList.remove("is-entering");
        });
      });
    }

    state.headings = collectHeadings(body, frag);
    renderToc(state.headings);
    updateSpy(true);
  }

  function makeChip(text) {
    var span = document.createElement("span");
    span.className = "chip chip--muted";
    span.textContent = text;
    return span;
  }

  function findGroup(id) {
    if (!state.index || !id) return null;
    for (var i = 0; i < state.index.groups.length; i++) {
      if (state.index.groups[i].id === id) return state.index.groups[i];
    }
    return null;
  }

  function docMinutes(frag, meta) {
    if (frag && typeof frag.minutes === "number") return frag.minutes;
    if (meta && meta.minutes) return meta.minutes[lang()] || meta.minutes.zh || null;
    return null;
  }

  /* 正文里的配置工具链接统一带上当前固件版本 */
  function applyFwToStudioLinks(scope) {
    if (!scope) return;
    Array.prototype.forEach.call(scope.querySelectorAll('a[href^="studio.html"]'), function (a) {
      a.setAttribute("href", "studio.html?fw=" + state.fw);
    });
  }

  /* 「这篇是另一个固件版本」的提示条：给出当前版本的对应文档 */
  function buildFwBanner(meta) {
    var L = lang();
    var docFwList = docFw(meta);
    var docFwLabel = FW_LABELS[docFwList[0]] || docFwList[0];
    var box = document.createElement("div");
    box.className = "doc-fallback doc-fw-banner";
    box.setAttribute("role", "status");

    var p = document.createElement("p");
    p.style.margin = "0";
    p.textContent =
      L === "en"
        ? "This page documents " + docFwLabel + " firmware, but you are viewing " +
          FW_LABELS[state.fw] + " documentation. "
        : "本文档面向 " + docFwLabel + " 固件，当前查看的是 " + FW_LABELS[state.fw] +
          " 文档，配置键与报文可能不同。";
    box.appendChild(p);

    var pair = meta && meta.pair ? findDoc(meta.pair) : null;
    if (pair && isApplicable(pair, state.fw)) {
      var a = document.createElement("a");
      a.className = "doc-fw-banner__link";
      a.href = urlFor(pair.slug, "");
      a.textContent =
        L === "en"
          ? "Open the " + FW_LABELS[state.fw] + " version →"
          : "打开 " + FW_LABELS[state.fw] + " 版本 →";
      box.appendChild(a);
    }
    return box;
  }

  function buildFallbackBanner(fallbackLang) {
    var box = document.createElement("div");
    box.className = "doc-fallback";
    box.setAttribute("role", "status");

    var svgNS = "http://www.w3.org/2000/svg";
    var icon = document.createElementNS(svgNS, "svg");
    icon.setAttribute("viewBox", "0 0 24 24");
    icon.setAttribute("fill", "none");
    icon.setAttribute("stroke", "currentColor");
    icon.setAttribute("stroke-width", "1.8");
    icon.setAttribute("stroke-linecap", "round");
    icon.setAttribute("aria-hidden", "true");
    var c1 = document.createElementNS(svgNS, "circle");
    c1.setAttribute("cx", "12");
    c1.setAttribute("cy", "12");
    c1.setAttribute("r", "9");
    var p1 = document.createElementNS(svgNS, "path");
    p1.setAttribute("d", "M12 8v5M12 16.2v.2");
    icon.appendChild(c1);
    icon.appendChild(p1);
    box.appendChild(icon);

    var p = document.createElement("p");
    p.style.margin = "0";
    if (lang() === "en" && fallbackLang === "zh") {
      p.textContent = "This page has no English version yet — showing the Chinese original.";
    } else {
      p.textContent =
        "此页面暂无" +
        (lang() === "en" ? "英文" : "") +
        "当前语言版本，以下为" +
        (fallbackLang === "zh" ? "中文" : fallbackLang) +
        "原文。";
    }
    box.appendChild(p);
    return box;
  }

  function buildFoot(frag, meta) {
    var foot = document.createElement("footer");
    foot.className = "doc-foot";

    var updated = meta && meta.updated ? meta.updated : "";
    if (updated) {
      foot.appendChild(footItem(t("最后更新 ", "Last updated ") + updated, "M12 8v4l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z"));
    }

    var minutes = docMinutes(frag, meta);
    if (minutes) {
      foot.appendChild(footItem(t("预计阅读 " + minutes + " 分钟", minutes + " min read"), "M6 4h12v16l-6-4-6 4z"));
    }

    return foot;
  }

  function footItem(text, path) {
    var span = document.createElement("span");
    span.className = "doc-foot__item";
    span.innerHTML =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="' +
      path +
      '"/></svg>';
    var s = document.createElement("span");
    s.textContent = text;
    span.appendChild(s);
    return span;
  }

  function buildPager(meta) {
    if (!state.index || !meta) return null;
    // 上/下一篇只在当前固件版本适用的文档里走
    var docs = state.index.docs.filter(function (d) {
      return isApplicable(d);
    });
    var idx = docs.indexOf(meta);
    if (idx < 0) return null;
    var prev = idx > 0 ? docs[idx - 1] : null;
    var next = idx < docs.length - 1 ? docs[idx + 1] : null;
    if (!prev && !next) return null;

    var nav = document.createElement("nav");
    nav.className = "doc-pager";
    nav.setAttribute("aria-label", t("上一篇 / 下一篇", "Previous / next page"));

    nav.appendChild(pagerCard(prev, "prev"));
    nav.appendChild(pagerCard(next, "next"));
    return nav;
  }

  function pagerCard(doc, kind) {
    var isNext = kind === "next";
    if (!doc) {
      var spacer = document.createElement("span");
      spacer.className = "doc-pager__spacer";
      return spacer;
    }
    var a = document.createElement("a");
    a.className = "doc-pager__card" + (isNext ? " doc-pager__card--next" : "");
    a.href = urlFor(doc.slug, "");
    a.setAttribute("data-doc-link", doc.slug);

    var label = document.createElement("span");
    label.className = "doc-pager__label";
    label.textContent = isNext ? t("下一篇 →", "Next →") : t("← 上一篇", "← Previous");
    a.appendChild(label);

    var title = document.createElement("span");
    title.className = "doc-pager__title";
    title.textContent = pick(doc.title, lang()) || doc.slug;
    a.appendChild(title);
    return a;
  }

  /* ---------------------------------------------------------------- 正文增强 */
  function enhanceBody(body) {
    /* 代码块：语言标签 + 复制按钮
       真实数据里 pre 已被 <div class="doc-code" data-lang="x"> + 自带复制按钮包裹，
       此时复用该容器，移除自带按钮，改注入统一 bar。 */
    Array.prototype.forEach.call(body.querySelectorAll("pre"), function (pre) {
      if (pre.closest(".code-block")) return;

      var host = pre.parentElement && pre.parentElement.classList.contains("doc-code") ? pre.parentElement : null;
      var codeEl = pre.querySelector("code");
      var cls = (codeEl ? codeEl.className : "") + " " + (pre.className || "");
      var m = /language-([a-z0-9+#._-]+)/i.exec(cls);
      var label = m ? m[1] : (host && host.getAttribute("data-lang")) || "code";

      var bar = document.createElement("div");
      bar.className = "code-block__bar";

      var langTag = document.createElement("span");
      langTag.className = "code-block__lang";
      langTag.textContent = label;

      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "code-copy";
      btn.textContent = t("复制", "Copy");
      btn.setAttribute("aria-label", t("复制这段代码", "Copy this code"));
      btn.addEventListener("click", function () {
        copyText(pre.innerText || pre.textContent || "", btn);
      });

      bar.appendChild(langTag);
      bar.appendChild(btn);

      if (host) {
        var legacy = host.querySelector(".doc-code__copy");
        if (legacy && legacy.parentNode) legacy.parentNode.removeChild(legacy);
        host.classList.add("code-block");
        host.insertBefore(bar, host.firstChild);
        return;
      }

      var box = document.createElement("div");
      box.className = "code-block";
      pre.parentNode.insertBefore(box, pre);
      box.appendChild(bar);
      box.appendChild(pre);
    });

    /* 表格：横向滚动容器 */
    Array.prototype.forEach.call(body.querySelectorAll("table"), function (tbl) {
      if (tbl.parentElement && tbl.parentElement.classList.contains("table-wrap")) return;
      /* 生成器已把表格包进 .doc-table（那是滚动容器），再套一层会让滚动落在外层空壳上 */
      if (typeof tbl.closest === "function" && tbl.closest(".doc-table")) return;
      var wrap = document.createElement("div");
      wrap.className = "table-wrap";
      tbl.parentNode.insertBefore(wrap, tbl);
      wrap.appendChild(tbl);
    });

    /* 图片：懒加载 + 灯箱 */
    Array.prototype.forEach.call(body.querySelectorAll("img"), function (img) {
      img.classList.add("doc-img");
      img.loading = "lazy";
      img.decoding = "async";
      if (!img.hasAttribute("alt")) img.setAttribute("alt", "");
      img.setAttribute("tabindex", "0");
      img.setAttribute("role", "button");
      img.setAttribute(
        "aria-label",
        (img.getAttribute("alt") || t("示意图", "Figure")) + t("（点击放大）", " (click to enlarge)")
      );
      img.addEventListener("click", function () {
        openLightbox(img);
      });
      img.addEventListener("keydown", function (e) {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          openLightbox(img);
        }
      });
      // 加载失败时隐藏破图，换成一块可读占位 + 原图链接
      img.addEventListener("error", function () {
        if (img.dataset.failed) return;
        img.dataset.failed = "1";
        img.classList.add("is-broken");
        img.setAttribute("title", t("图片加载失败", "Image failed to load"));

        var src = img.getAttribute("src") || "";
        var note = document.createElement("span");
        note.className = "doc-img-broken";

        var title = document.createElement("span");
        title.className = "doc-img-broken__title";
        title.textContent = t("这张示意图暂时没有取到", "This figure could not be loaded");
        note.appendChild(title);

        var line = document.createElement("span");
        var alt = img.getAttribute("alt") || "";
        if (alt) line.appendChild(document.createTextNode(alt + " · "));
        if (/^https?:/i.test(src)) {
          var link = document.createElement("a");
          link.href = src;
          link.target = "_blank";
          link.rel = "noopener";
          link.textContent = t("打开原图链接", "Open original link");
          line.appendChild(link);
        } else {
          line.appendChild(document.createTextNode(t("本地文件缺失（运行 tools/fetch_missing_images.py 可补齐）", "Local file missing (run tools/fetch_missing_images.py to restore)")));
        }
        note.appendChild(line);

        if (img.parentNode) img.parentNode.insertBefore(note, img.nextSibling);
      });
    });

    /* 外链目标 */
    Array.prototype.forEach.call(body.querySelectorAll("a[href]"), function (a) {
      var href = a.getAttribute("href");
      if (/^https?:/i.test(href)) {
        a.target = "_blank";
        a.rel = "noopener";
      }
    });
  }

  function copyText(text, btn) {
    function settle(ok) {
      var original = t("复制", "Copy");
      btn.classList.toggle("is-done", ok);
      btn.textContent = ok ? t("已复制", "Copied") : t("复制失败", "Failed");
      window.setTimeout(function () {
        btn.classList.remove("is-done");
        btn.textContent = original;
      }, 1500);
    }

    function fallback() {
      try {
        var ta = document.createElement("textarea");
        ta.value = text;
        ta.setAttribute("readonly", "");
        ta.style.position = "fixed";
        ta.style.top = "-1000px";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        var ok = document.execCommand("copy");
        document.body.removeChild(ta);
        return ok;
      } catch (e) {
        return false;
      }
    }

    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(
        function () {
          settle(true);
        },
        function () {
          settle(fallback());
        }
      );
    } else {
      settle(fallback());
    }
  }

  /* ---------------------------------------------------------------- TOC */
  /* TOC 归一化：
     - 文档里出现 h1[id] 时：h1 → 二级（顶层），h2 → 三级；h3 太深不列
     - 否则（正文以 h2 起）：h2 → 二级，h3 → 三级
     这样无论源文档从 h1 还是 h2 起笔，侧栏都得到一致的 2 层结构。 */
  function collectHeadings(body, frag) {
    var nodes = Array.prototype.slice.call(body.querySelectorAll("h1[id], h2[id], h3[id]"));
    var hasH1 = nodes.some(function (h) {
      return h.tagName === "H1";
    });
    var map = hasH1 ? { H1: 2, H2: 3 } : { H2: 2, H3: 3 };

    var list = [];
    nodes.forEach(function (h) {
      var level = map[h.tagName];
      if (!level) return;
      var text = (h.textContent || "").replace(/\s+/g, " ").trim();
      if (!text) return;
      list.push({ id: h.id, text: text, level: level, el: h });
    });

    if (list.length) return list;

    // 数据里没有可用的 id 时退化到片段自带的 toc
    var toc = frag && Array.isArray(frag.toc) ? frag.toc : [];
    var out = [];
    toc.forEach(function (s) {
      out.push({ id: s.id, text: s.text, level: s.level || 2, el: null });
      (s.children || []).forEach(function (c) {
        if ((c.level || 3) === 3) out.push({ id: c.id, text: c.text, level: 3, el: null });
      });
    });
    return out;
  }

  function renderToc(items) {
    [elTocList, elTocInlineList].forEach(function (ul) {
      if (!ul) return;
      ul.innerHTML = "";
      if (!items.length) {
        var li = document.createElement("li");
        var p = document.createElement("span");
        p.className = "toc-list__empty";
        p.textContent = t("本页没有小节", "No sections");
        li.appendChild(p);
        ul.appendChild(li);
        return;
      }
      items.forEach(function (item) {
        var li = document.createElement("li");
        li.className = item.level === 3 ? "toc-l3" : "toc-l2";
        var a = document.createElement("a");
        a.href = "#" + item.id;
        a.setAttribute("data-toc-id", item.id);
        a.textContent = item.text;
        if (item.id === state.activeId) a.classList.add("is-active");
        li.appendChild(a);
        ul.appendChild(li);
      });
    });
    state.activeId = null;
    updateSpy(true);
  }

  function setActiveHeading(id) {
    if (state.activeId === id) return;
    state.activeId = id;
    reduce("[data-toc-id]").forEach(function (a) {
      var on = a.getAttribute("data-toc-id") === id;
      a.classList.toggle("is-active", on);
      if (on) a.setAttribute("aria-current", "true");
      else a.removeAttribute("aria-current");
    });
  }

  function scrollToAnchor(id, push) {
    if (!id) return false;
    var target = document.getElementById(id);
    if (!target) return false;
    var top = target.getBoundingClientRect().top + window.pageYOffset - (headerH() + 18);
    if (prefersReduced()) window.scrollTo(0, top);
    else window.scrollTo({ top: top, behavior: "smooth" });
    setActiveHeading(id);
    if (push) history.pushState({ doc: state.slug, anchor: id }, "", urlFor(state.slug, id));
    return true;
  }

  /* ---------------------------------------------------------------- 目录树 */
  function bindFwSwitch() {
    document.addEventListener("click", function (e) {
      var btn = e.target && e.target.closest ? e.target.closest("[data-fw-btn]") : null;
      if (!btn) return;
      e.preventDefault();
      var fw = parseFw(btn.getAttribute("data-fw-btn"));
      if (fw === state.fw) return;
      state.fw = fw;
      syncFwSwitch();
      renderTree();
      // 当前这篇在新版本里没有对应文档时，跳到配对文档（没有就用第一篇可用的）
      var meta = findDoc(state.slug);
      var targetSlug = state.slug;
      if (!isApplicable(meta, fw)) {
        var pair = meta && meta.pair ? findDoc(meta.pair) : null;
        if (isApplicable(pair, fw)) {
          targetSlug = pair.slug;
        } else {
          var first = firstApplicable(fw);
          targetSlug = first ? first.slug : null;
        }
      }
      if (targetSlug) {
        loadDoc(targetSlug, { push: true, resetScroll: true });
      } else {
        renderTree();
        showEmpty();
      }
    });
    syncFwSwitch();
  }

  function firstApplicable(fw) {
    if (!state.index) return null;
    for (var i = 0; i < state.index.docs.length; i++) {
      if (isApplicable(state.index.docs[i], fw)) return state.index.docs[i];
    }
    return null;
  }

  function syncFwSwitch() {
    var root = document.documentElement;
    root.setAttribute("data-docs-fw", state.fw);
    Array.prototype.forEach.call(
      document.querySelectorAll("[data-fw-btn]"),
      function (btn) {
        var on = parseFw(btn.getAttribute("data-fw-btn")) === state.fw;
        btn.classList.toggle("is-active", on);
        btn.setAttribute("aria-pressed", on ? "true" : "false");
      }
    );
    // 侧栏「网页配置工具」入口跟着版本走
    Array.prototype.forEach.call(
      document.querySelectorAll('a[href^="studio.html"]'),
      function (a) {
        var base = "studio.html?fw=" + state.fw;
        if (a.getAttribute("href") !== base) a.setAttribute("href", base);
      }
    );
  }

  function renderTree() {
    if (!elTree || !state.index) return;
    var L = lang();
    var html = "";

    state.index.groups.forEach(function (g) {
      var docs = state.index.docs.filter(function (d) {
        return d.group === g.id && isApplicable(d);
      });
      if (!docs.length) return;
      html += '<div class="tree-group"><p class="tree-group__title">' + esc(pick(g.title, L) || g.id) + "</p>";
      docs.forEach(function (d) {
        var title = pick(d.title, L) || d.slug;
        var mins = d.minutes ? d.minutes[L] || d.minutes.zh || null : null;
        var active = d.slug === state.slug;
        html +=
          '<a class="tree-link' +
          (active ? " is-active" : "") +
          '" href="' +
          esc(urlFor(d.slug, "")) +
          '" data-doc-link="' +
          esc(d.slug) +
          '"' +
          (active ? ' aria-current="page"' : "") +
          ">" +
          '<span class="tree-link__label">' +
          esc(title) +
          "</span>" +
          (mins ? '<span class="tree-link__minutes mono">' + esc(mins) + "′</span>" : "") +
          "</a>";
      });
      html += "</div>";
    });

    // 没有分组的文档兜底
    var grouped = {};
    state.index.groups.forEach(function (g) {
      grouped[g.id] = true;
    });
    var orphans = state.index.docs.filter(function (d) {
      return !grouped[d.group];
    });
    if (orphans.length) {
      html += '<div class="tree-group"><p class="tree-group__title">' + esc(t("其他", "Other")) + "</p>";
      orphans.forEach(function (d) {
        html +=
          '<a class="tree-link' +
          (d.slug === state.slug ? " is-active" : "") +
          '" href="' +
          esc(urlFor(d.slug, "")) +
          '" data-doc-link="' +
          esc(d.slug) +
          '">' +
          '<span class="tree-link__label">' +
          esc(pick(d.title, L) || d.slug) +
          "</span></a>";
      });
      html += "</div>";
    }

    elTree.innerHTML = html || '<p class="tree-status">' + esc(t("目录为空", "No documents")) + "</p>";
    scrollActiveTreeLink();
  }

  function updateTreeActive(slug) {
    if (!elTree) return;
    Array.prototype.forEach.call(elTree.querySelectorAll("[data-doc-link]"), function (a) {
      if (!a.classList.contains("tree-link")) return;
      var on = a.getAttribute("data-doc-link") === slug;
      a.classList.toggle("is-active", on);
      if (on) a.setAttribute("aria-current", "page");
      else a.removeAttribute("aria-current");
    });
    scrollActiveTreeLink();
  }

  function scrollActiveTreeLink() {
    var active = elTree && elTree.querySelector(".tree-link.is-active");
    if (!active || !elTree.scrollHeight) return;
    var top = active.offsetTop - elTree.clientHeight / 2 + active.offsetHeight / 2;
    if (top > 0) elTree.scrollTop = top;
  }

  function showTreeError(err) {
    if (!elTree) return;
    elTree.innerHTML =
      '<p class="tree-status tree-status--error">' +
      esc(t("目录载入失败：", "Could not load navigation: ") + (err && err.message ? err.message : "")) +
      "</p>";
  }

  /* ================================================================== 状态 UI */
  function setLoading() {
    elContent.setAttribute("aria-busy", "true");
    elContent.classList.remove("is-entering");
    elContent.classList.add("is-loading");
    elContent.innerHTML =
      '<div class="doc-state doc-state--loading" data-state="loading">' +
      '<span class="doc-spinner" aria-hidden="true"></span>' +
      "<p>" +
      esc(t("正在载入文档…", "Loading document…")) +
      "</p></div>";
    renderToc([]);
    state.headings = [];
  }

  function showContentError(err, what) {
    elContent.setAttribute("aria-busy", "false");
    elContent.classList.remove("is-loading", "is-entering");
    var slug = state.slug || "";
    elContent.innerHTML =
      '<div class="doc-state doc-state--error" data-state="error" role="alert">' +
      '<span class="doc-state__title">' +
      esc(t("文档载入失败", "Failed to load this document")) +
      "</span>" +
      "<p>" +
      esc(t("请检查网络后重试。若问题持续，文档数据可能尚未生成。", "Check your connection and retry. If it persists the docs data may not be generated yet.")) +
      "</p>" +
      '<span class="doc-state__code">' +
      esc(String(what || "") + " · " + (err && err.message ? err.message : "unknown error")) +
      "</span>" +
      '<div class="doc-state__actions">' +
      '<button class="btn btn--primary btn--sm" type="button" data-retry>' +
      esc(t("重试", "Retry")) +
      "</button>" +
      '<a class="btn btn--ghost btn--sm" href="' +
      esc(urlFor(DEFAULT_SLUG, "")) +
      '" data-doc-link="' +
      esc(DEFAULT_SLUG) +
      '">' +
      esc(t("回到产品概览", "Go to overview")) +
      "</a>" +
      "</div></div>";

    var btn = elContent.querySelector("[data-retry]");
    if (btn) {
      btn.addEventListener("click", function () {
        if (slug) loadDoc(slug, { anchor: "" });
        else loadIndex();
      });
    }
    renderToc([]);
  }

  function showNotFound(slug) {
    elContent.setAttribute("aria-busy", "false");
    elContent.classList.remove("is-loading", "is-entering");
    elContent.innerHTML =
      '<div class="doc-state doc-state--empty" data-state="empty">' +
      '<span class="doc-state__title">' +
      esc(t("没有这个页面", "Page not found")) +
      "</span>" +
      "<p>" +
      esc(t("找不到 slug 为 ", "No document with the slug ") + "“" + esc(slug || "") + "”" + t(" 的文档。", " exists.")) +
      "</p>" +
      '<div class="doc-state__actions">' +
      '<a class="btn btn--primary btn--sm" href="' +
      esc(urlFor(DEFAULT_SLUG, "")) +
      '">' +
      esc(t("打开产品概览", "Open the overview")) +
      "</a></div></div>";
  }

  function showEmpty() {
    elContent.setAttribute("aria-busy", "false");
    elContent.classList.remove("is-loading", "is-entering");
    elContent.innerHTML =
      '<div class="doc-state doc-state--empty" data-state="empty">' +
      '<span class="doc-state__title">' +
      esc(t("文档还没有生成", "No documents yet")) +
      "</span>" +
      "<p>" +
      esc(t("文档数据（assets/data/docs/）为空。生成数据后刷新本页即可。", "The docs data (assets/data/docs/) is empty. Refresh after it has been generated.")) +
      "</p></div>";
  }

  /* ================================================================== 滚动 */
  function bindScroll() {
    var ticking = false;
    window.addEventListener(
      "scroll",
      function () {
        if (ticking) return;
        ticking = true;
        requestAnimationFrame(function () {
          ticking = false;
          updateProgress();
          updateSpy(false);
        });
      },
      { passive: true }
    );
    window.addEventListener("resize", function () {
      updateProgress();
      updateSpy(true);
    });
  }

  function updateProgress() {
    if (!elProgress) return;
    var doc = document.documentElement;
    var max = doc.scrollHeight - window.innerHeight;
    var ratio = max > 0 ? window.scrollY / max : 0;
    elProgress.style.width = Math.min(100, Math.max(0, ratio * 100)).toFixed(2) + "%";
  }

  function updateSpy(force) {
    var heads = state.headings;
    if (!heads || !heads.length) return;
    var line = headerH() + 130;
    var current = heads[0].id;

    for (var i = 0; i < heads.length; i++) {
      var h = heads[i];
      if (!h.el) continue;
      if (h.el.getBoundingClientRect().top <= line) current = h.id;
      else break;
    }

    // 滚到底部时强制高亮最后一节
    var atBottom = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4;
    if (atBottom) current = heads[heads.length - 1].id;

    if (force || current !== state.activeId) setActiveHeading(current);
  }

  /* ================================================================== 交互绑定 */
  function bindChrome() {
    /* 目录树 / 上下一页 / 正文内文档内链 */
    document.addEventListener("click", function (e) {
      if (e.defaultPrevented) return;
      var link = e.target.closest("[data-doc-link]");
      if (link && !link.classList.contains("search-hit")) {
        var slug = link.getAttribute("data-doc-link");
        if (!slug) return;
        e.preventDefault();
        closeDrawer();
        navigateDoc(slug, "");
        return;
      }
    });

    /* 回到顶部 */
    var toTop = document.querySelector("[data-to-top]");
    if (toTop) {
      toTop.addEventListener("click", function (e) {
        e.preventDefault();
        if (prefersReduced()) window.scrollTo(0, 0);
        else window.scrollTo({ top: 0, behavior: "smooth" });
      });
    }
  }

  function syncFwForTarget(slug) {
    var fw = fwForDoc(slug);
    if (fw !== state.fw) {
      state.fw = fw;
      syncFwSwitch();
      renderTree();
    }
  }

  function navigateDoc(slug, anchor) {
    syncFwForTarget(slug);
    if (slug === state.slug) {
      if (anchor) scrollToAnchor(anchor, true);
      else {
        if (prefersReduced()) window.scrollTo(0, 0);
        else window.scrollTo({ top: 0, behavior: "smooth" });
      }
      return;
    }
    loadDoc(slug, { push: true, anchor: anchor || "", resetScroll: !anchor });
  }

  function bindContentDelegates() {
    /* 正文内的站内链接（?doc=x#y）与锚点 */
    elContent.addEventListener("click", function (e) {
      var a = e.target.closest("a[href]");
      if (!a) return;
      if (a.classList.contains("doc-foot__edit")) return;
      var href = a.getAttribute("href");
      if (!href) return;

      if (href.charAt(0) === "?") {
        e.preventDefault();
        var q = href.slice(1);
        var hashAt = q.indexOf("#");
        var qs = hashAt >= 0 ? q.slice(0, hashAt) : q;
        var anchor = hashAt >= 0 ? q.slice(hashAt + 1) : "";
        var slug = "";
        try {
          slug = new URLSearchParams(qs).get("doc") || "";
        } catch (err) {
          slug = "";
        }
        if (SLUG_ALIASES[slug]) slug = SLUG_ALIASES[slug];
        if (!slug) return;
        navigateDoc(slug, anchor);
        return;
      }

      if (href.charAt(0) === "#" && href.length > 1) {
        e.preventDefault();
        scrollToAnchor(href.slice(1), true);
      }
    });

    /* TOC 点击 */
    [elTocList, elTocInlineList].forEach(function (ul) {
      if (!ul) return;
      ul.addEventListener("click", function (e) {
        var a = e.target.closest("[data-toc-id]");
        if (!a) return;
        e.preventDefault();
        scrollToAnchor(a.getAttribute("data-toc-id"), true);
        if (elTocInline) elTocInline.open = false;
      });
    });
  }

  /* ---------------------------------------------------------------- 抽屉 */
  /* 桌面端（>1024px）目录是固定栏，用收起/展开代替抽屉；小屏仍走抽屉 */
  function isWideNav() {
    return typeof window.matchMedia === "function" && window.matchMedia("(min-width: 1025px)").matches;
  }

  function setNavCollapsed(collapsed, opts) {
    if (!elShell) return;
    elShell.classList.toggle("is-nav-collapsed", !!collapsed);
    var toggle = document.querySelector("[data-sidebar-toggle]");
    var collapseBtn = document.querySelector("[data-sidebar-collapse]");
    if (toggle) toggle.setAttribute("aria-expanded", collapsed ? "false" : "true");
    if (collapseBtn) collapseBtn.setAttribute("aria-expanded", collapsed ? "false" : "true");
    try {
      window.localStorage.setItem(NAV_KEY, collapsed ? "1" : "0");
    } catch (err) {
      /* 隐私模式下写不进去，忽略即可 */
    }
    if (collapsed && opts && opts.focusToggle && toggle) toggle.focus({ preventScroll: true });
    if (!collapsed && opts && opts.focusCollapse && collapseBtn) collapseBtn.focus({ preventScroll: true });
  }

  function restoreNavCollapsed() {
    try {
      if (window.localStorage.getItem(NAV_KEY) === "1") setNavCollapsed(true);
    } catch (err) {
      /* 同上 */
    }
  }

  function bindDrawer() {
    var toggle = document.querySelector("[data-sidebar-toggle]");
    var closeBtn = document.querySelector("[data-sidebar-close]");
    var collapseBtn = document.querySelector("[data-sidebar-collapse]");
    if (toggle) {
      toggle.addEventListener("click", function () {
        if (isWideNav()) {
          setNavCollapsed(!elShell.classList.contains("is-nav-collapsed"));
          return;
        }
        if (state.drawerOpen) closeDrawer();
        else openDrawer();
      });
    }
    if (collapseBtn) {
      collapseBtn.addEventListener("click", function () {
        setNavCollapsed(true, { focusToggle: true });
      });
    }
    if (closeBtn) closeBtn.addEventListener("click", closeDrawer);
    if (elScrim) elScrim.addEventListener("click", closeDrawer);
    restoreNavCollapsed();
  }

  function openDrawer() {
    if (!elSidebar || state.drawerOpen) return;
    state.drawerOpen = true;
    elSidebar.classList.add("is-open");
    if (elScrim) elScrim.hidden = false;
    document.body.style.overflow = "hidden";
    var toggle = document.querySelector("[data-sidebar-toggle]");
    if (toggle) toggle.setAttribute("aria-expanded", "true");
    var first = elSidebar.querySelector(".tree-link");
    if (first) first.focus({ preventScroll: true });
  }

  function closeDrawer() {
    if (!state.drawerOpen) return;
    state.drawerOpen = false;
    if (elSidebar) elSidebar.classList.remove("is-open");
    if (elScrim) elScrim.hidden = true;
    document.body.style.overflow = "";
    var toggle = document.querySelector("[data-sidebar-toggle]");
    if (toggle) {
      toggle.setAttribute("aria-expanded", "false");
      toggle.focus({ preventScroll: true });
    }
  }

  /* ---------------------------------------------------------------- 灯箱 */
  function bindLightbox() {
    if (!elLightbox) return;
    var closeBtn = document.querySelector("[data-lightbox-close]");
    if (closeBtn) closeBtn.addEventListener("click", closeLightbox);
    elLightbox.addEventListener("click", function (e) {
      if (e.target === elLightbox) closeLightbox();
    });
  }

  function openLightbox(img) {
    if (!elLightbox) return;
    elLightboxImg.src = img.currentSrc || img.src;
    elLightboxImg.alt = img.getAttribute("alt") || "";
    if (elLightboxCap) {
      elLightboxCap.textContent = img.getAttribute("alt") || "";
      elLightboxCap.style.display = img.getAttribute("alt") ? "" : "none";
    }
    elLightbox.hidden = false;
    state.lightboxOpen = true;
    document.body.style.overflow = "hidden";
    var closeBtn = document.querySelector("[data-lightbox-close]");
    if (closeBtn) closeBtn.focus({ preventScroll: true });
  }

  function closeLightbox() {
    if (!state.lightboxOpen) return;
    state.lightboxOpen = false;
    elLightbox.hidden = true;
    elLightboxImg.removeAttribute("src");
    document.body.style.overflow = "";
  }

  /* ---------------------------------------------------------------- 键盘 */
  function bindKeyboard() {
    document.addEventListener("keydown", function (e) {
      var isK = (e.key === "k" || e.key === "K" || e.code === "KeyK") && (e.metaKey || e.ctrlKey);
      if (isK) {
        e.preventDefault();
        if (state.overlayOpen) closeSearch();
        else openSearch();
        return;
      }

      if (e.key === "Escape") {
        if (state.lightboxOpen) {
          e.preventDefault();
          closeLightbox();
          return;
        }
        if (state.overlayOpen) {
          e.preventDefault();
          closeSearch();
          return;
        }
        if (state.drawerOpen) {
          e.preventDefault();
          closeDrawer();
        }
      }
    });
  }

  function setKbdHint() {
    var mac = /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent || "");
    reduce("[data-kbd-hint]").forEach(function (k) {
      k.textContent = mac ? "⌘K" : "Ctrl K";
    });
    var closeKbd = document.querySelector(".search-close kbd");
    if (closeKbd) closeKbd.textContent = "Esc";
  }

  /* ================================================================== 搜索 */
  function bindSearch() {
    reduce("[data-search-open]").forEach(function (b) {
      b.addEventListener("click", openSearch);
    });
    var closeBtn = document.querySelector("[data-search-close]");
    if (closeBtn) closeBtn.addEventListener("click", closeSearch);

    if (elOverlay) {
      elOverlay.addEventListener("mousedown", function (e) {
        if (e.target === elOverlay) closeSearch();
      });
    }

    if (elInput) {
      elInput.addEventListener("input", function () {
        runSearch(elInput.value);
      });
      elInput.addEventListener("keydown", function (e) {
        if (e.key === "ArrowDown") {
          e.preventDefault();
          moveHit(1);
        } else if (e.key === "ArrowUp") {
          e.preventDefault();
          moveHit(-1);
        } else if (e.key === "Enter") {
          e.preventDefault();
          activateHit(state.hitIndex);
        } else if (e.key === "Escape") {
          e.preventDefault();
          closeSearch();
        } else if (e.key === "Tab") {
          // 简易焦点闭环
          var focusables = elOverlay.querySelectorAll("input, button");
          if (!focusables.length) return;
          var first = focusables[0];
          var last = focusables[focusables.length - 1];
          if (e.shiftKey && document.activeElement === first) {
            e.preventDefault();
            last.focus();
          } else if (!e.shiftKey && document.activeElement === last) {
            e.preventDefault();
            first.focus();
          }
        }
      });
    }
  }

  function openSearch() {
    if (!elOverlay || state.overlayOpen) return;
    state.overlayOpen = true;
    state.lastFocus = document.activeElement;
    elOverlay.hidden = false;
    document.body.style.overflow = "hidden";
    updateSearchLang();

    if (elInput) {
      elInput.value = "";
      elInput.setAttribute("aria-expanded", "true");
    }
    ensureSearchData().then(function () {
      if (state.overlayOpen) runSearch(elInput ? elInput.value : "");
    });
    if (elInput) {
      // 移动端键盘拉起时不打断滚动位置
      window.setTimeout(function () {
        elInput.focus({ preventScroll: true });
      }, 30);
    }
  }

  function closeSearch() {
    if (!elOverlay || !state.overlayOpen) return;
    state.overlayOpen = false;
    elOverlay.hidden = true;
    document.body.style.overflow = "";
    state.hitIndex = -1;
    if (elInput) elInput.setAttribute("aria-expanded", "false");
    if (state.lastFocus && state.lastFocus.focus) {
      state.lastFocus.focus({ preventScroll: true });
    }
  }

  function ensureSearchData() {
    if (state.search) return Promise.resolve(state.search);
    if (state.searchPromise) return state.searchPromise;

    state.searchLoading = true;
    state.searchPromise = doLoadSearch();
    return state.searchPromise;
  }

  function doLoadSearch() {
    state.searchError = null;
    showSearchLoading();

    return fetchJSON(DATA_BASE + "search.json")
      .then(function (raw) {
        var data = raw && typeof raw === "object" ? raw : {};
        // 契约：{zh:[...], en:[...]}；也容忍直接给一个数组
        if (Array.isArray(raw)) data = { zh: raw, en: raw };
        state.search = {
          zh: Array.isArray(data.zh) ? data.zh : [],
          en: Array.isArray(data.en) ? data.en : []
        };
        state.searchLoading = false;
        return state.search;
      })
      .catch(function (err) {
        state.searchLoading = false;
        state.searchPromise = null; // 允许重试
        state.searchError = err;
        return null;
      });
  }

  function updateSearchLang() {
    var L = lang();
    if (elSearchLang) elSearchLang.textContent = L.toUpperCase();
    if (elInput) {
      elInput.setAttribute(
        "placeholder",
        L === "en"
          ? "Search the docs… (e.g. PPS timing, firmware, wiring)"
          : "搜索文档…（例如：PPS 时序、固件烧录、接线）"
      );
    }
  }

  function showSearchLoading() {
    if (!elResults) return;
    elResults.innerHTML =
      '<div class="search-empty"><span class="doc-spinner" style="margin:0 auto 10px"></span><div>' +
      esc(t("正在载入检索索引…", "Loading search index…")) +
      "</div></div>";
  }

  function showSearchError(err) {
    if (!elResults) return;
    elResults.innerHTML =
      '<div class="search-empty"><div><strong>' +
      esc(t("搜索索引载入失败", "Could not load the search index")) +
      "</strong></div><span class=\"search-empty__hint\">" +
      esc(err && err.message ? err.message : "") +
      "</span></div>";
  }

  /* ---------------------------------------------------------- 打分与筛选 */
  function tokenize(q) {
    return String(q || "")
      .toLowerCase()
      .split(/\s+/)
      .filter(function (s) {
        return s.length > 0;
      });
  }

  function scoreEntry(entry, tokens) {
    var title = String(entry.title || "").toLowerCase();
    var docTitle = String(entry.docTitle || "").toLowerCase();
    var text = String(entry.text || "").toLowerCase();
    var score = 0;

    for (var i = 0; i < tokens.length; i++) {
      var tok = tokens[i];
      var inTitle = title.indexOf(tok) >= 0;
      var inDoc = docTitle.indexOf(tok) >= 0;
      var inText = text.indexOf(tok) >= 0;

      // 所有关键词必须命中（标题 / 文档名 / 正文任一）
      if (!inTitle && !inDoc && !inText) return -1;

      if (inTitle) {
        score += 120;
        if (title.indexOf(tok) === 0) score += 60; // 前缀命中
        if (title === tok) score += 80; // 完全等于小节标题
      }
      if (inDoc) score += 24;
      if (inText) {
        score += 20;
        // 出现次数加成（最多 5 次）
        var from = 0;
        var count = 0;
        while (count < 5) {
          var at = text.indexOf(tok, from);
          if (at < 0) break;
          count++;
          from = at + tok.length;
        }
        score += count * 6;
      }
    }

    if (entry.level === 2) score += 6; // 二级标题略优先
    return score;
  }

  function runSearch(rawQuery) {
    if (!elResults) return;
    var tokens = tokenize(rawQuery);
    state.hits = [];
    state.hitIndex = -1;

    if (state.searchError) {
      showSearchError(state.searchError);
      return;
    }
    if (!state.search) {
      if (state.searchLoading) showSearchLoading();
      return;
    }

    var pool = state.search[lang()] || [];
    if (!tokens.length) {
      renderSearchIdle();
      return;
    }

    var scored = [];
    for (var i = 0; i < pool.length; i++) {
      var entry = pool[i];
      if (!entry || typeof entry !== "object") continue;
      var s = scoreEntry(entry, tokens);
      if (s < 0) continue;
      scored.push({ entry: entry, score: s, order: i });
    }

    scored.sort(function (a, b) {
      if (b.score !== a.score) return b.score - a.score;
      return a.order - b.order;
    });
    scored = scored.slice(0, MAX_RESULTS);

    if (!scored.length) {
      renderSearchEmpty(rawQuery);
      return;
    }

    renderSearchResults(scored, tokens, rawQuery);
  }

  function renderSearchIdle() {
    elResults.innerHTML =
      '<div class="search-empty">' +
      esc(t("输入关键词开始搜索：标题命中优先于正文。", "Type to search — title matches rank above body text.")) +
      '<span class="search-empty__hint">' +
      esc(
        t(
          "多个关键词用空格分隔，需全部命中。",
          "Separate keywords with spaces; every keyword must match."
        )
      ) +
      "</span></div>";
  }

  function renderSearchEmpty(query) {
    elResults.innerHTML =
      '<div class="search-empty"><div>' +
      esc(t("没有找到与 ", "No results for ")) +
      "<strong>“" +
      esc(query) +
      "”</strong>" +
      esc(t(" 相关的内容", "")) +
      "</div><span class=\"search-empty__hint\">" +
      esc(t("试试更短的关键词，或换用中文 / 英文术语。", "Try a shorter keyword, or another term.")) +
      "</span></div>";
  }

  function renderSearchResults(scored, tokens, query) {
    elResults.innerHTML = "";
    var groups = [];
    var byDoc = {};

    scored.forEach(function (item) {
      var doc = item.entry.doc || "";
      if (!byDoc[doc]) {
        byDoc[doc] = {
          doc: doc,
          docTitle: item.entry.docTitle || (findDoc(doc) && pick(findDoc(doc).title, lang())) || doc,
          items: []
        };
        groups.push(byDoc[doc]);
      }
      byDoc[doc].items.push(item);
    });

    groups.forEach(function (g) {
      var sec = document.createElement("section");
      sec.className = "search-group";

      var head = document.createElement("p");
      head.className = "search-group__head";
      head.textContent = g.docTitle;
      sec.appendChild(head);

      g.items.forEach(function (item) {
        var entry = item.entry;
        var btn = document.createElement("a");
        btn.className = "search-hit";
        btn.href = urlFor(g.doc, entry.id || "", fwForDoc(g.doc));
        btn.setAttribute("role", "option");
        btn.setAttribute("aria-selected", "false");
        btn.dataset.doc = g.doc;
        btn.dataset.id = entry.id || "";
        btn.id = "search-hit-" + state.hits.length;

        var titleEl = document.createElement("span");
        titleEl.className = "search-hit__title";
        titleEl.appendChild(highlightNodes(entry.title || entry.id || "", tokens));
        btn.appendChild(titleEl);

        var path = document.createElement("span");
        path.className = "search-hit__path";
        path.textContent = g.docTitle + " › " + (entry.title || "");
        btn.appendChild(path);

        var snippet = document.createElement("span");
        snippet.className = "search-hit__snippet";
        snippet.appendChild(highlightNodes(makeSnippet(entry.text || "", tokens), tokens));
        btn.appendChild(snippet);

        var myIndex = state.hits.length;
        btn.addEventListener("click", function (ev) {
          // 站内跳转由脚本接管，保留中键 / Ctrl+点击开新标签的原生行为
          if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.button !== 0) return;
          ev.preventDefault();
          activateHit(myIndex);
        });
        btn.addEventListener("mousemove", function () {
          if (state.hitIndex !== myIndex) setHitIndex(myIndex, false);
        });

        sec.appendChild(btn);
        state.hits.push({ doc: g.doc, id: entry.id || "", el: btn });
      });

      elResults.appendChild(sec);
    });

    if (!state.hits.length) return;
    setHitIndex(0, false);
  }

  function highlightNodes(text, tokens) {
    var frag = document.createDocumentFragment();
    if (!text) return frag;
    if (!tokens || !tokens.length) {
      frag.appendChild(document.createTextNode(text));
      return frag;
    }
    var re;
    try {
      re = new RegExp("(" + tokens.map(escRe).join("|") + ")", "gi");
    } catch (e) {
      frag.appendChild(document.createTextNode(text));
      return frag;
    }
    var parts = String(text).split(re);
    parts.forEach(function (part, i) {
      if (!part) return;
      if (i % 2 === 1) {
        var mark = document.createElement("mark");
        mark.textContent = part;
        frag.appendChild(mark);
      } else {
        frag.appendChild(document.createTextNode(part));
      }
    });
    return frag;
  }

  function makeSnippet(text, tokens) {
    if (!text) return "";
    var low = text.toLowerCase();
    var best = -1;
    tokens.forEach(function (tok) {
      var at = low.indexOf(tok);
      if (at >= 0 && (best < 0 || at < best)) best = at;
    });
    if (best < 0) best = 0;
    var start = Math.max(0, best - 34);
    var end = Math.min(text.length, start + 150);
    var s = text.slice(start, end);
    return (start > 0 ? "…" : "") + s + (end < text.length ? "…" : "");
  }

  function setHitIndex(i, scroll) {
    if (!state.hits.length) return;
    i = (i + state.hits.length) % state.hits.length;
    state.hitIndex = i;
    state.hits.forEach(function (h, idx) {
      var on = idx === i;
      h.el.classList.toggle("is-active", on);
      h.el.setAttribute("aria-selected", on ? "true" : "false");
    });
    if (elInput) elInput.setAttribute("aria-activedescendant", state.hits[i].el.id);
    if (scroll !== false) {
      var el = state.hits[i].el;
      if (el.scrollIntoView) el.scrollIntoView({ block: "nearest" });
    }
  }

  function moveHit(delta) {
    if (!state.hits.length) return;
    setHitIndex(state.hitIndex < 0 ? (delta > 0 ? 0 : state.hits.length - 1) : state.hitIndex + delta, true);
  }

  function activateHit(i) {
    if (i == null || i < 0) i = state.hitIndex;
    var hit = state.hits[i];
    if (!hit) return;
    closeSearch();
    navigateDoc(hit.doc, hit.id || "");
  }

  /* ================================================================== 语言 */
  function onLangChange() {
    updateSearchLang();
    if (state.index) {
      // 目录与分钟数跟随语言；当前文档重新拉取对应语言片段
      var anchor = "";
      if (location.hash.length > 1) {
        try {
          anchor = decodeURIComponent(location.hash.slice(1));
        } catch (e) {
          anchor = location.hash.slice(1);
        }
      }
      renderTree();
      if (state.slug) {
        state.pendingAnchor = anchor;
        loadDoc(state.slug, { anchor: anchor, resetScroll: !anchor });
      }
    }
    if (state.overlayOpen && elInput) runSearch(elInput.value);
  }

  /* ================================================================== 启动 */
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
