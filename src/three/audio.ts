// ============================================================================
// AEROBOARD-3D — WebAudio synthesizer.
// Rotor hum + turbine whine tied to live thrust, afterburner roar tied to
// boost, wind tied to airspeed, harmonic checkpoint chimes, lap fanfare,
// collision thuds, and crisp UI ticks. Single top-bar mute control.
// ============================================================================

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private humGain: GainNode | null = null;
  private humOsc: OscillatorNode | null = null;
  private humOsc2: OscillatorNode | null = null;
  private whine: OscillatorNode | null = null;
  private whineGain: GainNode | null = null;
  private windGain: GainNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  private muted = false;

  get started(): boolean {
    return this.ctx !== null;
  }

  ensure(): void {
    if (this.ctx) {
      if (this.ctx.state === "suspended") void this.ctx.resume();
      return;
    }
    const Ctor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    const ctx = new Ctor();
    this.ctx = ctx;

    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.45;
    this.master.connect(ctx.destination);

    // Twin detuned sawtooth rotor hum through lowpass filter
    const humFilter = ctx.createBiquadFilter();
    humFilter.type = "lowpass";
    humFilter.frequency.value = 260;
    this.humGain = ctx.createGain();
    this.humGain.gain.value = 0;
    this.humOsc = ctx.createOscillator();
    this.humOsc.type = "sawtooth";
    this.humOsc.frequency.value = 44;
    this.humOsc2 = ctx.createOscillator();
    this.humOsc2.type = "sawtooth";
    this.humOsc2.frequency.value = 44.5;
    this.humOsc.connect(humFilter);
    this.humOsc2.connect(humFilter);
    humFilter.connect(this.humGain);
    this.humGain.connect(this.master);
    this.humOsc.start();
    this.humOsc2.start();

    // High-tech ion turbine whine
    this.whine = ctx.createOscillator();
    this.whine.type = "triangle";
    this.whine.frequency.value = 280;
    this.whineGain = ctx.createGain();
    this.whineGain.gain.value = 0;
    this.whine.connect(this.whineGain);
    this.whineGain.connect(this.master);
    this.whine.start();

    // Filtered pink-ish wind & afterburner roar
    const len = ctx.sampleRate * 2;
    this.noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = this.noiseBuf.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      b0 = 0.997 * b0 + w * 0.029;
      b1 = 0.985 * b1 + w * 0.032;
      b2 = 0.95 * b2 + w * 0.048;
      data[i] = Math.max(-1, Math.min(1, (b0 + b1 + b2 + w * 0.18) * 1.4));
    }
    const wind = ctx.createBufferSource();
    wind.buffer = this.noiseBuf;
    wind.loop = true;
    this.windFilter = ctx.createBiquadFilter();
    this.windFilter.type = "bandpass";
    this.windFilter.frequency.value = 380;
    this.windFilter.Q.value = 0.65;
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0;
    wind.connect(this.windFilter);
    this.windFilter.connect(this.windGain);
    this.windGain.connect(this.master);
    wind.start();
  }

  setMuted(m: boolean): void {
    this.muted = m;
    if (this.ctx && this.master) {
      this.master.gain.setTargetAtTime(m ? 0 : 0.45, this.ctx.currentTime, 0.06);
    }
  }

  update(thrust: number, speed: number, maxSpeed: number, boost = 0): void {
    if (
      !this.ctx || !this.humOsc || !this.humOsc2 || !this.humGain ||
      !this.whine || !this.whineGain || !this.windGain || !this.windFilter
    ) return;
    const t = this.ctx.currentTime;
    const b = Math.max(0, Math.min(1, boost));
    const baseFreq = 42 + thrust * 68 + b * 46;
    this.humOsc.frequency.setTargetAtTime(baseFreq, t, 0.08);
    this.humOsc2.frequency.setTargetAtTime(baseFreq * 1.012, t, 0.08);
    this.humGain.gain.setTargetAtTime(0.08 + thrust * 0.14 + b * 0.06, t, 0.09);
    this.whine.frequency.setTargetAtTime(260 + thrust * 860 + b * 520, t, 0.09);
    this.whineGain.gain.setTargetAtTime(0.006 + thrust * 0.018 + b * 0.016, t, 0.09);
    const air = Math.min(1.4, speed / Math.max(maxSpeed, 1) + b * 0.35);
    this.windGain.gain.setTargetAtTime(Math.min(0.24, air * 0.16), t, 0.14);
    this.windFilter.frequency.setTargetAtTime(320 + air * 820 + b * 450, t, 0.16);
  }

  private blipPair(f1: number, f2: number, dur: number, gain: number, type: OscillatorType = "sine"): void {
    if (!this.ctx || !this.master) return;
    const t = this.ctx.currentTime;
    for (const [f, delay] of [[f1, 0], [f2, dur * 0.45]] as const) {
      const o = this.ctx.createOscillator();
      o.type = type;
      o.frequency.value = f;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0, t + delay);
      g.gain.linearRampToValueAtTime(gain, t + delay + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t + delay + dur);
      o.connect(g);
      g.connect(this.master);
      o.start(t + delay);
      o.stop(t + delay + dur + 0.05);
    }
  }

  ring(): void {
    this.blipPair(880, 1318.5, 0.32, 0.22);
    this.blipPair(1760, 2093, 0.22, 0.08, "triangle");
  }

  lap(): void {
    if (!this.ctx || !this.master) return;
    const t = this.ctx.currentTime;
    const notes = [523.25, 659.25, 783.99, 1046.5, 1318.5];
    notes.forEach((f, idx) => {
      if (!this.ctx || !this.master) return;
      const d = idx * 0.065;
      const o = this.ctx.createOscillator();
      o.type = "triangle";
      o.frequency.value = f;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0, t + d);
      g.gain.linearRampToValueAtTime(0.18, t + d + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, t + d + 0.52);
      o.connect(g);
      g.connect(this.master);
      o.start(t + d);
      o.stop(t + d + 0.58);
    });
  }

  thud(): void {
    if (!this.ctx || !this.master || !this.noiseBuf) return;
    const t = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const f = this.ctx.createBiquadFilter();
    f.type = "lowpass";
    f.frequency.value = 180;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.32, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.26);
    src.connect(f);
    f.connect(g);
    g.connect(this.master);
    src.start(t);
    src.stop(t + 0.28);
  }

  click(): void {
    this.blipPair(1280, 1480, 0.055, 0.07, "triangle");
  }

  dispose(): void {
    if (this.ctx) void this.ctx.close();
    this.ctx = null;
    this.master = null;
  }
}
