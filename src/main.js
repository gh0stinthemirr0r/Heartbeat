// ─────────────────────────────────────────────────────────────────────────────
// HEARTBEAT — HUD orchestrator
// Wires the Rust pulse engine (or sim) to the pulse log, vital-sign gauges and
// the three.js heart. Every pulse ripples through all three layers, and the
// HEARTBEAT title and ECG trace ride the organ's own beat.
// ─────────────────────────────────────────────────────────────────────────────
import {
  initBridge,
  invoke,
  onHeartbeatEvent,
  emitLocal,
  isTauri,
  windowMinimize,
  windowStartDragging,
  windowClose,
  windowToggleMaximize,
  windowIsMaximized,
  onWindowResized,
} from "./bridge.js";
import { HeartbeatScene } from "./scene.js";
import { beatAt, ecgAt } from "./heart.js";
import { SimEngine } from "./sim.js";
import { sfx, setAudioEnabled, isAudioEnabled } from "./audio.js";

const $ = (id) => document.getElementById(id);

/* ── session state ───────────────────────────────────────────────────────── */

const S = {
  engaged: false,
  sim: false,
  pulses: 0,
  endT: 0, // null while an infinite heartbeat runs
  threshold: 180,
  interval: 240,
  lastEvalAt: 0,
  idleHistory: [], // {v, p} — idle seconds + pulse flag
  skipStreak: 0,
  lastCognition: -1,
};

const HISTORY_MAX = 150;
const MAX_FINITE_MINS = 1440;
const INFINITY = "∞";

/* ── scene ───────────────────────────────────────────────────────────────── */

const scene = new HeartbeatScene($("bg"));

/* ── haptic heartbeat: title letters, ECG trace, window thump ────────────── */

const titleEl = $("hb-title");
const hudStateEl = $("hud-state");
const letters = [...titleEl.querySelectorAll(".hb-l")];
const ecg = $("ecg");
const ectx = ecg.getContext("2d");
const ECG_WINDOW = 3.2; // seconds of trace visible
const LETTER_LAG = 0.022; // pressure wave travels H → T across the word
let titleLive = 0; // eased 0..1, rises only while a heartbeat runs
let lastPhase = 0;

function sizeEcg() {
  const r = ecg.getBoundingClientRect();
  const dpr = Math.min(devicePixelRatio || 1, 2);
  ecg.width = Math.max(1, Math.round(r.width * dpr));
  ecg.height = Math.max(1, Math.round(r.height * dpr));
}
new ResizeObserver(sizeEcg).observe(ecg);
sizeEcg();

function drawEcg(seconds, live, kick) {
  const W = ecg.width;
  const H = ecg.height;
  ectx.clearRect(0, 0, W, H);
  const amp = (0.18 + 0.82 * live) * (1 + kick * 0.6);
  const mid = H * 0.64;
  const c = live > 0.5 ? "227,143,159" : "147,223,200";

  ectx.fillStyle = "rgba(147,223,200,0.07)";
  for (let x = 0; x < W; x += W / 16) ectx.fillRect(x, 0, 1, H);

  const grad = ectx.createLinearGradient(0, 0, W, 0);
  grad.addColorStop(0, `rgba(${c},0)`);
  grad.addColorStop(0.7, `rgba(${c},0.55)`);
  grad.addColorStop(1, `rgba(${c},1)`);
  ectx.strokeStyle = grad;
  ectx.lineWidth = Math.max(1, H / 22);
  ectx.lineJoin = "round";
  ectx.shadowColor = `rgba(${c},0.9)`;
  ectx.shadowBlur = 4 + 10 * live;
  ectx.beginPath();
  const step = Math.max(1, Math.floor(W / 240));
  let y = mid;
  for (let x = 0; x <= W; x += step) {
    const t = seconds - (1 - x / W) * ECG_WINDOW;
    y = mid - ecgAt(t) * amp * H * 0.55;
    if (x === 0) ectx.moveTo(x, y);
    else ectx.lineTo(x, y);
  }
  ectx.stroke();

  // leading blip
  ectx.shadowBlur = 12;
  ectx.fillStyle = `rgb(${c})`;
  ectx.beginPath();
  ectx.arc(W - 3, y, Math.max(1.5, H / 14), 0, Math.PI * 2);
  ectx.fill();
  ectx.shadowBlur = 0;
}

/** One-shot physical jolt through the whole window when a real pulse lands. */
function thump() {
  const app = $("app");
  app.classList.remove("thump");
  void app.offsetWidth; // restart animation
  app.classList.add("thump");
}

scene.onFrame = ({ seconds, engaged, kick, dt }) => {
  // The title only beats while a heartbeat runs; easing makes start/stop organic.
  titleLive += ((S.engaged ? 1 : 0) - titleLive) * Math.min(1, dt * 4);
  for (let i = 0; i < letters.length; i++) {
    const b = beatAt(seconds - i * LETTER_LAG) * titleLive + kick * 0.9 * Math.exp(-i * 0.08);
    letters[i].style.setProperty("--b", Math.min(b, 1.8).toFixed(3));
  }
  titleEl.style.setProperty("--live", titleLive.toFixed(3));
  hudStateEl.style.setProperty("--b", (beatAt(seconds) * titleLive + kick * 0.6).toFixed(3));
  drawEcg(seconds, Math.max(titleLive, engaged * 0.6), kick);

  // Audible lub-dub, only when audio is armed and the heart is live.
  const phase = ((seconds % 1) + 1) % 1;
  if (S.engaged && titleLive > 0.5) {
    if (lastPhase < 0.07 && phase >= 0.07) sfx.lub();
    if (lastPhase < 0.25 && phase >= 0.25) sfx.dub();
  }
  lastPhase = phase;
};

/* ── terminal ────────────────────────────────────────────────────────────── */

const logEl = $("log");
const termCount = $("term-count");
let lineNo = 0;

function stamp(d = new Date()) {
  return d.toTimeString().slice(0, 8);
}

/**
 * Print one log line.
 * kind: sys | tick | pulse | skip | err | user | bye
 */
function print(text, kind = "sys", { type = true, glitch = false } = {}) {
  const line = document.createElement("div");
  line.className = `line k-${kind}${glitch ? " glitching" : ""}`;
  const ts = document.createElement("span");
  ts.className = "ts";
  ts.textContent = `[${stamp()}]`;
  const msg = document.createElement("span");
  msg.className = "msg";
  line.append(ts, msg);
  logEl.appendChild(line);
  lineNo += 1;
  termCount.textContent = `· ${lineNo} frames`;

  if (glitch) {
    setTimeout(() => line.classList.remove("glitching"), 400);
  }

  if (type) {
    // typewriter reveal
    let i = 0;
    const step = () => {
      i = Math.min(text.length, i + 3);
      msg.textContent = text.slice(0, i);
      if (i < text.length) requestAnimationFrame(step);
      else logEl.scrollTop = logEl.scrollHeight;
    };
    requestAnimationFrame(step);
  } else {
    msg.textContent = text;
  }

  logEl.scrollTop = logEl.scrollHeight;
  while (logEl.children.length > 220) logEl.removeChild(logEl.firstChild);
}

function flashScreen() {
  const f = $("flash");
  f.classList.remove("on");
  void f.offsetWidth; // restart animation
  f.classList.add("on");
}

/* ── telemetry widgets ───────────────────────────────────────────────────── */

const GAUGE_C = 2 * Math.PI * 78;
const gArc = $("g-arc");
gArc.style.strokeDasharray = `${GAUGE_C}`;

function updateGauge(idle) {
  const frac = Math.min(idle / (S.threshold * 1.25), 1);
  gArc.style.strokeDashoffset = `${GAUGE_C * (1 - frac)}`;
  $("g-value").textContent = Math.floor(idle);
  $("g-threshold").textContent = `THR ${S.threshold}s`;
  const hot = idle >= S.threshold;
  $("g-value").classList.toggle("hot", hot);
  scene.setIdleRatio(idle / S.threshold);
}

function fmtHMS(sec) {
  sec = Math.max(0, Math.floor(sec));
  const h = String(Math.floor(sec / 3600)).padStart(2, "0");
  const m = String(Math.floor((sec % 3600) / 60)).padStart(2, "0");
  const s = String(sec % 60).padStart(2, "0");
  return `${h}:${m}:${s}`;
}

function updateCountdown() {
  const el = $("t-countdown");
  if (S.engaged) {
    el.textContent = S.endT == null ? INFINITY : fmtHMS((S.endT - Date.now()) / 1000);
  } else {
    el.textContent = fmtLifespan();
    el.classList.add("dim");
  }
  el.classList.toggle("dim", !S.engaged);
  el.classList.toggle("infinite", el.textContent === INFINITY);
}

function updatePulses() {
  $("t-pulses").textContent = String(S.pulses).padStart(3, "0");
}

function pushHistory(idle, pulse = false) {
  S.idleHistory.push({ v: idle, p: pulse });
  if (S.idleHistory.length > HISTORY_MAX) S.idleHistory.shift();
  drawSpark();
}

const spark = $("spark");
const sctx = spark.getContext("2d");

function drawSpark() {
  const W = spark.width;
  const H = spark.height;
  sctx.clearRect(0, 0, W, H);

  const hist = S.idleHistory;
  if (!hist.length) return;

  const maxV = Math.max(S.threshold * 1.5, ...hist.map((h) => h.v), 60);
  $("spark-max").textContent = `${Math.round(maxV)}s`;

  const bw = W / HISTORY_MAX;
  for (let i = 0; i < hist.length; i++) {
    const { v, p } = hist[i];
    const h = Math.max(2, (v / maxV) * (H - 14));
    const ratio = v / S.threshold;
    sctx.fillStyle =
      ratio >= 1 ? "#ff2d95" : ratio >= 0.6 ? "#ffb300" : "rgba(57,255,136,0.75)";
    sctx.fillRect(i * bw, H - h, Math.max(1, bw - 1.5), h);
    if (p) {
      sctx.fillStyle = "#ffffff";
      sctx.fillRect(i * bw, 0, Math.max(1, bw - 1.5), 4);
    }
  }

  // threshold line
  const ty = H - (S.threshold / maxV) * (H - 14);
  sctx.strokeStyle = "rgba(255,179,0,0.65)";
  sctx.setLineDash([5, 4]);
  sctx.beginPath();
  sctx.moveTo(0, ty);
  sctx.lineTo(W, ty);
  sctx.stroke();
  sctx.setLineDash([]);
  sctx.fillStyle = "rgba(255,179,0,0.8)";
  sctx.font = "10px 'IBM Plex Mono', monospace";
  sctx.fillText(`THR ${S.threshold}s`, 4, ty - 3);
}

/* ── cognition engine ────────────────────────────────────────────────────── */

const COGNITION = {
  standby: [
    'Resting rhythm. The heart is waiting for a reason to beat.',
    'Cardiac core synchronized at 60 bpm. Set a lifespan to begin.',
    'No pulse is being delivered. The machine is left to its own rhythm.',
  ],
  engagedActive: [
    'Natural rhythm detected. The heart holds its pulse and listens.',
    'Heartbeat live. Native input is being monitored at 1 Hz.',
    'Input is flowing on its own. No synthetic pulse is needed.',
  ],
  engagedIdle: [
    'Stillness at {idle}s of {thr}s. The next pulse is gathering.',
    'The machine has gone quiet. The heart is preparing to beat for it.',
    'Rhythm fading. A pulse is due at the next check.',
  ],
  postPulse: [
    'Pulse {pulses} delivered. The workstation shows signs of life.',
    'Synthetic beat landed. The wake lock holds and the rhythm continues.',
    'Life signs restored. Stillness counter reset.',
  ],
  sim: ['Simulated heartbeat. No real input or wake lock is sent.'],
};
function cognition(bucket) {
  const pool = COGNITION[bucket] ?? COGNITION.standby;
  let idx = Math.floor(Math.random() * pool.length);
  if (pool.length > 1 && idx === S.lastCognition) idx = (idx + 1) % pool.length;
  S.lastCognition = idx;
  const idle = S.idleHistory.length ? S.idleHistory[S.idleHistory.length - 1].v : 0;
  const text = pool[idx]
    .replaceAll("{idle}", Math.floor(idle))
    .replaceAll("{thr}", S.threshold)
    .replaceAll("{streak}", S.skipStreak)
    .replaceAll("{pulses}", S.pulses);
  const el = $("cognition-text");
  el.classList.remove("swap");
  void el.offsetWidth;
  el.textContent = text;
  el.classList.add("swap");
}

setInterval(() => {
  if (S.sim) cognition("sim");
  else if (!S.engaged) cognition("standby");
  else if (S.idleRatioHot) cognition("engagedIdle");
  else cognition("engagedActive");
}, 9000);

/* ── parameters UI ───────────────────────────────────────────────────────── */

const pDuration = $("p-duration");
const pIdle = $("p-idle");
const pPulse = $("p-pulse");

/** Lifespan in minutes, or null for infinite (the slider notch past 24h). */
function paramDuration() {
  const mins = parseInt(pDuration.value, 10);
  return mins > MAX_FINITE_MINS ? null : mins;
}

/** Configured lifespan as a resting countdown. */
function fmtLifespan() {
  const mins = paramDuration();
  return mins == null ? INFINITY : fmtHMS(mins * 60);
}

function fmtDuration(mins) {
  if (mins == null) return INFINITY;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return h > 0 ? `${h}h ${String(m).padStart(2, "0")}m` : `${m}m`;
}

function syncParamUI() {
  const mins = paramDuration();
  $("o-duration").textContent = fmtDuration(mins);
  $("o-duration").classList.toggle("infinite", mins == null);
  pDuration.setAttribute("aria-valuetext", mins == null ? "infinite" : fmtDuration(mins));
  $("o-idle").textContent = `${pIdle.value}s`;
  $("o-pulse").textContent = `${pPulse.value}s`;
  S.threshold = parseInt(pIdle.value, 10);
  S.interval = parseInt(pPulse.value, 10);
  scene.setCadence(S.interval);
  $("g-threshold").textContent = `THR ${S.threshold}s`;
  updateCountdown();
  drawSpark();
}

for (const el of [pDuration, pIdle, pPulse]) {
  el.addEventListener("input", () => {
    syncParamUI();
    sfx.ui();
  });
}

document.querySelectorAll(".preset").forEach((btn) => {
  btn.addEventListener("click", () => {
    pDuration.value = btn.dataset.min;
    syncParamUI();
    sfx.ui();
  });
});

/* ── session control ─────────────────────────────────────────────────────── */

const drillSim = new SimEngine();

function setEngagedUI(on, sim) {
  S.engaged = on;
  S.sim = on && !!sim;
  const chip = $("chip-state");
  const hud = $("hud-state");
  const sub = $("hud-sub");
  document.querySelector(".hotkey-hint").hidden = !isTauri || S.sim;
  $("btn-engage").disabled = on;
  $("btn-abort").disabled = !on;
  $("btn-drill").disabled = on;
  $("btn-admin").disabled = on;
  for (const el of document.querySelectorAll('#panel-params input, .preset')) el.disabled = on;
  chip.classList.toggle("on", on);
  chip.classList.toggle("sim", S.sim);
  document.body.classList.toggle("engaged", on);
  if (on) {
    chip.textContent = S.sim ? "SIM · BEATING" : "BEATING";
    hud.textContent = S.sim ? "DRILL" : "ALIVE";
    sub.textContent = S.sim
      ? "simulated heartbeat · no real input"
      : "heartbeat live · 60 bpm cardiac sync";
  } else {
    chip.textContent = "RESTING";
    hud.textContent = "RESTING";
    sub.textContent = "pulse engine · at rest · ready";
    $("t-countdown").textContent = fmtLifespan();
  }
  scene.setEngaged(on);
}

async function engage() {
  if (S.engaged) return;
  const args = {
    durationMinutes: paramDuration(),
    idleThresholdSecs: parseInt(pIdle.value, 10),
    pulseIntervalSecs: parseInt(pPulse.value, 10),
  };
  S.pulses = 0;
  S.skipStreak = 0;
  updatePulses();
  try {
    await invoke("start_heartbeat", args);
  } catch (err) {
    print(`START FAILED ▸ ${err.message ?? err}`, "err", { type: false, glitch: true });
    scene.glitchBurst(0.8);
  }
}

async function abort() {
  if (!S.engaged) return;
  try {
    // DRILL heartbeats live in the page; real/browser-fallback ones go
    // through the bridge (Rust invoke or the bridge's own sim).
    if (drillSim.running) drillSim.stop("stopped-by-ui");
    else await invoke("stop_heartbeat");
  } catch (err) {
    print(`STOP FAILED ▸ ${err.message ?? err}`, "err", { type: false });
  }
}

$("btn-engage").addEventListener("click", engage);
$("btn-admin").addEventListener("click", async () => {
  $("btn-admin").disabled = true;
  try {
    await invoke("run_as_admin");
  } catch (err) {
    print(`ELEVATION ▸ ${err.message ?? err}`, "err", { type: false });
  } finally {
    $("btn-admin").disabled = S.engaged;
  }
});
$("btn-abort").addEventListener("click", () => {
  sfx.abort();
  abort();
});
$("btn-drill").addEventListener("click", async () => {
  if (S.engaged) return;
  sfx.ui();
  print("DRILL ▸ simulated heartbeat with synthetic vital signs — no real input is sent.", "sys");
  try {
    drillSim.start(
      {
        durationMinutes: paramDuration(),
        idleThresholdSecs: parseInt(pIdle.value, 10),
        pulseIntervalSecs: parseInt(pPulse.value, 10),
      },
      (ev) => emitLocal({ ...ev, sim: true })
    );
  } catch (err) {
    print(`DRILL FAILED ▸ ${err.message}`, "err", { type: false });
  }
});

document.addEventListener("keydown", (e) => {
  if (e.ctrlKey && e.key === "Enter") {
    e.preventDefault();
    engage();
  }
});

/* ── audio + window chrome ───────────────────────────────────────────────── */

$("btn-audio").addEventListener("click", () => {
  setAudioEnabled(!isAudioEnabled());
  $("btn-audio").textContent = isAudioEnabled() ? "♪ ON" : "♪ OFF";
  $("btn-audio").classList.toggle("on", isAudioEnabled());
  if (isAudioEnabled()) sfx.ui();
});

$("btn-min").addEventListener("click", windowMinimize);
// Delegate across the entire title bar, including labels and empty space.
// Buttons retain their normal click behavior. Tauri hands dragging to Windows.
$("titlebar").addEventListener("mousedown", async (event) => {
  if (event.button !== 0 || event.target.closest("button, input, a, select")) return;
  event.preventDefault();
  try {
    if (event.detail === 2) {
      await windowToggleMaximize();
      await refreshMaxGlyph();
    } else {
      await windowStartDragging();
    }
  } catch (err) {
    print(`WINDOW ▸ ${err.message ?? err}`, "err", { type: false });
  }
});
$("btn-close").addEventListener("click", windowClose);

async function refreshMaxGlyph() {
  const maximized = await windowIsMaximized();
  const btn = $("btn-max");
  btn.textContent = maximized ? "❐" : "□";
  btn.title = maximized ? "restore" : "maximize";
}

$("btn-max").addEventListener("click", async () => {
  await windowToggleMaximize();
  refreshMaxGlyph();
});

// Tauri's drag-region script toggles maximize on double-click; keep the
// glyph in sync with those and OS-driven resizes too.
onWindowResized(refreshMaxGlyph);

/* ── telemetry events ────────────────────────────────────────────────────── */

const BYE_TEXT = {
  complete: "lifespan complete — the heart settles back to rest.",
  hotkey: "CTRL+ALT+Q — heartbeat stopped by the operator.",
  "stopped-by-ui": "heartbeat stopped from this console.",
};

function handleEvent(ev) {
  switch (ev.kind) {
    case "hello": {
      S.endT = ev.endT ?? null;
      S.threshold = ev.idleThreshold;
      S.interval = ev.pulseInterval;
      S.pulses = 0;
      S.lastEvalAt = Date.now();
      scene.setCadence(S.interval);
      setEngagedUI(true, ev.sim);
      sfx.engage();
      flashScreen();
      const dur = fmtDuration(ev.durationMinutes == null ? null : Math.round(ev.durationMinutes));
      print("══════════════════════════════════════════════════════", "sys", { type: false });
      print(
        `HEARTBEAT START ▸ ${ev.sim ? "SIMULATED" : "LIVE"} · lifespan ${dur} · stillness≥${ev.idleThreshold}s · pulse check ${ev.pulseInterval}s · engine ${ev.engine}`,
        "sys",
        { type: false }
      );
      print(
        ev.sim
          ? "simulation only · no real input or wake lock · use STOP HEARTBEAT"
          : `wake lock held · stop CTRL+ALT+Q · ${ev.elevated ? "token ELEVATED" : "token STANDARD"}`,
        "user",
        { type: false }
      );
      print("══════════════════════════════════════════════════════", "sys", { type: false });
      cognition(ev.sim ? "sim" : "engagedActive");
      break;
    }

    case "tick": {
      const idle = ev.idle ?? 0;
      updateGauge(idle);
      $("t-pulses").textContent = String(ev.pulses ?? S.pulses).padStart(3, "0");
      S.idleRatioHot = idle / S.threshold >= 0.66;
      pushHistory(idle);
      if (ev.remainingSec != null) {
        S.endT = Date.now() + ev.remainingSec * 1000;
      }
      break;
    }

    case "pulse": {
      S.pulses = ev.pulses ?? S.pulses + 1;
      S.skipStreak = 0;
      S.lastEvalAt = Date.now();
      updatePulses();
      pushHistory(ev.idle ?? 0, true);
      scene.pulse(1);
      flashScreen();
      thump();
      sfx.pulse();
      print(
        ev.sim
          ? `PULSE ▸ simulated beat after ${ev.idle}s of stillness · no real input sent`
          : `PULSE ▸ synthetic beat delivered after ${ev.idle}s of stillness · F15 + 1px twitch · signs of life restored`,
        "pulse",
        { type: false, glitch: true }
      );
      if (!ev.sim && Math.random() < 0.5) cognition("postPulse");
      break;
    }

    case "skip": {
      S.skipStreak += 1;
      S.lastEvalAt = Date.now();
      print(`natural rhythm (${ev.idle}s still) — pulse held. the machine is beating on its own.`, "skip");
      break;
    }

    case "bye": {
      setEngagedUI(false, false);
      updateGauge(0);
      scene.setIdleRatio(0);
      if (ev.reason === "stopped-by-ui" || ev.reason === "hotkey") sfx.abort();
      else sfx.bye();
      scene.glitchBurst(0.7);
      print(
        `HEARTBEAT STOP ▸ ${BYE_TEXT[ev.reason] ?? `reason: ${ev.reason}`} · ${ev.pulses ?? S.pulses} pulses delivered.`,
        "bye",
        { type: false, glitch: true }
      );
      S.pulses = 0;
      updatePulses();
      cognition("standby");
      break;
    }

    default:
      if (ev.msg) print(String(ev.msg), ev.level === "error" ? "err" : "sys");
  }
}

/* ── local clocks (countdown + next-pulse bar) ───────────────────────────── */

setInterval(() => {
  updateCountdown();
  const fill = $("nextbar-fill");
  if (S.engaged) {
    const frac = Math.min((Date.now() - S.lastEvalAt) / (S.interval * 1000), 1);
    fill.style.width = `${frac * 100}%`;
    fill.classList.toggle("full", frac >= 1);
  } else {
    fill.style.width = "0%";
    fill.classList.remove("full");
  }
}, 400);

/* ── boot ────────────────────────────────────────────────────────────────── */

async function pollIdleStandby() {
  if (S.engaged) return; // ticks drive the gauge while the heart beats
  try {
    const idle = await invoke("read_idle");
    updateGauge(idle);
    pushHistory(idle);
  } catch {
    /* engine unavailable */
  }
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function boot() {
  await initBridge();
  await onHeartbeatEvent(handleEvent);
  refreshMaxGlyph();

  let info = { os: "?", arch: "?", elevated: false, engine: "?", version: "2.1.0" };
  try {
    info = await invoke("probe_system");
  } catch (err) {
    print(`probe failed: ${err.message ?? err}`, "err", { type: false });
  }

  $("chip-engine").innerHTML = `ENGINE&nbsp;·&nbsp;${String(info.engine).toUpperCase()}`;
  const uac = $("chip-uac");
  $("btn-admin").hidden = !isTauri || info.elevated;
  document.querySelector(".hotkey-hint").hidden = !isTauri;
  if (!isTauri) {
    uac.textContent = "BROWSER PREVIEW";
  } else if (info.elevated) {
    uac.innerHTML = "UAC&nbsp;·&nbsp;ELEVATED ✓";
    uac.classList.add("ok");
  } else {
    uac.innerHTML = "UAC&nbsp;·&nbsp;NOT ELEVATED ⚠";
    uac.classList.add("warn");
  }

  syncParamUI();
  updateGauge(0);
  updatePulses();

  print(`HEARTBEAT v${info.version} — cardiac core online`, "sys");
  await sleep(220);
  print(`▸ host ................ ${info.os}/${info.arch}`, "user");
  await sleep(120);
  print(
    `▸ execution engine .... ${info.engine}${isTauri ? "" : "  (browser fallback — real engine requires the Tauri shell)"}`,
    "user"
  );
  await sleep(120);
  if (isTauri) {
    print(
      info.elevated
        ? "▸ elevation token ..... ADMIN — elevated desktop applications supported"
        : "▸ elevation token ..... STANDARD — pulses may not reach elevated windows",
      info.elevated ? "user" : "err"
    );
    await sleep(120);
    print("▸ stillness sensor .... GetLastInputInfo @ 1Hz — ONLINE", "user");
    await sleep(120);
    print("▸ stop vector ......... CTRL+ALT+Q during live sessions", "user");
  } else {
    print("▸ stillness sensor .... simulated · no real input or wake lock", "user");
    print("▸ stop control ........ STOP HEARTBEAT", "user");
  }
  await sleep(160);
  print('"where there is a pulse, there is life."', "pulse", { type: false });
  await sleep(120);
  print("READY — set a lifespan and start the heartbeat. DRILL simulates one.", "sys");

  cognition("standby");
  setInterval(pollIdleStandby, 1000);
  pollIdleStandby();

  // reconcile: was a session already running? (shouldn't happen, but cheap)
  try {
    if (await invoke("is_running")) print("▸ heartbeat already live — attaching vital signs", "sys");
  } catch {
    /* ignore */
  }
}

boot();
