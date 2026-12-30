// Simulated heartbeat engine — emits the exact same event shapes as the Rust
// backend. Used for the DRILL mode (rehearse the visuals without synthesizing
// real input) and as the automatic fallback when the UI runs in a plain
// browser (vite dev without Tauri).

export class SimEngine {
  constructor() {
    this.running = false;
    this.timer = null;
    this.state = null;
  }

  /**
   * @param {{durationMinutes:number|null, idleThresholdSecs:number, pulseIntervalSecs:number}} params
   * @param {(ev:object)=>void} emit
   */
  start(params, emit) {
    if (this.running) throw new Error("the heart is already beating");
    const { durationMinutes, idleThresholdSecs, pulseIntervalSecs } = params;
    // null duration = infinite: no end time, runs until stopped
    const infinite = durationMinutes == null;
    if (!infinite && !(durationMinutes > 0 && durationMinutes <= 10080))
      throw new Error("duration must be within (0, 10080] minutes");

    const now = Date.now();
    this.emit = emit;
    this.state = {
      startT: now,
      endT: infinite ? null : now + durationMinutes * 60000,
      // start near (but below) the threshold so a DRILL demonstrates both a
      // skip and a pulse within the first ~30 seconds
      idle: Math.max(0, idleThresholdSecs - 45 - Math.floor(Math.random() * 30)),
      pulses: 0,
      lastTickSec: 0,
      nextEvalAt: now + 3000,
      userBackAt: now + 45000 + Math.random() * 45000,
      thr: idleThresholdSecs,
      interval: pulseIntervalSecs,
    };
    this.running = true;

    emit({
      kind: "hello",
      sim: true,
      t: now,
      endT: this.state.endT,
      durationMinutes,
      idleThreshold: idleThresholdSecs,
      pulseInterval: pulseIntervalSecs,
      elevated: false,
      engine: "sim-core",
      hotkey: "CTRL+ALT+Q",
    });

    this.timer = setInterval(() => this._step(), 250);
    return { startT: now, endT: this.state.endT };
  }

  stop(reason = "stopped-by-ui") {
    if (!this.running) return;
    clearInterval(this.timer);
    this.timer = null;
    this.running = false;
    this.emit({ kind: "bye", sim: true, t: Date.now(), reason, pulses: this.state.pulses });
    this.state = null;
  }

  _step() {
    const s = this.state;
    const now = Date.now();
    const emit = this.emit;

    if (s.endT != null && now >= s.endT) return this.stop("complete");
    if (this.abortRequested) {
      this.abortRequested = false;
      return this.stop("stopped-by-ui");
    }

    // idle climbs ~3s per simulated second so drills stay watchable; a
    // returning "user" resets it to zero from time to time
    s.idle += 0.75;
    if (now >= s.userBackAt) {
      s.idle = Math.floor(Math.random() * 6);
      s.userBackAt = now + 45000 + Math.random() * 60000;
    }

    const tickSec = Math.floor(now / 1000);
    if (tickSec !== s.lastTickSec) {
      s.lastTickSec = tickSec;
      emit({
        kind: "tick",
        sim: true,
        t: now,
        idle: Math.floor(s.idle),
        remainingSec: s.endT == null ? null : Math.floor((s.endT - now) / 1000),
        pulses: s.pulses,
      });
    }

    if (now >= s.nextEvalAt) {
      const idle = Math.floor(s.idle);
      if (idle >= s.thr) {
        s.pulses += 1;
        emit({ kind: "pulse", sim: true, t: now, idle, pulses: s.pulses });
        // a real pulse resets system idle to zero
        s.idle = 0;
      } else {
        emit({ kind: "skip", sim: true, t: now, idle, pulses: s.pulses });
      }
      s.nextEvalAt = now + s.interval * 1000;
    }
  }
}
