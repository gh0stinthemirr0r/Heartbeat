//! Heartbeat — native Win32 pulse engine that simulates life on an idle
//! workstation.
//!
//! A direct Rust port of the original PresenceKeeper PS1: no PowerShell
//! wrapper, no temp scripts, no child processes. The same Win32 primitives
//! the script used through `Add-Type` are called in-process:
//!
//! - `GetLastInputInfo`  -> idle detection
//! - `GetAsyncKeyState`  -> global Ctrl+Alt+Q abort hotkey
//! - `keybd_event`       -> synthetic F15 beat
//! - `Get/SetCursorPos`  -> 1px mouse nudge, immediately restored
//! - `SetThreadExecutionState` -> keep the machine awake while the heart beats
//!
//! Vital signs are streamed to the webview as `heartbeat-event` emissions
//! with JSON payloads: hello / tick / pulse / skip / bye.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager, State};

use std::os::windows::ffi::OsStrExt;
use windows_sys::Win32::Foundation::{CloseHandle, POINT};
use windows_sys::Win32::Security::{
    GetTokenInformation, TokenElevation, TOKEN_ELEVATION, TOKEN_QUERY,
};
use windows_sys::Win32::System::Power::{
    SetThreadExecutionState, ES_CONTINUOUS, ES_SYSTEM_REQUIRED,
};
use windows_sys::Win32::System::SystemInformation::GetTickCount;
use windows_sys::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};
use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
    keybd_event, GetAsyncKeyState, GetLastInputInfo, KEYEVENTF_KEYUP, LASTINPUTINFO,
};
use windows_sys::Win32::UI::Shell::ShellExecuteW;
use windows_sys::Win32::UI::WindowsAndMessaging::{GetCursorPos, SetCursorPos};

pub const APP_VERSION: &str = env!("CARGO_PKG_VERSION");

// Virtual-key constants (same ones the PS1 used).
const VK_CONTROL: i32 = 0x11;
const VK_MENU: i32 = 0x12; // Alt
const VK_Q: i32 = 0x51;
const VK_F15: u8 = 0x7E; // unassigned on normal keyboards

// ---------------------------------------------------------------------------
// Win32 helpers
// ---------------------------------------------------------------------------

fn now_ms() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0)
}

fn key_down(vk: i32) -> bool {
    unsafe { ((GetAsyncKeyState(vk) as u16) & 0x8000) != 0 }
}

/// Seconds since the last physical keyboard/mouse input, system-wide.
pub fn idle_seconds() -> u32 {
    unsafe {
        let mut info = LASTINPUTINFO {
            cbSize: std::mem::size_of::<LASTINPUTINFO>() as u32,
            dwTime: 0,
        };
        if GetLastInputInfo(&mut info) == 0 {
            return 0;
        }
        // GetTickCount wraps ~every 49.7 days; wrapping_sub handles it.
        GetTickCount().wrapping_sub(info.dwTime) / 1000
    }
}

/// Synthetic F15 press/release + 1px cursor twitch that is restored immediately.
fn send_pulse() {
    unsafe {
        keybd_event(VK_F15, 0, 0, 0);
        thread::sleep(Duration::from_millis(25));
        keybd_event(VK_F15, 0, KEYEVENTF_KEYUP, 0);

        let mut pt = POINT { x: 0, y: 0 };
        if GetCursorPos(&mut pt) != 0 {
            SetCursorPos(pt.x + 1, pt.y);
            thread::sleep(Duration::from_millis(30));
            SetCursorPos(pt.x, pt.y);
        }
    }
}

fn keep_awake(on: bool) {
    unsafe {
        let _ = if on {
            SetThreadExecutionState(ES_CONTINUOUS | ES_SYSTEM_REQUIRED)
        } else {
            SetThreadExecutionState(ES_CONTINUOUS)
        };
    }
}

/// True when the process token is elevated (it should always be — the embedded
/// manifest requests `requireAdministrator` — but the UI reports reality).
pub fn is_elevated() -> bool {
    unsafe {
        let mut token: windows_sys::Win32::Foundation::HANDLE = std::ptr::null_mut();
        if OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token) == 0 {
            return false;
        }
        let mut elevation = TOKEN_ELEVATION { TokenIsElevated: 0 };
        let mut ret_len = 0u32;
        let ok = GetTokenInformation(
            token,
            TokenElevation,
            &mut elevation as *mut TOKEN_ELEVATION as *mut core::ffi::c_void,
            std::mem::size_of::<TOKEN_ELEVATION>() as u32,
            &mut ret_len,
        );
        let _ = CloseHandle(token);
        ok != 0 && elevation.TokenIsElevated != 0
    }
}

// ---------------------------------------------------------------------------
// Engine state
// ---------------------------------------------------------------------------

#[derive(Default)]
pub struct Engine {
    running: Arc<AtomicBool>,
    abort: Arc<AtomicBool>,
}

impl Engine {
    fn abort_now(&self) {
        self.abort.store(true, Ordering::SeqCst);
    }
}

fn emit(app: &AppHandle, payload: Value) {
    let _ = app.emit("heartbeat-event", payload);
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

// NOTE: commands stay private — tauri-macros adds #[macro_export] to `pub`
// command wrappers, which collides with the crate-root definition (E0255).
#[tauri::command]
fn probe_system() -> Value {
    json!({
        "os": std::env::consts::OS,
        "arch": std::env::consts::ARCH,
        "version": APP_VERSION,
        "elevated": is_elevated(),
        "engine": "native-win32",
        "shell": "none — direct syscalls",
        "hotkey": "CTRL+ALT+Q",
    })
}

/// Live idle reading so the telemetry gauge is alive even in standby.
#[tauri::command]
fn read_idle() -> u32 {
    idle_seconds()
}

/// Relaunch this exact executable through the native Windows UAC flow.
#[tauri::command]
fn run_as_admin(app: AppHandle, state: State<'_, Engine>) -> Result<(), String> {
    if is_elevated() {
        return Ok(());
    }
    if state.running.load(Ordering::SeqCst) {
        return Err("Stop the heartbeat before restarting as administrator.".into());
    }
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let path: Vec<u16> = exe.as_os_str().encode_wide().chain(Some(0)).collect();
    let verb: Vec<u16> = "runas".encode_utf16().chain(Some(0)).collect();
    let result = unsafe {
        ShellExecuteW(
            std::ptr::null_mut(),
            verb.as_ptr(),
            path.as_ptr(),
            std::ptr::null(),
            std::ptr::null(),
            1,
        )
    } as isize;
    if result <= 32 {
        return Err(format!(
            "Administrator restart cancelled or failed (Windows code {result})."
        ));
    }
    app.exit(0);
    Ok(())
}

#[tauri::command]
fn is_running(state: State<'_, Engine>) -> bool {
    state.running.load(Ordering::SeqCst)
}

#[tauri::command]
fn stop_heartbeat(state: State<'_, Engine>) -> Result<(), String> {
    if !state.running.load(Ordering::SeqCst) {
        return Err("no heartbeat is running".into());
    }
    state.abort.store(true, Ordering::SeqCst);
    Ok(())
}

/// End timestamp for a session, or `None` when the lifespan is infinite.
fn session_end(start_ms: u128, duration_minutes: Option<f64>) -> Result<Option<u128>, String> {
    match duration_minutes {
        None => Ok(None),
        Some(m) if m > 0.0 && m <= 10080.0 => Ok(Some(start_ms + (m * 60_000.0) as u128)),
        Some(_) => Err("duration must be within (0, 10080] minutes".into()),
    }
}

/// `duration_minutes: None` (null from the webview) runs until stopped.
#[tauri::command]
fn start_heartbeat(
    app: AppHandle,
    state: State<'_, Engine>,
    duration_minutes: Option<f64>,
    idle_threshold_secs: u32,
    pulse_interval_secs: u32,
) -> Result<Value, String> {
    if state.running.load(Ordering::SeqCst) {
        return Err("the heart is already beating".into());
    }
    let start_ms = now_ms();
    let end_ms = session_end(start_ms, duration_minutes)?;
    if !(30..=3600).contains(&idle_threshold_secs) {
        return Err("idle threshold must be within [30, 3600] seconds".into());
    }
    if !(30..=3600).contains(&pulse_interval_secs) {
        return Err("pulse interval must be within [30, 3600] seconds".into());
    }

    state.running.store(true, Ordering::SeqCst);
    state.abort.store(false, Ordering::SeqCst);

    let running = state.running.clone();
    let abort = state.abort.clone();

    thread::spawn(move || {
        emit(
            &app,
            json!({
                "kind": "hello",
                "t": start_ms,
                "endT": end_ms,
                "durationMinutes": duration_minutes,
                "idleThreshold": idle_threshold_secs,
                "pulseInterval": pulse_interval_secs,
                "elevated": is_elevated(),
                "engine": "native-win32",
                "hotkey": "CTRL+ALT+Q",
            }),
        );

        keep_awake(true);
        let mut wake_refresh = Instant::now() + Duration::from_secs(60);
        let mut next_pulse = Instant::now();
        let mut last_tick: u64 = 0;
        let mut pulses: u32 = 0;
        let reason;

        loop {
            let now = now_ms();
            if end_ms.is_some_and(|end| now >= end) {
                reason = "complete";
                break;
            }
            if abort.load(Ordering::SeqCst) {
                reason = "stopped-by-ui";
                break;
            }
            if key_down(VK_CONTROL) && key_down(VK_MENU) && key_down(VK_Q) {
                reason = "hotkey";
                break;
            }

            if Instant::now() >= wake_refresh {
                keep_awake(true);
                wake_refresh = Instant::now() + Duration::from_secs(60);
            }

            let tick_sec = (now / 1000) as u64;
            if tick_sec != last_tick {
                last_tick = tick_sec;
                emit(
                    &app,
                    json!({
                        "kind": "tick",
                        "t": now,
                        "idle": idle_seconds(),
                        "remainingSec": end_ms.map(|end| ((end - now) / 1000) as u64),
                        "pulses": pulses,
                    }),
                );
            }

            if Instant::now() >= next_pulse {
                let idle = idle_seconds();
                if idle >= idle_threshold_secs {
                    send_pulse();
                    pulses += 1;
                    emit(
                        &app,
                        json!({ "kind": "pulse", "t": now_ms(), "idle": idle, "pulses": pulses }),
                    );
                } else {
                    emit(
                        &app,
                        json!({ "kind": "skip", "t": now_ms(), "idle": idle, "pulses": pulses }),
                    );
                }
                next_pulse = Instant::now() + Duration::from_secs(pulse_interval_secs as u64);
            }

            // Short poll keeps Ctrl+Alt+Q responsive (same cadence as the PS1).
            thread::sleep(Duration::from_millis(250));
        }

        keep_awake(false);
        running.store(false, Ordering::SeqCst);
        emit(
            &app,
            json!({ "kind": "bye", "t": now_ms(), "reason": reason, "pulses": pulses }),
        );
    });

    Ok(json!({ "startT": start_ms, "endT": end_ms }))
}

// ---------------------------------------------------------------------------
// App bootstrap
// ---------------------------------------------------------------------------

pub fn run() {
    tauri::Builder::default()
        .manage(Engine::default())
        .invoke_handler(tauri::generate_handler![
            probe_system,
            read_idle,
            is_running,
            start_heartbeat,
            stop_heartbeat,
            run_as_admin
        ])
        .build(tauri::generate_context!())
        .expect("error while building Heartbeat")
        .run(|app_handle, event| {
            if let tauri::RunEvent::Exit = event {
                // Make sure the engine thread stops and the wake lock is
                // released even if the window is closed mid-session.
                if let Some(engine) = app_handle.try_state::<Engine>() {
                    engine.abort_now();
                }
                keep_awake(false);
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Exercises the real Win32 FFI path (GetLastInputInfo + GetTickCount).
    #[test]
    fn idle_reading_is_sane() {
        let idle = idle_seconds();
        assert!(idle < 86_400, "idle seconds out of range: {idle}");
    }

    /// Exercises OpenProcessToken/GetTokenInformation without crashing.
    #[test]
    fn elevation_probe_runs() {
        let _ = is_elevated();
    }

    #[test]
    fn infinite_lifespan_has_no_end() {
        assert_eq!(session_end(1_000, None), Ok(None));
        assert_eq!(session_end(1_000, Some(5.0)), Ok(Some(301_000)));
        for bad in [0.0, -1.0, 10_081.0, f64::NAN] {
            assert!(session_end(1_000, Some(bad)).is_err());
        }
    }

    /// A pulse must not panic (keybd_event + cursor nudge/restore).
    #[test]
    #[ignore = "sends a real F15 keystroke and moves the cursor on the active desktop"]
    fn pulse_fires() {
        send_pulse();
    }
}
