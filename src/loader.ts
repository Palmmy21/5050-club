// Loading screen: the poster as a backdrop, and a spinning silver-dollar-sized
// gold coin that fills with gold as the game loads. When everything is ready the
// coin lands heads-up and the player taps to enter (which also unlocks audio).
import posterUrl from './assets/poster.webp';

const TIPS = [
  'Saddling up…',
  'Polishing the silver dollar…',
  'Lighting the lanterns…',
  'Shuffling the deck…',
  'Dusting off the poker table…',
  'Loading the six-shooter…',
];
const MIN_SHOW_MS = 1800;

const $ = (id: string) => document.getElementById(id)!;
const root = $('loading');
const t0 = performance.now();

root.style.setProperty('--poster', `url("${posterUrl}")`);
($('loadPoster') as HTMLImageElement).src = posterUrl;

// coin edge: thin stacked discs give the coin real thickness while it spins
const edge = $('coinEdge');
for (let i = 0; i < 12; i++) {
  const d = document.createElement('i');
  d.style.transform = `translateZ(${-5.5 + i}px)`;
  edge.appendChild(d);
}

// ---------- progress ----------
const tasks = new Map<string, { w: number; done: boolean }>();
let shown = 0;
let finished = false;
let onEnter: (() => void) | null = null;

function target() {
  let total = 0, got = 0;
  tasks.forEach(t => { total += t.w; if (t.done) got += t.w; });
  return total ? got / total : 0;
}

export function track<T>(name: string, weight: number, p: Promise<T>): Promise<T> {
  tasks.set(name, { w: weight, done: false });
  const mark = () => { tasks.get(name)!.done = true; };
  p.then(mark, mark);
  return p;
}

let tipIdx = 0;
const tipEl = $('loadTip');
const tipTimer = setInterval(() => {
  tipIdx = (tipIdx + 1) % TIPS.length;
  tipEl.classList.remove('in'); void tipEl.offsetWidth;
  tipEl.textContent = TIPS[tipIdx]; tipEl.classList.add('in');
}, 1400);

let last = t0;
function frame(now: number) {
  const dt = Math.min(250, now - last); last = now;
  // the bar never runs ahead of real work, and is paced so the coin is actually seen
  const cap = Math.min(target(), (now - t0) / MIN_SHOW_MS);
  // time-based easing plus a minimum speed, so a slow frame rate cannot stall it
  shown = Math.min(cap, shown + Math.max((cap - shown) * (1 - Math.exp(-dt / 140)), dt / 1500));
  root.style.setProperty('--p', shown.toFixed(4));
  $('loadPct').textContent = `${Math.floor(shown * 100)}%`;
  root.setAttribute('aria-valuenow', String(Math.floor(shown * 100)));
  if (shown >= 1 && tasks.size && !finished) { finish(); return; }
  if (!finished) requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

function finish() {
  finished = true;
  clearInterval(tipTimer);
  const coin = $('loadCoin');
  // wait for the spin to come round to the front so the landing does not jump
  const land = () => {
    coin.classList.add('landed');
    root.classList.add('ready');
    tipEl.textContent = 'The table is set, partner.';
    const btn = $('enterBtn') as HTMLButtonElement;
    btn.hidden = false;
    btn.focus({ preventScroll: true });
  };
  let landed = false;
  const once = () => { if (!landed) { landed = true; land(); } };
  coin.addEventListener('animationiteration', once, { once: true });
  setTimeout(once, 1500); // fallback if animations are disabled
}

function enter() {
  if (!root.classList.contains('ready') || root.classList.contains('done')) return;
  root.classList.add('done');
  setTimeout(() => root.remove(), 900);
  onEnter?.();
}
$('enterBtn').addEventListener('click', enter);
root.addEventListener('click', e => { if (e.target === root || (e.target as HTMLElement).closest('.load-coin-wrap')) enter(); });
addEventListener('keydown', e => {
  if ((e.key === 'Enter' || e.key === ' ') && root.classList.contains('ready') && !root.classList.contains('done')) {
    e.preventDefault(); enter();
  }
});

/** Resolves when the player has stepped into the saloon. */
export const entered = new Promise<void>(r => { onEnter = r; });

// the poster itself is one of the things we wait on
const posterImg = $('loadPoster') as HTMLImageElement;
track('poster', 1, posterImg.decode().catch(() => undefined));
track('script', 2, Promise.resolve());
