// Web Audio synthesizer — every sound is generated in code, no audio files.
// Western palette: Karplus-Strong guitar plucks, metallic coin pings, ricochets,
// a heartbeat for tension and a soft desert wind bed.

let ctx: AudioContext | null = null;
let master: GainNode;
let sfxBus: GainNode;
let windGain: GainNode | null = null;
let muted = false;
let heartTimer = 0;
const pluckCache = new Map<string, AudioBuffer>();

function noise(n: number): Float32Array {
  const out = new Float32Array(n);
  const chunk = new Uint16Array(16384);
  for (let i = 0; i < n; i += chunk.length) {
    crypto.getRandomValues(chunk);
    for (let j = 0; j < chunk.length && i + j < n; j++) out[i + j] = chunk[j] / 32768 - 1;
  }
  return out;
}

export function unlockAudio() {
  if (!ctx) {
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14; comp.ratio.value = 4;
    master = ctx.createGain();
    master.gain.value = muted ? 0 : 0.8;
    sfxBus = ctx.createGain();
    sfxBus.connect(master);
    master.connect(comp).connect(ctx.destination);
    startWind();
  }
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
}

export function setMuted(m: boolean) {
  muted = m;
  if (ctx) master.gain.setTargetAtTime(m ? 0 : 0.8, ctx.currentTime, 0.05);
}

const now = () => (ctx ? ctx.currentTime : 0);

function tone(f: number, o: { t?: number; d?: number; v?: number; type?: OscillatorType; f2?: number; a?: number; dest?: AudioNode } = {}) {
  if (!ctx) return;
  const t0 = now() + (o.t ?? 0), d = o.d ?? 0.3, a = o.a ?? 0.004;
  const osc = ctx.createOscillator(), g = ctx.createGain();
  osc.type = o.type ?? 'sine';
  osc.frequency.setValueAtTime(f, t0);
  if (o.f2) osc.frequency.exponentialRampToValueAtTime(o.f2, t0 + d);
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(o.v ?? 0.2, t0 + a);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + d);
  osc.connect(g).connect(o.dest ?? sfxBus);
  osc.start(t0); osc.stop(t0 + d + 0.05);
}

function burst(o: { t?: number; d?: number; v?: number; hp?: number; lp?: number; bp?: number; q?: number } = {}) {
  if (!ctx) return;
  const t0 = now() + (o.t ?? 0), d = o.d ?? 0.2;
  const len = Math.max(1, Math.floor(ctx.sampleRate * d));
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  buf.getChannelData(0).set(noise(len));
  const src = ctx.createBufferSource(); src.buffer = buf;
  let node: AudioNode = src;
  const filt = (type: BiquadFilterType, f: number) => {
    const b = ctx!.createBiquadFilter(); b.type = type; b.frequency.value = f; if (o.q) b.Q.value = o.q;
    node.connect(b); node = b;
  };
  if (o.hp) filt('highpass', o.hp);
  if (o.lp) filt('lowpass', o.lp);
  if (o.bp) filt('bandpass', o.bp);
  const g = ctx.createGain();
  g.gain.setValueAtTime(o.v ?? 0.2, t0);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + d);
  node.connect(g).connect(sfxBus);
  src.start(t0);
}

/** Karplus-Strong plucked string — a dusty acoustic guitar. */
function pluck(freq: number, o: { t?: number; v?: number; d?: number; bright?: number } = {}) {
  if (!ctx) return;
  const d = o.d ?? 1.6, bright = o.bright ?? 0.5;
  const key = `${freq.toFixed(1)}|${d}|${bright}`;
  let buf = pluckCache.get(key);
  if (!buf) {
    const sr = ctx.sampleRate, len = Math.floor(sr * d), N = Math.max(2, Math.round(sr / freq));
    buf = ctx.createBuffer(1, len, sr);
    const y = buf.getChannelData(0), seed = noise(N);
    for (let i = 0; i < N; i++) y[i] = seed[i] * 0.6;
    const damp = 0.4985 + bright * 0.0013;
    for (let i = N; i < len; i++) y[i] = damp * (y[i - N] + y[i - N + 1 < i ? i - N + 1 : i - N]);
    pluckCache.set(key, buf);
  }
  const src = ctx.createBufferSource(); src.buffer = buf;
  const g = ctx.createGain(); g.gain.value = o.v ?? 0.5;
  const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 2400 + bright * 3000;
  src.connect(lp).connect(g).connect(sfxBus);
  src.start(now() + (o.t ?? 0));
}

const hz = (semi: number) => 220 * Math.pow(2, semi / 12); // relative to A3

function startWind() {
  if (!ctx) return;
  const len = ctx.sampleRate * 4;
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  buf.getChannelData(0).set(noise(len));
  const src = ctx.createBufferSource(); src.buffer = buf; src.loop = true;
  const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 420; bp.Q.value = 0.8;
  const lfo = ctx.createOscillator(), lfoG = ctx.createGain();
  lfo.frequency.value = 0.07; lfoG.gain.value = 260;
  lfo.connect(lfoG).connect(bp.frequency);
  windGain = ctx.createGain(); windGain.gain.value = 0.035;
  src.connect(bp).connect(windGain).connect(master);
  src.start(); lfo.start();
}

export const sfx = {
  click() { tone(2600, { d: 0.05, v: 0.05 }); tone(3900, { t: 0.02, d: 0.05, v: 0.03 }); },
  spur() { [0, 0.05, 0.1].forEach((t, i) => tone(4200 + i * 380, { t, d: 0.12, v: 0.04 })); },
  toss() {
    burst({ d: 0.04, v: 0.35, hp: 1800 });                       // thumb flick
    [2093, 3322, 4699, 6271].forEach((f, i) => tone(f * 1.003, { d: 0.9 - i * 0.15, v: 0.09 - i * 0.015 }));
  },
  land(intensity = 1) {
    burst({ d: 0.06, v: 0.25 * intensity, bp: 3000, q: 1.5 });
    tone(1760, { d: 0.25, v: 0.07 * intensity }); tone(2640, { d: 0.2, v: 0.05 * intensity }); tone(4100, { d: 0.12, v: 0.04 * intensity });
  },
  rattle(ms: number) {
    // Euler-disk wobble: clinks closer and quieter as the coin settles
    let t = 0, gap = 0.16, v = 0.07;
    while (t < ms / 1000 && gap > 0.012) {
      tone(2900 + gap * 3000, { t, d: 0.05, v }); burst({ t, d: 0.02, v: v * 1.2, hp: 4000 });
      t += gap; gap *= 0.8; v *= 0.9;
    }
  },
  whoosh() { burst({ d: 0.5, v: 0.08, bp: 900, q: 0.6 }); },
  streak(n: number) {
    // rising guitar arpeggio in E minor pentatonic, one step higher per streak
    const scale = [0, 3, 5, 7, 10, 12, 15, 17, 19, 22, 24];
    const root = 7 + (n - 1) * 2; // starts on E4-ish
    const count = 2 + n;
    for (let i = 0; i < count; i++) pluck(hz(root + scale[i] + 12), { t: i * 0.07, v: 0.45, bright: 0.6 + n * 0.08 });
    if (n >= 4) tone(hz(root + 36), { t: count * 0.07, d: 0.8, v: 0.04, type: 'triangle' });
  },
  shield() {
    burst({ d: 0.5, v: 0.4, hp: 2500 });                         // badge shatters
    for (let i = 0; i < 7; i++) tone(2600 + ((i * 937) % 2700), { t: 0.02 + i * 0.03, d: 0.25, v: 0.06 });
    tone(2400, { t: 0.08, d: 0.45, f2: 380, v: 0.12 });         // ricochet "pt-iiing"
    tone(90, { d: 0.35, f2: 45, v: 0.35 });                       // impact
  },
  claim(big = false) {
    // strummed E major chord + cash-register bell
    const chord = [-5, 2, 7, 11, 14, 19];
    chord.forEach((s, i) => pluck(hz(s + 12), { t: i * 0.025, v: 0.4, d: 2, bright: 0.7 }));
    tone(2637, { t: 0.18, d: 0.9, v: 0.12 }); tone(3951, { t: 0.18, d: 0.7, v: 0.07 });
    burst({ t: 0.16, d: 0.08, v: 0.15, hp: 5000 });
    if (big) [0, 0.12, 0.24, 0.36].forEach((t, i) => pluck(hz(19 + i * 5 + 12), { t: 0.5 + t, v: 0.35, bright: 0.9 }));
  },
  lose() {
    [7, 6, 5, 3].forEach((s, i) => pluck(hz(s), { t: i * 0.16, v: 0.5, d: 1.4, bright: 0.2 }));
    tone(110, { t: 0.55, d: 0.9, f2: 55, v: 0.25, type: 'triangle' });
  },
  heartbeatOnce(v = 0.45) {
    tone(62, { d: 0.16, f2: 40, v }); tone(56, { t: 0.2, d: 0.2, f2: 38, v: v * 0.75 });
  },
  gachaShake() { for (let i = 0; i < 9; i++) { burst({ t: i * 0.11, d: 0.06, v: 0.12, lp: 900 }); tone(140 + i * 18, { t: i * 0.11, d: 0.08, v: 0.08, type: 'square' }); } },
  gachaReveal(rarity: 'Common' | 'Rare' | 'Legendary') {
    tone(160, { d: 0.6, f2: 90, v: 0.2, type: 'sawtooth' });        // lid creak
    const lift = rarity === 'Legendary' ? 24 : rarity === 'Rare' ? 12 : 0;
    [0, 4, 7, 12, 16].forEach((s, i) => pluck(hz(s + lift + 7), { t: 0.25 + i * 0.06, v: 0.4, bright: 0.8 }));
    if (rarity !== 'Common') { tone(hz(lift + 31), { t: 0.6, d: 1.2, v: 0.06 }); tone(hz(lift + 38), { t: 0.7, d: 1.2, v: 0.05 }); }
  },
  /** Heartbeat loop for tension; bpm 0 stops it. */
  heartbeat(bpm: number) {
    window.clearInterval(heartTimer);
    heartTimer = 0;
    if (bpm > 0) {
      const v = Math.min(0.55, 0.25 + bpm / 400);
      heartTimer = window.setInterval(() => sfx.heartbeatOnce(v), 60000 / bpm);
    }
  },
};
