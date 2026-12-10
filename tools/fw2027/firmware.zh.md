# 固件配置（V4-2027）

本页对应 **V4-2027 固件**（`new_core_rtk_v1.1`，PIO 触发版）。它与 V4-2026 的**配置键完全不同**，按 V4-2026 的报文配 V4-2027 的板子不会生效——固件只认下表的键，旧键名已经全部删除。配置工具见 [网页配置工具（V4-2027）](studio.html?fw=2027)。

> 先确认板子上跑的是哪一版：连上串口后发送 `{"f":"cfg","action":"load"}` 回读，返回的 `f` 帧里出现 `duty_cam_1` / `typc` / `boot_delay` 就是 V4-2027；出现 `cam1_ms` / `uart_0_baud_rate` / `use_gps` 则是 V4-2026（见 [固件烧录与配置](?doc=firmware)）。

## 1. 与 V4-2026 的差异

| 变化 | V4-2026 | V4-2027 |
| --- | --- | --- |
| 触发脉宽 | `cam1_ms` / `cam2_ms` … 直接给高电平毫秒数 | `duty_cam_1..4` / `duty_imu_2` / `duty_pps`，按**占空比百分比**给，随频率自动换算 |
| 串口键 | `uart_0_baud_rate` / `uart_1_baud_rate` / `uart_2_baud_rate`（按 UART 编号） | `typc` / `lidar` / `gps`（按**接的是什么**命名） |
| 功能开关 | `use_gps` / `use_pps` / `imu` / `mid360` | `gps_enable` / `pps_enable` / `imu_enable` / `pps_mid360` |
| 新增 | — | `boot_delay`（启动延时秒），PTP 粗对时报文 |
| 删除 | `version` / `sleep` / `xtal_diff` / `cam*_us` | 不再支持（时钟靠 PPS 自动驯服） |

## 2. 配置键表

频率类键是**整数 Hz**，`0` 表示关掉该路；写法带小数（如 `7.5`）会被拒绝并保留原值；超过 `500Hz` 会被夹到上限。

| 键 | 取值 | 默认 | 说明 |
| --- | --- | --- | --- |
| `ip` | `[a,b,c,d]`，每段 0–255 | `[192,168,1,188]` | 板卡静态 IP，越界整组拒绝 |
| `subnet` | `[a,b,c,d]`，必须是**连续且非 0** 的掩码 | `[255,255,255,0]` | 真正作为 `Ethernet.begin()` 参数生效，广播地址按 `ip \| ~mask` 计算 |
| `port` | 1–65535 | `8888` | UDP 监听/上报端口 |
| `hz_cam_1` ~ `hz_cam_4` | 整数 Hz，0–500 | `10` | 4 路相机触发频率 |
| `hz_imu_2` | 整数 Hz，0–500 | `10` | 外接 IMU 触发频率 |
| `duty_cam_1` ~ `duty_cam_4` | 0.1–100.0（%），支持一位小数 | `50.0` | 相机触发高电平占空比；`0` 关闭该路 |
| `duty_imu_2` | 0.1–100.0（%） | `50.0` | 外接 IMU 触发占空比 |
| `duty_pps` | 0.1–100.0（%） | `10.0` | PPS 输出占空比；10% @1Hz = 100ms 脉宽 |
| `typc` | 正整数 | `921600` | USB Type-C 调试口（`Serial`）波特率 |
| `lidar` | 正整数 | `9600` | 雷达口（`Serial1` / 硬件 uart0）波特率 |
| `gps` | 正整数 | `115200` | GPS/RTK 口（`Serial2` / 硬件 uart1）波特率 |
| `gps_enable` | `true` / `false` | `true` | 是否解析并上报 GPS/RTK 的 GGA/RMC |
| `pps_enable` | `true` / `false` | `true` | 收到 RTK 的 PPS 后，是否把 GPRMC 授时报文发到 uart0（与 `duty_pps` 的引脚输出无关） |
| `imu_enable` | `true` / `false` | `true` | 是否上报 IMU 采样帧（初始化失败会在运行时自动置 false，不写回配置） |
| `pps_mid360` | `true` / `false` | `true` | 授时 GPRMC 按 MID360 字段格式输出；`false` 用通用格式 |
| `boot_delay` | 整数秒，≥ 0 | `5` | 上电后等待外设稳定再开始工作 |

## 3. 下发与回读

配置帧与其它报文一样是**每行一条 JSON**，走 UDP 或 USB 串口都可以：

- **回读**：`{"f":"cfg","action":"load"}` —— 只读出 EEPROM 里的配置并原样返回，不保存、不重启。
- **写入**：带 `"f":"cfg"` 但**没有** `"action":"load"` 的报文 —— 整帧写入 EEPROM，回读一份确认后**立即重启**，重启后按新配置工作。

写入语义有三条要点，是排障时最常踩的坑：

1. **缺键保留原值**：报文里没出现的键不会被清成 0 / false。所以可以只发要改的几项。
2. **非法值拒绝并保留原值**：越界值不会写进 EEPROM，串口会收到一条 `WARNING` 级 `log` 帧说明拒绝原因。
3. **占空比越界会被夹紧而不是拒绝**：`duty_*` 给了 0.1–100 之外的值（`0` 除外，`0` 表示关闭）会被夹到边界并打 `WARNING`。

## 4. 报文示例

```json
{"f":"cfg","action":"save","port":8888,"ip":[192,168,1,100],"subnet":[255,255,255,0],
 "hz_cam_1":20,"hz_cam_2":20,"hz_cam_3":20,"hz_cam_4":20,"hz_imu_2":100,
 "duty_cam_1":10,"duty_cam_2":10,"duty_cam_3":10,"duty_cam_4":10,"duty_imu_2":50,
 "duty_pps":10,"typc":921600,"lidar":921600,"gps":115200,
 "gps_enable":true,"pps_enable":true,"imu_enable":true,"pps_mid360":true,
 "boot_delay":5}
```

只改相机频率、其余保持原值：

```json
{"f":"cfg","hz_cam_1":20,"hz_cam_2":20,"hz_cam_3":20,"hz_cam_4":20}
```

> 写入后板子会重启，串口/网口会断开重连，属正常现象。

## 5. 常见拒绝原因

| 现象（`log` 帧内容） | 原因 |
| --- | --- |
| `Cam1 hz must be an integer (got 7.5), keep 10` | 频率只能是整数，小数被拒 |
| `Cam1 hz 800 > 500Hz, clamped` | 超过 `TRIGGER_MAX_HZ`（500Hz）被夹到 500 |
| `Invalid subnet mask … (must be contiguous, non-zero), keep …` | 掩码不连续（如 `255.0.255.0`）或全 0 |
| `Invalid IP array (octet out of 0..255), keep …` | `ip` 某段越界 |
| `port invalid (0 not in 1..65535), keep 8888` | 端口越界 |
| `Cam1 duty 120.0% out of range [0.1,100.0], clamped to 100.0%` | 占空比越界被夹紧 |
| `typc baud rate invalid (0), keep 921600` | 波特率 ≤ 0 |

## 6. 串口与引脚对应

V4-2027 的串口键按「接的是什么」命名，接线端与硬件 UART 的对应关系是固定的：

| 键 | 硬件口 | 用途 |
| --- | --- | --- |
| `typc` | `Serial`（USB Type-C） | 调试/配置，同时也是没走网络时的上报通道 |
| `lidar` | `Serial1`（硬件 uart0） | 雷达；`pps_enable` 打开时 GPRMC 授时报文也从这里输出 |
| `gps` | `Serial2`（硬件 uart1） | GPS/RTK，读 GGA/RMC 与 PPS 输入 |

## 7. PTP 粗对时

上位机与板卡的时钟可以用两帧完成一次粗对时，全程走同一条链路：

1. 上位机发 `{"f":"a", …}`，板卡立刻回 `{"f":"b","a":<板卡本地时间>, …}`，紧接着再发一帧 `{"f":"a":<同一时间>, …}`。
2. 上位机把这帧原样回给板卡（`{"f":"b","a":<上位机发出时刻>,"b":<上位机收到时刻>}`）。
3. 板卡据此算出偏移写进 `ptp_config`，此后**所有对外时间戳都走同一时钟**（`f`/`t` 字段整体平移）。

配置工具里的「PTP 对时」按钮就是这套流程，网页上会显示往返延时与偏移。

## 8. 从 V4-2026 迁移

旧键在 V4-2027 里**已彻底删除**，不做向后兼容。迁移时按下表换键，并把脉宽改成占空比：

| V4-2026 | V4-2027 | 换算 |
| --- | --- | --- |
| `cam1_ms` … `cam4_ms`、`cam*_us` | `duty_cam_1..4` | 占空比 = 脉宽(ms) × 频率(Hz) / 10，例如 10Hz + 50ms → 50% |
| `imu2_ms` | `duty_imu_2` | 同上 |
| `pps_ms` | `duty_pps` | 同上（1Hz + 100ms → 10%） |
| `uart_0_baud_rate` | `typc` | 同名同义 |
| `uart_1_baud_rate` | `lidar` | 同名同义 |
| `uart_2_baud_rate` | `gps` | 同名同义 |
| `use_gps` | `gps_enable` | 同名同义 |
| `use_pps` | `pps_enable` | 同名同义 |
| `imu` | `imu_enable` | 同名同义 |
| `mid360` | `pps_mid360` | 同名同义 |
| `xtal_diff` | — | PPS 自动驯服时钟，不再需要手工晶振修正 |
| `version` / `sleep` | — | 删除；上电延时改用 `boot_delay`（秒） |
