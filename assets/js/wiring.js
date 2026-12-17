/* ==========================================================================
   InfiniteSenseLab — 接线图渲染器（V4 / V5 共用）
   - 数据：把 <body data-wiring-data="…json"> 指向的数据文件（V4 → wiring-v4.json，
     V5 → wiring-v5.json）；板框尺寸 / 端子默认摆位 / 槽位 / 板内丝印都从数据读
   - 支持在同一个画布上放置多个设备（点设备面板或预设组合），设备可拖动
   - 线缆使用 A* 正交最短路（避让板框与设备框），拖动时实时重排
   - 主题走 CSS 变量，双语由 isl:lang 事件驱动重绘；无外部依赖
   ========================================================================== */
(function () {
  "use strict";

  var DATA_URL_FALLBACK = "../../assets/data/wiring-v4.json";
  var VIEW = { w: 1560, h: 860 };   // 初始视窗（与原画布比例一致）
  var VB = { w: 2600, h: 1500 };    // 可拖动 / 可平移的世界范围
  var BOARD_HOME = { x: 460, y: 260 };
  var BOARD = { x: BOARD_HOME.x, y: BOARD_HOME.y, w: 520, h: 340, r: 24 };
  var CONN_PIN_GAP = 15;
  var CONN_ROW = 14;
  // 端子默认位置相对板框左上角的偏移（板框可整体拖动，坐标必须相对化）。
  // 这里的数组是 V4 的默认值，加载数据后会被 data.layout 覆盖（见 applyDataLayout）。
  var TOP_PORTS = [
    { id: "cam1", dx: 74 },
    { id: "cam2", dx: 161 },
    { id: "cam3", dx: 248 },
    { id: "cam4", dx: 335 },
    { id: "imu2", dx: 422 }
  ];
  var BOTTOM_PORTS = [
    { id: "ppsout1", dx: 130 },
    { id: "ppsout2", dx: 260 },
    { id: "ppsin", dx: 420 }
  ];
  var LEFT_PORTS = [];
  var RIGHT_PORTS = [
    { id: "pwr12", dy: 50 },
    { id: "typec", dy: 110 },
    { id: "eth", dy: 150 }
  ];

  var DEV_HEADER = 48;
  var DEV_ROW = 26;
  var DEV_PAD = 10;
  var DEV_W = 280;
  // 设备不能压在板框上的禁放区（板框可移动，所以每次现算）
  function dragExclude() {
    return {
      x: BOARD.x - 44, y: BOARD.y - 40,
      w: BOARD.w + 88, h: BOARD.h + 80
    };
  }
  // 槽位 → 共享端子（多台设备轮流占用）。同样会被 data.slots 覆盖。
  var SLOT_PORTS = {
    pwm: ["cam1", "cam2", "cam3", "cam4"],
    pps: ["ppsout1", "ppsout2"],
    fixed: []
  };

  // 板框尺寸、端子摆位、槽位都从数据读：换一块板（V5）不用改渲染器
  function applyDataLayout(d) {
    if (!d) return;
    var b = d.board || {};
    BOARD.w = b.w || BOARD.w;
    BOARD.h = b.h || BOARD.h;
    BOARD.r = b.r || BOARD.r;
    BOARD.x = BOARD_HOME.x;
    BOARD.y = BOARD_HOME.y;
    var ly = d.layout || {};
    if (ly.top) TOP_PORTS = ly.top;
    if (ly.bottom) BOTTOM_PORTS = ly.bottom;
    if (ly.left) LEFT_PORTS = ly.left;
    if (ly.right) RIGHT_PORTS = ly.right;
    if (d.slots) {
      SLOT_PORTS = { fixed: [] };
      Object.keys(d.slots).forEach(function (key) {
        if (Array.isArray(d.slots[key])) SLOT_PORTS[key] = d.slots[key].slice();
      });
    }
  }

  var ICONS = {
    camera: '<rect x="3" y="7" width="18" height="11" rx="2"/><circle cx="12" cy="12.5" r="3.2"/><path d="M8.2 7l1.4-2.2h4.8L15.8 7"/>',
    lidar: '<circle cx="12" cy="12" r="4.2"/><path d="M12 2.8v2.4M12 18.8v2.4M2.8 12h2.4M18.8 12h2.4M5.5 5.5l1.7 1.7M16.8 16.8l1.7 1.7M18.5 5.5l-1.7 1.7M7.2 16.8l-1.7 1.7"/>',
    gps: '<path d="M12 21V10"/><circle cx="12" cy="6.4" r="2.6"/><path d="M5.4 6.4a6.6 6.6 0 0 1 13.2 0"/><path d="M8.4 7.2a3.6 3.6 0 0 1 7.2 0"/>',
    imu: '<rect x="7" y="7" width="10" height="10" rx="1.6"/><path d="M9.5 3v3.4M14.5 3v3.4M9.5 17.6V21M14.5 17.6V21M3 9.5h3.4M3 14.5h3.4M17.6 9.5H21M17.6 14.5H21"/>',
    converter: '<path d="M3.5 8.2h16.5M16.5 4.6l3.5 3.6-3.5 3.6"/><path d="M20.5 15.8H4M7.5 12.2L4 15.8l3.5 3.6"/>',
    host: '<rect x="3.5" y="4.5" width="17" height="11" rx="1.8"/><path d="M2 19h20M9 15.5v3.5M15 15.5v3.5"/>',
    power: '<path d="M13 2.5L4.5 13.5H11l-.8 8L19.5 10.5H13l0-8Z"/>'
  };

  var data = null;
  var locale = (document.documentElement.dataset.lang || "zh");
  var reduceMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var state = {
    flow: !reduceMotion,
    labels: true,
    hoverNet: null,
    selectedNet: null,
    instances: [],
    seqCounters: {},
    positions: {},
    portPositions: {},
    rot: {},              // 设备旋转（顺时针 90° 的步数 0..3）
    selectedDev: null,    // 画布里选中的设备（选中后按 Tab 旋转）
    pan: { x: 0, y: 0 },
    sc: null,
    layout: null
  };
  var dragState = null;
  var portDragState = null;
  var boardDragState = null;
  var panState = null;

  function t(pair) {
    if (pair == null) return "";
    if (typeof pair === "string") return pair;
    return pair[locale] != null ? pair[locale] : (pair.zh != null ? pair.zh : pair.en || "");
  }
  function esc(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }
  function portById(id) { return data.ports.filter(function (p) { return p.id === id; })[0]; }
  function pinOf(obj, pinId) { return obj.pins.filter(function (p) { return p.id === pinId; })[0]; }
  function devOf(sc, id) { return sc.devices.filter(function (d) { return d.id === id; })[0]; }
  function scenarioById(id) { return data.scenarios.filter(function (s) { return s.id === id; })[0]; }
  function templateById(id) { return data.templates.filter(function (tp) { return tp.id === id; })[0]; }
  function devHeight(dev) {
    var maxRow = 0;
    dev.pins.forEach(function (p) { maxRow = Math.max(maxRow, p.row || 0); });
    return DEV_HEADER + (maxRow + 1) * DEV_ROW + DEV_PAD;
  }
  /* 设备旋转：state.rot[devId] = 顺时针 90° 的步数（0..3）。
     卡片竖版尺寸固定为 DEV_W × devHeight()，旋转后宽高互换，内容整体绕中心转。 */
  var SIDE_CW = { left: "top", top: "right", right: "bottom", bottom: "left" };
  function rotOf(id) { return ((state.rot[id] || 0) % 4 + 4) % 4; }
  function rotateSide(side, rot) {
    var s = side;
    for (var i = 0; i < rot; i++) s = SIDE_CW[s] || s;
    return s;
  }
  // 把竖版卡片坐标里的点绕中心顺时针转 rot 个 90°，换算到旋转后（可能横版）的框内
  function rotateLocal(px, py, bw, bh, rot) {
    var dx = px - bw / 2, dy = py - bh / 2;
    for (var i = 0; i < rot; i++) { var nx = -dy; dy = dx; dx = nx; }
    return { x: dx + (rot % 2 ? bh : bw) / 2, y: dy + (rot % 2 ? bw : bh) / 2 };
  }
  function rectsIntersect(a, b) {
    return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
  }
  function clone(obj) {
    var out = {};
    Object.keys(obj).forEach(function (k) { out[k] = obj[k]; });
    return out;
  }

  /* -------------------------------------------------------- template model */
  function scenarioPorts(sc) {
    var seen = {}, out = [];
    sc.links.forEach(function (l) {
      ["from", "to"].forEach(function (k) {
        var ep = l[k];
        if (ep && ep.port && !seen[ep.port]) { seen[ep.port] = true; out.push(ep.port); }
      });
    });
    return out;
  }

  // 模板的 slot 若在 SLOT_PORTS 里（pwm / pps / io …）就是共享端子槽位，多台设备轮流占用；
  // 否则（fixed）按场景里写死的端口。
  function slotPortsOf(tpl) {
    if (!tpl || !tpl.slot) return null;
    var list = SLOT_PORTS[tpl.slot];
    return list && list.length ? list : null;
  }

  function slotPorts(tpl) {
    var shared = slotPortsOf(tpl);
    if (shared) return shared;
    return scenarioPorts(scenarioById(tpl.scenario));
  }

  function usedPortsFor(instances) {
    var used = {};
    instances.forEach(function (inst) {
      var tpl = templateById(inst.templateId);
      if (!tpl) return;
      scenarioPorts(scenarioById(tpl.scenario)).forEach(function (p) {
        used[inst.portMap[p] || p] = true;
      });
    });
    return used;
  }

  function templateAvailability(tpl) {
    var used = usedPortsFor(state.instances);
    var shared = slotPortsOf(tpl);
    if (shared) {
      var free = shared.filter(function (p) { return !used[p]; });
      return { free: free.length, port: free[0] || null };
    }
    var req = slotPorts(tpl);
    var ok = req.every(function (p) { return !used[p]; });
    return { free: ok ? 1 : 0, port: ok ? req[0] || null : null };
  }

  function addInstanceInternal(templateId) {
    var tpl = templateById(templateId);
    if (!tpl) return null;
    var count = state.instances.filter(function (i) { return i.templateId === templateId; }).length;
    if (count >= tpl.max) return null;
    var av = templateAvailability(tpl);
    if (!av.free) return null;
    var seq = (state.seqCounters[templateId] || 0) + 1;
    state.seqCounters[templateId] = seq;
    var uid = templateId + "#" + seq;
    var src = scenarioById(tpl.scenario);
    var req = scenarioPorts(src);
    var portMap = {};
    if (slotPortsOf(tpl)) {
      var groupPorts = slotPorts(tpl);
      req.forEach(function (p) {
        if (groupPorts.indexOf(p) >= 0) portMap[p] = av.port;
      });
    } else {
      req.forEach(function (p) { portMap[p] = p; });
    }
    var inst = { uid: uid, templateId: templateId, seq: seq, portMap: portMap };
    state.instances.push(inst);
    return inst;
  }

  function removeLastInstance(templateId) {
    for (var i = state.instances.length - 1; i >= 0; i--) {
      if (state.instances[i].templateId === templateId) {
        var inst = state.instances.splice(i, 1)[0];
        var tpl = templateById(templateId);
        var src = scenarioById(tpl.scenario);
        src.devices.forEach(function (d) { delete state.positions[inst.uid + ":" + d.id]; });
        return true;
      }
    }
    return false;
  }

  function buildCanvasScenario() {
    var devices = [], links = [], notes = [], seenNotes = {}, usedTpl = {};
    state.instances.forEach(function (inst) {
      var tpl = templateById(inst.templateId);
      var src = scenarioById(tpl.scenario);
      var idMap = {};
      src.devices.forEach(function (d) {
        var nid = inst.uid + ":" + d.id;
        idMap[d.id] = nid;
        var copy = clone(d);
        copy.id = nid;
        copy._uid = inst.uid;
        if (tpl.max > 1) {
          copy.title = {
            zh: (d.title.zh || d.title) + " " + inst.seq,
            en: (d.title.en || d.title) + " " + inst.seq
          };
        }
        devices.push(copy);
      });
      function mapEp(ep) {
        var c = clone(ep);
        if (c.port) c.port = inst.portMap[c.port] || c.port;
        if (c.dev) c.dev = idMap[c.dev] || c.dev;
        return c;
      }
      src.links.forEach(function (link) {
        var copy = clone(link);
        copy.from = mapEp(link.from);
        copy.to = mapEp(link.to);
        copy.net = inst.uid + ":" + link.net;
        links.push(copy);
      });
      if (!usedTpl[inst.templateId]) {
        usedTpl[inst.templateId] = true;
        (src.notes || []).forEach(function (note) {
          var key = note.zh || note;
          if (!seenNotes[key]) { seenNotes[key] = true; notes.push(note); }
        });
      }
    });

    // 第二遍：各设备 → 上位机（主机）的数据连线。
    var hostInst = null;
    state.instances.forEach(function (inst) {
      var tpl = templateById(inst.templateId);
      if (tpl && tpl.role === "host") hostInst = inst;
    });
    if (hostInst) {
      var hostTpl = templateById(hostInst.templateId);
      var hostSrc = scenarioById(hostTpl.scenario);
      var hostDef = hostSrc && hostSrc.devices.length ? hostSrc.devices[0] : null;
      if (hostDef) {
        var hostDevId = hostInst.uid + ":" + hostDef.id;
        var usedHostPins = {};
        links.forEach(function (l) {
          if (l.to.dev === hostDevId) usedHostPins[l.to.pin] = true;
          if (l.from.dev === hostDevId) usedHostPins[l.from.pin] = true;
        });
        state.instances.forEach(function (inst) {
          if (inst === hostInst) return;
          var tpl = templateById(inst.templateId);
          var hl = tpl && tpl.hostLink;
          if (!hl) return;
          var pool = (hostDef.pins || []).filter(function (p) { return p.pool === hl.pool; });
          if (!pool.length) return;
          var chosen = null, i;
          for (i = 0; i < pool.length; i++) {
            if (!usedHostPins[pool[i].id]) { chosen = pool[i]; break; }
          }
          if (!chosen) chosen = pool[pool.length - 1];
          usedHostPins[chosen.id] = true;
          links.push({
            from: { dev: inst.uid + ":" + hl.dev, pin: hl.pin },
            to: { dev: hostDevId, pin: chosen.id },
            kind: hl.kind || "data",
            net: inst.uid + ":" + (hl.net || "host_data"),
            dir: hl.dir || "both",
            label: hl.label,
            note: hl.note,
            optional: !!hl.optional
          });
        });
      }
    }
    return {
      id: "canvas",
      title: { zh: "多设备接线画布", en: "Multi-device wiring canvas" },
      lead: { zh: "", en: "" },
      devices: devices,
      links: links,
      notes: notes
    };
  }

  /* ------------------------------------------------------------------ layout */
  function portSide(id) {
    var i;
    for (i = 0; i < TOP_PORTS.length; i++) if (TOP_PORTS[i].id === id) return "top";
    for (i = 0; i < BOTTOM_PORTS.length; i++) if (BOTTOM_PORTS[i].id === id) return "bottom";
    for (i = 0; i < LEFT_PORTS.length; i++) if (LEFT_PORTS[i].id === id) return "left";
    for (i = 0; i < RIGHT_PORTS.length; i++) if (RIGHT_PORTS[i].id === id) return "right";
    return null;
  }

  function portSize(port, side) {
    if (side === "top" || side === "bottom") {
      return { w: port.pins.length * CONN_PIN_GAP + 16, h: 28 };
    }
    return { w: 28, h: port.pins.length * CONN_ROW + 12 };
  }

  function defaultPortCenter(id) {
    var port = portById(id);
    var side = portSide(id);
    if (!port || !side) return null;
    var sz = portSize(port, side);
    if (side === "top") {
      var tp = TOP_PORTS.filter(function (x) { return x.id === id; })[0];
      return { x: BOARD.x + tp.dx, y: BOARD.y + 10 + sz.h / 2 };
    }
    if (side === "bottom") {
      var bp = BOTTOM_PORTS.filter(function (x) { return x.id === id; })[0];
      return { x: BOARD.x + bp.dx, y: BOARD.y + BOARD.h - 38 + sz.h / 2 };
    }
    if (side === "left") {
      var lp = LEFT_PORTS.filter(function (x) { return x.id === id; })[0];
      return { x: BOARD.x + 10 + sz.w / 2, y: BOARD.y + lp.dy + sz.h / 2 };
    }
    var rp = RIGHT_PORTS.filter(function (x) { return x.id === id; })[0];
    return { x: BOARD.x + BOARD.w - 38 + sz.w / 2, y: BOARD.y + rp.dy + sz.h / 2 };
  }

  function portState(id) {
    var p = state.portPositions[id];
    if (p && p.side) return p;
    var side = portSide(id);
    var c = p ? { x: p.x, y: p.y } : defaultPortCenter(id);
    if (!c || !side) return null;
    return { side: side, x: c.x, y: c.y };
  }

  function portSideOf(id) {
    var p = state.portPositions[id];
    return p && p.side ? p.side : portSide(id);
  }

  function portCenter(id) {
    var st = portState(id);
    return st ? { x: st.x, y: st.y } : null;
  }

  // 端子可以沿整个板框一周移动：把指针位置投影到最近的一条板边
  function clampPortCenter(id, cx, cy) {
    var port = portById(id);
    if (!port) return null;
    var curSide = portSideOf(id);
    var hsz = portSize(port, "top");
    var vsz = portSize(port, "right");
    var yTop = BOARD.y + 10 + hsz.h / 2;
    var yBot = BOARD.y + BOARD.h - 38 + hsz.h / 2;
    var xLeft = BOARD.x + 38 - vsz.w / 2;
    var xRight = BOARD.x + BOARD.w - 38 + vsz.w / 2;
    var lx = BOARD.x + 18 + hsz.w / 2;
    var rx = BOARD.x + BOARD.w - 18 - hsz.w / 2;
    var ty = BOARD.y + 18 + vsz.h / 2;
    var by = BOARD.y + BOARD.h - 18 - vsz.h / 2;
    function cl(v, lo, hi) { return Math.min(Math.max(v, lo), Math.max(lo, hi)); }
    var best = null;
    function consider(side, px, py) {
      var d = Math.sqrt((cx - px) * (cx - px) + (cy - py) * (cy - py));
      if (side === curSide) d -= 18; // 当前边优先，拐角处不来回跳
      if (!best || d < best.d) best = { d: d, side: side, x: px, y: py };
    }
    consider("top", cl(cx, lx, rx), yTop);
    consider("bottom", cl(cx, lx, rx), yBot);
    consider("left", xLeft, cl(cy, ty, by));
    consider("right", xRight, cl(cy, ty, by));

    // 同一条板边上的其它端子要避让，不允许叠在一起
    var span = best.side === "top" || best.side === "bottom";
    var myHalf = (span ? hsz.w : vsz.h) / 2;
    var lo = span ? lx : ty;
    var hi = span ? rx : by;
    var occ = [];
    allPortIds().forEach(function (oid) {
      if (oid === id) return;
      var ost = portState(oid);
      if (!ost || ost.side !== best.side) return;
      var oposz = portSize(portById(oid), best.side);
      var ohalf = (span ? oposz.w : oposz.h) / 2;
      var oc = span ? ost.x : ost.y;
      occ.push({ lo: oc - ohalf - 12, hi: oc + ohalf + 12 });
    });
    var t = span ? best.x : best.y;
    function hits(v) {
      for (var i = 0; i < occ.length; i++) if (v + myHalf > occ[i].lo && v - myHalf < occ[i].hi) return true;
      return false;
    }
    if (hits(t)) {
      var cands = [];
      occ.forEach(function (o) { cands.push(o.lo - myHalf); cands.push(o.hi + myHalf); });
      cands = cands.filter(function (v) { return v >= lo && v <= hi && !hits(v); });
      cands.sort(function (a, b) { return Math.abs(a - t) - Math.abs(b - t); });
      if (cands.length) t = cands[0];
    }
    if (span) best.x = t; else best.y = t;
    return {
      side: best.side,
      x: Math.round(best.x * 10) / 10,
      y: Math.round(best.y * 10) / 10
    };
  }

  function allPortIds() {
    return TOP_PORTS.map(function (t) { return t.id; })
      .concat(BOTTOM_PORTS.map(function (b) { return b.id; }))
      .concat(LEFT_PORTS.map(function (l) { return l.id; }))
      .concat(RIGHT_PORTS.map(function (r) { return r.id; }));
  }

  function buildPortGeom() {
    var geom = {};
    allPortIds().forEach(function (id) {
      var port = portById(id);
      if (!port) return;
      var st = portState(id);
      if (!st) return;
      var side = st.side;
      var sz = portSize(port, side);
      var n = port.pins.length;
      if (side === "top" || side === "bottom") {
        var w = sz.w, h = sz.h;
        var cx = st.x;
        var y = side === "top" ? BOARD.y + 10 : BOARD.y + BOARD.h - 38;
        var pinY = y + 14;
        var startX = cx - (n - 1) * CONN_PIN_GAP / 2;
        geom[id] = {
          id: id, port: port, side: side,
          x: cx - w / 2, y: y, w: w, h: h,
          pins: port.pins.map(function (pin, idx) {
            return { id: pin.id, pin: pin, x: startX + idx * CONN_PIN_GAP, y: pinY };
          }),
          nameX: cx,
          nameY: side === "top" ? y + h + 14 : y - 8,
          nameAnchor: "middle"
        };
        return;
      }
      var vx = st.x - sz.w / 2;
      var vy = st.y - sz.h / 2;
      geom[id] = {
        id: id, port: port, side: side,
        x: vx, y: vy, w: sz.w, h: sz.h,
        pins: port.pins.map(function (pin, idx) {
          return { id: pin.id, pin: pin, x: vx + 14, y: vy + 13 + idx * CONN_ROW };
        }),
        nameX: side === "left" ? BOARD.x + 8 : BOARD.x + BOARD.w - 8,
        nameY: vy - 6,
        nameAnchor: side === "left" ? "start" : "end"
      };
    });
    return geom;
  }

  function findFreeSpot(w, h, placed, pref) {
    function ok(x, y) {
      x = Math.round(x); y = Math.round(y);
      if (x < 8 || y < 8 || x + w > VB.w - 8 || y + h > VB.h - 8) return null;
      var r = { x: x, y: y, w: w, h: h };
      if (rectsIntersect(r, dragExclude())) return null;
      for (var i = 0; i < placed.length; i++) {
        var p = placed[i];
        if (rectsIntersect(r, { x: p.x - 36, y: p.y - 36, w: p.w + 72, h: p.h + 72 })) return null;
      }
      return r;
    }
    function scanH(y) {
      if (y < 8) return null;
      for (var x = 16; x <= VB.w - w - 16; x += 12) {
        var r = ok(x, y);
        if (r) return r;
      }
      return null;
    }
    function scanV(x, y0) {
      for (var y = (y0 || 16); y <= VB.h - h - 16; y += 12) {
        var r = ok(x, y);
        if (r) return r;
      }
      return null;
    }
    var order = [];
    if (pref === "top" || pref === "bottom" || pref === "right" || pref === "left") order.push(pref);
    ["right", "left", "bottom", "top"].forEach(function (r) { if (order.indexOf(r) < 0) order.push(r); });
    for (var i = 0; i < order.length; i++) {
      var res = null;
      if (order[i] === "right") res = scanV(BOARD.x + BOARD.w + 96, BOARD.y);
      else if (order[i] === "left") res = scanV(BOARD.x - 96 - w, 16);
      else if (order[i] === "bottom") res = scanH(BOARD.y + BOARD.h + 70);
      else if (order[i] === "top") res = scanH(BOARD.y - 70 - h);
      if (res) return res;
    }
    return { x: 8, y: 8 };
  }

  function computeLayout(sc) {
    var geom = buildPortGeom();
    var boardPins = {};
    var activePorts = {};
    sc.links.forEach(function (l) {
      if (l.from.port) activePorts[l.from.port] = true;
      if (l.to.port) activePorts[l.to.port] = true;
    });
    Object.keys(geom).forEach(function (id) {
      geom[id].pins.forEach(function (pin, idx) {
        boardPins["b:" + id + "." + pin.id] = {
          key: "b:" + id + "." + pin.id, x: pin.x, y: pin.y,
          side: geom[id].side, portId: id, pinIndex: idx
        };
      });
    });

    // 设备默认放在它接入的板边一侧（顶边器件放板卡上方，底边器件放下方，右侧器件放右边）
    var devPref = {};
    sc.links.forEach(function (l) {
      var portEp = l.from.port ? l.from : (l.to.port ? l.to : null);
      var devEp = l.from.dev ? l.from : (l.to.dev ? l.to : null);
      if (portEp && devEp) {
        var side = geom[portEp.port] ? geom[portEp.port].side : null;
        if (side && !devPref[devEp.dev]) devPref[devEp.dev] = side;
      }
    });
    // 二级设备继承上一级的默认方位
    var changed = true;
    while (changed) {
      changed = false;
      sc.links.forEach(function (l) {
        if (l.from.dev && l.to.dev) {
          if (devPref[l.from.dev] && !devPref[l.to.dev]) { devPref[l.to.dev] = devPref[l.from.dev]; changed = true; }
          if (devPref[l.to.dev] && !devPref[l.from.dev]) { devPref[l.from.dev] = devPref[l.to.dev]; changed = true; }
        }
      });
    }

    var devs = {};
    var placedRects = [];
    sc.devices.forEach(function (dev) {
      var bw = DEV_W, bh = devHeight(dev);
      var rot = rotOf(dev.id);
      var w = rot % 2 ? bh : bw, h = rot % 2 ? bw : bh;
      var pos = state.positions[dev.id];
      if (!pos) {
        pos = findFreeSpot(w, h, placedRects, devPref[dev.id]);
        state.positions[dev.id] = pos;
      }
      devs[dev.id] = { id: dev.id, dev: dev, x: pos.x, y: pos.y, w: w, h: h, bw: bw, bh: bh, rot: rot };
      placedRects.push(devs[dev.id]);
    });

    var boardCenterX = BOARD.x + BOARD.w / 2;
    var devSides = {};
    Object.keys(devs).forEach(function (id) {
      var hasSplit = devs[id].dev.pins.some(function (p) { return p.side === "right"; });
      if (!hasSplit) {
        devSides[id] = (devs[id].x + devs[id].w / 2 < boardCenterX) ? "right" : "left";
      }
    });

    var devPins = {};
    Object.keys(devs).forEach(function (id) {
      var dr = devs[id];
      var rot = dr.rot || 0;
      dr.dev.pins.forEach(function (pin) {
        var baseSide = devSides[id] || pin.side || "left";
        var by = DEV_HEADER + (pin.row || 0) * DEV_ROW + DEV_ROW / 2;
        var p = rotateLocal(baseSide === "left" ? 0 : dr.bw, by, dr.bw, dr.bh, rot);
        devPins["d:" + id + "." + pin.id] = {
          key: "d:" + id + "." + pin.id,
          x: dr.x + p.x,
          y: dr.y + p.y,
          side: rotateSide(baseSide, rot),
          devId: id
        };
      });
    });

    function resolve(ep) {
      if (ep.port) return boardPins["b:" + ep.port + "." + ep.pin];
      return devPins["d:" + ep.dev + "." + ep.pin];
    }

    var pinNets = {};
    var links = sc.links.map(function (link, index) {
      var a = resolve(link.from);
      var b = resolve(link.to);
      [a.key, b.key].forEach(function (key) {
        if (!pinNets[key]) pinNets[key] = [];
        if (pinNets[key].indexOf(link.net) === -1) pinNets[key].push(link.net);
      });
      return { link: link, index: index, a: a, b: b };
    });

    return { geom: geom, devs: devs, devSides: devSides, links: links, pinNets: pinNets, activePorts: activePorts };
  }

  /* --------------------------------------------------------------- geometry */
  function simplifyPoints(points) {
    var out = [];
    points.forEach(function (p) {
      var last = out[out.length - 1];
      if (!last || Math.abs(last.x - p.x) > 0.05 || Math.abs(last.y - p.y) > 0.05) out.push({ x: p.x, y: p.y });
    });
    if (out.length < 3) return out;
    var res = [out[0]];
    for (var i = 1; i < out.length - 1; i++) {
      var prev = res[res.length - 1], cur = out[i], next = out[i + 1];
      var colX = Math.abs(prev.x - cur.x) < 0.05 && Math.abs(cur.x - next.x) < 0.05;
      var colY = Math.abs(prev.y - cur.y) < 0.05 && Math.abs(cur.y - next.y) < 0.05;
      if (!colX && !colY) res.push(cur);
    }
    res.push(out[out.length - 1]);
    return res;
  }

  function roundedPath(points, radius) {
    var pts = simplifyPoints(points);
    if (pts.length < 2) return "";
    var d = "M" + pts[0].x.toFixed(1) + "," + pts[0].y.toFixed(1);
    for (var i = 1; i < pts.length - 1; i++) {
      var p0 = pts[i - 1], p1 = pts[i], p2 = pts[i + 1];
      var v1x = p1.x - p0.x, v1y = p1.y - p0.y;
      var v2x = p2.x - p1.x, v2y = p2.y - p1.y;
      var l1 = Math.sqrt(v1x * v1x + v1y * v1y);
      var l2 = Math.sqrt(v2x * v2x + v2y * v2y);
      if (l1 < 1 || l2 < 1) { d += " L" + p1.x.toFixed(1) + "," + p1.y.toFixed(1); continue; }
      var rr = Math.min(radius, l1 / 2, l2 / 2);
      var ax = p1.x - v1x / l1 * rr, ay = p1.y - v1y / l1 * rr;
      var bx = p1.x + v2x / l2 * rr, by = p1.y + v2y / l2 * rr;
      d += " L" + ax.toFixed(1) + "," + ay.toFixed(1) + " Q" + p1.x.toFixed(1) + "," + p1.y.toFixed(1) + " " + bx.toFixed(1) + "," + by.toFixed(1);
    }
    var last = pts[pts.length - 1];
    d += " L" + last.x.toFixed(1) + "," + last.y.toFixed(1);
    return d;
  }

  function escapePoint(pin, side, dist) {
    if (side === "left") return { x: pin.x - dist, y: pin.y };
    if (side === "right") return { x: pin.x + dist, y: pin.y };
    if (side === "top") return { x: pin.x, y: pin.y - dist };
    return { x: pin.x, y: pin.y + dist };
  }

  function endpointEscape(pin, ep) {
    if (ep.key.charAt(0) === "b") {
      if (ep.side === "top") return { x: pin.x, y: BOARD.y - 18 };
      if (ep.side === "bottom") return { x: pin.x, y: BOARD.y + BOARD.h + 18 };
      if (ep.side === "right") return { x: BOARD.x + BOARD.w + 18, y: pin.y };
      if (ep.side === "left") return { x: BOARD.x - 18, y: pin.y };
    }
    return escapePoint(pin, ep.side, 16);
  }

  function buildObstacles(layout) {
    var obs = [{ x: BOARD.x - 10, y: BOARD.y - 10, w: BOARD.w + 20, h: BOARD.h + 20 }];
    Object.keys(layout.devs).forEach(function (id) {
      var r = layout.devs[id];
      obs.push({ x: r.x - 10, y: r.y - 10, w: r.w + 20, h: r.h + 20 });
    });
    return obs;
  }

  function segmentBlocked(x1, y1, x2, y2, obstacles) {
    var eps = 0.05;
    for (var i = 0; i < obstacles.length; i++) {
      var o = obstacles[i];
      if (Math.abs(y1 - y2) < eps) {
        if (y1 > o.y + eps && y1 < o.y + o.h - eps &&
            Math.max(x1, x2) > o.x + eps && Math.min(x1, x2) < o.x + o.w - eps) return true;
      } else {
        if (x1 > o.x + eps && x1 < o.x + o.w - eps &&
            Math.max(y1, y2) > o.y + eps && Math.min(y1, y2) < o.y + o.h - eps) return true;
      }
    }
    return false;
  }

  function wirePenalty(x1, y1, x2, y2, used) {
    var eps = 0.5, total = 0;
    var isH = Math.abs(y1 - y2) < eps;
    for (var i = 0; i < used.length; i++) {
      var s = used[i];
      var sH = Math.abs(s.y1 - s.y2) < eps;
      if (isH && sH && Math.abs(y1 - s.y1) < eps) {
        var lo = Math.max(Math.min(x1, x2), Math.min(s.x1, s.x2));
        var hi = Math.min(Math.max(x1, x2), Math.max(s.x1, s.x2));
        if (hi > lo + eps) total += 50 + (hi - lo) * 4;
      } else if (!isH && !sH && Math.abs(x1 - s.x1) < eps) {
        var lo2 = Math.max(Math.min(y1, y2), Math.min(s.y1, s.y2));
        var hi2 = Math.min(Math.max(y1, y2), Math.max(s.y1, s.y2));
        if (hi2 > lo2 + eps) total += 50 + (hi2 - lo2) * 4;
      } else if (isH !== sH) {
        // 垂直交叉：优先减少交叉点
        var hx1, hx2, hy, vx, vy1, vy2;
        if (isH) {
          hx1 = Math.min(x1, x2); hx2 = Math.max(x1, x2); hy = y1;
          vx = s.x1; vy1 = Math.min(s.y1, s.y2); vy2 = Math.max(s.y1, s.y2);
        } else {
          hx1 = Math.min(s.x1, s.x2); hx2 = Math.max(s.x1, s.x2); hy = s.y1;
          vx = x1; vy1 = Math.min(y1, y2); vy2 = Math.max(y1, y2);
        }
        if (vx > hx1 + eps && vx < hx2 - eps && hy > vy1 + eps && hy < vy2 - eps) total += 22;
      }
    }
    return total;
  }

  function heapPush(heap, node, f, g) {
    heap.push({ node: node, f: f, g: g });
    var i = heap.length - 1;
    while (i > 0) {
      var p = (i - 1) >> 1;
      if (heap[p].f <= heap[i].f) break;
      var tmp = heap[p]; heap[p] = heap[i]; heap[i] = tmp;
      i = p;
    }
  }
  function heapPop(heap) {
    var top = heap[0], last = heap.pop();
    if (heap.length) {
      heap[0] = last;
      var i = 0;
      for (;;) {
        var l = i * 2 + 1, r = l + 1, sm = i;
        if (l < heap.length && heap[l].f < heap[sm].f) sm = l;
        if (r < heap.length && heap[r].f < heap[sm].f) sm = r;
        if (sm === i) break;
        var tmp = heap[sm]; heap[sm] = heap[i]; heap[i] = tmp;
        i = sm;
      }
    }
    return top;
  }

  // far：这条线的「设备端」端点——拐弯越靠近设备端越好（贴板子的拐弯很丑，尽量晚拐）
  // startDir / endDir：出板段、进设备段的走向（1 横 2 竖），用来给两端拐弯也计费
  function gridRoute(start, goal, obstacles, usedSegs, far, startDir, endDir) {
    var xsSet = {}, ysSet = {};
    function addX(v) { xsSet[Math.round(v * 100) / 100] = true; }
    function addY(v) { ysSet[Math.round(v * 100) / 100] = true; }
    addX(start.x); addX(goal.x); addY(start.y); addY(goal.y);
    obstacles.forEach(function (o) {
      addX(o.x); addX(o.x + o.w); addY(o.y); addY(o.y + o.h);
      // 障碍外侧再加一圈走线车道，让绕行线整齐分层
      addX(o.x - 8); addX(o.x + o.w + 8); addY(o.y - 8); addY(o.y + o.h + 8);
    });
    [14, 22, 30, 38, 46].forEach(function (off) {
      addX(BOARD.x - off); addX(BOARD.x + BOARD.w + off);
      addY(BOARD.y - off); addY(BOARD.y + BOARD.h + off);
    });
    addX(10); addX(VB.w - 10); addY(10); addY(VB.h - 10);
    var X = Object.keys(xsSet).map(Number).sort(function (a, b) { return a - b; });
    var Y = Object.keys(ysSet).map(Number).sort(function (a, b) { return a - b; });
    function idx(arr, v) {
      for (var i = 0; i < arr.length; i++) if (Math.abs(arr[i] - v) < 0.06) return i;
      return -1;
    }
    var sx = idx(X, start.x), sy = idx(Y, start.y), gx = idx(X, goal.x), gy = idx(Y, goal.y);
    if (sx < 0 || sy < 0 || gx < 0 || gy < 0) return null;
    var nx = X.length, ny = Y.length;
    var total = nx * ny * 3 + 1; // 末尾多一格：虚拟终点（用于结算进设备段的拐弯）
    var goalNode = nx * ny * 3;
    var dist = new Float64Array(total); dist.fill(Infinity);
    var prev = new Int32Array(total); prev.fill(-1);
    var dirs = new Int8Array(total); // 0 none, 1 H, 2 V
    var heap = [];
    var startId = ((sy * nx + sx) * 3) + (startDir || 0);
    dist[startId] = 0;
    var BEND = 48;
    var farPt = far || goal;
    var span = Math.abs(goal.x - start.x) + Math.abs(goal.y - start.y) || 1;
    // 拐弯成本随「离设备端越来越远」线性上升：贴着设备端拐最便宜（0.3 倍），贴着另一端拐最贵（1.7 倍）
    function turnCost(x, y) {
      var d = Math.abs(x - farPt.x) + Math.abs(y - farPt.y);
      var f = Math.min(1, d / span);
      return BEND * (0.3 + 1.4 * f);
    }
    function hcost(xi, yi) {
      return Math.abs(X[gx] - X[xi]) + Math.abs(Y[gy] - Y[yi]);
    }
    heapPush(heap, startId, hcost(sx, sy), 0);
    var goalCell = gy * nx + gx;
    var found = -1;
    while (heap.length) {
      var top = heapPop(heap);
      var id = top.node;
      if (top.g > dist[id] + 1e-6) continue;
      if (id === goalNode) { found = id; break; }
      var dir = id % 3;
      var cell = (id - dir) / 3;
      var xi = cell % nx, yi = (cell - xi) / nx;
      var moves = [
        { dx: -1, dy: 0, d: 1 }, { dx: 1, dy: 0, d: 1 },
        { dx: 0, dy: -1, d: 2 }, { dx: 0, dy: 1, d: 2 }
      ];
      for (var m = 0; m < moves.length; m++) {
        var mv = moves[m];
        var nxi = xi + mv.dx, nyi = yi + mv.dy;
        if (nxi < 0 || nxi >= nx || nyi < 0 || nyi >= ny) continue;
        var x1 = X[xi], y1 = Y[yi], x2 = X[nxi], y2 = Y[nyi];
        if (segmentBlocked(x1, y1, x2, y2, obstacles)) continue;
        var len = Math.abs(x2 - x1) + Math.abs(y2 - y1);
        var cost = len + (dir !== 0 && dir !== mv.d ? turnCost(x1, y1) : 0) + wirePenalty(x1, y1, x2, y2, usedSegs);
        var nid = ((nyi * nx + nxi) * 3) + mv.d;
        var nd = dist[id] + cost;
        if (nd < dist[nid] - 1e-6) {
          dist[nid] = nd;
          prev[nid] = id;
          heapPush(heap, nid, nd + hcost(nxi, nyi), nd);
        }
        if (nyi * nx + nxi === goalCell) {
          // 到达设备端逃生点后，如果走向与进设备段不一致，还要再拐一次（贴设备端，便宜）
          var fcost = nd + (endDir && mv.d !== endDir ? turnCost(x2, y2) : 0);
          if (fcost < dist[goalNode] - 1e-6) {
            dist[goalNode] = fcost;
            prev[goalNode] = nid;
            heapPush(heap, goalNode, fcost, fcost);
          }
        }
      }
    }
    if (found < 0) return null;
    var cells = [];
    var cur = found === goalNode ? prev[found] : found;
    while (cur >= 0) {
      var cdir = cur % 3;
      var ccell = (cur - cdir) / 3;
      var cxi = ccell % nx, cyi = (ccell - cxi) / nx;
      cells.push({ x: X[cxi], y: Y[cyi] });
      cur = prev[cur];
    }
    cells.reverse();
    return simplifyPoints(cells);
  }

  function routeLink(item, obstacles, usedSegs) {
    var a = item.a, b = item.b;
    var pinA = { x: a.x, y: a.y };
    var pinB = { x: b.x, y: b.y };
    var escA = endpointEscape(pinA, a);
    var escB = endpointEscape(pinB, b);
    // 板端 → 设备端时，设备端才是「远端」；设备 ↔ 设备时以终点（如主机）为远端
    var farEsc = (a.key.charAt(0) === "b" && b.key.charAt(0) !== "b") ? escB : (b.key.charAt(0) === "b" ? escA : escB);
    var dirA = (a.side === "left" || a.side === "right") ? 1 : 2;
    var dirB = (b.side === "left" || b.side === "right") ? 1 : 2;
    var grid = gridRoute(escA, escB, obstacles, usedSegs, farEsc, dirA, dirB);
    var path;
    if (grid && grid.length) {
      path = [pinA];
      grid.forEach(function (p) { path.push({ x: p.x, y: p.y }); });
      path.push(pinB);
    } else {
      path = [pinA, { x: pinA.x, y: pinB.y }, pinB];
    }
    path = simplifyPoints(path);
    for (var i = 0; i < path.length - 1; i++) {
      usedSegs.push({ x1: path[i].x, y1: path[i].y, x2: path[i + 1].x, y2: path[i + 1].y });
    }
    return path;
  }

  function routeAllLinks(layout) {
    var obstacles = buildObstacles(layout);
    var usedSegs = [];
    return layout.links.map(function (item) {
      var path = routeLink(item, obstacles, usedSegs);
      var drawPts = item.link.dir === "in" ? path.slice().reverse() : path;
      var cands = buildLabelCandidates(path);
      if (!cands.length) {
        var mx = (item.a.x + item.b.x) / 2, my = (item.a.y + item.b.y) / 2;
        cands.push({ x: mx, y: my });
      }
      return { d: roundedPath(drawPts, 12), candidates: cands };
    });
  }

  // 标签候选点：优先放在最长直线的中线，再向两端铺开；标签整体压在线上（带胶囊底）
  function buildLabelCandidates(path) {
    var segs = [];
    for (var i = 1; i < path.length; i++) {
      var p = path[i - 1], q = path[i];
      var len = Math.abs(q.x - p.x) + Math.abs(q.y - p.y);
      if (len < 26) continue;
      segs.push({
        horiz: Math.abs(q.y - p.y) < 0.5,
        x1: p.x, y1: p.y, x2: q.x, y2: q.y, len: len
      });
    }
    segs.sort(function (a, b) { return b.len - a.len; });
    var cands = [];
    var fracs = [0.5, 0.32, 0.68, 0.18, 0.82, 0.24, 0.4, 0.6, 0.76];
    segs.forEach(function (s) {
      var margin = Math.min(22, s.len / 4);
      var span = s.len - margin * 2;
      fracs.forEach(function (f) {
        if (s.horiz) {
          cands.push({
            x: Math.min(s.x1, s.x2) + margin + span * f,
            y: s.y1
          });
        } else {
          cands.push({
            x: s.x1,
            y: Math.min(s.y1, s.y2) + margin + span * f
          });
        }
      });
    });
    // 线旁候选（离线条一小段距离），线上放不下时退而求其次
    segs.forEach(function (s) {
      var margin = Math.min(22, s.len / 4);
      var span = s.len - margin * 2;
      [0.5, 0.3, 0.7].forEach(function (f) {
        if (s.horiz) {
          var x = Math.min(s.x1, s.x2) + margin + span * f;
          cands.push({ x: x, y: s.y1 - 18 });
          cands.push({ x: x, y: s.y1 + 18 });
        } else {
          var y = Math.min(s.y1, s.y2) + margin + span * f;
          cands.push({ x: s.x1 + 30, y: y });
          cands.push({ x: s.x1 - 30, y: y });
        }
      });
    });
    return cands;
  }

  function estimateLabelWidth(text) {
    var w = 0;
    for (var i = 0; i < text.length; i++) w += text.charCodeAt(i) > 255 ? 12 : 7.2;
    return w;
  }

  function labelBox(text) {
    return { w: Math.ceil(estimateLabelWidth(text)) + 16, h: 18 };
  }

  function overlapArea(a, b) {
    var x = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
    var y = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
    return x * y;
  }

  function chooseLabelPos(candidates, text, layout, labelRects) {
    var sz = labelBox(text);
    var w = sz.w, h = sz.h;
    var obstacles = [{ x: BOARD.x - 2, y: BOARD.y - 2, w: BOARD.w + 4, h: BOARD.h + 4 }];
    Object.keys(layout.devs).forEach(function (id) {
      var r = layout.devs[id];
      obstacles.push({ x: r.x - 4, y: r.y - 4, w: r.w + 8, h: r.h + 8 });
    });
    var bestRect = null, bestScore = Infinity;
    for (var i = 0; i < candidates.length; i++) {
      var c = candidates[i];
      var rect = { x: c.x - w / 2, y: c.y - h / 2, w: w, h: h };
      var score = 0;
      if (rect.x < 4 || rect.x + w > VB.w - 4 || rect.y < 4 || rect.y + h > VB.h - 4) score += 9000;
      for (var j = 0; j < obstacles.length; j++) score += overlapArea(rect, obstacles[j]) * 10;
      for (var k = 0; k < labelRects.length; k++) score += overlapArea(rect, labelRects[k]) * 40;
      if (score === 0) {
        labelRects.push({ x: rect.x - 4, y: rect.y - 3, w: rect.w + 8, h: rect.h + 6 });
        return rect;
      }
      if (score < bestScore) { bestScore = score; bestRect = rect; }
    }
    if (!bestRect) {
      var c0 = candidates[0] || { x: BOARD.x + BOARD.w / 2, y: BOARD.y + BOARD.h / 2 };
      bestRect = { x: c0.x - w / 2, y: c0.y - h / 2, w: w, h: h };
    }
    labelRects.push({ x: bestRect.x - 4, y: bestRect.y - 3, w: bestRect.w + 8, h: bestRect.h + 6 });
    return bestRect;
  }

  function icon(type) {
    var inner = ICONS[type] || ICONS.camera;
    return '<g class="wiring-icon" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + inner + "</g>";
  }

  /* -------------------------------------------------------------------- SVG */
  function renderConnector(port, gm, layout) {
    var active = !!layout.activePorts[port.id];
    var out = '<g class="conn conn--' + gm.side + (active ? " is-active" : "") + '" data-port="' + esc(port.id) + '">';
    out += '<rect class="conn__hit" x="' + (gm.x - 6) + '" y="' + (gm.y - 6) + '" width="' + (gm.w + 12)
      + '" height="' + (gm.h + 12) + '" rx="8"/>';
    out += '<rect class="conn__body" x="' + gm.x + '" y="' + gm.y + '" width="' + gm.w + '" height="' + gm.h + '" rx="5"/>';
    out += '<text class="conn__name" x="' + gm.nameX + '" y="' + gm.nameY + '" text-anchor="' + gm.nameAnchor + '">' + esc(t(port.name)) + "</text>";
    gm.pins.forEach(function (pp) {
      var nets = layout.pinNets[pp.key] || [];
      var net = nets.length ? nets[0] : "";
      out += '<g class="pin pin--' + pp.pin.kind + '" data-net="' + esc(net) + '">';
      out += "<title>" + esc(pp.pin.label + " — " + t(pp.pin.desc)) + "</title>";
      out += '<circle class="pin__hit" cx="' + pp.x + '" cy="' + pp.y + '" r="9"/>';
      out += '<circle class="pin__dot" cx="' + pp.x + '" cy="' + pp.y + '" r="' + (active ? 3 : 2.2) + '"/>';
      out += "</g>";
    });
    if (active) {
      if (gm.side === "top") {
        var yTop = gm.y + gm.h + 26;
        gm.pins.forEach(function (pp) {
          out += '<text class="conn__pinlabel mono" text-anchor="start" x="' + (pp.x - 5) + '" y="' + yTop
            + '" transform="rotate(90 ' + (pp.x - 5) + ' ' + yTop + ')">' + esc(pp.pin.label) + "</text>";
        });
      } else if (gm.side === "bottom") {
        var yBottom = gm.y - 26;
        gm.pins.forEach(function (pp) {
          out += '<text class="conn__pinlabel mono" text-anchor="start" x="' + (pp.x + 5) + '" y="' + yBottom
            + '" transform="rotate(-90 ' + (pp.x + 5) + ' ' + yBottom + ')">' + esc(pp.pin.label) + "</text>";
        });
      } else if (gm.side === "left") {
        gm.pins.forEach(function (pp) {
          out += '<text class="conn__pinlabel conn__pinlabel--left mono" text-anchor="start" x="' + (pp.x + 15)
            + '" y="' + (pp.y + 3.4) + '">' + esc(pp.pin.label) + "</text>";
        });
      } else {
        gm.pins.forEach(function (pp) {
          out += '<text class="conn__pinlabel conn__pinlabel--right mono" text-anchor="end" x="' + (pp.x - 15)
            + '" y="' + (pp.y + 3.4) + '">' + esc(pp.pin.label) + "</text>";
        });
      }
    }
    out += '</g>';
    return out;
  }

  function buildBoardSvg(layout) {
    var out = '<g class="board-group">';
    out += '<rect class="board" x="' + BOARD.x + '" y="' + BOARD.y + '" width="' + BOARD.w + '" height="' + BOARD.h + '" rx="' + BOARD.r + '"/>';
    out += '<rect class="board__grid" x="' + BOARD.x + '" y="' + BOARD.y + '" width="' + BOARD.w + '" height="' + BOARD.h + '" rx="' + BOARD.r + '" fill="url(#pcb-dots)"/>';
    out += '<rect class="board__inner" x="' + (BOARD.x + 8) + '" y="' + (BOARD.y + 8) + '" width="' + (BOARD.w - 16) + '" height="' + (BOARD.h - 16) + '" rx="' + (BOARD.r - 8) + '"/>';
    [[BOARD.x + 16, BOARD.y + 16], [BOARD.x + BOARD.w - 16, BOARD.y + 16],
     [BOARD.x + 16, BOARD.y + BOARD.h - 16], [BOARD.x + BOARD.w - 16, BOARD.y + BOARD.h - 16]].forEach(function (c) {
      out += '<circle class="board__hole" cx="' + c[0] + '" cy="' + c[1] + '" r="5"/>';
    });
    out += '<text class="pcb__brand" x="' + (BOARD.x + BOARD.w / 2) + '" y="' + (BOARD.y + BOARD.h / 2 + 8) + '" text-anchor="middle">' + esc(data && data.hardware ? t(data.hardware) : "") + '</text>';
    Object.keys(layout.geom).forEach(function (id) {
      out += renderConnector(layout.geom[id].port, layout.geom[id], layout);
    });
    out += '</g>';
    return out;
  }

  function buildSvgInner(sc, layout) {
    var kinds = {};
    sc.links.forEach(function (l) { kinds[l.kind] = true; });
    var defs = '<defs>';
    Object.keys(kinds).forEach(function (kind) {
      defs += '<marker id="wire-arrow-' + kind + '" viewBox="0 0 8 8" refX="7.4" refY="4" markerWidth="6.4" markerHeight="6.4" orient="auto-start-reverse">'
        + '<path d="M0.4,0.6 L7.6,4 L0.4,7.4 z" fill="var(--kw-' + kind + ')"/></marker>';
    });
    defs += '<pattern id="pcb-dots" width="24" height="24" patternUnits="userSpaceOnUse"><circle cx="12" cy="12" r="1" fill="var(--w-trace)"/></pattern>';
    defs += "</defs>";

    var board = buildBoardSvg(layout);

    var devices = '<g class="devices-group">';
    Object.keys(layout.devs).forEach(function (did) {
      var dr = layout.devs[did];
      var dev = dr.dev;
      var draggable = Object.prototype.hasOwnProperty.call(layout.devSides, did);
      var rot = dr.rot || 0;
      // 卡片内容始终按竖版（bw × bh）排版，再整体绕框心旋转；bx/by 是竖版框的左上角
      var bx = dr.x + (dr.w - dr.bw) / 2;
      var by = dr.y + (dr.h - dr.bh) / 2;
      var cx = dr.x + dr.w / 2, cy = dr.y + dr.h / 2;
      devices += '<g class="device device--' + esc(dev.type) + (draggable ? " is-draggable" : "")
        + (state.selectedDev === did ? " is-selected" : "") + '" data-device="' + esc(did) + '" data-rot="' + rot + '"'
        + (draggable ? ' data-draggable="true"' : "")
        + (rot ? ' transform="rotate(' + (rot * 90) + ' ' + cx + ' ' + cy + ')"' : '') + '>';
      devices += '<rect class="device__box" x="' + bx + '" y="' + by + '" width="' + dr.bw + '" height="' + dr.bh + '" rx="12"/>';
      devices += '<rect class="device__iconbox" x="' + (bx + 12) + '" y="' + (by + 12) + '" width="30" height="30" rx="8"/>';
      devices += '<g transform="translate(' + (bx + 17) + ',' + (by + 17) + ') scale(0.83)" class="device__glyph">' + icon(dev.type) + "</g>";
      devices += '<text class="device__title" x="' + (bx + 52) + '" y="' + (by + 23) + '">' + esc(t(dev.title)) + "</text>";
      devices += '<text class="device__sub" x="' + (bx + 52) + '" y="' + (by + 39) + '">' + esc(t(dev.sub)) + "</text>";
      dev.pins.forEach(function (pin) {
        var side = layout.devSides[did] || pin.side || "left";
        var key = "d:" + did + "." + pin.id;
        var nets = layout.pinNets[key] || [];
        var net = nets.length ? nets[0] : "";
        var py = by + DEV_HEADER + (pin.row || 0) * DEV_ROW + DEV_ROW / 2;
        var x = side === "left" ? bx : bx + dr.bw;
        var textX = side === "left" ? bx + 14 : bx + dr.bw - 14;
        var anchor = side === "left" ? "start" : "end";
        devices += '<g class="pin pin--' + pin.kind + '" data-net="' + esc(net) + '">';
        devices += "<title>" + esc(pin.label) + "</title>";
        devices += '<rect class="pin__row" x="' + (bx + 4) + '" y="' + (py - DEV_ROW / 2) + '" width="' + (dr.bw - 8) + '" height="' + (DEV_ROW - 2) + '" rx="4"/>';
        devices += '<rect class="pin__swatch" x="' + (side === "left" ? bx + 7 : bx + dr.bw - 10) + '" y="' + (py - 5) + '" width="3.2" height="10" rx="1.6" fill="var(--kw-' + pin.kind + ')"/>';
        devices += '<text class="pin__label mono" x="' + textX + '" y="' + (py + 3.6) + '" text-anchor="' + anchor + '">' + esc(pin.label) + "</text>";
        devices += '<circle class="pin__dot" cx="' + x + '" cy="' + py + '" r="' + (net ? 3.6 : 2.4) + '"/>';
        devices += "</g>";
      });
      devices += "</g>";
    });
    devices += "</g>";

    var wires = '<g class="wires-group">';
    var routes = routeAllLinks(layout);
    var labelRects = [];
    layout.links.forEach(function (item, idx) {
      var link = item.link;
      var geo = routes[idx];
      var label = t(link.label);
      var labelPos = chooseLabelPos(geo.candidates, label, layout, labelRects);
      var marker = "wire-arrow-" + link.kind;
      var startMarker = link.dir === "both" ? ' marker-start="url(#' + marker + ')"' : "";
      var endMarker = (link.dir === "out" || link.dir === "in" || link.dir === "both") ? ' marker-end="url(#' + marker + ')"' : "";
      wires += '<g class="wire wire--' + esc(link.kind) + (link.optional ? " is-optional" : "") + '" data-net="' + esc(link.net) + '" data-link="' + item.index + '">';
      wires += "<title>" + esc(label + " — " + t(link.note)) + "</title>";
      wires += '<path class="wire__hit" d="' + geo.d + '"/>';
      wires += '<path class="wire__base" d="' + geo.d + '"' + startMarker + endMarker + "/>";
      wires += '<path class="wire__flow" d="' + geo.d + '"/>';
      wires += '<g class="wire__tag">';
      wires += '<rect class="wire__label-bg" x="' + labelPos.x.toFixed(1) + '" y="' + labelPos.y.toFixed(1)
        + '" width="' + labelPos.w + '" height="' + labelPos.h + '" rx="9"/>';
      wires += '<text class="wire__label" x="' + (labelPos.x + labelPos.w / 2).toFixed(1)
        + '" y="' + (labelPos.y + labelPos.h / 2 + 4.2).toFixed(1) + '">' + esc(label) + "</text>";
      wires += "</g>";
      wires += "</g>";
    });
    wires += "</g>";

    return defs + board + devices + wires;
  }

  function buildSvg(sc, layout) {
    var aria = esc(t({ zh: "多设备接线画布", en: "Multi-device wiring canvas" }));
    return '<svg id="wiringSvg" class="wiring-svg' + (state.flow ? " is-flowing" : "") + (state.labels ? "" : " is-labels-off")
      + '" xmlns="http://www.w3.org/2000/svg" viewBox="' + panViewBox()
      + '" role="img" aria-label="' + aria + '">' + buildSvgInner(sc, layout) + "</svg>";
  }

  /* ------------------------------------------------------------------- DOM */
  function renderPalette() {
    var host = document.getElementById("wiringPalette");
    if (!host) return;
    var html = "";
    data.templateGroups.forEach(function (group) {
      var tpls = data.templates.filter(function (tp) { return tp.group === group.id; });
      if (!tpls.length) return;
      html += '<div class="wiring-tabgroup"><span class="wiring-tabgroup__label">' + esc(t(group.name)) + "</span>";
      tpls.forEach(function (tpl) {
        var count = state.instances.filter(function (i) { return i.templateId === tpl.id; }).length;
        var av = templateAvailability(tpl);
        var canAdd = count < tpl.max && av.free > 0;
        html += '<span class="wiring-pal-item' + (count ? " has-instance" : "") + '">';
        html += '<button type="button" class="wiring-pal-add" data-add-template="' + esc(tpl.id) + '"'
          + (canAdd ? "" : " disabled") + '>+ ' + esc(t(tpl.label)) + "</button>";
        if (count > 0) {
          html += '<span class="wiring-pal-count mono">' + count + "</span>";
          html += '<button type="button" class="wiring-pal-remove" data-remove-template="' + esc(tpl.id) + '" aria-label="' + esc(t({ zh: "移除最后一个", en: "Remove last" })) + '">−</button>';
        } else if (tpl.max > 1) {
          html += '<span class="wiring-pal-max mono">×' + tpl.max + "</span>";
        }
        html += "</span>";
      });
      html += "</div>";
    });
    host.innerHTML = html;

    Array.prototype.forEach.call(host.querySelectorAll("[data-add-template]"), function (btn) {
      btn.addEventListener("click", function () {
        if (addInstanceInternal(btn.getAttribute("data-add-template"))) configChanged();
      });
    });
    Array.prototype.forEach.call(host.querySelectorAll("[data-remove-template]"), function (btn) {
      btn.addEventListener("click", function () {
        if (removeLastInstance(btn.getAttribute("data-remove-template"))) configChanged();
      });
    });

    var presetHost = document.getElementById("wiringPresets");
    if (presetHost) {
      var ph = '<span class="wiring-tabgroup__label">' + esc(t({ zh: "预设组合", en: "Presets" })) + "</span>";
      data.presets.forEach(function (p) {
        ph += '<button type="button" class="wiring-preset" data-preset="' + esc(p.id) + '">' + esc(t(p.label)) + "</button>";
      });
      ph += '<button type="button" class="wiring-preset" data-preset="empty">' + esc(t({ zh: "清空", en: "Clear" })) + "</button>";
      presetHost.innerHTML = ph;
      Array.prototype.forEach.call(presetHost.querySelectorAll("[data-preset]"), function (btn) {
        btn.addEventListener("click", function () { applyPreset(btn.getAttribute("data-preset")); });
      });
    }
  }

  function applyPreset(presetId) {
    state.instances = [];
    state.seqCounters = {};
    state.positions = {};
    state.portPositions = {};
    state.rot = {};
    state.pan = { x: 0, y: 0 };
    state.hoverNet = null;
    state.selectedNet = null;
    state.selectedDev = null;
    state.layout = null;
    dragState = null;
    panState = null;
    boardDragState = null;
    BOARD.x = BOARD_HOME.x;
    BOARD.y = BOARD_HOME.y;
    if (presetId !== "empty") {
      var preset = data.presets.filter(function (p) { return p.id === presetId; })[0];
      if (preset) {
        preset.items.forEach(function (item) {
          for (var i = 0; i < (item.count || 1); i++) addInstanceInternal(item.template);
        });
      }
    }
    state.sc = buildCanvasScenario();
    renderPalette();
    renderStage();
    if (history.replaceState) {
      var params = new URLSearchParams(location.search);
      params.set("p", presetId);
      history.replaceState(null, "", location.pathname + "?" + params.toString() + location.hash);
    }
  }

  function configChanged() {
    state.hoverNet = null;
    state.selectedNet = null;
    state.selectedDev = null;
    state.sc = buildCanvasScenario();
    renderPalette();
    renderStage();
  }

  function currentScenario() {
    if (!state.sc) state.sc = buildCanvasScenario();
    return state.sc;
  }

  function canvasSummary(sc) {
    var counts = {}, order = [];
    state.instances.forEach(function (inst) {
      if (!counts[inst.templateId]) { counts[inst.templateId] = 0; order.push(inst.templateId); }
      counts[inst.templateId]++;
    });
    if (!order.length) {
      return t({ zh: "从上方设备面板添加设备，或点一个预设组合。", en: "Add devices from the palette above, or pick a preset." });
    }
    return order.map(function (id) {
      var tpl = templateById(id);
      return t(tpl.label) + (counts[id] > 1 ? " ×" + counts[id] : "");
    }).join(" · ");
  }

  function renderStage() {
    var sc = currentScenario();
    var titleEl = document.getElementById("wiringTitle");
    var leadEl = document.getElementById("wiringLead");
    var canvasEl = document.getElementById("wiringCanvas");
    if (titleEl) {
      titleEl.textContent = t({ zh: "多设备接线画布", en: "Multi-device wiring canvas" })
        + (sc.devices.length ? " · " + sc.devices.length + t({ zh: " 个设备", en: " devices" }) : "");
    }
    if (leadEl) leadEl.textContent = canvasSummary(sc);

    var layout = computeLayout(sc);
    state.layout = layout;
    if (canvasEl) canvasEl.innerHTML = buildSvg(sc, layout);
    bindSvgEvents();
    renderNotes(sc);
    syncToggles();
    updateFocusUI();
  }

  function updateSvgOnly() {
    var sc = currentScenario();
    var svg = document.getElementById("wiringSvg");
    if (!svg) { renderStage(); return; }
    var layout = computeLayout(sc);
    state.layout = layout;
    svg.innerHTML = buildSvgInner(sc, layout);
    bindSvgEvents();
    updateFocusUI();
    syncToggles();
  }

  function renderNotes(sc) {
    var host = document.getElementById("wiringNotes");
    if (!host) return;
    if (!sc.notes || !sc.notes.length) { host.innerHTML = ""; return; }
    var html = '<section class="wiring-notecard"><h3>' + esc(t({ zh: "接线要点", en: "Key points" })) + "</h3><ul>";
    sc.notes.forEach(function (note) { html += "<li>" + esc(t(note)) + "</li>"; });
    html += "</ul></section>";
    host.innerHTML = html;
  }

  function bindSvgEvents() {
    var svg = document.getElementById("wiringSvg");
    if (!svg) return;
    Array.prototype.forEach.call(svg.querySelectorAll(".wire, .pin"), function (node) {
      var net = node.getAttribute("data-net");
      if (!net) return;
      node.addEventListener("mouseenter", function () { state.hoverNet = net; updateFocusUI(); });
      node.addEventListener("mouseleave", function () {
        if (state.hoverNet === net) { state.hoverNet = null; updateFocusUI(); }
      });
      if (node.classList.contains("wire")) {
        node.addEventListener("click", function (e) {
          e.stopPropagation();
          toggleSelectedNet(net);
        });
      }
    });
  }

  function toggleSelectedNet(net) {
    state.selectedNet = state.selectedNet === net ? null : net;
    updateFocusUI();
  }

  function updateFocusUI() {
    var net = state.hoverNet || state.selectedNet;
    var svg = document.getElementById("wiringSvg");
    if (svg) {
      svg.classList.toggle("is-focus", !!net);
      Array.prototype.forEach.call(svg.querySelectorAll(".wire, .pin"), function (node) {
        node.classList.toggle("is-hot", !!net && node.getAttribute("data-net") === net);
      });
    }
  }

  function syncToggles() {
    var svg = document.getElementById("wiringSvg");
    if (svg) {
      svg.classList.toggle("is-flowing", state.flow);
      svg.classList.toggle("is-labels-off", !state.labels);
    }
    var flowBtn = document.querySelector("[data-wiring-flow]");
    var labelBtn = document.querySelector("[data-wiring-labels]");
    if (flowBtn) flowBtn.setAttribute("aria-pressed", state.flow ? "true" : "false");
    if (labelBtn) labelBtn.setAttribute("aria-pressed", state.labels ? "true" : "false");
  }

  /* --------------------------------------------------------------- dragging */
  function svgPoint(svg, e) {
    var pt = svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    var ctm = svg.getScreenCTM();
    if (!ctm) return { x: 0, y: 0 };
    var out = pt.matrixTransform(ctm.inverse());
    return { x: out.x, y: out.y };
  }

  function clampPan(x, y) {
    var maxX = Math.max(0, VB.w - VIEW.w);
    var maxY = Math.max(0, VB.h - VIEW.h);
    return {
      x: Math.round(Math.min(Math.max(x, 0), maxX) * 100) / 100,
      y: Math.round(Math.min(Math.max(y, 0), maxY) * 100) / 100
    };
  }

  function panViewBox() {
    var p = state.pan || { x: 0, y: 0 };
    return p.x + " " + p.y + " " + VIEW.w + " " + VIEW.h;
  }

  function clampDevicePos(x, y, w, h, selfId) {
    function clamp(val, lo, hi) { return Math.min(Math.max(val, lo), hi); }
    x = Math.round(clamp(x, 8, VB.w - w - 8));
    y = Math.round(clamp(y, 8, VB.h - h - 8));
    var rect = { x: x, y: y, w: w, h: h };
    if (rectsIntersect(rect, dragExclude())) return null;
    if (state.layout) {
      var ids = Object.keys(state.layout.devs);
      for (var i = 0; i < ids.length; i++) {
        if (ids[i] === selfId) continue;
        var r = state.layout.devs[ids[i]];
        if (rectsIntersect(rect, { x: r.x - 10, y: r.y - 10, w: r.w + 20, h: r.h + 20 })) return null;
      }
    }
    return { x: x, y: y };
  }

  // 拖动中设备跟着指针走，只在世界边界内夹紧；压到板框 / 别的设备等松手时再处理
  function clampDeviceFree(x, y, w, h) {
    return {
      x: Math.round(Math.min(Math.max(x, 8), VB.w - w - 8)),
      y: Math.round(Math.min(Math.max(y, 8), VB.h - h - 8))
    };
  }

  // 在 (x, y) 附近 ±240 里找离它最近的空位（旋转、松手避让共用）
  function localFreePos(x, y, w, h, selfId) {
    var best = null, bestD = Infinity;
    for (var dy = -240; dy <= 240; dy += 12) {
      for (var dx = -240; dx <= 240; dx += 12) {
        var d = Math.abs(dx) + Math.abs(dy);
        if (d >= bestD) continue;
        var p = clampDevicePos(x + dx, y + dy, w, h, selfId);
        if (p) { best = p; bestD = d; }
      }
    }
    return best;
  }

  // 旋转会换宽高：先以原中心为准落位，压到板框或别的设备时在附近找最近的空位
  function nearestFreePos(x, y, w, h, selfId) {
    var direct = clampDevicePos(x, y, w, h, selfId);
    if (direct) return direct;
    var best = localFreePos(x, y, w, h, selfId);
    if (best) return best;
    // 周围实在挤不下：退回整幅画布找空位（和首次落位用同一套）
    if (state.layout) {
      var rects = [];
      Object.keys(state.layout.devs).forEach(function (id) {
        if (id === selfId) return;
        var r = state.layout.devs[id];
        rects.push({ x: r.x, y: r.y, w: r.w, h: r.h });
      });
      var pref = (x + w / 2) < BOARD.x + BOARD.w / 2 ? "left" : "right";
      var spot = findFreeSpot(w, h, rects, pref);
      if (spot) return spot;
    }
    return {
      x: Math.round(Math.min(Math.max(x, 8), VB.w - w - 8)),
      y: Math.round(Math.min(Math.max(y, 8), VB.h - h - 8))
    };
  }

  // 松开拖动时若压在板框或别的设备上：就近挪到最近的空位，附近挤不下就退回原位
  function settleDevice(devId, origX, origY) {
    var dr = state.layout && state.layout.devs[devId];
    var pos = state.positions[devId];
    if (!dr || !pos) return;
    var ok = clampDevicePos(pos.x, pos.y, dr.w, dr.h, devId);
    state.positions[devId] = ok || localFreePos(pos.x, pos.y, dr.w, dr.h, devId) || { x: origX, y: origY };
    updateSvgOnly();
  }

  function setSelectedDev(id) {
    state.selectedDev = id || null;
    if (state.selectedDev) {
      // 把焦点从按钮上挪开，否则 Tab 会被留给键盘导航而不是旋转设备
      var ae = document.activeElement;
      if (ae && ae !== document.body && ae.blur) ae.blur();
    }
    var svg = document.getElementById("wiringSvg");
    if (!svg) return;
    Array.prototype.forEach.call(svg.querySelectorAll(".device"), function (node) {
      node.classList.toggle("is-selected", node.getAttribute("data-device") === state.selectedDev);
    });
  }

  // 选中设备后按 Tab 旋转 90°（Shift+Tab 反向）；双面出线的固定设备不转
  function rotateSelectedDev(dir) {
    var id = state.selectedDev;
    if (!id || !state.layout) return false;
    var dr = state.layout.devs[id];
    if (!dr) return false;
    if (!Object.prototype.hasOwnProperty.call(state.layout.devSides, id)) return false;
    var rot = ((dr.rot || 0) + (dir < 0 ? 3 : 1)) % 4;
    var w = rot % 2 ? dr.bh : dr.bw;
    var h = rot % 2 ? dr.bw : dr.bh;
    var cx = dr.x + dr.w / 2, cy = dr.y + dr.h / 2;
    var pos = nearestFreePos(Math.round(cx - w / 2), Math.round(cy - h / 2), w, h, id);
    state.rot[id] = rot;
    state.positions[id] = pos;
    updateSvgOnly();
    return true;
  }

  function bindKeyboard() {
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape") { if (state.selectedDev) setSelectedDev(null); return; }
      if (e.key !== "Tab" || e.ctrlKey || e.metaKey || e.altKey || !state.selectedDev) return;
      // 焦点还在按钮 / 链接上时，把 Tab 留给键盘导航
      var ae = document.activeElement;
      if (ae && ae !== document.body && ae.closest && ae.closest("button, a[href], input, select, textarea, [tabindex]")) return;
      e.preventDefault();
      rotateSelectedDev(e.shiftKey ? -1 : 1);
    });
  }

  // 板框整块可拖：端子位置是绝对坐标，板动时一起平移（连在板上的触点才不会脱开）
  function setBoardPos(x, y) {
    var dx = x - BOARD.x, dy = y - BOARD.y;
    if (!dx && !dy) return;
    BOARD.x = x;
    BOARD.y = y;
    Object.keys(state.portPositions).forEach(function (id) {
      var p = state.portPositions[id];
      if (!p) return;
      state.portPositions[id] = {
        side: p.side,
        x: Math.round((p.x + dx) * 10) / 10,
        y: Math.round((p.y + dy) * 10) / 10
      };
    });
  }

  // 板框不能压到设备上：沿用设备避让板框的同一块禁放区，保证两者互不冲突
  function clampBoardPos(x, y) {
    function clamp(val, lo, hi) { return Math.min(Math.max(val, lo), hi); }
    x = Math.round(clamp(x, 8, VB.w - BOARD.w - 8));
    y = Math.round(clamp(y, 8, VB.h - BOARD.h - 8));
    var rect = { x: x - 44, y: y - 40, w: BOARD.w + 88, h: BOARD.h + 80 };
    if (state.layout) {
      var ids = Object.keys(state.layout.devs);
      for (var i = 0; i < ids.length; i++) {
        if (rectsIntersect(rect, state.layout.devs[ids[i]])) return null;
      }
    }
    return { x: x, y: y };
  }

  function bindCanvasPointer() {
    var canvasEl = document.getElementById("wiringCanvas");
    if (!canvasEl) return;

    canvasEl.addEventListener("pointerdown", function (e) {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      var svg = document.getElementById("wiringSvg");
      if (!svg || !state.layout) return;
      var target = e.target.closest ? e.target.closest(".device[data-draggable='true']") : null;
      if (!target && state.selectedDev) setSelectedDev(null);
      if (target) {
        var did = target.getAttribute("data-device");
        var dr = state.layout.devs[did];
        if (!dr) return;
        if (state.selectedDev !== did) setSelectedDev(did);
        var p = svgPoint(svg, e);
        dragState = {
          pointerId: e.pointerId, devId: did, start: p,
          origX: dr.x, origY: dr.y, w: dr.w, h: dr.h, moved: false, raf: 0
        };
        try { canvasEl.setPointerCapture(e.pointerId); } catch (err) {}
        svg.classList.add("is-dragging");
        e.preventDefault();
        return;
      }
      // 拖动板卡端子（连接器）调整位置，连线与标签随动
      var connEl = e.target.closest ? e.target.closest(".conn") : null;
      if (connEl && !(e.target.closest && e.target.closest(".pin"))) {
        var pid = connEl.getAttribute("data-port");
        var cur = pid ? portCenter(pid) : null;
        if (cur) {
          var pp = svgPoint(svg, e);
          portDragState = {
            pointerId: e.pointerId, portId: pid, start: pp,
            origX: cur.x, origY: cur.y, moved: false, raf: 0
          };
          try { canvasEl.setPointerCapture(e.pointerId); } catch (err) {}
          svg.classList.add("is-port-dragging");
          e.preventDefault();
          return;
        }
      }
      // 拖动画布空白处平移整个画布（鼠标与触屏都走 viewBox 平移）；
      // 线缆 / 引脚保留点击高亮。触屏横向手势交给容器原生滚动，
      // 纵向手势由这里接管——见 wiring.css 里 .wiring-svg 的 touch-action: pan-x。
      if (e.target.closest && e.target.closest(".wire, .pin")) return;
      // 拖动板卡本体：整块板（含上面的端子）一起走，设备与连线随动重排
      if (e.target.closest && e.target.closest(".board-group")) {
        var bp = svgPoint(svg, e);
        boardDragState = {
          pointerId: e.pointerId, start: bp,
          origX: BOARD.x, origY: BOARD.y, moved: false, raf: 0
        };
        try { canvasEl.setPointerCapture(e.pointerId); } catch (err) {}
        svg.classList.add("is-board-dragging");
        e.preventDefault();
        return;
      }
      var rect = svg.getBoundingClientRect();
      if (!rect.width) return;
      panState = {
        pointerId: e.pointerId, startX: e.clientX, startY: e.clientY,
        origX: state.pan.x, origY: state.pan.y,
        scale: rect.width / VIEW.w, moved: false
      };
      try { canvasEl.setPointerCapture(e.pointerId); } catch (err) {}
      e.preventDefault();
    });

    canvasEl.addEventListener("pointermove", function (e) {
      var svg = document.getElementById("wiringSvg");
      if (!svg) return;
      if (panState && e.pointerId === panState.pointerId) {
        var pdx = e.clientX - panState.startX;
        var pdy = e.clientY - panState.startY;
        if (!panState.moved && Math.abs(pdx) + Math.abs(pdy) < 3) return;
        panState.moved = true;
        var next = clampPan(panState.origX - pdx * panState.scale, panState.origY - pdy * panState.scale);
        state.pan.x = next.x;
        state.pan.y = next.y;
        svg.setAttribute("viewBox", panViewBox());
        svg.classList.add("is-panning");
        canvasEl.classList.add("is-panning");
        return;
      }
      if (portDragState && e.pointerId === portDragState.pointerId) {
        var psvg = svgPoint(svg, e);
        var pdx2 = psvg.x - portDragState.start.x;
        var pdy2 = psvg.y - portDragState.start.y;
        if (!portDragState.moved && Math.abs(pdx2) + Math.abs(pdy2) < 3) return;
        portDragState.moved = true;
        var c = clampPortCenter(portDragState.portId, portDragState.origX + pdx2, portDragState.origY + pdy2);
        if (!c) return;
        state.portPositions[portDragState.portId] = c;
        if (!portDragState.raf) {
          portDragState.raf = requestAnimationFrame(function () {
            if (!portDragState) return;
            portDragState.raf = 0;
            updateSvgOnly();
            var s3 = document.getElementById("wiringSvg");
            if (s3) s3.classList.add("is-port-dragging");
          });
        }
        return;
      }

      if (boardDragState && e.pointerId === boardDragState.pointerId) {
        var bp2 = svgPoint(svg, e);
        var bdx = bp2.x - boardDragState.start.x;
        var bdy = bp2.y - boardDragState.start.y;
        if (!boardDragState.moved && Math.abs(bdx) + Math.abs(bdy) < 3) return;
        boardDragState.moved = true;
        var nb = clampBoardPos(boardDragState.origX + bdx, boardDragState.origY + bdy);
        if (nb) {
          setBoardPos(nb.x, nb.y);
          if (!boardDragState.raf) {
            boardDragState.raf = requestAnimationFrame(function () {
              if (!boardDragState) return;
              boardDragState.raf = 0;
              updateSvgOnly();
              var s5 = document.getElementById("wiringSvg");
              if (s5) s5.classList.add("is-board-dragging");
            });
          }
        }
        return;
      }
      if (!dragState || e.pointerId !== dragState.pointerId) return;
      var p = svgPoint(svg, e);
      var dx = p.x - dragState.start.x;
      var dy = p.y - dragState.start.y;
      if (!dragState.moved && Math.abs(dx) + Math.abs(dy) < 3) return;
      dragState.moved = true;
      var pos = clampDeviceFree(dragState.origX + dx, dragState.origY + dy, dragState.w, dragState.h);
      state.positions[dragState.devId] = pos;
      if (!dragState.raf) {
        dragState.raf = requestAnimationFrame(function () {
          if (!dragState) return;
          dragState.raf = 0;
          updateSvgOnly();
          var s2 = document.getElementById("wiringSvg");
          if (s2) s2.classList.add("is-dragging");
        });
      }
    });

    function endDrag(e) {
      var svg = document.getElementById("wiringSvg");
      if (panState && e.pointerId === panState.pointerId) {
        try { canvasEl.releasePointerCapture(e.pointerId); } catch (err) {}
        panState = null;
        if (svg) svg.classList.remove("is-panning");
        canvasEl.classList.remove("is-panning");
        return;
      }
      if (portDragState && e.pointerId === portDragState.pointerId) {
        try { canvasEl.releasePointerCapture(e.pointerId); } catch (err) {}
        if (portDragState.raf) cancelAnimationFrame(portDragState.raf);
        var portMoved = portDragState.moved;
        portDragState = null;
        if (svg) {
          svg.classList.remove("is-port-dragging");
          if (portMoved) updateSvgOnly();
        }
        return;
      }
      if (boardDragState && e.pointerId === boardDragState.pointerId) {
        try { canvasEl.releasePointerCapture(e.pointerId); } catch (err) {}
        if (boardDragState.raf) cancelAnimationFrame(boardDragState.raf);
        var boardMoved = boardDragState.moved;
        boardDragState = null;
        if (svg) {
          svg.classList.remove("is-board-dragging");
          if (boardMoved) updateSvgOnly();
        }
        return;
      }
      if (!dragState || e.pointerId !== dragState.pointerId) return;
      try { canvasEl.releasePointerCapture(e.pointerId); } catch (err) {}
      if (dragState.raf) cancelAnimationFrame(dragState.raf);
      var dropDev = dragState.devId, dropMoved = dragState.moved;
      var dropOrigX = dragState.origX, dropOrigY = dragState.origY;
      dragState = null;
      if (svg) svg.classList.remove("is-dragging");
      if (dropMoved) settleDevice(dropDev, dropOrigX, dropOrigY);
    }
    canvasEl.addEventListener("pointerup", endDrag);
    canvasEl.addEventListener("pointercancel", endDrag);
  }

  /* ---------------------------------------------------- reference sections */
  function renderPinouts() {
    var host = document.getElementById("wiringPinouts");
    if (!host) return;
    var html = "";
    data.pinoutGroups.forEach(function (group) {
      var ports = group.ports.map(function (id) { return portById(id); }).filter(Boolean);
      if (!ports.length) return;
      if (group.perPort) {
        ports.forEach(function (port) {
          html += pinoutCard(t(port.name), t(port.type), t(group.desc), [port], false);
        });
      } else {
        html += pinoutCard(t(group.title), t(ports[0].type) + " × " + ports.length, t(group.desc), ports, true);
      }
    });
    host.innerHTML = html;
  }

  function pinoutCard(title, meta, desc, ports, showChips) {
    var main = ports[0];
    var html = '<article class="pinout-card card">';
    html += '<header class="pinout-card__head"><div><h3>' + esc(title) + '</h3>';
    if (showChips && ports.length > 1) {
      html += '<div class="pinout-card__chips">';
      ports.forEach(function (p) { html += '<span class="pinout-chip mono">' + esc(t(p.name)) + "</span>"; });
      html += "</div>";
    }
    html += '</div><span class="pinout-card__type mono">' + esc(meta) + "</span></header>";
    html += '<p class="pinout-card__desc">' + esc(desc) + "</p>";
    html += '<ul class="pinout-list">';
    main.pins.forEach(function (pin) {
      html += "<li>" + '<span class="pin-swatch kw-' + esc(pin.kind) + '"></span>'
        + '<code class="pin-name mono">' + esc(pin.label) + "</code>"
        + '<span class="pin-desc">' + esc(t(pin.desc)) + "</span></li>";
    });
    html += "</ul>";
    if (showChips && ports.length > 1) {
      html += '<p class="pinout-card__foot">' + esc(t({
        zh: "以上引脚定义对 " + ports.length + " 个同类型接口一致；物理针脚顺序以板面丝印为准。",
        en: "These pin definitions apply to all " + ports.length + " identical connectors; physical pin order follows the silkscreen."
      })) + "</p>";
    }
    html += "</article>";
    return html;
  }

  function renderRules() {
    var host = document.getElementById("wiringRules");
    if (!host) return;
    host.innerHTML = data.rules.map(function (rule) {
      return '<article class="rule-card card"><h3>' + esc(t(rule.title)) + "</h3><p>" + esc(t(rule.body)) + "</p></article>";
    }).join("");
  }

  function renderAll() {
    if (!data) return;
    renderPalette();
    renderStage();
    renderPinouts();
    renderRules();
  }

  function initialPreset() {
    var params = new URLSearchParams(location.search);
    var p = params.get("p");
    if (p === "empty" || data.presets.some(function (x) { return x.id === p; })) return p;
    var home = data.defaultPreset;
    if (home && data.presets.some(function (x) { return x.id === home; })) return home;
    return data.presets.length ? data.presets[0].id : "empty";
  }

  function bindToolbar() {
    var flowBtn = document.querySelector("[data-wiring-flow]");
    var labelBtn = document.querySelector("[data-wiring-labels]");
    if (flowBtn) flowBtn.addEventListener("click", function () { state.flow = !state.flow; syncToggles(); });
    if (labelBtn) labelBtn.addEventListener("click", function () { state.labels = !state.labels; syncToggles(); });
    var printBtn = document.querySelector("[data-wiring-print]");
    if (printBtn) printBtn.addEventListener("click", function () { window.print(); });
    var resetBtn = document.querySelector("[data-wiring-reset]");
    if (resetBtn) {
      resetBtn.addEventListener("click", function () {
        state.positions = {};
        state.portPositions = {};
        state.rot = {};
        state.pan = { x: 0, y: 0 };
        state.hoverNet = null;
        state.selectedNet = null;
        state.selectedDev = null;
        dragState = null;
        portDragState = null;
        boardDragState = null;
        BOARD.x = BOARD_HOME.x;
        BOARD.y = BOARD_HOME.y;
        renderStage();
      });
    }
  }

  // 数据文件路径挂在 <body data-wiring-data>，缺省回退到 V4
  function dataUrl() {
    var attr = document.body && document.body.getAttribute("data-wiring-data");
    return attr || DATA_URL_FALLBACK;
  }

  function init() {
    locale = document.documentElement.dataset.lang || "zh";
    bindToolbar();
    bindCanvasPointer();
    bindKeyboard();
    fetch(dataUrl(), { cache: "no-cache" })
      .then(function (res) {
        if (!res.ok) throw new Error("HTTP " + res.status);
        return res.json();
      })
      .then(function (json) {
        data = json;
        applyDataLayout(data);
        applyPreset(initialPreset());
        // 接口定义 / 接线须知只有这两块不进画布重排，首屏直接渲染（之前只在切换语言时才画）
        renderPinouts();
        renderRules();
      })
      .catch(function (err) {
        var host = document.getElementById("wiringCanvas");
        if (host) {
          host.innerHTML = '<p class="wiring-error">' + esc(t({
            zh: "接线数据加载失败，请通过本地 HTTP 服务访问本页（见 README）。",
            en: "Could not load the wiring data. Serve this page over HTTP (see README)."
          })) + "</p>";
        }
        if (window.console && console.error) console.error("[wiring] load failed:", err);
      });
  }

  document.addEventListener("isl:lang", function (e) {
    locale = (e.detail && e.detail.lang) || document.documentElement.dataset.lang || "zh";
    if (data) renderAll();
  });

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
