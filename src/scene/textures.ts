import * as THREE from 'three';
import type { NftId } from '../game/state';

// Deterministic PRNG for texture grain only (cosmetic, never gameplay).
function mulberry(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const S = 1024, C = S / 2;
const DISPLAY = '"Rye", "Rockwell", Georgia, serif';
const SANS = '"Oswald", "Arial Narrow", sans-serif';

function canvas(w = S, h = S) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return [c, c.getContext('2d')!] as const;
}

function tex(c: HTMLCanvasElement, srgb = true) {
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

function star(g: CanvasRenderingContext2D, x: number, y: number, r: number, points = 5, inner = 0.45) {
  g.beginPath();
  for (let i = 0; i < points * 2; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / points;
    const rr = i % 2 ? r * inner : r;
    g.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
  }
  g.closePath(); g.fill();
}

function arcText(g: CanvasRenderingContext2D, text: string, r: number, top: boolean, size: number, font: string, spacing: number) {
  g.font = `${size}px ${font}`;
  g.textAlign = 'center'; g.textBaseline = 'middle';
  const widths = [...text].map(ch => g.measureText(ch).width + spacing);
  const total = widths.reduce((a, b) => a + b, 0) / r;
  let a = top ? -Math.PI / 2 - total / 2 : Math.PI / 2 + total / 2;
  [...text].forEach((ch, i) => {
    const step = widths[i] / r;
    a += top ? step / 2 : -step / 2;
    g.save();
    g.translate(C + Math.cos(a) * r, C + Math.sin(a) * r);
    g.rotate(top ? a + Math.PI / 2 : a - Math.PI / 2);
    g.fillText(ch, 0, 0);
    g.restore();
    a += top ? step / 2 : -step / 2;
  });
}

/** The engraving itself, drawn in one colour so it can be reused for colour, relief and glow maps. */
function emblem(g: CanvasRenderingContext2D, side: 'H' | 'T', color: string) {
  g.save();
  g.fillStyle = color; g.strokeStyle = color;
  // bead ring + rings
  for (let i = 0; i < 96; i++) {
    const a = (i / 96) * Math.PI * 2;
    g.beginPath(); g.arc(C + Math.cos(a) * 452, C + Math.sin(a) * 452, 5.5, 0, Math.PI * 2); g.fill();
  }
  g.lineWidth = 7; g.beginPath(); g.arc(C, C, 430, 0, Math.PI * 2); g.stroke();
  g.lineWidth = 4; g.beginPath(); g.arc(C, C, 330, 0, Math.PI * 2); g.stroke();
  star(g, C - 382, C, 20); star(g, C + 382, C, 20);

  if (side === 'H') {
    arcText(g, 'HEADS', 382, true, 70, DISPLAY, 18);
    arcText(g, 'IN LUCK WE TRUST', 380, false, 44, SANS, 10);
    star(g, C, C - 212, 46);
    g.font = `330px ${DISPLAY}`; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('50', C, C + 28);
    g.lineWidth = 5;
    g.beginPath(); g.moveTo(C - 170, C + 196); g.lineTo(C + 170, C + 196); g.stroke();
    g.font = `500 40px ${SANS}`;
    g.fillText('FIFTY  ·  FIFTY', C, C + 240);
  } else {
    arcText(g, 'TAILS', 382, true, 70, DISPLAY, 18);
    arcText(g, 'EST. MDCCCL  ·  50/50', 380, false, 44, SANS, 8);
    // horseshoe, open side up for luck
    g.lineWidth = 58; g.lineCap = 'butt';
    g.beginPath(); g.arc(C, C + 18, 205, -Math.PI / 3.1, -Math.PI + Math.PI / 3.1, false); g.stroke();
    g.fillRect(C + 205 * Math.cos(-Math.PI / 3.1) - 34, C + 18 + 205 * Math.sin(-Math.PI / 3.1) - 30, 68, 34);
    g.fillRect(C - 205 * Math.cos(-Math.PI / 3.1) - 34, C + 18 + 205 * Math.sin(-Math.PI / 3.1) - 30, 68, 34);
    star(g, C, C - 120, 50);
    // ribbon banner
    const bw = 520, bh = 132, by = C + 40;
    g.beginPath();
    g.moveTo(C - bw / 2 - 40, by - bh / 2); g.lineTo(C + bw / 2 + 40, by - bh / 2);
    g.lineTo(C + bw / 2 + 4, by); g.lineTo(C + bw / 2 + 40, by + bh / 2);
    g.lineTo(C - bw / 2 - 40, by + bh / 2); g.lineTo(C - bw / 2 - 4, by); g.closePath(); g.fill();
    g.globalCompositeOperation = 'destination-out';
    g.font = `128px ${DISPLAY}`; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('CLUB', C, by + 8);
    g.globalCompositeOperation = 'source-over';
  }
  g.restore();
}

interface SkinDef {
  base: (g: CanvasRenderingContext2D, rnd: () => number) => void;
  rim: (g: CanvasRenderingContext2D) => CanvasGradient | string;
  ink: string; hi: string; lo: string;
  edgeA: string; edgeB: string;
  metalness: number; roughness: number; clearcoat?: number; glow?: string;
}

const SKINS: Record<NftId, SkinDef> = {
  drifter: {
    base(g, rnd) {
      const gr = g.createRadialGradient(C * 0.7, C * 0.6, 40, C, C, C);
      gr.addColorStop(0, '#fbfcfd'); gr.addColorStop(0.5, '#d2d6dc'); gr.addColorStop(1, '#8c939f');
      g.fillStyle = gr; g.fillRect(0, 0, S, S);
      for (let i = 0; i < 9000; i++) { // matte speckle
        g.fillStyle = rnd() > 0.5 ? 'rgba(255,255,255,.18)' : 'rgba(0,0,0,.08)';
        g.fillRect(rnd() * S, rnd() * S, 1.5, 1.5);
      }
    },
    rim(g) { const l = g.createLinearGradient(0, 0, S, S); l.addColorStop(0, '#f7e3a4'); l.addColorStop(0.3, '#b8892f'); l.addColorStop(0.55, '#f2d58a'); l.addColorStop(0.8, '#8d6721'); l.addColorStop(1, '#e8c879'); return l; },
    ink: '#b0832a', hi: 'rgba(255,255,255,.75)', lo: 'rgba(40,30,10,.45)', edgeA: '#c9cdd4', edgeB: '#80868f',
    metalness: 0.85, roughness: 0.42,
  },
  sheriff: {
    base(g, rnd) {
      const gr = g.createRadialGradient(C * 0.7, C * 0.6, 40, C, C, C);
      gr.addColorStop(0, '#fff3c4'); gr.addColorStop(0.45, '#f1c447'); gr.addColorStop(1, '#a36d0c');
      g.fillStyle = gr; g.fillRect(0, 0, S, S);
      g.lineWidth = 1;
      for (let i = 0; i < 1400; i++) { // circular brushing
        const r = rnd() * C, a = rnd() * Math.PI * 2, len = 0.2 + rnd() * 0.6;
        g.strokeStyle = rnd() > 0.5 ? 'rgba(255,250,220,.16)' : 'rgba(90,55,0,.12)';
        g.beginPath(); g.arc(C, C, r, a, a + len); g.stroke();
      }
    },
    rim(g) { const l = g.createLinearGradient(0, 0, S, S); l.addColorStop(0, '#fff1b5'); l.addColorStop(0.3, '#a8740f'); l.addColorStop(0.55, '#ffd96b'); l.addColorStop(0.8, '#7a5208'); l.addColorStop(1, '#f5cd5c'); return l; },
    ink: '#6f470a', hi: 'rgba(255,245,200,.8)', lo: 'rgba(60,35,0,.5)', edgeA: '#e9b93c', edgeB: '#8a5c0c',
    metalness: 1, roughness: 0.26,
  },
  legend: {
    base(g, rnd) {
      const gr = g.createRadialGradient(C * 0.7, C * 0.6, 30, C, C, C);
      gr.addColorStop(0, '#34323f'); gr.addColorStop(0.5, '#121119'); gr.addColorStop(1, '#040407');
      g.fillStyle = gr; g.fillRect(0, 0, S, S);
      if ('createConicGradient' in g) { // holographic sheen
        const cg = g.createConicGradient(0, C, C);
        ['#ff4fd8', '#ffd84d', '#4dffb5', '#4dc3ff', '#b26bff', '#ff4fd8'].forEach((c, i, a) => cg.addColorStop(i / (a.length - 1), c));
        g.globalAlpha = 0.13; g.fillStyle = cg; g.fillRect(0, 0, S, S); g.globalAlpha = 1;
      }
      for (let i = 0; i < 400; i++) { g.fillStyle = `rgba(255,220,120,${rnd() * 0.25})`; g.fillRect(rnd() * S, rnd() * S, 2, 2); }
    },
    rim(g) {
      if ('createConicGradient' in g) {
        const cg = g.createConicGradient(0.6, C, C);
        ['#ff4fd8', '#ffd84d', '#4dffb5', '#4dc3ff', '#b26bff', '#ff4fd8'].forEach((c, i, a) => cg.addColorStop(i / (a.length - 1), c));
        return cg;
      }
      return '#ffd84d';
    },
    ink: '#ffd84d', hi: 'rgba(255,240,180,.0)', lo: 'rgba(0,0,0,.6)', edgeA: '#2a2633', edgeB: '#0a090e',
    metalness: 0.55, roughness: 0.22, clearcoat: 1, glow: '#ffcf4d',
  },
};

export interface CoinMaps {
  front: THREE.MeshPhysicalMaterial;
  back: THREE.MeshPhysicalMaterial;
  edge: THREE.MeshPhysicalMaterial;
}

function faceMaps(skinId: NftId, side: 'H' | 'T') {
  const sk = SKINS[skinId];
  const rnd = mulberry(side === 'H' ? 11 : 23);
  // colour map
  const [c, g] = canvas();
  sk.base(g, rnd);
  g.lineWidth = 46; g.strokeStyle = sk.rim(g); g.beginPath(); g.arc(C, C, C - 23, 0, Math.PI * 2); g.stroke();
  g.lineWidth = 3; g.strokeStyle = 'rgba(0,0,0,.35)'; g.beginPath(); g.arc(C, C, C - 47, 0, Math.PI * 2); g.stroke();
  // emboss: shadow, highlight, then ink
  g.save(); g.translate(4, 5); emblem(g, side, sk.lo); g.restore();
  g.save(); g.translate(-3, -3); emblem(g, side, sk.hi); g.restore();
  emblem(g, side, sk.ink);
  // relief map
  const [bc, bg] = canvas(512, 512);
  bg.fillStyle = '#6a6a6a'; bg.fillRect(0, 0, 512, 512);
  bg.scale(0.5, 0.5);
  bg.lineWidth = 46; bg.strokeStyle = '#d8d8d8'; bg.beginPath(); bg.arc(C, C, C - 23, 0, Math.PI * 2); bg.stroke();
  bg.filter = 'blur(2px)';
  emblem(bg, side, '#ffffff');
  const mat = new THREE.MeshPhysicalMaterial({
    map: tex(c), bumpMap: tex(bc, false), bumpScale: 2.2,
    metalness: sk.metalness, roughness: sk.roughness, clearcoat: sk.clearcoat ?? 0, clearcoatRoughness: 0.15,
    envMapIntensity: 0.9,
  });
  if (sk.glow) {
    const [ec, eg] = canvas(512, 512);
    eg.fillStyle = '#000'; eg.fillRect(0, 0, 512, 512); eg.scale(0.5, 0.5);
    emblem(eg, side, '#ffffff');
    mat.emissiveMap = tex(ec); mat.emissive = new THREE.Color(sk.glow); mat.emissiveIntensity = 1.6;
  }
  if (side === 'T') { // back face is seen upside-down after a half flip
    for (const t of [mat.map, mat.bumpMap, mat.emissiveMap]) if (t) { t.center.set(0.5, 0.5); t.rotation = Math.PI; }
  }
  return mat;
}

export function coinMaterials(skinId: NftId): CoinMaps {
  const sk = SKINS[skinId];
  const [c, g] = canvas(1024, 32);
  g.fillStyle = sk.edgeB; g.fillRect(0, 0, 1024, 32);
  for (let x = 0; x < 1024; x += 8) { // reeded edge
    const l = g.createLinearGradient(x, 0, x + 8, 0);
    l.addColorStop(0, sk.edgeB); l.addColorStop(0.5, sk.edgeA); l.addColorStop(1, sk.edgeB);
    g.fillStyle = l; g.fillRect(x, 0, 8, 32);
  }
  const edge = new THREE.MeshPhysicalMaterial({ map: tex(c), metalness: sk.metalness, roughness: sk.roughness + 0.1, envMapIntensity: 1.2 });
  return { front: faceMaps(skinId, 'H'), back: faceMaps(skinId, 'T'), edge };
}

export function woodTexture() {
  const [c, g] = canvas(1024, 1024);
  const rnd = mulberry(7);
  const planks = 7, ph = 1024 / planks;
  for (let p = 0; p < planks; p++) {
    const hue = 22 + rnd() * 6, light = 22 + rnd() * 9;
    g.fillStyle = `hsl(${hue} 45% ${light}%)`; g.fillRect(0, p * ph, 1024, ph);
    for (let i = 0; i < 70; i++) { // grain
      const y0 = p * ph + rnd() * ph, amp = 2 + rnd() * 6, freq = 0.004 + rnd() * 0.01, ph0 = rnd() * 6;
      g.strokeStyle = `hsla(${hue} 50% ${light - 8 + rnd() * 16}% / ${0.25 + rnd() * 0.35})`;
      g.lineWidth = 0.6 + rnd() * 1.8;
      g.beginPath();
      for (let x = 0; x <= 1024; x += 16) g.lineTo(x, y0 + Math.sin(x * freq + ph0) * amp);
      g.stroke();
    }
    if (rnd() > 0.45) { // knot
      const kx = rnd() * 1024, ky = p * ph + ph * (0.3 + rnd() * 0.4);
      for (let r = 18; r > 2; r -= 3) { g.strokeStyle = `rgba(30,14,6,${0.2 + (18 - r) / 40})`; g.lineWidth = 2; g.beginPath(); g.ellipse(kx, ky, r * 2.2, r * 0.8, 0, 0, Math.PI * 2); g.stroke(); }
    }
    g.fillStyle = 'rgba(10,4,2,.85)'; g.fillRect(0, p * ph, 1024, 3); // seam
    g.fillStyle = 'rgba(15,8,4,.9)'; // nails
    [60, 964].forEach(x => { g.beginPath(); g.arc(x, p * ph + ph / 2, 5, 0, Math.PI * 2); g.fill(); });
  }
  const t = tex(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

export function feltTexture() {
  const [c, g] = canvas(1024, 1024);
  const rnd = mulberry(3);
  const gr = g.createRadialGradient(C, C, 50, C, C, C);
  gr.addColorStop(0, '#1f5a45'); gr.addColorStop(0.75, '#123c2e'); gr.addColorStop(1, '#0a241b');
  g.fillStyle = gr; g.fillRect(0, 0, S, S);
  for (let i = 0; i < 26000; i++) { g.fillStyle = rnd() > 0.5 ? 'rgba(255,255,255,.035)' : 'rgba(0,0,0,.07)'; g.fillRect(rnd() * S, rnd() * S, 1.6, 1.6); }
  g.strokeStyle = '#d9a845'; g.fillStyle = '#d9a845';
  g.lineWidth = 6; g.beginPath(); g.arc(C, C, 470, 0, Math.PI * 2); g.stroke();
  g.lineWidth = 2; g.beginPath(); g.arc(C, C, 455, 0, Math.PI * 2); g.stroke();
  g.lineWidth = 2; g.beginPath(); g.arc(C, C, 340, 0, Math.PI * 2); g.stroke();
  g.globalAlpha = 0.9;
  arcText(g, '50/50 CLUB  ★  SALOON & GAMING HALL  ★', 405, true, 46, DISPLAY, 6);
  arcText(g, '★  CALL IT, PARTNER  ★  FAIR ODDS SINCE 1850  ★', 400, false, 40, SANS, 8);
  g.globalAlpha = 0.18;
  g.font = `260px ${DISPLAY}`; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText('50/50', C, C);
  return tex(c);
}

export function stripeTexture(a: string, b: string, n = 8) {
  const [c, g] = canvas(256, 32);
  g.fillStyle = a; g.fillRect(0, 0, 256, 32);
  g.fillStyle = b;
  for (let i = 0; i < n; i++) g.fillRect((i * 256) / n, 0, 256 / n / 2.5, 32);
  return tex(c);
}

export function labelTexture() {
  const [c, g] = canvas(512, 256);
  g.fillStyle = '#e8d6a8'; g.fillRect(0, 0, 512, 256);
  g.strokeStyle = '#5a2c14'; g.lineWidth = 8; g.strokeRect(14, 14, 484, 228);
  g.fillStyle = '#5a2c14'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.font = `110px ${DISPLAY}`; g.fillText('XXX', 256, 110);
  g.font = `500 34px ${SANS}`; g.fillText('RATTLESNAKE RYE', 256, 196);
  return tex(c);
}

export function softDot() {
  const [c, g] = canvas(64, 64);
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.4, 'rgba(255,255,255,.35)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  return tex(c);
}
