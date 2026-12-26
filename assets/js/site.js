/* ==========================================================================
   InfiniteSenseLab — 站点通用脚本
   主题 / 语言 / 头部 / 入场动画 / 示波器动效 / 移动端菜单
   ========================================================================== */
(function () {
  "use strict";

  var doc = document.documentElement;
  var STORE_THEME = "isl.theme";
  var STORE_LANG = "isl.lang";

  /* ---------------- 主题 ---------------- */
  function applyTheme(theme) {
    doc.dataset.theme = theme;
    try {
      localStorage.setItem(STORE_THEME, theme);
    } catch (e) {}
    document.querySelectorAll("[data-theme-toggle]").forEach(function (btn) {
      btn.setAttribute("aria-pressed", theme === "dark" ? "true" : "false");
      btn.setAttribute(
        "aria-label",
        theme === "dark"
          ? btn.dataset.labelLight || "Switch to light theme"
          : btn.dataset.labelDark || "Switch to dark theme"
      );
    });
  }

  // 首屏内联脚本已决定主题，这里只同步控件状态
  applyTheme(doc.dataset.theme || "dark");

  document.addEventListener("click", function (e) {
    var toggle = e.target.closest("[data-theme-toggle]");
    if (toggle) {
      applyTheme(doc.dataset.theme === "dark" ? "light" : "dark");
    }
  });

  /* ---------------- 语言 ---------------- */
  function applyLang(lang) {
    doc.dataset.lang = lang;
    doc.lang = lang === "zh" ? "zh-CN" : "en";
    try {
      localStorage.setItem(STORE_LANG, lang);
    } catch (e) {}
    document.querySelectorAll("[data-lang-btn]").forEach(function (btn) {
      var on = btn.dataset.langBtn === lang;
      btn.setAttribute("aria-pressed", on ? "true" : "false");
    });
    document.querySelectorAll("[data-en-aria]").forEach(function (el) {
      if (el.dataset.zhAria === undefined) el.dataset.zhAria = el.getAttribute("aria-label") || "";
      el.setAttribute("aria-label", lang === "en" ? el.getAttribute("data-en-aria") : el.dataset.zhAria);
    });
    var body = document.body;
    if (body) {
      var t = body.getAttribute("data-title-" + lang);
      if (t) document.title = t;
    }
    document.dispatchEvent(new CustomEvent("isl:lang", { detail: { lang: lang } }));
  }

  document.addEventListener("click", function (e) {
    var btn = e.target.closest("[data-lang-btn]");
    if (btn) applyLang(btn.dataset.langBtn);
  });

  applyLang(doc.dataset.lang || "zh");

  /* ---------------- 头部滚动态 ---------------- */
  var header = document.querySelector(".site-header");
  function onScroll() {
    if (header) header.classList.toggle("is-stuck", window.scrollY > 8);
  }
  window.addEventListener("scroll", onScroll, { passive: true });
  onScroll();

  /* ---------------- 移动端菜单 ---------------- */
  var menuBtn = document.querySelector("[data-menu-toggle]");
  var mobileNav = document.querySelector("[data-mobile-nav]");
  if (menuBtn && mobileNav) {
    menuBtn.addEventListener("click", function () {
      var open = mobileNav.classList.toggle("is-open");
      menuBtn.setAttribute("aria-expanded", open ? "true" : "false");
      document.body.style.overflow = open ? "hidden" : "";
    });
    mobileNav.addEventListener("click", function (e) {
      if (e.target.closest("a")) {
        mobileNav.classList.remove("is-open");
        menuBtn.setAttribute("aria-expanded", "false");
        document.body.style.overflow = "";
      }
    });
  }

  /* ---------------- 进入视口动画 ---------------- */
  var revealEls = document.querySelectorAll(".reveal");
  if (revealEls.length) {
    if (!("IntersectionObserver" in window)) {
      revealEls.forEach(function (el) {
        el.classList.add("is-in");
      });
    } else {
      var io = new IntersectionObserver(
        function (entries) {
          entries.forEach(function (entry) {
            if (entry.isIntersecting) {
              entry.target.classList.add("is-in");
              io.unobserve(entry.target);
            }
          });
        },
        { rootMargin: "0px 0px -8% 0px", threshold: 0.08 }
      );
      revealEls.forEach(function (el) {
        io.observe(el);
      });
    }
  }

  /* ---------------- 示波器动效 ---------------- */
  var NS = "http://www.w3.org/2000/svg";

  function el(name, attrs) {
    var node = document.createElementNS(NS, name);
    for (var k in attrs) node.setAttribute(k, attrs[k]);
    return node;
  }

  var LANES = [
    { id: "CAM_1", sub: "20 Hz", n: 20, top: 58, color: "accent" },
    { id: "CAM_2", sub: "10 Hz", n: 10, top: 106, color: "accent" },
    { id: "IMU_2", sub: "200 Hz", n: 40, top: 154, color: "accent" },
    { id: "LIDAR", sub: "PPS 1 Hz", n: 1, top: 202, color: "accent-2" },
  ];

  function buildScope(host) {
    var W = 680;
    var LABEL_W = 74;
    var X0 = LABEL_W + 8;
    var X1 = W - 16;
    var SPAN = X1 - X0;
    var H = 252;
    var HIGHLIGHT = 16;
    var DUR = 4.2;

    var svg = el("svg", {
      viewBox: "0 0 " + W + " " + H,
      role: "img",
      "aria-label": host.getAttribute("aria-label") || "synchronized signal timing",
    });
    svg.classList.add("scope-svg");

    var defs = el("defs", {});
    var grad = el("linearGradient", { id: "ph-grad", x1: "0", y1: "0", x2: "0", y2: "1" });
    grad.appendChild(el("stop", { offset: "0", "stop-color": "var(--accent)", "stop-opacity": "0.0" }));
    grad.appendChild(el("stop", { offset: "0.5", "stop-color": "var(--accent)", "stop-opacity": "0.85" }));
    grad.appendChild(el("stop", { offset: "1", "stop-color": "var(--accent)", "stop-opacity": "0.0" }));
    defs.appendChild(grad);
    svg.appendChild(defs);

    // 竖向网格
    for (var g = 0; g <= 10; g++) {
      var gx = X0 + (SPAN * g) / 10;
      svg.appendChild(
        el("line", {
          x1: gx,
          y1: 30,
          x2: gx,
          y2: 226,
          stroke: "var(--border)",
          "stroke-width": g === 0 || g === 10 ? "1" : "0.6",
          "stroke-dasharray": g === 0 || g === 10 ? "" : "2 6",
          opacity: g === 0 || g === 10 ? "0.9" : "0.55",
        })
      );
      if (g % 2 === 0) {
        var tick = el("text", { x: gx, y: 244, "text-anchor": "middle", class: "scope-tick" });
        tick.textContent = (g / 10).toFixed(1);
        svg.appendChild(tick);
      }
    }
    var unit = el("text", { x: X1, y: 244, "text-anchor": "end", class: "scope-tick" });
    unit.textContent = "s";
    unit.setAttribute("x", X1 + 2);
    unit.setAttribute("text-anchor", "start");

    LANES.forEach(function (lane, li) {
      var base = lane.top + HIGHLIGHT;
      var spacing = SPAN / lane.n;
      var pulseW = Math.min(6, Math.max(2.4, spacing * 0.42));

      var label = el("text", { x: 10, y: lane.top + 12, class: "lane-label" });
      label.textContent = lane.id;
      svg.appendChild(label);

      var sub = el("text", { x: 10, y: lane.top + 24, class: "lane-sub" });
      sub.textContent = lane.sub;
      svg.appendChild(sub);

      svg.appendChild(
        el("line", {
          x1: X0,
          y1: base,
          x2: X1,
          y2: base,
          class: "lane-base",
        })
      );

      var d = "";
      for (var i = 0; i < lane.n; i++) {
        var px = X0 + i * spacing;
        var rise = Math.min(2, spacing * 0.12);
        d += (i === 0 ? "M" + px + " " + base : " L" + px + " " + base);
        d += " L" + (px + rise) + " " + lane.top;
        d += " L" + (px + rise + pulseW) + " " + lane.top;
        d += " L" + (px + rise * 2 + pulseW) + " " + base;
      }
      d += " L" + X1 + " " + base;
      svg.appendChild(el("path", { d: d, class: "lane-wave" }));

      // 高亮点：延迟跟随播放头
      for (var j = 0; j < lane.n; j++) {
        var cx = X0 + j * spacing + pulseW * 0.5;
        var rect = el("rect", {
          x: cx,
          y: lane.top - 1,
          width: Math.max(2, pulseW * 0.9),
          height: HIGHLIGHT,
          rx: 1.4,
          class: "lane-pulse" + (lane.color === "accent-2" ? " lane-pulse--pps" : ""),
        });
        rect.style.setProperty("--dur", DUR + "s");
        rect.style.setProperty("--d", ((j * spacing) / SPAN) * DUR + li * 0.001 + "s");
        svg.appendChild(rect);
      }
    });

    // 播放头
    var head = el("g", { class: "scope-playhead" });
    head.style.setProperty("--dur", DUR + "s");
    head.style.setProperty("--span", SPAN + "px");
    head.appendChild(
      el("rect", {
        x: X0,
        y: 30,
        width: 1.6,
        height: 196,
        fill: "url(#ph-grad)",
      })
    );
    head.appendChild(el("circle", { cx: X0 + 0.8, cy: 26, r: 3.4, fill: "var(--accent)" }));
    svg.appendChild(head);

    host.appendChild(svg);
  }

  document.querySelectorAll("[data-scope]").forEach(buildScope);

  /* ---------------- 滚动物理倾斜（产品主图） ---------------- */
  document.querySelectorAll("[data-tilt]").forEach(function (node) {
    var raf = null;
    node.addEventListener("pointermove", function (e) {
      if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      var r = node.getBoundingClientRect();
      var px = (e.clientX - r.left) / r.width - 0.5;
      var py = (e.clientY - r.top) / r.height - 0.5;
      if (raf) cancelAnimationFrame(raf);
      raf = requestAnimationFrame(function () {
        node.style.transform =
          "perspective(900px) rotateX(" + (-py * 7).toFixed(2) + "deg) rotateY(" + (px * 9).toFixed(2) + "deg)";
      });
    });
    node.addEventListener("pointerleave", function () {
      node.style.transform = "";
    });
  });

  /* ---------------- 年份 ---------------- */
  document.querySelectorAll("[data-year]").forEach(function (n) {
    n.textContent = new Date().getFullYear();
  });
})();
