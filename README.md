# Heartbeat

**A Windows utility that keeps your PC awake and sends a small input pulse when it has been idle long enough, for a set time or indefinitely (∞).** A live 3D dashboard shows when the next check is due, how long the machine has been still, and whether the last pulse was sent or held.

[**Download the Windows x64 installer**](https://github.com/gh0stinthemirr0r/Heartbeat/releases/latest) · [All releases](https://github.com/gh0stinthemirr0r/Heartbeat/releases) · [SHA-256 checksum](https://github.com/gh0stinthemirr0r/Heartbeat/releases/latest/download/SHA256SUMS.txt) · [Build from source](#build-from-source)

![Heartbeat resting with the default eight-hour lifespan, 180-second stillness threshold, 240-second pulse interval and the 3D heart in the center](docs/screenshots/resting.png)

*The browser preview shows the same dashboard as the Windows app. Its idle readings are simulated. The desktop app reports `NATIVE-WIN32` in the title bar.*

## Install on Windows

1. Use a 64-bit Windows 10 or 11 PC with the Microsoft Edge WebView2 Runtime and WebGL 2 support. The desktop window needs at least 1180 × 760 logical pixels.
2. Download the `.msi` file from the [latest release](https://github.com/gh0stinthemirr0r/Heartbeat/releases/latest). Infinite lifespan (∞) requires version 2.1.0 or later. The source archives are for development.
3. Run the MSI, then open **Heartbeat** from the Start menu. The release executable requests administrator privileges through Windows User Account Control (UAC). No PowerShell script, Node.js installation or Rust toolchain is needed to run the app.
4. Select **DRILL** to try the dashboard before starting a live session.

The installer is unsigned. To check the download, save the MSI and `SHA256SUMS.txt` in the same directory, open PowerShell there, and run the following commands. The last line should print `True`.

```powershell
$expected, $msi = (Get-Content .\SHA256SUMS.txt -First 1) -split '\s+'
(Get-FileHash -Algorithm SHA256 -LiteralPath $msi).Hash -eq $expected
```

If you installed **Presence**, the earlier name of this app, remove it separately in Windows Settings under **Apps**. Heartbeat uses a different installer identity.

## Try a simulated session

Choose the **45M** preset, set **Stillness threshold** and **Pulse interval** to **30s**, then click **DRILL**. Watch the pulse log at the bottom. The first check should hold the pulse. About 30 seconds later, the simulated idle time should be high enough for a pulse. Select **STOP HEARTBEAT** to return to the settings.

![Heartbeat in DRILL mode with an infinite lifespan, after one held check and one simulated pulse. The stillness chart rises past the threshold and resets.](docs/screenshots/drill.png)

*DRILL advances the simulated idle counter faster than real time. It sends no keyboard or mouse input and makes no Windows wake request.*

## Start and stop a live session

Set the three controls in **Rhythm Configuration** before starting. They lock for the duration of the session.

| Setting | Default | Range | Effect |
| --- | --- | --- | --- |
| Lifespan | 8 hours | 5 minutes to 24 hours in 5-minute steps, or ∞ | Ends the session automatically, or never with ∞. Presets cover 45 minutes, 2, 4, 8 or 24 hours, and ∞. |
| Stillness threshold | 180 seconds | 30–3,600 seconds in 10-second steps | Minimum time since the last input for a pulse to be eligible. |
| Pulse interval | 240 seconds | 30–3,600 seconds in 10-second steps | Time between successive decisions to send or hold a pulse. |

1. Click **START HEARTBEAT** or press **Ctrl+Enter** with the desktop window focused. Heartbeat asks Windows to keep the system awake and checks idle time immediately.
2. At each check, Heartbeat compares the current idle time with the threshold. If the threshold is met, it presses and releases **F15**, moves the pointer one pixel to the right and restores its position. Otherwise the log records **pulse held**.
3. To end a session early, click **STOP HEARTBEAT** or close the window. During a live Windows session you can also hold **Ctrl+Alt+Q** briefly while another app has focus. The native engine polls the shortcut every 250 milliseconds. Ending a session releases the wake request.

### Run indefinitely with ∞

Click the **∞** preset, or drag the **Lifespan** slider one step past 24 hours. The session then has no end time, and **Lifespan left** shows **∞** instead of a countdown. Pulse checks work the same way. The PC is kept awake until you stop the session with **STOP HEARTBEAT** or **Ctrl+Alt+Q**, or close the window. An infinite session does not resume after a restart.

**Example with the defaults.** Start at 09:00 and move the mouse at 09:03. At 09:04 the machine has been still for only 60 seconds, so Heartbeat holds the pulse. If there is no further input, the 09:08 check sees 300 seconds of stillness and sends a pulse.

> [!IMPORTANT]
> Live pulses affect the active desktop. An application with an F15 shortcut may respond to them. Use Heartbeat only where automated input is permitted. The wake request targets system sleep. Display timeouts, screen locks and organizational policies still apply.

## Read the dashboard

- **Cardiac Core** draws a procedural Three.js heart, ECG trace and animated title. The 60 BPM animation is independent of the pulse interval. Only a delivered pulse increments the count.
- **Vital Signs** shows the current idle time, session countdown (∞ for an infinite session), pulse count, progress toward the next check and recent idle history. The dashed line marks the threshold.
- **Pulse Log** records session starts, held checks, pulses and the stop reason. Check the last entry for the total after a session ends. The on-screen log keeps up to 220 entries.
- **Audio** is off by default. The music-note button toggles synthesized heartbeat and pulse sounds.

The native engine reads the time of the last input with `GetLastInputInfo` and checks the three stop keys. It does not log typed text. The interface uses bundled fonts, generates the heart locally and needs no account or external service to display the dashboard.

## Build from source

For the Windows app, install Git, Node.js with npm, stable Rust for the `x86_64-pc-windows-msvc` toolchain, Visual Studio Build Tools with **Desktop development with C++** and a Windows SDK, and WebView2. Version 2.1.0 was built with Node.js 24 and Rust 1.98.1. The first build needs network access to fetch dependencies and packaging tools.

```powershell
git clone https://github.com/gh0stinthemirr0r/Heartbeat.git
Set-Location Heartbeat
npm ci
```

Use the checked-in npm and Cargo lockfiles for a reproducible dependency set. To build a published version instead of the default branch, check out its release tag first.

| Command | Result |
| --- | --- |
| `npm run dev` | Browser preview at `http://localhost:1420`. Both Start and DRILL use simulated events, even outside Windows. |
| `npm run tauri dev` | Native Windows debug app. Start sends real input. **RUN AS ADMIN** can relaunch an unelevated build through UAC. |
| `npm run build` | Production web assets in `dist/`. |
| `npm run tauri build -- --bundles msi -- --locked` | Optimized Windows executable and MSI, including a fresh frontend build. |

Run one development server at a time. With the default Cargo target directory, the installer appears in `src-tauri/target/release/bundle/msi/`. If you set `CARGO_TARGET_DIR`, look in its `release/bundle/msi/` directory instead.

### Verification

```powershell
npm run build
cargo fmt --manifest-path src-tauri/Cargo.toml -- --check
cargo test --locked --manifest-path src-tauri/Cargo.toml --lib
```

The Rust tests exercise idle detection, the elevation probe and the session end time, including infinite sessions. The `pulse_fires` test is ignored by default because it sends a real keystroke and moves the cursor. For an interactive check, follow [the simulated session](#try-a-simulated-session) and verify that stopping restores the sliders and resets the counter.

### Project layout

| Path | Purpose |
| --- | --- |
| [`src-tauri/src/lib.rs`](src-tauri/src/lib.rs) | Windows input, wake requests, session timer, stop shortcut and events. |
| [`src-tauri/build.rs`](src-tauri/build.rs) and [`tauri.conf.json`](src-tauri/tauri.conf.json) | Windows manifest, window settings and MSI packaging. |
| [`src/bridge.js`](src/bridge.js) and [`src/sim.js`](src/sim.js) | Native command bridge and browser/DRILL simulation. |
| [`src/main.js`](src/main.js) and [`src/audio.js`](src/audio.js) | Controls, event handling, charts, pulse log and synthesized sound. |
| [`src/heart.js`](src/heart.js) and [`src/scene.js`](src/scene.js) | Procedural geometry, materials, lighting and animation. |
| [`PresenceKeeper-v2.ps1`](PresenceKeeper-v2.ps1) | Earlier PowerShell implementation, kept for reference. The desktop app runs its own Rust engine. |
| [Third-party notices](src-tauri/THIRD-PARTY-NOTICES.txt) | Notices for the bundled UI libraries and fonts. |

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| The pulse count stays at zero | Look for **pulse held** in the log. Reaching the threshold between checks does not trigger an immediate pulse. |
| The shortcut does nothing | Confirm a live native session is running. Use **STOP HEARTBEAT** in DRILL and in the browser. |
| The preview never sends input | Look for **SIM-CORE** in the title bar. Launch the installed desktop app for Windows operation. |
| The heart or controls fail to load | Check that WebView2 is installed and WebGL 2 is available. For development, confirm the Vite server can use port 1420. |
