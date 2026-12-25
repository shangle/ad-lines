// Subtle Web Audio API feedback sounds (zero external files).
let ctx = null;
let enabled = true;

function getCtx() {
  if (!enabled) return null;
  if (!ctx && typeof window !== "undefined") {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (AudioCtx) {
      ctx = new AudioCtx();
    }
  }
  if (ctx && ctx.state === "suspended") {
    ctx.resume().catch(() => {});
  }
  return ctx;
}

export function setSoundEnabled(value) {
  enabled = Boolean(value);
}

export function isSoundEnabled() {
  return enabled;
}

export function playPaperSlide() {
  const c = getCtx();
  if (!c) return;
  const now = c.currentTime;
  const duration = 0.08;
  const bufferSize = Math.floor(c.sampleRate * duration);
  const buffer = c.createBuffer(1, bufferSize, c.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < bufferSize; i++) {
    const env = Math.sin((i / bufferSize) * Math.PI);
    data[i] = (Math.random() * 2 - 1) * env * 0.09;
  }
  const src = c.createBufferSource();
  src.buffer = buffer;
  const filter = c.createBiquadFilter();
  filter.type = "bandpass";
  filter.frequency.setValueAtTime(1600, now);
  filter.Q.setValueAtTime(1.1, now);
  const gain = c.createGain();
  gain.gain.setValueAtTime(0.22, now);
  src.connect(filter).connect(gain).connect(c.destination);
  src.start(now);
}

export function playStampCorrect() {
  const c = getCtx();
  if (!c) return;
  const now = c.currentTime;
  // Crisp warm brass triad arpeggio (gentle)
  const notes = [392.0, 493.88, 587.33]; // G4, B4, D5
  notes.forEach((freq, i) => {
    const osc = c.createOscillator();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(freq, now + i * 0.055);
    const gain = c.createGain();
    gain.gain.setValueAtTime(0.0001, now + i * 0.055);
    gain.gain.exponentialRampToValueAtTime(0.08, now + i * 0.055 + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.055 + 0.32);
    osc.connect(gain).connect(c.destination);
    osc.start(now + i * 0.055);
    osc.stop(now + i * 0.055 + 0.34);
  });
}

export function playStampMiss() {
  const c = getCtx();
  if (!c) return;
  const now = c.currentTime;
  // Muted press thud
  const osc = c.createOscillator();
  osc.type = "sine";
  osc.frequency.setValueAtTime(155, now);
  osc.frequency.exponentialRampToValueAtTime(82, now + 0.16);
  const gain = c.createGain();
  gain.gain.setValueAtTime(0.001, now);
  gain.gain.linearRampToValueAtTime(0.11, now + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.2);
  osc.connect(gain).connect(c.destination);
  osc.start(now);
  osc.stop(now + 0.22);
}

export function playFanfare() {
  const c = getCtx();
  if (!c) return;
  const now = c.currentTime;
  const notes = [392.0, 493.88, 587.33, 783.99];
  notes.forEach((freq, i) => {
    const osc = c.createOscillator();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(freq, now + i * 0.075);
    const gain = c.createGain();
    gain.gain.setValueAtTime(0.0001, now + i * 0.075);
    gain.gain.exponentialRampToValueAtTime(0.07, now + i * 0.075 + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.075 + 0.45);
    osc.connect(gain).connect(c.destination);
    osc.start(now + i * 0.075);
    osc.stop(now + i * 0.075 + 0.48);
  });
}

// Micro-audio cues for Book Wedge card placement
export function playPickup() {
  const c = getCtx();
  if (!c) return;
  const now = c.currentTime;
  const osc = c.createOscillator();
  osc.type = "sine";
  osc.frequency.setValueAtTime(210, now);
  osc.frequency.exponentialRampToValueAtTime(320, now + 0.07);
  const gain = c.createGain();
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.linearRampToValueAtTime(0.045, now + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.085);
  osc.connect(gain).connect(c.destination);
  osc.start(now);
  osc.stop(now + 0.095);
}

export function playBoundaryTick() {
  const c = getCtx();
  if (!c) return;
  const now = c.currentTime;
  const osc = c.createOscillator();
  osc.type = "triangle";
  osc.frequency.setValueAtTime(520, now);
  osc.frequency.exponentialRampToValueAtTime(280, now + 0.025);
  const gain = c.createGain();
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.linearRampToValueAtTime(0.032, now + 0.004);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.03);
  osc.connect(gain).connect(c.destination);
  osc.start(now);
  osc.stop(now + 0.035);
}

export function playPerch() {
  const c = getCtx();
  if (!c) return;
  const now = c.currentTime;
  const osc = c.createOscillator();
  osc.type = "sine";
  osc.frequency.setValueAtTime(300, now);
  osc.frequency.exponentialRampToValueAtTime(210, now + 0.065);
  const gain = c.createGain();
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.linearRampToValueAtTime(0.055, now + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.08);
  osc.connect(gain).connect(c.destination);
  osc.start(now);
  osc.stop(now + 0.09);
}

export function playSnapBack() {
  const c = getCtx();
  if (!c) return;
  const now = c.currentTime;
  const osc = c.createOscillator();
  osc.type = "sine";
  osc.frequency.setValueAtTime(280, now);
  osc.frequency.exponentialRampToValueAtTime(145, now + 0.11);
  const gain = c.createGain();
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.linearRampToValueAtTime(0.05, now + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.12);
  osc.connect(gain).connect(c.destination);
  osc.start(now);
  osc.stop(now + 0.13);
}
