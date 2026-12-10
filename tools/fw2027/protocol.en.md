# Protocol & Internals (V4-2027)

This page documents the frames and implementation of the **V4-2027 firmware** (`new_core_rtk_v1.1`, PIO trigger build). Key definitions live in [Firmware Setup (V4-2027)](?doc=firmware-v4-2027); the V4-2026 protocol is described in [System Analysis](?doc=internals).

USB serial and UDP carry **the same protocol**: one JSON object per line, with `f` naming the frame type. A malformed frame is dropped on its own and does not disturb anything else.

## 1. Frame types

| `f` | Direction | Purpose |
| --- | --- | --- |
| `cfg` | both | Configuration: with `action:"load"` it reads back, without it it writes |
| `log` | board → host | Logs and validation warnings |
| `a` / `b` | both | PTP coarse time sync (single round trip) |
| `GNGGA` / `GPRMC` / `GNRMC` / `PTNTA` | board → host | Raw GNSS sentences |
| `t` | board → host | Per-tick trigger status (8-bit status byte + tick counter) |
| `imu` | board → host | Six-axis sample and fused quaternion for ticks that carry IMU data |

## 2. Configuration frame `cfg`

```json
{"f":"cfg","action":"load"}
```

Reading returns the stored configuration without saving or rebooting. Writing takes any `cfg` frame without `action`, stores the whole frame in EEPROM, reads it back for confirmation and reboots. EEPROM holds one NUL-terminated JSON string, so **absent keys are absent** on the next boot and the compiled defaults from `src/app/app_config.h` apply.

## 3. Log frame `log`

| Field | Meaning |
| --- | --- |
| `t` | Board timestamp (microseconds; synced clock once PTP is active) |
| `l` | Level: `INFO` / `WARNING` / `ERROR` |
| `msg` | Text |

Rejected configuration values never reach EEPROM; a `WARNING` log explains the reason instead (for example `Cam1 hz must be an integer (got 7.5), keep 10`).

## 4. PTP frames `a` / `b`

1. Host → board: `{"f":"a", …}`
2. The board answers with `{"f":"b","a":<board time>}` and immediately `{"f":"a":<same time>}` (it also pulls the status pin low for a scope).
3. Host → board: `{"f":"b","a":<host send time>,"b":<host receive time>}`
4. The board computes the offset into `ptp_config.time_offset` / `time_delay` and sets `enable = true`.

Every outgoing timestamp then comes from `MicrosSystem()`; `Micros64()` still returns raw time since boot. Both 64-bit values are written by core0 and read by the core1 PPS interrupt under a seqlock, so a torn read cannot happen.

## 5. GNSS frames

| Field | Meaning |
| --- | --- |
| `f` | Sentence: `GNGGA` / `GPRMC` / `GNRMC` / `PTNTA` |
| `g` | `GNGGA` only: whether a PPS arrived before this GGA |
| `t` | Board timestamp (microseconds) |
| `d` | Raw NMEA sentence |
| `pps` | Timestamp of the latest PPS |

With `gps_enable = false` the port is not read at all. Each poll handles at most 8 sentences, and the serial timeout is 5ms — the 1000ms default would delay every timing sentence by nearly a second.

## 6. Trigger frame `t` and IMU frame `imu`

Each tick emits one `t` frame, followed by an `imu` frame when the tick carries the IMU bit and `imu_enable` is set:

```json
{"f":"t","s":5,"t":11325745,"c":12}
{"f":"imu","t":11325745,"c":12,"d":[ax,ay,az,gx,gy,gz,temp],"q":[w,x,y,z]}
```

Status byte `s` (legacy host protocol, fixed):

| Bit | Meaning |
| --- | --- |
| bit 0 | This tick has an IMU sample |
| bit 1 | External IMU (IMU2) triggered |
| bit 2 – 5 | Camera 1 – 4 triggered |
| bit 6 | PPS output rising edge |
| bit 7 | RTK PPS input (external second pulse) arrived |

`c` is the tick counter and `t` the tick timestamp in microseconds; together they align data across sensors.

## 7. Timebase and clock disciplining

- A 1ms tick interrupt maintains `base_count`; every trigger instant is derived from it.
- The RTK PPS edge enters a core1 interrupt: the raw microsecond value is recorded and fed into an EMA of the 1-second interval. Intervals outside 998–1002ms (loss of fix, reboot) are discarded.
- The first 10 PPS pulses only converge; afterwards `drift_ppb` is applied both to the **timestamp ruler** and to the **recomputed trigger period**, so the camera cadence follows the RTK over time.
- Manual crystal correction is therefore unnecessary (V4-2026's `xtal_diff` was removed).

## 8. PIO triggering

- Triggers come from PIO state machines clocked at 25MHz (40ns). Frequency and duty cycle are converted straight into period counts, without a round trip through microseconds, so no precision is lost.
- Duty resolution is 0.1% (1–1000 permille); `0` disables the channel. 50% @10Hz = 50ms pulse, 10% @1Hz = 100ms pulse.
- The 500Hz ceiling exists because each period issues one `irq set` marking the rising edge, that flag is cleared once per millisecond, and a state machine blocks on `irq set` while the flag is still set — so the period must exceed 1ms.
- There are five trigger channels: four cameras plus one external IMU. `duty_pps` drives the PPS output pin and does not consume a channel.

## 9. Network reporting

- With a live link the board sends UDP; otherwise it falls back to USB serial with the same frames.
- The UDP destination prefers the **source of the last received packet** (unicast back to the host). Right after power-up, before anything has been received, it falls back to the broadcast address `ip | ~mask` and to the configured `port` — older builds sent to `0.0.0.0:0` here, which looked like "no data after power-up".
- `subnet` is a real `Ethernet.begin()` argument, so changing the mask moves the broadcast address with it.

## 10. Differences from V4-2026

| Item | V4-2026 | V4-2027 |
| --- | --- | --- |
| Trigger parameters | rate + pulse width (ms) | rate + **duty cycle (%)**, taken in period counts |
| Clock | manual `xtal_diff` correction | PPS disciplining (EMA + ppb ruler) |
| Config keys | `cam1_ms` / `uart_*_baud_rate` / `use_gps` … | `duty_cam_1` / `typc` / `gps_enable` … |
| Time sync | — | PTP coarse sync (`a`/`b`) |
| Other frames | `cfg` / `log` / GNSS / `t` / `imu` | Unchanged field semantics |
