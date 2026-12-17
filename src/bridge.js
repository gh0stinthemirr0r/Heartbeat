// Thin bridge to the Rust backend.
//
// Inside Tauri it uses @tauri-apps/api invoke/listen. In a plain browser
// (vite dev on any OS) it transparently falls back to SimEngine so the whole
// HUD is demoable without Windows.

import { SimEngine } from "./sim.js";

export const isTauri =
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

let invokeFn = null;
let listenFn = null;

const bus = new Set(); // event callbacks (fed by Tauri listener OR local sim)
const sim = new SimEngine(); // browser-mode engine
let simIdle = Math.floor(Math.random() * 20);

export async function initBridge() {
  if (!isTauri) return;
  const core = await import("@tauri-apps/api/core");
  const events = await import("@tauri-apps/api/event");
  invokeFn = core.invoke;
  listenFn = events.listen;
}

/** Fan an event out to every registered handler (used by DRILL / browser sim). */
export function emitLocal(payload) {
  for (const cb of bus) cb(payload);
}

export async function invoke(cmd, args = {}) {
  if (invokeFn) return invokeFn(cmd, args);

  // ── browser simulation fallback ──
  switch (cmd) {
    case "probe_system":
      return {
        os: "browser",
        arch: "wasm-less",
        version: "2.0.0",
        elevated: false,
        engine: "sim-core",
        shell: "none — browser drill",
        hotkey: "CTRL+ALT+Q",
      };
    case "read_idle": {
      simIdle += 1;
      if (simIdle > 600 || Math.random() < 0.02) simIdle = Math.floor(Math.random() * 6);
      return simIdle;
    }
    case "is_running":
      return sim.running;
    case "start_heartbeat": {
      const meta = sim.start(
        {
          durationMinutes: args.durationMinutes,
          idleThresholdSecs: args.idleThresholdSecs,
          pulseIntervalSecs: args.pulseIntervalSecs,
        },
        (ev) => emitLocal({ ...ev, sim: true })
      );
      return meta;
    }
    case "stop_heartbeat":
      if (!sim.running) throw new Error("no heartbeat is running");
      sim.stop("stopped-by-ui");
      return;
    default:
      throw new Error(`unknown command: ${cmd}`);
  }
}

/** Subscribe to heartbeat vital signs. Returns an unlisten/dispose function. */
export async function onHeartbeatEvent(cb) {
  bus.add(cb);
  let unlisten;
  if (listenFn) {
    unlisten = await listenFn("heartbeat-event", (e) => cb(e.payload));
  }
  return () => { bus.delete(cb); unlisten?.(); };
}

export async function windowMinimize() {
  if (!isTauri) return;
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  await getCurrentWindow().minimize();
}

export async function windowStartDragging() {
  if (!isTauri) return;
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  await getCurrentWindow().startDragging();
}

export async function windowToggleMaximize() {
  if (!isTauri) return;
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  await getCurrentWindow().toggleMaximize();
}

export async function windowIsMaximized() {
  if (!isTauri) return false;
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  return getCurrentWindow().isMaximized();
}

/** Fires on any window resize/maximize/restore. Returns a disposer. */
export async function onWindowResized(cb) {
  if (!isTauri) return () => {};
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  const un = await getCurrentWindow().onResized(() => cb());
  return un;
}

export async function windowClose() {
  if (!isTauri) return;
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  await getCurrentWindow().close();
}
