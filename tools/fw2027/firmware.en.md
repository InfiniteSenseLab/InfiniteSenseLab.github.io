# Firmware Setup (V4-2027)

This page is the complete setup guide for **V4-2027 firmware**: how to flash it, how to connect, how to send parameters, and how to confirm they took effect.

> **The hardware is unchanged.** V4-2027 and V4-2026 run on the same Sync Board: same connector layout, same wiring, same LEDs, same power and network requirements. Only the firmware inside the board differs. Flashing works exactly as with V4-2026 (hold BOOT, drag the UF2 onto the disk). What changed is the **parameter names and units** — a V4-2026 payload sent to a V4-2027 board is rejected as a whole, so use the key names on this page.

## 1. Check which version the board runs

Send a read-back request over serial (or Ethernet):

```json
{"f":"cfg","action":"load"}
```

- Keys such as `duty_cam_1` / `typc` / `boot_delay` in the reply → **V4-2027**, i.e. this page
- Keys such as `cam1_ms` / `uart_0_baud_rate` / `use_gps` → V4-2026, see [Firmware Flashing & Setup](?doc=firmware)

## 2. Flash the firmware

### 2.1 Enter download mode

**Hold the BOOT button, connect the board to the PC with a Type-C cable, then release BOOT.**

On success:

1. All LEDs stay lit;
2. A new USB drive named **RP1-RP2** appears, containing INDEX.HTM and INFO_UF2.TXT.

<p align="center">
  <img alt="Entering firmware download mode" src="https://github.com/user-attachments/assets/88b6af8f-83a1-474c-a41a-c7a85335bd2e" width="45%">
</p>

### 2.2 Copy the firmware

Copy the V4-2027 `.uf2` file onto the RP1-RP2 drive. The drive ejects itself when the copy finishes, which means the firmware has been written.

About 5 seconds later the LEDs start working: the camera trigger indicators blink at the configured rate and the LiDAR PPS indicator blinks at a fixed 1 Hz.

<p align="center">
  <img alt="Copying the UF2 onto RP1-RP2" src="https://github.com/user-attachments/assets/98140d50-2e58-44b3-bf3d-c66eb214d51e" width="45%">
</p>

> **Configure the board again after flashing.** The stored configuration still uses the V4-2026 key names. V4-2027 does not recognise those keys and does not overwrite them — on boot it simply falls back to the compiled defaults. After upgrading from V4-2026, send the configuration again as described in section 3.

## 3. Configure the board

### 3.1 Web config studio (recommended)

Open the [V4-2027 web config studio](studio.html?fw=2027), make sure **V4-2027** is selected at the top, then:

1. Click "Connect" and pick the `/dev/ttyACM*` port (a COM port on Windows) in the browser dialog;
2. Click "Read" to load the current configuration into the page;
3. Edit trigger rates, duty cycles, baud rates and network parameters as needed;
4. Click "Write". The board stores the configuration, reboots, and runs with the new parameters.

Chrome or Edge is recommended; other browsers may not open the serial port. The studio can also import and export the configuration as JSON, which makes it easy to keep several parameter sets around.

### 3.2 Configure with a serial terminal

Any serial terminal works. The example below uses cutecom on Ubuntu:

```bash
sudo apt-get install cutecom # install the serial terminal
sudo cutecom                 # start it
```

1. Select the port `/dev/ttyACM*` (usually `/dev/ttyACM0` or `/dev/ttyACM1`);
2. Click OPEN and leave the other settings at their defaults;
3. With only USB connected and no Ethernet cable, feedback data keeps appearing in the lower pane.

<p align="center">
  <img alt="Serial terminal feedback" src="https://github.com/user-attachments/assets/2b1bf9a7-0619-4b1f-b863-94b7d4e542c4" width="45%">
</p>

### 3.3 Send the configuration

Copy the line below as a whole, paste it into the send box and press Enter (**one JSON object per line, terminated by a newline**):

> Copy and paste as is — this line contains every parameter, set to its default value

```json
{"f":"cfg","port":8888,"ip":[192,168,1,188],"subnet":[255,255,255,0],"hz_cam_1":10,"hz_cam_2":10,"hz_cam_3":10,"hz_cam_4":10,"hz_imu_2":10,"duty_cam_1":50,"duty_cam_2":50,"duty_cam_3":50,"duty_cam_4":50,"duty_imu_2":50,"duty_pps":10,"typc":921600,"lidar":9600,"gps":115200,"gps_enable":true,"pps_enable":true,"imu_enable":true,"pps_mid360":true,"boot_delay":5}
```

What happens next:

1. Feedback stops, the LEDs dim and the serial port disconnects (the board reboots, and the port may change from `/dev/ttyACM0` to `/dev/ttyACM1`);
2. After about 5 seconds the LEDs resume, and reopening the port shows feedback data again — the configuration has been stored and is active;
3. To change a single item, send only that item — for example, setting all four camera channels to 20 Hz:

```json
{"f":"cfg","hz_cam_1":20,"hz_cam_2":20,"hz_cam_3":20,"hz_cam_4":20}
```

**Keys that are absent are left untouched**, so partial updates are safe — and a mistyped key cannot reset the other parameters.

You can then check the board itself: change `hz_cam_1` and the matching trigger LED blinks at the new rate, which confirms the write.

### 3.4 Parameter reference

Frequencies are **integer Hz**; `0` disables that channel, a fractional value such as `7.5` is rejected and the previous value kept, and anything above `500 Hz` is clamped to the limit.

Duty cycles are **percentages** from `0.1` to `100` with one decimal place; `0` disables the channel. Duty cycle = high time ÷ trigger period, so 20 Hz (50 ms period) at 50 % gives a 50 ms pulse.

| Key | Meaning | Default | Range |
| --- | --- | --- | --- |
| `ip` | Static IP address | `[192,168,1,188]` | Each octet 0–255; an out-of-range octet rejects the whole array |
| `subnet` | Subnet mask | `[255,255,255,0]` | Must be contiguous and non-zero |
| `port` | UDP listen / report port | `8888` | 1–65535 |
| `hz_cam_1` | Camera 1 trigger rate | `10` | integer 0–500 Hz |
| `hz_cam_2` | Camera 2 trigger rate | `10` | integer 0–500 Hz |
| `hz_cam_3` | Camera 3 trigger rate | `10` | integer 0–500 Hz |
| `hz_cam_4` | Camera 4 trigger rate | `10` | integer 0–500 Hz |
| `hz_imu_2` | External IMU trigger rate | `10` | integer 0–500 Hz |
| `duty_cam_1` | Camera 1 trigger high-level duty cycle | `50` | 0.1–100 %, 0 disables |
| `duty_cam_2` | Camera 2 trigger high-level duty cycle | `50` | 0.1–100 %, 0 disables |
| `duty_cam_3` | Camera 3 trigger high-level duty cycle | `50` | 0.1–100 %, 0 disables |
| `duty_cam_4` | Camera 4 trigger high-level duty cycle | `50` | 0.1–100 %, 0 disables |
| `duty_imu_2` | External IMU trigger duty cycle | `50` | 0.1–100 %, 0 disables |
| `duty_pps` | PPS output high-level duty cycle | `10` | 0.1–100 %; 10 % @1 Hz = 100 ms pulse |
| `typc` | Type-C debug port baud rate | `921600` | positive integer |
| `lidar` | LiDAR port baud rate | `9600` | positive integer |
| `gps` | GPS / RTK port baud rate | `115200` | positive integer |
| `gps_enable` | Read and report GPS/RTK position data | `true` | `true` / `false` |
| `pps_enable` | Forward the GPS timing sentence to the LiDAR | `true` | `true` / `false` |
| `imu_enable` | Report onboard IMU samples | `true` | `true` / `false` |
| `pps_mid360` | Emit the timing sentence in MID360 format (`false` = generic) | `true` | `true` / `false` |
| `boot_delay` | Seconds to wait after power-up before running | `5` | integer ≥ 0 |

How the three serial keys map to physical connectors:

| Key | Connector | Purpose |
| --- | --- | --- |
| `typc` | Type-C (virtual serial) | Configuration and debugging; also the reporting path without Ethernet |
| `lidar` | LiDAR connector | Connects the LiDAR; with `pps_enable` on, the GPRMC timing sentence is emitted here |
| `gps` | GPS / RTK connector | Reads position data and the PPS input |

### 3.5 Read back to confirm

To verify what the board actually stored, send the read-back request (it changes nothing and does not reboot):

```json
{"f":"cfg","action":"load"}
```

The returned JSON is the active configuration. The "Read" button in the web studio does the same thing.

If a value was rejected, a `WARNING` log frame explains why (for example `Cam1 hz must be an integer (got 7.5), keep 10`). Rejected values never reach the board; the previous value stays in effect.

### 3.6 Factory reset

If the board misbehaves because of a bad configuration, restore the defaults:

1. Flash the factory-reset firmware (`SDK2_FIRMWARE_FACTORY_RESET_XX.uf2`) to clear the stored configuration;
2. Flash the normal V4-2027 firmware again afterwards. The board is then back to defaults.

## 4. Time synchronisation (coarse sync)

V4-2027 adds **coarse time sync (PTP)**: no extra wiring and no extra hardware — the host and the board exchange two frames over the same serial or Ethernet link and align their clocks to within a millisecond. One click on "Time sync" in the web studio runs exactly that exchange and shows the round-trip delay and clock offset.

The board clock is also disciplined by the GPS/RTK second pulse, so long runs do not accumulate drift — which is why the manual crystal-correction parameter from V4-2026 is gone.

## 5. Upgrading from V4-2026

The hardware, wiring and flashing procedure are unchanged; only parameter names and units differ:

| V4-2026 | V4-2027 | Conversion |
| --- | --- | --- |
| `cam1_ms` … `cam4_ms` | `duty_cam_1` … `duty_cam_4` | duty % = pulse (ms) × rate (Hz) ÷ 10 |
| `imu2_ms` | `duty_imu_2` | same |
| `pps_ms` | `duty_pps` | same (1 Hz + 100 ms → 10 %) |
| `uart_0_baud_rate` | `typc` | same meaning |
| `uart_1_baud_rate` | `lidar` | same meaning |
| `uart_2_baud_rate` | `gps` | same meaning |
| `use_gps` | `gps_enable` | same meaning |
| `use_pps` | `pps_enable` | same meaning |
| `imu` | `imu_enable` | same meaning |
| `mid360` | `pps_mid360` | same meaning |
| `xtal_diff` | — | Not needed; the clock follows the second pulse automatically |
| `sleep` | `boot_delay` | Similar meaning, both in seconds |
| `version` | — | Removed |

Common combinations, converted:

| Trigger rate | Previous pulse width | Duty cycle |
| --- | --- | --- |
| 10 Hz | 50 ms | 50 % |
| 20 Hz | 50 ms | 100 % |
| 20 Hz | 10 ms | 20 % |
| 30 Hz | 5 ms | 15 % |
| 1 Hz (PPS) | 100 ms | 10 % |

> If the conversion exceeds 100 %, the old pulse width was longer than the trigger period — that combination was never valid (the period must be longer than the high time). Lower the rate, or keep the duty cycle within 100 %.

## 6. Troubleshooting

| Symptom | Cause and fix |
| --- | --- |
| Configuration sent but nothing changed | The keys are V4-2026 names (`cam1_ms` / `uart_0_baud_rate` / `use_gps` …). V4-2027 does not know them and ignores the whole frame. Resend using the keys in section 3.4 |
| Serial shows `WARNING ... keep ...` | That value was rejected and the previous one stays active. The message states the reason (fractional rate, non-contiguous mask, IP out of range, invalid port …) |
| Duty cycle set to 120 % | It is clamped to 100 % with a warning; the frame is not rejected |
| Serial reports an error right after writing | The board is rebooting. Reconnect on the other port (`/dev/ttyACM0` ↔ `/dev/ttyACM1`) and wait for the LEDs to resume |
| Rate set but cameras do not sync | Camera triggers need a **rising edge** and sufficient high time for the camera. Confirm rate and pulse width with a scope or the camera software's trigger counter |
| No data for a while after power-up | `boot_delay` defaults to 5 s to let peripherals and the network settle; lower it if you need to start sooner |
| Unsure whether the board is 2027 or 2026 | Send `{"f":"cfg","action":"load"}` and look at the key names |
