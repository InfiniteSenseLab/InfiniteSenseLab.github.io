/* ==========================================================================
   SimpleSensorSync Studio — 串口配置逻辑（Web Serial）· 固件 V4-2026
   协议：每行一条 JSON。{"f":"cfg",...} 为配置帧，{"f":"log","l":"INFO","msg":"…"} 为设备日志。

   本文件由 studio.html 的内联脚本拆出，注册到 window.StudiOS["2026"]。
   面板 DOM 由 studio-shell.js 从 <template> 克隆后调用 mount(root)，
   因此所有查询都以 root 为作用域（同一时刻 DOM 里只存在一个固件版本的面板，
   两套面板的 id 同名也不会冲突）。unmount() 会断开串口并摘掉监听。
   ========================================================================== */

(function () {
  "use strict";

  var root = null;
  var langHandler = null;

  function $(id) { return root ? root.querySelector("#" + id) : null; }


  /* ---------- 语言 ---------- */
  function L(zh, en) {
    return document.documentElement.dataset.lang === "en" ? en : zh;
  }

  /* ---------- 状态 ---------- */
  var port = null;
  var reader = null;
  var reading = false;
  var receiveBuffer = "";
  var writeQueue = [];
  var isWriting = false;
  var pendingLogs = [];
  var logUpdateScheduled = false;
  var connected = false;
  var supported = "serial" in navigator;

  /* ---------- UI ---------- */
  function setConnectedUI(isConnected) {
    connected = isConnected;
    var statusEl = $("status");
    var connBadge = $("statusConnVal");
    if (isConnected) {
      statusEl.className = "status connected";
      statusEl.textContent = L("已连接", "Connected");
      connBadge.innerHTML =
        '<span class="badge badge-green">' + L("已连接", "Connected") + "</span>";
      $("connectBtn").disabled = true;
      $("disconnectBtn").disabled = false;
    } else {
      statusEl.className = "status disconnected";
      statusEl.textContent = L("未连接", "Disconnected");
      connBadge.innerHTML =
        '<span class="badge badge-red">' + L("断开", "Offline") + "</span>";
      // 浏览器不支持 Web Serial 时保持禁用
      $("connectBtn").disabled = !supported;
      $("disconnectBtn").disabled = true;
    }
  }

  function applyLangTexts() {
    $("quickJsonInput").placeholder = L(
      '粘贴 JSON 配置，例如: {"f":"cfg","port":8888,...}',
      'Paste a JSON config, e.g. {"f":"cfg","port":8888,...}'
    );
    setConnectedUI(connected);
  }

  /* 语言切换监听在 mount()/unmount() 里挂载与移除 */

  /* ---------- 串口 ---------- */
  function connectSerial() {
    if (!("serial" in navigator)) {
      log(L("当前浏览器不支持 Web Serial，请使用桌面版 Chrome 或 Edge。",
            "Web Serial is unavailable — please use desktop Chrome or Edge."));
      return;
    }

    navigator.serial.requestPort().then(function (p) {
      port = p;
      log(L("串口已选择，正在打开…", "Port selected, opening…"));
      var baudRate = parseInt($("baudRate").value, 10);
      return port.open({ baudRate: baudRate }).then(function () {
        log(L("串口已打开 (波特率: " + baudRate + ")",
              "Port open (baud rate: " + baudRate + ")"));
        setConnectedUI(true);
        startReading().catch(function (e) {
          log(L("读取循环结束: " + e, "Read loop ended: " + e));
        });
        playBeep();
        // 连接后自动读取设备当前参数（只读，不保存不重启）
        setTimeout(function () {
          if (port) {
            log(L("自动获取设备当前参数…", "Reading current parameters…"));
            loadConfig();
          }
        }, 500);
      });
    }).catch(function (e) {
      log(L("连接失败: " + e, "Connect failed: " + e));
      port = null;
    });
  }

  function disconnectSerial() {
    reading = false;

    var r = reader;
    reader = null;
    if (r) {
      try { r.cancel(); } catch (e) {}
    }

    var p = port;
    port = null;

    var chain = r ? r.closed.catch(function () {}) : Promise.resolve();

    chain
      .then(function () {
        if (p) return p.close().catch(function () {});
      })
      .catch(function () {})
      .then(function () {
        receiveBuffer = "";
        writeQueue = [];
        isWriting = false;
        setConnectedUI(false);
        log(L("串口已断开", "Port closed"));
      });
  }

  // 设备意外断开（拔出 / 重启）
  function setupDisconnectListener() {
    if (!port) return;
    port.addEventListener("disconnect", function () {
      reading = false;
      reader = null;
      port = null;
      receiveBuffer = "";
      writeQueue = [];
      isWriting = false;
      setConnectedUI(false);
      log(L("设备已断开（可能正在重启），请等待约 5 秒后重新连接",
            "Device disconnected (it may be rebooting) — reconnect in ~5 s"));
    });
  }

  async function startReading() {
    reading = true;
    setupDisconnectListener();

    var decoder = new TextDecoder();

    while (reading && port && port.readable) {
      var r = null;
      try {
        r = port.readable.getReader();
        reader = r;
        var chunk = await r.read();

        if (chunk.value) {
          handleReceive(decoder.decode(chunk.value, { stream: true }));
        }
        // 每次读取成功后释放锁，下一轮重新获取，保证随时能 cancel
        try { r.releaseLock(); } catch (e) {}
        if (reader === r) reader = null;
        if (chunk.done) break;
      } catch (e) {
        try { if (r) r.releaseLock(); } catch (ex) {}
        if (reader === r) reader = null;
        // 用户主动断开（disconnectSerial 调用 reader.cancel）
        if (e && e.name === "AbortError") break;
        // 设备已拔出 / 重启
        if (!port || !port.readable) break;
        if (reading) {
          log(L("读取错误: " + (e && e.message), "Read error: " + (e && e.message)));
          await new Promise(function (res) { setTimeout(res, 100); });
        }
      }
    }

    if (reading && (!port || !port.readable)) {
      reading = false;
      port = null;
      setConnectedUI(false);
      log(L("设备已断开，请等待约 5 秒后重新连接",
            "Device disconnected — reconnect in ~5 s"));
    }
  }

  /* ---------- 接收 ---------- */
  function handleReceive(text) {
    receiveBuffer += text;

    var lines = receiveBuffer.split("\n");
    receiveBuffer = lines.pop() || "";

    for (var i = 0; i < lines.length; i++) {
      var line = lines[i].trim();
      if (!line) continue;
      try {
        handleData(JSON.parse(line));
      } catch (e) {
        // 双核并发输出可能交叉，解析失败静默丢弃
      }
    }
  }

  function handleData(data) {
    if (!data) return;
    if (data.f === "cfg") {
      applyConfigToUI(data);
      log(L("配置加载完成（来自设备）", "Configuration loaded from device"));
    } else if (data.f === "log") {
      log("[设备 " + (data.l || "INFO") + "] " + (data.msg || ""));
    }
    // IMU / t / GPS 等实时数据不写入日志
  }

  /* ---------- 构建配置 ---------- */
  function num(id, def) { return parseInt($(id).value, 10) || def; }

  function buildConfigCmd() {
    return {
      f: "cfg",
      port: num("cfgPort", 8888),
      ip: [num("cfgIp0", 0), num("cfgIp1", 0), num("cfgIp2", 0), num("cfgIp3", 0)],
      subnet: [
        num("cfgSubnet0", 0), num("cfgSubnet1", 0),
        num("cfgSubnet2", 0), num("cfgSubnet3", 0)
      ],
      hz_cam_1: num("cfgHzCam1", 20),
      hz_cam_2: num("cfgHzCam2", 30),
      hz_cam_3: num("cfgHzCam3", 40),
      hz_cam_4: num("cfgHzCam4", 50),
      hz_imu_2: num("cfgHzImu2", 10),
      xtal_diff: num("cfgXtalDiff", 0),
      uart_0_baud_rate: num("cfgUart0Baud", 921600),
      uart_1_baud_rate: num("cfgUart1Baud", 9600),
      uart_2_baud_rate: num("cfgUart2Baud", 115200),
      use_gps: $("cfgUseGps").checked,
      use_pps: $("cfgUsePps").checked,
      cam1_ms: num("cfgCam1Ms", 50),
      cam2_ms: num("cfgCam2Ms", 50),
      cam3_ms: num("cfgCam3Ms", 50),
      cam4_ms: num("cfgCam4Ms", 50),
      imu2_ms: num("cfgImu2Ms", 50),
      pps_ms: num("cfgPpsMs", 100),
      version: num("cfgVersion", 400),
      imu: $("cfgImu").checked,
      mid360: $("cfgMid360").checked,
      sleep: num("cfgSleep", 5)
    };
  }

  /* ---------- 回填界面 ---------- */
  function applyConfigToUI(data) {
    var i;
    if (Array.isArray(data.ip) && data.ip.length === 4) {
      for (i = 0; i < 4; i++) $("cfgIp" + i).value = data.ip[i];
    }
    if (Array.isArray(data.subnet) && data.subnet.length === 4) {
      for (i = 0; i < 4; i++) $("cfgSubnet" + i).value = data.subnet[i];
    }
    if (data.port !== undefined) $("cfgPort").value = data.port;

    if (data.hz_cam_1 !== undefined) $("cfgHzCam1").value = data.hz_cam_1;
    if (data.hz_cam_2 !== undefined) $("cfgHzCam2").value = data.hz_cam_2;
    if (data.hz_cam_3 !== undefined) $("cfgHzCam3").value = data.hz_cam_3;
    if (data.hz_cam_4 !== undefined) $("cfgHzCam4").value = data.hz_cam_4;
    if (data.hz_imu_2 !== undefined) $("cfgHzImu2").value = data.hz_imu_2;

    if (data.uart_0_baud_rate !== undefined) setSelectValue("cfgUart0Baud", data.uart_0_baud_rate);
    if (data.uart_1_baud_rate !== undefined) setSelectValue("cfgUart1Baud", data.uart_1_baud_rate);
    if (data.uart_2_baud_rate !== undefined) setSelectValue("cfgUart2Baud", data.uart_2_baud_rate);

    if (data.version !== undefined) {
      setSelectValue("cfgVersion", data.version);
      $("statusVersion").textContent = data.version;
    }
    if (data.xtal_diff !== undefined) {
      $("cfgXtalDiff").value = data.xtal_diff;
      $("statusXtalDiff").textContent = data.xtal_diff;
    }

    if (data.use_gps !== undefined) $("cfgUseGps").checked = !!data.use_gps;
    if (data.use_pps !== undefined) $("cfgUsePps").checked = !!data.use_pps;
    if (data.imu !== undefined) $("cfgImu").checked = !!data.imu;
    if (data.mid360 !== undefined) $("cfgMid360").checked = !!data.mid360;

    if (data.cam1_ms !== undefined) $("cfgCam1Ms").value = data.cam1_ms;
    if (data.cam2_ms !== undefined) $("cfgCam2Ms").value = data.cam2_ms;
    if (data.cam3_ms !== undefined) $("cfgCam3Ms").value = data.cam3_ms;
    if (data.cam4_ms !== undefined) $("cfgCam4Ms").value = data.cam4_ms;
    if (data.imu2_ms !== undefined) $("cfgImu2Ms").value = data.imu2_ms;
    if (data.pps_ms !== undefined) $("cfgPpsMs").value = data.pps_ms;

    if (data.sleep !== undefined) $("cfgSleep").value = data.sleep;

    $("statusLastCfg").textContent = new Date().toLocaleTimeString();
  }

  function setSelectValue(selectId, value) {
    var sel = $(selectId);
    for (var i = 0; i < sel.options.length; i++) {
      if (parseInt(sel.options[i].value, 10) === parseInt(value, 10)) {
        sel.selectedIndex = i;
        return true;
      }
    }
    log(L("下拉选项未找到值: " + value + " (" + selectId + ")",
          "Value not found in dropdown: " + value + " (" + selectId + ")"));
    return false;
  }

  /* ---------- 操作 ---------- */
  function loadConfig() {
    send({ f: "cfg", action: "load" });
    log(L("请求加载配置…", "Requesting configuration…"));
  }

  function sendConfig() {
    send(buildConfigCmd());
    log(L("配置已上传，设备即将重启…", "Configuration uploaded, the board is rebooting…"));
    log(L("串口即将断开，请等待约 5 秒后重新连接",
          "The port will drop — reconnect in about 5 s"));
  }

  // 导出的配置文件按固件版本命名，与 V4-2027 面板保持一致
  var CONFIG_FILE_NAME = "simplesensorsync-v4-2026.json";

  function exportConfig() {
    var cmd = buildConfigCmd();
    var blob = new Blob([JSON.stringify(cmd, null, 2)], { type: "application/json" });
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = CONFIG_FILE_NAME;
    a.click();
    URL.revokeObjectURL(url);
    log(L("配置已导出为 ", "Configuration exported as ") + CONFIG_FILE_NAME);
  }

  function importConfig(event) {
    var file = event.target.files[0];
    if (!file) return;
    var rd = new FileReader();
    rd.onload = function (e) {
      try {
        var data = JSON.parse(e.target.result);
        if (data.f === "cfg") {
          applyConfigToUI(data);
          log(L('配置已导入到界面（尚未上传，请点击「上传配置」生效）',
                "Configuration imported into the form — click “Upload” to apply it"));
        } else {
          log(L('导入失败: 无效的配置文件 (缺少 f:"cfg" 标识)',
                'Import failed: not a config file (missing f:"cfg")'));
        }
      } catch (err) {
        log(L("导入失败: " + err, "Import failed: " + err));
      }
    };
    rd.readAsText(file);
    event.target.value = "";
  }

  function sendQuickJson() {
    var input = $("quickJsonInput");
    var text = input.value.trim();
    if (!text) {
      log(L("请输入 JSON 配置", "Please paste a JSON config first"));
      return;
    }
    try {
      send(JSON.parse(text));
      log(L("快速发送: ", "Quick-send: ") + text.substring(0, 80) +
          (text.length > 80 ? "…" : ""));
      input.value = "";
    } catch (e) {
      log(L("JSON 解析失败: " + e, "JSON parse error: " + e));
    }
  }

  /* ---------- 发送队列 ---------- */
  function send(data) {
    log("[TX] " + JSON.stringify(data));
    if (!port || !port.writable) {
      log(L("串口未连接，请先连接串口", "Port not connected — connect first"));
      return;
    }
    writeQueue.push(data);
    processWriteQueue();
  }

  function processWriteQueue() {
    if (isWriting || writeQueue.length === 0 || !port) return;
    isWriting = true;

    var encoder = new TextEncoder();
    var p = port;
    var writer;

    Promise.resolve()
      .then(function () {
        writer = p.writable.getWriter();
        return (function next() {
          if (writeQueue.length === 0 || !p || !p.writable) return Promise.resolve();
          var data = writeQueue.shift();
          return writer.write(encoder.encode(JSON.stringify(data) + "\n")).then(next);
        })();
      })
      .then(function () {
        try { writer.releaseLock(); } catch (e) {}
      })
      .catch(function (e) {
        log(L("发送失败: " + (e && e.message), "Send failed: " + (e && e.message)));
        try { writer && writer.releaseLock(); } catch (ex) {}
      })
      .then(function () {
        isWriting = false;
        if (writeQueue.length) processWriteQueue();
      });
  }

  /* ---------- 日志 ---------- */
  function log(msg) {
    pendingLogs.push("[" + new Date().toLocaleTimeString() + "] " + msg);
    if (!logUpdateScheduled) {
      logUpdateScheduled = true;
      requestAnimationFrame(flushLogs);
    }
  }

  function flushLogs() {
    var area = $("logArea");
    if (pendingLogs.length) {
      area.value += pendingLogs.join("\n") + "\n";
      area.scrollTop = area.scrollHeight;
      pendingLogs = [];
    }
    logUpdateScheduled = false;
  }

  /* ---------- 提示音 ---------- */
  function playBeep() {
    try {
      var Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      var ctx = new Ctx();
      var osc = ctx.createOscillator();
      var gain = ctx.createGain();
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.frequency.value = 880;
      osc.type = "sine";
      gain.gain.value = 0.15;
      osc.start();
      osc.stop(ctx.currentTime + 0.12);
    } catch (e) {}
  }

  
  function mount(rootEl) {
    root = rootEl;

    // 重新激活面板时把运行态复位（串口、缓冲区、日志队列）
    port = null;
    reader = null;
    reading = false;
    receiveBuffer = "";
    writeQueue = [];
    isWriting = false;
    pendingLogs = [];
    logUpdateScheduled = false;
    connected = false;


    root.dataset.serial = supported ? "supported" : "unsupported";

    $("connectBtn").addEventListener("click", connectSerial);
    $("disconnectBtn").addEventListener("click", disconnectSerial);
    $("loadConfigBtn").addEventListener("click", loadConfig);
    $("sendConfigBtn").addEventListener("click", sendConfig);
    $("exportConfigBtn").addEventListener("click", exportConfig);
    $("importConfigBtn").addEventListener("click", function () {
      $("importConfigFile").click();
    });
    $("importConfigFile").addEventListener("change", importConfig);
    $("quickSendBtn").addEventListener("click", sendQuickJson);
    $("quickJsonInput").addEventListener("keydown", function (e) {
      if (e.key === "Enter") {
        e.preventDefault();
        sendQuickJson();
      }
    });

    applyLangTexts();
    setConnectedUI(false);

    log(L("SimpleSensorSync Studio 2026 就绪", "SimpleSensorSync Studio 2026 ready"));
    log(L("操作说明：", "How to use:"));
    log(L("1. 选择波特率，点击「连接串口」选择设备",
          "1. Pick a baud rate and click “Connect” to choose the board"));
    log(L("2. 连接后点击「加载配置」读取设备当前参数",
          "2. Click “Load” to read the current parameters"));
    log(L("3. 修改参数后点击「上传配置」，设备将重启",
          "3. Edit the values and click “Upload” — the board reboots"));
    log(L("4. 重启后串口断开，等待约 5 秒后重新点击「连接串口」",
          "4. The port drops after reboot; reconnect after ~5 s"));
    if (!supported) {
      log(L("⚠ 当前浏览器不支持 Web Serial，串口功能不可用。请使用桌面版 Chrome / Edge。",
            "⚠ Web Serial is unavailable in this browser. Please use desktop Chrome or Edge."));
    }

    langHandler = applyLangTexts;
    document.addEventListener("isl:lang", langHandler);
  }

  function unmount() {
    if (port) disconnectSerial();
    if (langHandler) {
      document.removeEventListener("isl:lang", langHandler);
      langHandler = null;
    }
    root = null;
  }

  window.StudiOS = window.StudiOS || {};
  window.StudiOS["2026"] = { mount: mount, unmount: unmount };
})();
