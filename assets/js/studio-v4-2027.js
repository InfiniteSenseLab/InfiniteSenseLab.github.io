/* ==========================================================================
   V4-2027 Studio — 串口配置逻辑（Web Serial）· 固件 new_core_rtk_v1.1
   移植自 MultiSensorDataDistributionSystem/tools/V4New.html（占空比触发版）。

   与 V4-2026 的关键差异：触发通道用「频率 + 占空比」（hz_cam_1..4 + duty_cam_1..4），
   串口按用途命名（typc / lidar / gps），开关改成 gps_enable / pps_enable /
   imu_enable / pps_mid360，启动延时改 boot_delay，缺键一律「保留原值」。
   另外多了 PTP 粗对时、实时数据面板（10Hz 合并刷新）、触发状态字节与帧率统计。

   面板 DOM 由 studio-shell.js 从 <template data-panel="2027"> 克隆后调用
   mount(root)；模板里的按钮用 data-act="xxx" 标注，由 mount 统一绑定，
   不依赖内联 onclick（与 2026 面板一致）。
   ========================================================================== */

(function () {
  "use strict";

  var root = null;
  var ratesTimer = null;
  var api = null;

  function $(id) { return root ? root.querySelector("#" + id) : null; }
  function L(zh, en) { return document.documentElement.dataset.lang === "en" ? en : zh; }

  function onVisibility() {
    if (!document.hidden) {
      live.dirty.tick = live.dirty.imu = live.dirty.gnss = true;
      paintLive();
    }
  }


    // ================================================================
    // 常量
    // ================================================================
    const STATUS_BITS = [
        { bit: 0, zh: 'IMU 采样', en: 'IMU sampling' },
        { bit: 1, zh: 'IMU2 触发', en: 'IMU2 trigger' },
        { bit: 2, zh: 'CAM1', en: 'CAM1' },
        { bit: 3, zh: 'CAM2', en: 'CAM2' },
        { bit: 4, zh: 'CAM3', en: 'CAM3' },
        { bit: 5, zh: 'CAM4', en: 'CAM4' },
        { bit: 6, zh: 'PPS 输出', en: 'PPS output' },
        { bit: 7, zh: 'RTK PPS 输入', en: 'RTK PPS input' }
    ];

    // 触发通道：key = 界面 id 后缀，hzKey / dutyKey = 固件报文键名
    const CHANNELS = [
        { key: 'Cam1', name: 'CAM1', hzKey: 'hz_cam_1', dutyKey: 'duty_cam_1' },
        { key: 'Cam2', name: 'CAM2', hzKey: 'hz_cam_2', dutyKey: 'duty_cam_2' },
        { key: 'Cam3', name: 'CAM3', hzKey: 'hz_cam_3', dutyKey: 'duty_cam_3' },
        { key: 'Cam4', name: 'CAM4', hzKey: 'hz_cam_4', dutyKey: 'duty_cam_4' },
        { key: 'Imu2', name: 'IMU2', hzKey: 'hz_imu_2', dutyKey: 'duty_imu_2' }
    ];

    const GNSS_FRAMES = ['GNGGA', 'GPRMC', 'GNRMC', 'PTNTA'];

    // ================================================================
    // 状态
    // ================================================================
    let port = null;
    let reader = null;
    let reading = false;
    let receiveBuffer = '';
    let writeQueue = [];
    let isWriting = false;
    let pendingLogs = [];
    let logUpdateScheduled = false;
    let frameCount = 0;

    // 实时数据缓存（定时器统一刷新 DOM，避免高频帧把页面拖死）
    const live = {
        status: null, tickT: null, tickC: null, tickS: null,
        imu: null, gnss: null,
        bump: { tick: 0, imu: 0, gnss: 0 },
        // 哪些部分有新数据（高频帧只置标记，真正写 DOM 由 10Hz 合并器统一做）
        dirty: { tick: false, imu: false, gnss: false }
    };

    // 实时面板刷新控制
    let liveFrozen = false;        // 冻结显示：数据照收，界面不动，方便读数
    let paintTimer = null;         // 合并刷新的定时器
    let lastStatusMask = -1;       // 上次画过的状态字节
    let bitNodes = null;           // 8 个状态位节点，只创建一次
    const textCache = new Map();   // id -> 上次写入的字符串，值没变就不碰 DOM
    const PAINT_INTERVAL = 100;    // 面板最高 10Hz 刷新

    // 「显示实时数据帧」开关缓存（原来每帧都读一次 DOM）
    let debugFrames = false;
    // 调试帧日志限流：每秒最多 50 条，避免几百 Hz 的帧把日志刷爆
    let debugBudget = 50;
    let debugBudgetAt = 0;

    // PTP 一次往返的中间状态
    let ptp = null;

    // 「加载配置」的等待计时器
    let loadTimer = null;

    // 最近一次已知的设备时间来源：none / ptp / gps / manual
    let lastTimeSrc = 'none';

    // ================================================================
    // 基础工具
    // ================================================================
    function nowUs() { return Math.round(performance.now() * 1000); }

    function intVal(id, def) {
        const v = parseInt($(id).value, 10);
        return Number.isFinite(v) ? v : def;
    }

    function floatVal(id, def) {
        const v = parseFloat($(id).value);
        return Number.isFinite(v) ? v : def;
    }

    function octets(prefix) {
        return [0, 1, 2, 3].map(i => {
            const v = parseInt($(prefix + i).value, 10);
            return Number.isFinite(v) ? v : 0;
        });
    }

    function setVal(id, value) {
        const el = $(id);
        if (!el || value === undefined || value === null) return;
        el.value = value;
    }

    function setOctets(prefix, arr) {
        if (!Array.isArray(arr) || arr.length !== 4) return;
        arr.forEach((v, i) => { $(prefix + i).value = v; });
    }

    function setSelectValue(selectId, value) {
        const sel = $(selectId);
        for (let i = 0; i < sel.options.length; i++) {
            if (parseInt(sel.options[i].value, 10) === parseInt(value, 10)) {
                sel.selectedIndex = i;
                return true;
            }
        }
        log(L('下拉框没有该波特率选项: ', 'No such baud rate: ') + value + ' (' + selectId + ')' + L('，已保留原选择', ' — previous choice kept'));
        return false;
    }

    // ================================================================
    // UI
    // ================================================================
    function setConnectedUI(connected) {
        const statusEl = $('status');
        const connBadge = $('statusConnVal');
        if (connected) {
            statusEl.className = 'status connected';
            statusEl.textContent = L('已连接', 'Connected');
            connBadge.innerHTML = '<span class="badge badge-green">' + L('已连接', 'Connected') + '</span>';
            $('connectBtn').disabled = true;
            $('disconnectBtn').disabled = false;
        } else {
            statusEl.className = 'status disconnected';
            statusEl.textContent = L('未连接', 'Disconnected');
            connBadge.innerHTML = '<span class="badge badge-red">' + L('断开', 'Offline') + '</span>';
            $('connectBtn').disabled = false;
            $('disconnectBtn').disabled = true;
        }
    }

    // 触发占空比 → 周期 / 高电平时间提示
    function updateDutyHints() {
        CHANNELS.forEach(ch => {
            const hz = floatVal('cfgHz' + ch.key, 0);
            const duty = floatVal('cfgDuty' + ch.key, 0);
            const el = $('pw' + ch.key);
            if (!(hz > 0) || !(duty > 0)) {
                el.textContent = L('该路关闭', 'channel off');
                return;
            }
            const periodMs = 1000 / hz;
            const highMs = periodMs * duty / 100;
            el.textContent = L('周期 ', 'period ') + periodMs.toFixed(2) + ' ms · ' + L('高电平 ', 'high ') +
                (highMs >= 1 ? highMs.toFixed(2) + ' ms' : (highMs * 1000).toFixed(0) + ' µs') +
                (duty >= 99.9 ? L('（固件留 5 个 PIO 周期低电平，实际略小于 100%）',
                                  ' (firmware keeps 5 PIO cycles low, so slightly under 100%)') : '');
        });

        // PPS：周期固定 1s
        const ppsDuty = floatVal('cfgDutyPps', 0);
        $('pwPps').textContent = ppsDuty > 0
            ? L('周期 1000 ms · 高电平 ', 'period 1000 ms · high ') + (ppsDuty * 10).toFixed(0) + ' ms' +
              (ppsDuty >= 99.9 ? L('（固件留 5 个 PIO 周期低电平，实际略小于 100%）',
                                   ' (firmware keeps 5 PIO cycles low, so slightly under 100%)') : '') +
              L(' · PPS 后 150 ms 发授时 GNRMC', ' · timing GNRMC is sent 150 ms after PPS')
            : L('引脚不输出（1Hz 节拍照旧运行；授时 GNRMC 需 pps_enable 且已 PTP / GPS / 手动对时）',
                'pin off (the 1 Hz tick still runs; timing GNRMC needs pps_enable plus PTP / GPS / manual sync)');

        updateBroadcastHint();
    }

    function updateBroadcastHint() {
        const ip = octets('cfgIp');
        const mask = octets('cfgSubnet');
        const bc = ip.map((v, i) => (v | (~mask[i] & 0xFF)) & 0xFF);
        $('hintBroadcast').textContent = bc.join('.');
    }

    // ================================================================
    // 串口
    // ================================================================
    async function connectSerial() {
        try {
            log(L('正在请求串口…', 'Requesting serial port…'));
            port = await navigator.serial.requestPort();
            log(L('串口已选择，正在打开…', 'Port selected, opening…'));
            const baudRate = parseInt($('baudRate').value, 10);
            await port.open({ baudRate });
            log(L('串口已打开（波特率 ', 'Port open (baud rate ') + baudRate + ')');

            setConnectedUI(true);
            playBeep();
            startReading();

            // 连接后自动读一次设备的当前配置（只读，不重启）
            setTimeout(() => {
                if (port) {
                    log(L('自动获取设备当前配置…', 'Reading the current config…'));
                    loadConfig();
                    // 顺便问一次时间来源，页面上的“时间来源”才不会空着
                    setTimeout(() => { if (port) send({ f: 'time' }); }, 800);
                }
            }, 500);
        } catch (e) {
            log(L('连接失败: ', 'Connect failed: ') + e);
            port = null;
        }
    }

    async function disconnectSerial() {
        reading = false;

        if (reader) {
            try { await reader.cancel(); } catch (e) {}
            reader = null;
        }

        if (port) {
            try { if (port.readable) await port.readable.closed; } catch (e) {}
            try { await port.close(); } catch (e) {}
            port = null;
        }

        receiveBuffer = '';
        writeQueue = [];
        isWriting = false;
        ptp = null;
        setConnectedUI(false);
        log(L('串口已断开', 'Port closed'));
    }

    function setupDisconnectListener() {
        if (!port) return;
        port.addEventListener('disconnect', () => {
            reading = false;
            reader = null;
            port = null;
            receiveBuffer = '';
            writeQueue = [];
            isWriting = false;
            ptp = null;
            setConnectedUI(false);
            log(L('设备已断开（可能已重启），请等待约 5 秒后重新点「连接串口」', 'Device disconnected (it may be rebooting) — reconnect in ~5 s'));
        });
    }

    async function startReading() {
        reading = true;
        setupDisconnectListener();

        const decoder = new TextDecoder();

        while (reading && port && port.readable) {
            try {
                reader = port.readable.getReader();
                const { value, done } = await reader.read();

                if (done) {
                    reader.releaseLock();
                    reader = null;
                    break;
                }

                if (value) {
                    handleReceive(decoder.decode(value, { stream: true }));
                }

                reader.releaseLock();
                reader = null;
            } catch (e) {
                if (reader) {
                    try { reader.releaseLock(); } catch (ex) {}
                    reader = null;
                }

                if (!port || !port.readable) {
                    reading = false;
                    if (!port) {
                        setConnectedUI(false);
                        log('设备已断开，请等待约 5 秒后重新连接');
                    }
                    break;
                }

                if (e.name === 'AbortError') break;

                if (reading) {
                    log(L('读取错误: ', 'Read error: ') + e.message);
                    await new Promise(r => setTimeout(r, 100));
                }
            }
        }

        if (reading && port && !port.readable) {
            reading = false;
            port = null;
            setConnectedUI(false);
            log('设备已断开，请等待约 5 秒后重新连接');
        }
    }

    // ================================================================
    // 收帧
    // ================================================================
    function handleReceive(text) {
        receiveBuffer += text;

        const lines = receiveBuffer.split('\n');
        receiveBuffer = lines.pop() || '';

        for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed) continue;
            try {
                handleData(JSON.parse(trimmed));
            } catch (e) {
                // 双核并发或半条语句：静默丢弃
            }
        }
    }

    function handleData(data) {
        if (!data || typeof data !== 'object') return;
        frameCount++;

        const f = data.f;

        // ---- 配置 ----
        if (f === 'cfg') {
            if (loadTimer) { clearTimeout(loadTimer); loadTimer = null; }
            applyConfigToUI(data);
            $('statusCfgSource').textContent = L('设备回读', 'From board');
            log(L('已收到设备配置（来自 EEPROM）', 'Configuration received from the board (EEPROM)'));
            return;
        }

        // ---- 日志 ----
        if (f === 'log') {
            const level = data.l || 'INFO';
            log('[设备 ' + level + '] ' + (data.msg || ''));
            return;
        }

        // ---- PTP ----
        if (f === 'a' || f === 'b') {
            handlePtpFrame(data);
            return;
        }

        // ---- 手动对时 / 时间来源 ----
        if (f === 'time') {
            handleTimeFrame(data);
            return;
        }

        // ---- 节拍帧 ----
        if (f === 't') {
            live.bump.tick++;
            live.status = (data.s === undefined || data.s === null) ? live.status : (data.s & 0xFF);
            live.tickT = data.t;
            live.tickC = data.c;
            live.tickS = data.s;
            live.dirty.tick = true;
            schedulePaint();
            if (debugFrames) {
                debugLog('[t] s=' + data.s + ' t=' + data.t + ' c=' + data.c);
            }
            return;
        }

        // ---- IMU 帧 ----
        if (f === 'imu') {
            live.bump.imu++;
            live.imu = data;
            live.dirty.imu = true;
            schedulePaint();
            if (debugFrames) {
                debugLog('[imu] ' + JSON.stringify(data.d || []) + (data.q ? ' q=' + JSON.stringify(data.q) : ''));
            }
            return;
        }

        // ---- GNSS ----
        if (GNSS_FRAMES.indexOf(f) >= 0) {
            live.bump.gnss++;
            live.gnss = data;
            live.dirty.gnss = true;
            schedulePaint();
            if (debugFrames) {
                debugLog('[gnss ' + f + '] ' + (data.d || ''));
            }
            return;
        }

        if (debugFrames) {
            debugLog('[未知帧] ' + JSON.stringify(data).substring(0, 160));
        }
    }

    // ================================================================
    // 时间（绝对时间戳渲染 + 手动对时 {"f":"time"}）
    // ================================================================
    const TIME_SRC_TEXT = {
        none:   ['未对时', 'not synced'],
        ptp:    ['PTP', 'PTP'],
        gps:    ['GPS / RTK', 'GPS / RTK'],
        manual: ['手动', 'manual']
    };

    function pad(n, w) { return String(n).padStart(w || 2, '0'); }

    // µs（Unix 纪元）→ "YYYY-MM-DD HH:MM:SS.ffffff UTC"
    function fmtUnixUs(us) {
        const v = Number(us);
        if (!Number.isFinite(v) || v <= 0) return '—';
        const d = new Date(Math.floor(v / 1000));
        if (isNaN(d.getTime())) return '—';
        const frac = String(((v % 1000000) + 1000000) % 1000000).padStart(6, '0');
        return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()) + ' ' +
            pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes()) + ':' + pad(d.getUTCSeconds()) +
            '.' + frac + ' UTC';
    }

    // 设备上报的时间戳：≥1e12 视为 Unix 纪元，否则视为上电后的计数
    function fmtStamp(us) {
        const v = Number(us);
        if (!Number.isFinite(v) || v <= 0) return '—';
        return v >= 1e12 ? fmtUnixUs(v) : L('上电 ', 'boot ') + (v / 1e6).toFixed(3) + ' s';
    }

    function setTimeSrcBadge(src) {
        const el = $('timeSrc');
        if (!el) return;
        const key = TIME_SRC_TEXT[src] ? src : 'none';
        const t = TIME_SRC_TEXT[key];
        const color = key === 'manual' ? 'badge-orange' : (key === 'ptp' || key === 'gps' ? 'badge-green' : 'badge-gray');
        el.innerHTML = '<span class="badge ' + color + '">' + L(t[0], t[1]) + '</span>';
        lastTimeSrc = src;
    }

    // datetime-local 字符串（本地时区）→ µs
    function inputToUnixUs(str) {
        const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?(?:\.(\d{1,3}))?$/.exec(String(str || '').trim());
        if (!m) return null;
        const d = new Date(
            parseInt(m[1], 10), parseInt(m[2], 10) - 1, parseInt(m[3], 10),
            parseInt(m[4], 10), parseInt(m[5], 10), m[6] ? parseInt(m[6], 10) : 0,
            m[7] ? parseInt((m[7] + '00').slice(0, 3), 10) : 0
        );
        const ms = d.getTime();
        return Number.isFinite(ms) ? ms * 1000 : null;
    }

    function fillNowInput() {
        const d = new Date();
        $('manualTimeInput').value = d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) +
            'T' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
    }

    function sendHostTimeNow() {
        if (!port) { log(L('串口未连接，请先连接串口', 'Port not connected — connect first')); return; }
        const us = Math.round(Date.now() * 1000);
        send({ f: 'time', t: us });
        log(L('手动对时：按主机时间发送 {"f":"time","t":', 'Manual sync: sending {"f":"time","t":') + us +
            '} → UTC ' + fmtUnixUs(us));
        fillNowInput();
    }

    function sendManualTimeFromInput() {
        if (!port) { log(L('串口未连接，请先连接串口', 'Port not connected — connect first')); return; }
        const us = inputToUnixUs($('manualTimeInput').value);
        if (us === null) {
            log(L('请先填写目标时间', 'Fill in the target time first'));
            return;
        }
        send({ f: 'time', t: us });
        log(L('手动对时：发送 {"f":"time","t":', 'Manual sync: sending {"f":"time","t":') + us +
            '} → UTC ' + fmtUnixUs(us));
    }

    function sendUtcString() {
        if (!port) { log(L('串口未连接，请先连接串口', 'Port not connected — connect first')); return; }
        const raw = String($('manualUtcInput').value || '').trim();
        if (!/^\d{4}[-/.]\d{1,2}[-/.]\d{1,2}[ T_]\d{1,2}:\d{1,2}(:\d{1,2}([.,]\d{1,9})?)?[Zz]?$/.test(raw)) {
            log(L('UTC 字符串格式应为 YYYY-MM-DD hh:mm:ss[.ffffff]，例如 2026-12-10 14:26:40.123456',
                  'UTC string must look like YYYY-MM-DD hh:mm:ss[.ffffff], e.g. 2026-12-10 14:26:40.123456'));
            return;
        }
        send({ f: 'time', utc: raw });
        log(L('手动对时：发送 {"f":"time","utc":"', 'Manual sync: sending {"f":"time","utc":"') + raw + '"}');
    }

    function queryDeviceTime() {
        if (!port) { log(L('串口未连接，请先连接串口', 'Port not connected — connect first')); return; }
        send({ f: 'time' });
        log(L('查询设备时间…', 'Querying device time…'));
    }

    function clearDeviceTime() {
        if (!port) { log(L('串口未连接，请先连接串口', 'Port not connected — connect first')); return; }
        send({ f: 'time', action: 'clear' });
        log(L('已请求清除对时', 'Clear-sync request sent'));
    }

    // 设备回帧：{"f":"time","ok":1,"src":"ptp|gps|manual","t":ms,"utc":µs,"drift_ppb":n}
    function handleTimeFrame(data) {
        const src = String(data.src || 'none');
        setTimeSrcBadge(src);

        if (data.utc) {
            setText('timeNow', String(data.utc) + ' UTC');
        } else if (data.t !== undefined && data.t !== null) {
            setText('timeNow', fmtUnixUs(data.t));
        }

        if (data.drift_ppb !== undefined && data.drift_ppb !== null) {
            const ppm = Number(data.drift_ppb) / 1000;
            setText('timeDrift', Number.isFinite(ppm) ? ppm.toFixed(3) + ' ppm' : '—');
        }

        // 时间来源变了，PTP 面板的说法也要跟着变
        const st = $('ptpState');
        if (st) {
            if (src === 'manual') {
                st.innerHTML = '<span class="badge badge-orange">' + L('被手动对时覆盖', 'overridden by manual sync') + '</span>';
            } else if (src === 'gps') {
                st.innerHTML = '<span class="badge badge-green">' + L('已对时（GPS / RTK 接管）', 'synced (GPS / RTK)') + '</span>';
            } else if (src === 'ptp') {
                st.innerHTML = '<span class="badge badge-green">' + L('已对时（PTP 生效）', 'synced (PTP)') + '</span>';
            } else if (st.textContent.indexOf('—') < 0) {
                st.innerHTML = '<span class="badge badge-gray">' + L('未对时', 'not synced') + '</span>';
            }
        }

        const okFlag = (data.ok === 0 || data.ok === false) ? false : true;
        log(L('设备时间：', 'Device time: ') + (data.utc ? String(data.utc) : '?') + ' UTC' +
            L('（来源 ', ' (source ') + (TIME_SRC_TEXT[src] ? L(TIME_SRC_TEXT[src][0], TIME_SRC_TEXT[src][1]) : src) +
            (okFlag ? '' : L('，失败：', ', failed: ') + (data.msg || '')) +
            (okFlag && data.msg ? L('，', ', ') + data.msg : '') + '）');
    }

    // ================================================================
    // PTP
    // ================================================================
    function ptpSync() {
        if (!port) { log(L('串口未连接，请先连接串口', 'Port not connected — connect first')); return; }
        ptp = { t1: nowUs(), gotA: false, t2: null, t3: null, t4: null, timer: null };
        $('ptpState').innerHTML = '<span class="badge badge-orange">' + L('进行中', 'running') + '</span>';
        log(L('PTP: 发送 {"f":"a"} …', 'PTP: sending {"f":"a"} …'));
        send({ f: 'a' });

        if (lastTimeSrc === 'manual') {
            log(L('注意：设备时间来源是「手动」，固件会忽略本次回送的偏移并打 WARNING；要恢复 PTP 请先点「清除对时」',
                  'Note: the device time source is manual, so the firmware ignores this offset and logs a WARNING — click “Clear sync” first to get PTP back'));
        }

        ptp.timer = setTimeout(() => {
            if (ptp && !ptp.gotA) {
                log(L('PTP: 2 秒内没有收到设备回帧', 'PTP: no reply from the board within 2 s'));
                $('ptpState').innerHTML = '<span class="badge badge-red">' + L('超时', 'timeout') + '</span>';
                ptp = null;
            }
        }, 2000);
    }

    function handlePtpFrame(data) {
        const t = nowUs();

        // 设备对 {"f":"a"} 的第一帧回复：{"f":"a","b":设备时间}
        if (data.f === 'a' && ptp && !ptp.gotA) {
            ptp.gotA = true;
            ptp.t2 = Number(data.b);
            return;
        }

        // 第二帧：{"f":"b","b":设备时间,"a":设备时间}
        if (data.f === 'b' && ptp) {
            clearTimeout(ptp.timer);
            ptp.t3 = Number(data.a);
            ptp.t4 = t;

            const t1 = ptp.t1, t2 = ptp.t2, t3 = ptp.t3, t4 = ptp.t4;
            const offset = Math.round(((t2 - t1) + (t3 - t4)) / 2);
            const delay = Math.round(((t4 - t1) - (t3 - t2)) / 2);
            const rtt = t4 - t1;

            $('ptpRtt').textContent = (rtt / 1000).toFixed(2) + ' ms';
            $('ptpOffset').textContent = (offset / 1000).toFixed(2) + ' ms';
            $('ptpDelay').textContent = (delay / 1000).toFixed(3) + ' ms';

            log('PTP: t1=' + t1 + ' t2=' + t2 + ' t3=' + t3 + ' t4=' + t4);
            log('PTP: ' + L('往返', 'RTT') + ' ' + rtt + 'µs, ' + L('偏移', 'offset') + ' ' + offset + 'µs, ' + L('延时', 'delay') + ' ' + delay + 'µs');

            // 回送偏移（固件：SetPtpTimeOffset(doc["b"], doc["a"])）
            send({ f: 'b', b: offset, a: delay });
            $('ptpState').innerHTML = '<span class="badge badge-blue">' + L('已回送，待确认', 'sent, awaiting') + '</span>';
            log(L('PTP: 已回送 ', 'PTP: applied ') + '{"f":"b","b":' + offset + ',"a":' + delay + '}');

            // 回送后问一次时间来源，用来确认固件是否真的接受了这次对时
            setTimeout(() => { if (port) send({ f: 'time' }); }, 150);
            ptp = null;
            return;
        }

        if (debugFrames) {
            debugLog('[ptp] ' + JSON.stringify(data));
        }
    }

    function ptpClear() {
        if (!port) { log(L('串口未连接，请先连接串口', 'Port not connected — connect first')); return; }
        send({ f: 'b', b: 0, a: 0 });
        $('ptpRtt').textContent = '—';
        $('ptpOffset').textContent = '0.00 ms';
        $('ptpDelay').textContent = '0.000 ms';
        $('ptpState').innerHTML = '<span class="badge badge-gray">' + L('已清除', 'cleared') + '</span>';
        log(L('PTP: 已发送清除偏移 ', 'PTP: offset cleared ') + '{"f":"b","b":0,"a":0}');
        // 清除后问一次来源：若仍显示 manual，说明要用「清除对时」才彻底放掉手动时间
        setTimeout(() => { if (port) send({ f: 'time' }); }, 150);
    }

    // ================================================================
    // 实时面板刷新
    //   · 高频帧（t / imu，可达数百 Hz）只写内存并置脏标记，不碰 DOM
    //   · DOM 写入由 schedulePaint() 合并，最高 10Hz
    //   · 状态位节点只创建一次，之后只切 class
    //   · 每个单元格缓存上次文本，值没变就不写，避免无谓重排/重绘
    // ================================================================
    function schedulePaint() {
        if (liveFrozen || paintTimer !== null) return;
        paintTimer = setTimeout(() => {
            paintTimer = null;
            paintLive();
        }, PAINT_INTERVAL);
    }

    function toggleLiveFreeze() {
        liveFrozen = !liveFrozen;
        const btn = $('liveFreezeBtn');
        if (liveFrozen) {
            btn.textContent = L('继续刷新', 'Resume');
            btn.classList.remove('gray');
            btn.classList.add('primary');
            log(L('实时面板已冻结：数据仍在接收，界面暂停刷新', 'Live panel frozen: data still arrives, the UI stops repainting'));
        } else {
            btn.textContent = L('冻结显示', 'Freeze');
            btn.classList.remove('primary');
            btn.classList.add('gray');
            live.dirty.tick = live.dirty.imu = live.dirty.gnss = true;
            paintLive();
            log(L('实时面板已恢复刷新', 'Live panel resumed'));
        }
    }

    // 值没变就不写 DOM
    function setText(id, str) {
        if (textCache.get(id) === str) return;
        textCache.set(id, str);
        const el = $(id);
        if (el) el.textContent = str;
    }

    function buildBitNodes() {
        const box = $('liveBits');
        box.textContent = '';
        bitNodes = STATUS_BITS.map(b => {
            const div = document.createElement('div');
            div.className = 'bit';
            const dot = document.createElement('span');
            dot.className = 'dot';
            div.appendChild(dot);
            div.appendChild(document.createTextNode(L(b.zh, b.en)));
            box.appendChild(div);
            return div;
        });
    }

    function paintLive() {
        if (liveFrozen) return;

        // 状态位：只在字节变化时切换 class，不重建 innerHTML
        if (!bitNodes) buildBitNodes();
        const s = live.status;
        if (s !== null && s !== undefined && s !== lastStatusMask) {
            const prev = lastStatusMask < 0 ? 0 : lastStatusMask;
            const diff = (prev ^ s) & 0xFF;   // 只动变化的位
            lastStatusMask = s;
            if (diff) {
                for (let i = 0; i < STATUS_BITS.length; i++) {
                    const b = STATUS_BITS[i].bit;
                    if ((diff >> b) & 1) bitNodes[i].classList.toggle('on', ((s >> b) & 1) === 1);
                }
            }
            setText('liveStatusRaw', '0x' + s.toString(16).toUpperCase().padStart(2, '0') + ' (' + s + ')');
        }

        setText('statusFrames', String(frameCount));

        // 节拍帧
        if (live.dirty.tick) {
            live.dirty.tick = false;
            setText('liveTickT', live.tickT === null ? '—' : String(live.tickT));
            setText('liveTickC', live.tickC === null ? '—' : String(live.tickC));
            setText('liveTickS', live.tickS === null ? '—' : String(live.tickS));
            setText('liveTickMode', fmtStamp(live.tickT));
        }

        // IMU
        const im = live.imu;
        if (live.dirty.imu && im) {
            live.dirty.imu = false;
            if (Array.isArray(im.d)) {
                const d = im.d;
                setText('imuAx', fmt(d[0], 3));
                setText('imuAy', fmt(d[1], 3));
                setText('imuAz', fmt(d[2], 3));
                setText('imuGx', fmt(d[3], 2));
                setText('imuGy', fmt(d[4], 2));
                setText('imuGz', fmt(d[5], 2));
                setText('imuTemp', fmt(d[6], 1));
            }
            if (Array.isArray(im.q) && im.q.length === 4) {
                setText('imuQuat', im.q.map(v => Number(v).toFixed(3)).join(', '));
                const e = quatToEuler(im.q[0], im.q[1], im.q[2], im.q[3]);
                setText('imuEuler', e.map(v => v.toFixed(1)).join(' / '));
            }
            setText('imuStamp', fmtStamp(im.t) + (im.c === undefined ? '' : ' · c=' + im.c));
        }

        // GNSS（用 textContent，不拼 innerHTML）
        const g = live.gnss;
        if (live.dirty.gnss && g) {
            live.dirty.gnss = false;
            const parts = [String(g.f)];
            if (g.t !== undefined) parts.push('t=' + fmtStamp(g.t));
            if (g.pps !== undefined) parts.push('pps=' + fmtStamp(g.pps));
            if (g.g !== undefined) parts.push('g=' + g.g + (g.g ? L('（已收到授时 GNRMC）', ' (timing GNRMC received)') : L('（未收到 PPS / 授时 GNRMC）', ' (no PPS / timing GNRMC yet)')));
            setText('liveGnssHead', parts.join(' · '));
            setText('liveGnssBody', String(g.d || ''));
        }
    }

    function paintRates() {
        if (liveFrozen) {
            live.bump.tick = 0;
            live.bump.imu = 0;
            live.bump.gnss = 0;
            return;   // 冻结时连帧率也停住
        }
        setText('liveRateTick', live.bump.tick + ' /s');
        setText('liveRateImu', live.bump.imu + ' /s');
        setText('liveRateGnss', live.bump.gnss + ' /s');
        live.bump.tick = 0;
        live.bump.imu = 0;
        live.bump.gnss = 0;
    }

    function debugLog(msg) {
        const now = performance.now();
        if (now - debugBudgetAt > 1000) { debugBudgetAt = now; debugBudget = 50; }
        if (debugBudget <= 0) return;
        debugBudget--;
        log(msg);
    }

    function fmt(v, digits) {
        if (v === undefined || v === null) return '—';
        const n = Number(v);
        return Number.isFinite(n) ? n.toFixed(digits) : String(v);
    }

    function quatToEuler(w, x, y, z) {
        const sinr = 2 * (w * x + y * z);
        const cosr = 1 - 2 * (x * x + y * y);
        const roll = Math.atan2(sinr, cosr);

        let sinp = 2 * (w * y - z * x);
        if (Math.abs(sinp) >= 1) sinp = Math.sign(sinp) * Math.PI / 2;
        const pitch = Math.asin(sinp);

        const siny = 2 * (w * z + x * y);
        const cosy = 1 - 2 * (y * y + z * z);
        const yaw = Math.atan2(siny, cosy);

        return [roll, pitch, yaw].map(r => r * 180 / Math.PI);
    }

    // ================================================================
    // 配置报文
    // ================================================================
    function buildConfigCmd() {
        const cmd = {
            f: 'cfg',
            port: intVal('cfgPort', 8888),
            ip: octets('cfgIp'),
            subnet: octets('cfgSubnet'),
            hz_cam_1: intVal('cfgHzCam1', 10),
            hz_cam_2: intVal('cfgHzCam2', 10),
            hz_cam_3: intVal('cfgHzCam3', 10),
            hz_cam_4: intVal('cfgHzCam4', 10),
            hz_imu_2: intVal('cfgHzImu2', 10),
            duty_cam_1: floatVal('cfgDutyCam1', 50),
            duty_cam_2: floatVal('cfgDutyCam2', 50),
            duty_cam_3: floatVal('cfgDutyCam3', 50),
            duty_cam_4: floatVal('cfgDutyCam4', 50),
            duty_imu_2: floatVal('cfgDutyImu2', 50),
            duty_pps: floatVal('cfgDutyPps', 10),
            typc: intVal('cfgTypc', 921600),
            lidar: intVal('cfgLidar', 9600),
            gps: intVal('cfgGps', 115200),
            gps_enable: $('cfgGpsEnable').checked,
            gps_time_sync: $('cfgGpsTimeSync').checked,
            pps_enable: $('cfgPpsEnable').checked,
            imu_enable: $('cfgImuEnable').checked,
            pps_mid360: $('cfgMid360').checked,
            boot_delay: intVal('cfgBootDelay', 5)
        };
        return cmd;
    }

    // 上传前的客户端校验：只拦截明显的越界，避免白重启一次
    function validateConfig(cmd) {
        const problems = [];

        if (!(cmd.port >= 1 && cmd.port <= 65535)) problems.push(L('port 必须在 1~65535', 'port must be 1~65535'));
        for (let i = 0; i < 4; i++) {
            if (!(cmd.ip[i] >= 0 && cmd.ip[i] <= 255)) problems.push(L('IP 第 ', 'IP octet ') + (i + 1) + L(' 段越界', ' out of range'));
            if (!(cmd.subnet[i] >= 0 && cmd.subnet[i] <= 255)) problems.push(L('掩码第 ', 'mask octet ') + (i + 1) + L(' 段越界', ' out of range'));
        }

        // 掩码必须连续且非 0
        const mask = ((cmd.subnet[0] << 24) | (cmd.subnet[1] << 16) | (cmd.subnet[2] << 8) | cmd.subnet[3]) >>> 0;
        const inv = (~mask) >>> 0;
        const contiguous = mask !== 0 && ((inv & (inv + 1)) >>> 0) === 0;
        if (!contiguous) problems.push(L('子网掩码必须是连续且非 0（如 255.255.255.0）', 'subnet mask must be contiguous and non-zero (e.g. 255.255.255.0)'));

        CHANNELS.forEach(ch => {
            const raw = String($('cfgHz' + ch.key).value || '').trim();
            if (raw !== '' && !/^\d+$/.test(raw)) {
                problems.push(ch.name + L(' 频率必须是整数 Hz（填空/小数会被固件忽略）',
                                          ' rate must be an integer Hz (blank or fractional values are ignored by the firmware)'));
            }
            const hzVal = cmd[ch.hzKey];
            if (!(hzVal >= 0 && hzVal <= 500)) problems.push(ch.name + L(' 频率必须在 0~500 Hz', ' rate must be 0~500 Hz'));
            const dutyVal = cmd[ch.dutyKey];
            if (!(dutyVal >= 0 && dutyVal <= 100)) problems.push(ch.name + L(' 占空比必须在 0~100 %', ' duty must be 0~100 %'));
        });
        if (!(cmd.duty_pps >= 0 && cmd.duty_pps <= 100)) problems.push(L('PPS 占空比必须在 0~100 %', 'PPS duty must be 0~100 %'));

        [['typc', cmd.typc], ['lidar', cmd.lidar], ['gps', cmd.gps]].forEach(([name, v]) => {
            if (!(v > 0)) problems.push(name + L(' 波特率必须大于 0', ' baud rate must be > 0'));
        });

        if (!(cmd.boot_delay >= 0)) problems.push(L('boot_delay 不能为负', 'boot_delay cannot be negative'));

        return problems;
    }

    function applyConfigToUI(data) {
        setOctets('cfgIp', data.ip);
        setOctets('cfgSubnet', data.subnet);
        setVal('cfgPort', data.port);

        setVal('cfgHzCam1', data.hz_cam_1);
        setVal('cfgHzCam2', data.hz_cam_2);
        setVal('cfgHzCam3', data.hz_cam_3);
        setVal('cfgHzCam4', data.hz_cam_4);
        setVal('cfgHzImu2', data.hz_imu_2);

        setVal('cfgDutyCam1', data.duty_cam_1);
        setVal('cfgDutyCam2', data.duty_cam_2);
        setVal('cfgDutyCam3', data.duty_cam_3);
        setVal('cfgDutyCam4', data.duty_cam_4);
        setVal('cfgDutyImu2', data.duty_imu_2);
        setVal('cfgDutyPps', data.duty_pps);

        if (data.typc !== undefined) setSelectValue('cfgTypc', data.typc);
        if (data.lidar !== undefined) setSelectValue('cfgLidar', data.lidar);
        if (data.gps !== undefined) setSelectValue('cfgGps', data.gps);

        if (data.gps_enable !== undefined) $('cfgGpsEnable').checked = !!data.gps_enable;
        if (data.gps_time_sync !== undefined) $('cfgGpsTimeSync').checked = !!data.gps_time_sync;
        if (data.pps_enable !== undefined) $('cfgPpsEnable').checked = !!data.pps_enable;
        if (data.imu_enable !== undefined) $('cfgImuEnable').checked = !!data.imu_enable;
        if (data.pps_mid360 !== undefined) $('cfgMid360').checked = !!data.pps_mid360;

        setVal('cfgBootDelay', data.boot_delay);

        updateDutyHints();
        $('statusLastCfg').textContent = new Date().toLocaleTimeString();
    }

    // ================================================================
    // 操作
    // ================================================================
    function loadConfig() {
        if (!port) { log(L('串口未连接，请先连接串口', 'Port not connected — connect first')); return; }
        send({ f: 'cfg', action: 'load' });
        log(L('已发送: ', 'Sent: ') + '{"f":"cfg","action":"load"}' + L('（只读，不重启）', ' (read-only, no reboot)'));

        if (loadTimer) clearTimeout(loadTimer);
        loadTimer = setTimeout(() => {
            loadTimer = null;
            log(L('2 秒内没收到配置回帧：EEPROM 可能还是空的（从未保存过配置），也可能是设备刚上电还没就绪。', 'No config reply within 2 s: the EEPROM may be empty (never saved) or the board is still booting.'));
            log(L('可以直接按需填参数后点「上传配置」，或稍后再点一次「加载配置」。', 'Fill in the values and click “Upload”, or retry “Load” in a moment.'));
        }, 2000);
    }

    function sendConfig() {
        if (!port) { log(L('串口未连接，请先连接串口', 'Port not connected — connect first')); return; }

        const cmd = buildConfigCmd();
        const problems = validateConfig(cmd);
        if (problems.length) {
            log(L('配置有 ', 'Configuration has ') + problems.length + L(' 处问题，已取消上传：', ' problem(s) — upload cancelled:'));
            problems.forEach(p => log('  - ' + p));
            return;
        }

        send(cmd);
        $('statusCfgSource').textContent = L('本页上传', 'Uploaded here');
        log(L('配置已上传，设备即将重启；串口断开属正常现象，请等待约 5 秒后重新连接', 'Configuration uploaded; the board is rebooting. The port will drop — reconnect in ~5 s'));
    }

    // 导出的配置文件按固件版本命名，与 V4-2026 面板保持一致
    var CONFIG_FILE_NAME = "simplesensorsync-v4-2027.json";

    function exportConfig() {
        const cmd = buildConfigCmd();
        const blob = new Blob([JSON.stringify(cmd, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = CONFIG_FILE_NAME;
        a.click();
        URL.revokeObjectURL(url);
        log(L('配置已导出为 ', 'Configuration exported as ') + CONFIG_FILE_NAME);
    }

    function importConfig(event) {
        const file = event.target.files[0];
        if (!file) return;
        const rd = new FileReader();
        rd.onload = function (e) {
            try {
                const data = JSON.parse(e.target.result);
                if (data.f !== 'cfg') {
                    log(L('导入失败：不是配置文件（缺少 f:"cfg"）', 'Import failed: not a config file (missing f:"cfg")'));
                } else {
                    applyConfigToUI(data);
                    $('statusCfgSource').textContent = L('本地文件导入', 'Imported file');
                    log(L('配置已导入界面（尚未上传，点「上传配置」才生效）', 'Configuration imported into the form — click “Upload” to apply it'));
                }
            } catch (err) {
                log(L('导入失败: ', 'Import failed: ') + err);
            }
        };
        rd.readAsText(file);
        event.target.value = '';
    }

    function sendQuickJson() {
        const input = $('quickJsonInput');
        const text = input.value.trim();
        if (!text) { log(L('请输入 JSON', 'Please paste a JSON payload first')); return; }
        if (!port) { log(L('串口未连接，请先连接串口', 'Port not connected — connect first')); return; }
        try {
            const data = JSON.parse(text);
            send(data);
            log(L('快速发送: ', 'Quick-send: ') + (text.length > 100 ? text.substring(0, 100) + '…' : text));
            input.value = '';
        } catch (e) {
            log(L('JSON 解析失败: ', 'JSON parse error: ') + e);
        }
    }

    // ================================================================
    // 发送队列
    // ================================================================
    async function send(data) {
        log(L('发送: ', 'TX: ') + JSON.stringify(data));

        if (!port || !port.writable) {
            log(L('串口不可写，请先连接串口', 'Port is not writable — connect first'));
            return;
        }

        writeQueue.push(data);
        processWriteQueue();
    }

    async function processWriteQueue() {
        if (isWriting || writeQueue.length === 0 || !port) return;

        isWriting = true;
        try {
            const writer = port.writable.getWriter();
            const encoder = new TextEncoder();

            while (writeQueue.length > 0 && port && port.writable) {
                const data = writeQueue.shift();
                await writer.write(encoder.encode(JSON.stringify(data) + '\n'));
            }

            writer.releaseLock();
        } catch (e) {
            log(L('发送失败: ', 'Send failed: ') + e.message);
        } finally {
            isWriting = false;
        }
    }

    // ================================================================
    // 日志
    // ================================================================
    function log(msg) {
        pendingLogs.push('[' + new Date().toLocaleTimeString() + '] ' + msg);

        if (!logUpdateScheduled) {
            logUpdateScheduled = true;
            requestAnimationFrame(flushLogs);
        }
    }

    function flushLogs() {
        const logArea = $('logArea');
        if (pendingLogs.length > 0) {
            logArea.value += pendingLogs.join('\n') + '\n';
            // 只保留最近 1500 行，避免长时间高频调试图日志拖慢页面
            if (logArea.value.length > 150000) {
                const lines = logArea.value.split('\n');
                logArea.value = lines.slice(Math.max(0, lines.length - 1500)).join('\n');
            }
            logArea.scrollTop = logArea.scrollHeight;
            pendingLogs = [];
        }
        logUpdateScheduled = false;
    }

    function playBeep() {
        try {
            const ctx = new (window.AudioContext || window.webkitAudioContext)();
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.connect(gain);
            gain.connect(ctx.destination);
            osc.frequency.value = 880;
            osc.type = 'sine';
            gain.gain.value = 0.3;
            osc.start();
            osc.stop(ctx.currentTime + 0.15);
        } catch (e) {}
    }


  // ================================================================
  // 生命周期：由 studio-shell.js 调用
  // ================================================================
  function mount(rootEl) {
    root = rootEl;

    // 运行态复位
    port = null;
    reader = null;
    reading = false;
    receiveBuffer = '';
    writeQueue = [];
    isWriting = false;
    ptp = null;
    frameCount = 0;
    pendingLogs = [];
    logUpdateScheduled = false;
    live.status = live.tickT = live.tickC = live.tickS = null;
    live.imu = live.gnss = null;
    live.bump.tick = live.bump.imu = live.bump.gnss = 0;
    live.dirty.tick = live.dirty.imu = live.dirty.gnss = true;
    textCache.clear();
    bitNodes = null;
    lastStatusMask = -1;
    debugFrames = false;
    liveFrozen = false;
    if (paintTimer) { clearTimeout(paintTimer); paintTimer = null; }
    if (loadTimer) { clearTimeout(loadTimer); loadTimer = null; }

    // 时间来源相关显示复位
    lastTimeSrc = 'none';
    setText('timeNow', '—');
    setText('timeDrift', '—');
    setTimeSrcBadge('none');

      $('connectBtn').addEventListener('click', connectSerial);
      $('disconnectBtn').addEventListener('click', disconnectSerial);
      $('disconnectBtn').disabled = true;

      $('quickJsonInput').addEventListener('keydown', function (e) {
          if (e.key === 'Enter') {
              e.preventDefault();
              sendQuickJson();
          }
      });

      // 手动对时：UTC 输入框回车即发送
      $('manualUtcInput').addEventListener('keydown', function (e) {
          if (e.key === 'Enter') {
              e.preventDefault();
              sendUtcString();
          }
      });

      // 占空比/频率联动提示
      CHANNELS.forEach(ch => {
          $('cfgHz' + ch.key).addEventListener('input', updateDutyHints);
          $('cfgDuty' + ch.key).addEventListener('input', updateDutyHints);
      });
      $('cfgDutyPps').addEventListener('input', updateDutyHints);
      [0, 1, 2, 3].forEach(i => {
          $('cfgIp' + i).addEventListener('input', updateBroadcastHint);
          $('cfgSubnet' + i).addEventListener('input', updateBroadcastHint);
      });

      updateDutyHints();
      paintLive();

      $('cfgDebugFrames').addEventListener('change', function (e) {
          debugFrames = e.target.checked;
      });

      // 切回标签页时补一次刷新
      document.addEventListener('visibilitychange', onVisibility);
      ratesTimer = setInterval(paintRates, 1000);

      // 导入按钮（原来是内联 onclick，移植后统一走 api）
      $('importConfigFile').addEventListener('change', importConfig);

      log(L('SimpleSensorSync Studio 2027 就绪', 'SimpleSensorSync Studio 2027 ready'));
      log(L('1. 选择波特率（出厂 typc = 921600），点「连接串口」选择设备', '1. Pick a baud rate (factory typc = 921600) and click “Connect”'));
      log(L('2. 连接后自动读取设备当前配置，也可手动点「加载配置」', '2. The current config is read automatically after connecting; “Load” re-reads it'));
      log(L('3. 修改参数后点「上传配置」，设备写入 EEPROM 并重启', '3. Edit the values, then “Upload” — the board writes EEPROM and reboots'));
      log(L('4. 重启后串口断开，等约 5 秒再重新连接', '4. The port drops after the reboot; reconnect after ~5 s'));
      log(L('5. 需要时间对齐时点「PTP 对时」；要用 GPS/RTK 对时，请打开 gps_time_sync',
            '5. Click “Sync” for PTP offset alignment; for GPS/RTK timing turn on gps_time_sync'));
      log(L('6. 只查设备时间点「查询设备时间」；要强制以主机时间为准，用「手动对时」',
            '6. “Query device time” just reads it; use “Manual sync” to force the host time'));
      log(L('7. 手动对时会覆盖 PTP / GPS 来源，恢复前先点「清除对时」',
            '7. Manual sync overrides PTP / GPS — click “Clear sync” before going back'));

    document.addEventListener('isl:lang', onLang);

    Array.prototype.forEach.call(root.querySelectorAll('[data-act]'), function (btn) {
      var name = btn.getAttribute('data-act');
      btn.addEventListener('click', function (e) {
        e.preventDefault();
        if (typeof api[name] === 'function') api[name]();
      });
    });
  }

  function onLang() {
    updateDutyHints();
    setConnectedUI(!!(port && port.writable));
    setTimeSrcBadge(lastTimeSrc);
    if (bitNodes) {
      STATUS_BITS.forEach(function (b, i) {
        var n = bitNodes[i];
        if (n && n.lastChild && n.lastChild.nodeType === 3) n.lastChild.nodeValue = L(b.zh, b.en);
      });
    }
  }

  function unmount() {
    if (ratesTimer) { clearInterval(ratesTimer); ratesTimer = null; }
    if (paintTimer) { clearTimeout(paintTimer); paintTimer = null; }
    if (loadTimer) { clearTimeout(loadTimer); loadTimer = null; }
    document.removeEventListener('visibilitychange', onVisibility);
    document.removeEventListener('isl:lang', onLang);
    if (port) {
      reading = false;
      try { if (reader) reader.cancel(); } catch (e) {}
      var p = port;
      port = null;
      reader = null;
      try { p.close(); } catch (e) {}
    }
    root = null;
  }

  // 模板里用 data-act="xxx" 标注的按钮，由 mount 统一绑定（与 2026 面板一致，不用内联 onclick）
  api = {
    connectSerial: connectSerial,
    disconnectSerial: disconnectSerial,
    loadConfig: loadConfig,
    sendConfig: sendConfig,
    exportConfig: exportConfig,
    importFile: function () { $('importConfigFile').click(); },
    sendQuickJson: sendQuickJson,
    ptpSync: ptpSync,
    ptpClear: ptpClear,
    fillNowInput: fillNowInput,
    sendHostTimeNow: sendHostTimeNow,
    sendManualTimeFromInput: sendManualTimeFromInput,
    sendUtcString: sendUtcString,
    queryDeviceTime: queryDeviceTime,
    clearDeviceTime: clearDeviceTime,
    toggleLiveFreeze: toggleLiveFreeze,
    clearLog: function () { $('logArea').value = ''; }
  };

  window.StudiOS = window.StudiOS || {};
  window.StudiOS["2027"] = {
    mount: function (rootEl) {
      mount(rootEl);
      return api;
    },
    unmount: unmount
  };
})();
