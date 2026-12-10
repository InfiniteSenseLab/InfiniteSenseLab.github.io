# Firmware Setup (V4-2027)

This page covers the **V4-2027 firmware** (`new_core_rtk_v1.1`, PIO trigger build). Its configuration keys are **completely different** from V4-2026: a V4-2026 payload sent to a V4-2027 board is silently ineffective, because the old key names have been removed entirely. The matching tool is the [web config studio (V4-2027)](studio.html?fw=2027).

> To find out which firmware a board runs, send `{"f":"cfg","action":"load"}` and read the returned frame: `duty_cam_1` / `typc` / `boot_delay` means V4-2027; `cam1_ms` / `uart_0_baud_rate` / `use_gps` means V4-2026 (see [Firmware Flashing & Setup](?doc=firmware)).

## 1. What changed since V4-2026

| Change | V4-2026 | V4-2027 |
| --- | --- | --- |
| Trigger pulse | `cam1_ms` / `cam2_ms` … give the high time in milliseconds | `duty_cam_1..4` / `duty_imu_2` / `duty_pps` give a **duty cycle percentage**, converted per frequency |
| Serial keys | `uart_0_baud_rate` / `uart_1_baud_rate` / `uart_2_baud_rate` (by UART number) | `typc` / `lidar` / `gps` (by **what is plugged in**) |
| Feature flags | `use_gps` / `use_pps` / `imu` / `mid360` | `gps_enable` / `pps_enable` / `imu_enable` / `pps_mid360` |
| Added | — | `boot_delay` (seconds), PTP coarse time sync frames |
| Removed | `version` / `sleep` / `xtal_diff` / `cam*_us` | No longer supported (the clock disciplines itself from PPS) |

## 2. Configuration keys

Frequency keys are **integer Hz**; `0` disables that channel; a fractional value such as `7.5` is rejected and the previous value kept; anything above `500Hz` is clamped.

| Key | Value | Default | Notes |
| --- | --- | --- | --- |
| `ip` | `[a,b,c,d]`, each 0–255 | `[192,168,1,188]` | Static IP; the whole array is rejected if any octet is out of range |
| `subnet` | `[a,b,c,d]`, contiguous and non-zero | `[255,255,255,0]` | Real `Ethernet.begin()` argument; the broadcast address is `ip \| ~mask` |
| `port` | 1–65535 | `8888` | UDP listen/report port |
| `hz_cam_1` … `hz_cam_4` | integer Hz, 0–500 | `10` | Trigger rate of the four camera channels |
| `hz_imu_2` | integer Hz, 0–500 | `10` | Trigger rate of the external IMU |
| `duty_cam_1` … `duty_cam_4` | 0.1–100.0 (%), one decimal | `50.0` | Camera trigger duty cycle; `0` disables the channel |
| `duty_imu_2` | 0.1–100.0 (%) | `50.0` | External IMU trigger duty cycle |
| `duty_pps` | 0.1–100.0 (%) | `10.0` | PPS output duty cycle; 10% @1Hz = 100ms pulse |
| `typc` | positive integer | `921600` | USB Type-C debug port (`Serial`) baud rate |
| `lidar` | positive integer | `9600` | LiDAR port (`Serial1` / hardware uart0) baud rate |
| `gps` | positive integer | `115200` | GPS/RTK port (`Serial2` / hardware uart1) baud rate |
| `gps_enable` | `true` / `false` | `true` | Parse and report GGA/RMC from the GPS/RTK |
| `pps_enable` | `true` / `false` | `true` | After an RTK PPS arrives, emit the GPRMC timing sentence on uart0 (independent of the `duty_pps` pin) |
| `imu_enable` | `true` / `false` | `true` | Report IMU sample frames (auto-cleared at runtime if init fails, never written back) |
| `pps_mid360` | `true` / `false` | `true` | Format the GPRMC timing sentence for MID360; `false` uses the generic format |
| `boot_delay` | integer seconds, ≥ 0 | `5` | Wait after power-up before starting |

## 3. Writing and reading back

Configuration frames are **one JSON object per line**, over UDP or USB serial:

- **Read**: `{"f":"cfg","action":"load"}` returns the stored configuration without saving or rebooting.
- **Write**: any `"f":"cfg"` frame **without** `"action":"load"` is written to EEPROM, read back for confirmation, then the board **reboots immediately**.

Three rules matter when debugging:

1. **Missing keys keep their current value** — you can send only the fields you want to change.
2. **Invalid values are rejected** and the previous value is kept; a `WARNING` `log` frame explains why.
3. **Out-of-range duty cycles are clamped**, not rejected (`0` still means "off").

## 4. Example payloads

```json
{"f":"cfg","action":"save","port":8888,"ip":[192,168,1,100],"subnet":[255,255,255,0],
 "hz_cam_1":20,"hz_cam_2":20,"hz_cam_3":20,"hz_cam_4":20,"hz_imu_2":100,
 "duty_cam_1":10,"duty_cam_2":10,"duty_cam_3":10,"duty_cam_4":10,"duty_imu_2":50,
 "duty_pps":10,"typc":921600,"lidar":921600,"gps":115200,
 "gps_enable":true,"pps_enable":true,"imu_enable":true,"pps_mid360":true,
 "boot_delay":5}
```

Changing only the camera rates, everything else untouched:

```json
{"f":"cfg","hz_cam_1":20,"hz_cam_2":20,"hz_cam_3":20,"hz_cam_4":20}
```

> The board reboots after a write, so the serial and network links drop and come back — that is expected.

## 5. Common rejection messages

| Message in the `log` frame | Cause |
| --- | --- |
| `Cam1 hz must be an integer (got 7.5), keep 10` | Fractional frequency |
| `Cam1 hz 800 > 500Hz, clamped` | Above `TRIGGER_MAX_HZ` (500Hz) |
| `Invalid subnet mask … (must be contiguous, non-zero), keep …` | Non-contiguous or zero mask |
| `Invalid IP array (octet out of 0..255), keep …` | An octet is out of range |
| `port invalid (0 not in 1..65535), keep 8888` | Port out of range |
| `Cam1 duty 120.0% out of range [0.1,100.0], clamped to 100.0%` | Duty clamped to the boundary |
| `typc baud rate invalid (0), keep 921600` | Baud rate ≤ 0 |

## 6. Serial ports and pins

| Key | Hardware port | Purpose |
| --- | --- | --- |
| `typc` | `Serial` (USB Type-C) | Debug and configuration; also the fallback report channel without networking |
| `lidar` | `Serial1` (hardware uart0) | LiDAR; with `pps_enable` on, the GPRMC timing sentence is emitted here too |
| `gps` | `Serial2` (hardware uart1) | GPS/RTK, reads GGA/RMC and the PPS input |

## 7. PTP coarse time sync

Two frames align the host clock with the board over the same link:

1. The host sends `{"f":"a", …}`; the board replies `{"f":"b","a":<board time>}` and then immediately `{"f":"a":<same time>}`.
2. The host echoes that frame back as `{"f":"b","a":<host send time>,"b":<host receive time>}`.
3. The board stores the offset in `ptp_config`, and from then on **every outgoing timestamp comes from the synced clock**.

The studio's PTP button runs exactly this exchange and shows the round-trip delay and offset.

## 8. Migrating from V4-2026

The old keys are **gone**; there is no backward compatibility. Replace them as follows and convert pulse widths into duty cycles:

| V4-2026 | V4-2027 | Conversion |
| --- | --- | --- |
| `cam1_ms` … `cam4_ms`, `cam*_us` | `duty_cam_1..4` | duty% = pulse(ms) × rate(Hz) / 10, e.g. 10Hz + 50ms → 50% |
| `imu2_ms` | `duty_imu_2` | same |
| `pps_ms` | `duty_pps` | same (1Hz + 100ms → 10%) |
| `uart_0_baud_rate` | `typc` | same meaning |
| `uart_1_baud_rate` | `lidar` | same meaning |
| `uart_2_baud_rate` | `gps` | same meaning |
| `use_gps` | `gps_enable` | same meaning |
| `use_pps` | `pps_enable` | same meaning |
| `imu` | `imu_enable` | same meaning |
| `mid360` | `pps_mid360` | same meaning |
| `xtal_diff` | — | PPS disciplines the clock automatically |
| `version` / `sleep` | — | Removed; use `boot_delay` (seconds) instead |
