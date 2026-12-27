// Procedural WebAudio SFX. No audio files; every sound is synthesized from oscillators and one noise buffer.
const MASTER_GAIN = 0.5;

export class Sfx {
  constructor({ enabled = false } = {}) {
    this.enabled = !!enabled;
    this.ctx = null;
    this.master = null;
    this.noiseBuffer = null;
    this.unlocked = false;
    this._last = new Map();
  }

  get supported() {
    return typeof globalThis.AudioContext === 'function' || typeof globalThis.webkitAudioContext === 'function';
  }

  // Must be called from a user gesture (click / keydown) before any sound can play.
  unlock() {
    if (this.unlocked) {
      try { this.ctx?.resume?.(); } catch { /* context already closed */ }
      return true;
    }
    if (!this.supported) return false;
    const Ctor = globalThis.AudioContext ?? globalThis.webkitAudioContext;
    try { this.ctx = new Ctor(); } catch { return false; }
    try {
      this.master = this.ctx.createGain();
      this.master.gain.value = this.enabled ? MASTER_GAIN : 0;
      this.master.connect(this.ctx.destination);
      const len = Math.floor(this.ctx.sampleRate * 1.0);
      const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
      this.noiseBuffer = buf;
      this.unlocked = true;
      this.ctx.resume?.();
      return true;
    } catch {
      this.ctx = null;
      this.master = null;
      return false;
    }
  }

  setEnabled(on) {
    this.enabled = !!on;
    if (this.master && this.ctx) {
      const t = this.ctx.currentTime;
      try {
        this.master.gain.cancelScheduledValues(t);
        this.master.gain.setTargetAtTime(this.enabled ? MASTER_GAIN : 0, t, 0.02);
      } catch {
        this.master.gain.value = this.enabled ? MASTER_GAIN : 0;
      }
    }
    return this.enabled;
  }

  toggle() { return this.setEnabled(!this.enabled); }

  _ready(name, minGap) {
    if (!this.enabled || !this.ctx || !this.master || this.ctx.state === 'closed') return false;
    const now = this.ctx.currentTime;
    if (now - (this._last.get(name) ?? -10) < minGap) return false;
    this._last.set(name, now);
    return true;
  }

  _noise({ dur, type = 'bandpass', freq = 1200, freqEnd = null, q = 0.8, gain = 0.15, attack = 0.005 }) {
    const ctx = this.ctx, t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.setValueAtTime(freq, t);
    filter.Q.value = q;
    if (freqEnd != null) filter.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(filter);
    filter.connect(g);
    g.connect(this.master);
    src.start(t);
    src.stop(t + dur + 0.02);
  }

  _tone({ type = 'sine', f0 = 440, f1 = null, dur = 0.12, gain = 0.12, attack = 0.005 }) {
    const ctx = this.ctx, t = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(f0, t);
    if (f1 != null) osc.frequency.exponentialRampToValueAtTime(Math.max(10, f1), t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g);
    g.connect(this.master);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }

  click() {
    if (!this._ready('click', 0.03)) return;
    this._tone({ type: 'triangle', f0: 720, f1: 480, dur: 0.05, gain: 0.07 });
  }

  pour(matId = 3) {
    if (!this._ready('pour', 0.06)) return;
    if (matId === 0) { this._noise({ dur: 0.12, type: 'highpass', freq: 1800, gain: 0.05 }); return; }
    if (matId === 4) {
      this._noise({ dur: 0.22, type: 'lowpass', freq: 420, freqEnd: 160, gain: 0.14 });
      this._tone({ type: 'sawtooth', f0: 70, f1: 48, dur: 0.2, gain: 0.03 });
      return;
    }
    if (matId === 10) { this._noise({ dur: 0.16, type: 'bandpass', freq: 2600, q: 2.5, gain: 0.08 }); return; }
    if (matId === 8) { this.fire(); return; }
    if (matId === 16) { this._noise({ dur: 0.1, type: 'bandpass', freq: 900, q: 1.2, gain: 0.07 }); return; }
    this._noise({ dur: 0.16, type: 'bandpass', freq: 1500, freqEnd: 900, q: 0.9, gain: 0.09 });
  }

  fire() {
    if (!this._ready('fire', 0.045)) return;
    this._noise({ dur: 0.05 + Math.random() * 0.05, type: 'bandpass', freq: 700 + Math.random() * 900, q: 1.4, gain: 0.09 });
  }

  bubble() {
    if (!this._ready('bubble', 0.07)) return;
    const f = 260 + Math.random() * 240;
    this._tone({ type: 'sine', f0: f, f1: f * 1.9, dur: 0.09, gain: 0.06 });
  }

  explosion() {
    if (!this._ready('explosion', 0.2)) return;
    this._noise({ dur: 0.7, type: 'lowpass', freq: 1100, freqEnd: 90, gain: 0.5, attack: 0.004 });
    this._tone({ type: 'sine', f0: 120, f1: 30, dur: 0.55, gain: 0.42, attack: 0.004 });
    this._tone({ type: 'triangle', f0: 62, f1: 24, dur: 0.4, gain: 0.25, attack: 0.004 });
  }

  thump() {
    if (!this._ready('thump', 0.1)) return;
    this._tone({ type: 'sine', f0: 110, f1: 45, dur: 0.18, gain: 0.22 });
  }
}
