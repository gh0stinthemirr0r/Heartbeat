// Tiny WebAudio blip synthesizer — no assets, all oscillators.
// Audio stays OFF until the operator arms it (respect the open-plan office).

let ctx = null;
let enabled = false;

export function setAudioEnabled(v) {
  enabled = !!v;
  if (enabled) {
    if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === "suspended") ctx.resume();
  }
}

export function isAudioEnabled() {
  return enabled;
}

function tone(freq, dur, { type = "sine", gain = 0.06, slideTo = 0, delay = 0 } = {}) {
  if (!enabled || !ctx) return;
  const t0 = ctx.currentTime + delay;
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (slideTo > 0) osc.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(gain, t0 + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(g).connect(ctx.destination);
  osc.start(t0);
  osc.stop(t0 + dur + 0.03);
}

export const sfx = {
  engage() {
    tone(220, 0.22, { type: "sawtooth", gain: 0.045, slideTo: 660 });
    tone(880, 0.3, { type: "sine", gain: 0.05, slideTo: 1320, delay: 0.12 });
  },
  // Delivered pulse: a deep double thud with a bright edge on top.
  pulse() {
    tone(95, 0.22, { type: "sine", gain: 0.16, slideTo: 38 });
    tone(80, 0.26, { type: "sine", gain: 0.12, slideTo: 32, delay: 0.17 });
    tone(1250, 0.07, { type: "square", gain: 0.018, slideTo: 480 });
  },
  // Resting heart sounds, synced to the organ's contraction.
  lub() {
    tone(62, 0.12, { type: "sine", gain: 0.05, slideTo: 40 });
  },
  dub() {
    tone(74, 0.09, { type: "sine", gain: 0.03, slideTo: 48 });
  },
  abort() {
    tone(440, 0.35, { type: "sawtooth", gain: 0.05, slideTo: 90 });
  },
  bye() {
    tone(660, 0.25, { type: "sine", gain: 0.045, slideTo: 330 });
  },
  ui() {
    tone(2100, 0.03, { type: "square", gain: 0.012, slideTo: 1400 });
  },
};
