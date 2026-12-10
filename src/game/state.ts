import type { Side } from './rng';

export type NftId = 'drifter' | 'sheriff' | 'legend';

export interface Nft {
  id: NftId;
  name: string;
  rarity: 'Common' | 'Rare' | 'Legendary';
  bonus: number;        // multiplier bonus on claimed payouts
  shield: boolean;      // 1x Streak Shield (per cooldown)
  headStart: boolean;   // streak 1 pays 1.3x instead of 1.2x
  skin: string;
  perk: string;
  color: string;
}

export const NFTS: Record<NftId, Nft> = {
  drifter: {
    id: 'drifter', name: 'Drifter Pass', rarity: 'Common', bonus: 0, shield: false, headStart: false,
    skin: 'Silver Dollar — matte silver & gold', perk: 'Standard 50/50 gameplay', color: '#cfd3da',
  },
  sheriff: {
    id: 'sheriff', name: 'Golden Sheriff Pass', rarity: 'Rare', bonus: 0.10, shield: true, headStart: false,
    skin: 'Brushed 24K Gold', perk: "Sheriff's Badge shield: survives one loss on streak 2+", color: '#f2c14e',
  },
  legend: {
    id: 'legend', name: 'Genesis Outlaw Crown', rarity: 'Legendary', bonus: 0.25, shield: true, headStart: true,
    skin: 'Obsidian & holographic neon gold', perk: 'Badge shield + Head Start (streak 1 pays 1.3x)', color: '#ff7a3d',
  },
};
export const NFT_ORDER: NftId[] = ['drifter', 'sheriff', 'legend'];

export const BASE_LADDER = [1.2, 1.5, 2.0, 2.8, 4.0];
export const RANKS = ['Greenhorn', 'Gunslinger', 'Desperado', 'Outlaw', 'Legend'];
export const MAX_STREAK = 5;
export const PULL_COST = 500;
export const SHIELD_COOLDOWN = 3; // rounds until the badge is re-forged
export const START_BALANCE = 1000;
/** Demo top-up limits: play money only, these just keep the numbers readable. */
export const TOPUP_MAX = 1_000_000;
export const BALANCE_MAX = 999_999_999;
export const TOPUP_PACKS = [100, 500, 1_000, 5_000, 10_000, 50_000];
export const CASHBACK: Record<NftId, number> = { drifter: 150, sheriff: 300, legend: 600 };
export const ODDS: [NftId, number][] = [['legend', 0.15], ['sheriff', 0.40], ['drifter', 0.45]];
export const BET_OPTIONS: (number | 'max')[] = [10, 50, 100, 250, 'max'];

export type Outcome = 'win' | 'max' | 'shield' | 'loss';

export interface HistoryEntry {
  id: number; t: number; pick: Side; side: Side; raw: number; bit: 0 | 1;
  seed: string; input: string; hash: string; outcome: Outcome; streak: number; bet: number; claimed?: number;
}

export interface Round { bet: number; streak: number }

export interface Stats {
  flips: number; heads: number; tails: number; wins: number; losses: number; rounds: number;
  claims: number; claimed: number; wagered: number; bestStreak: number; biggest: number; shields: number; pulls: number;
  toppedUp: number;
}

export interface GameState {
  v: 1;
  balance: number;
  unlocked: Partial<Record<NftId, true>>;
  equipped: NftId;
  bet: number | 'max';
  muted: boolean;
  shield: { ready: boolean; cd: number };
  stats: Stats;
  history: HistoryEntry[];
  round: Round | null;
  nonce: number;
  topups: TopUp[];
}

export interface TopUp { t: number; amount: number }

const KEY = 'fiftyfifty-club:wildwest:v1';

export function defaults(): GameState {
  return {
    v: 1, balance: START_BALANCE, unlocked: { drifter: true }, equipped: 'drifter', bet: 50, muted: false,
    shield: { ready: true, cd: 0 },
    stats: { flips: 0, heads: 0, tails: 0, wins: 0, losses: 0, rounds: 0, claims: 0, claimed: 0, wagered: 0, bestStreak: 0, biggest: 0, shields: 0, pulls: 0, toppedUp: 0 },
    history: [], round: null, nonce: 0, topups: [],
  };
}

export function load(): GameState {
  const d = defaults();
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return d;
    const s = JSON.parse(raw) as Partial<GameState>;
    const st: GameState = {
      ...d, ...s,
      unlocked: { ...d.unlocked, ...(s.unlocked || {}) },
      shield: { ...d.shield, ...(s.shield || {}) },
      stats: { ...d.stats, ...(s.stats || {}) },
      history: Array.isArray(s.history) ? s.history.slice(0, 50) : [],
      topups: Array.isArray(s.topups) ? s.topups.slice(0, 20) : [],
    };
    if (!NFTS[st.equipped] || !st.unlocked[st.equipped]) st.equipped = 'drifter';
    if (typeof st.balance !== 'number' || !isFinite(st.balance)) st.balance = START_BALANCE;
    if (st.round && (st.round.streak < 1 || st.round.streak >= MAX_STREAK)) st.round = null;
    return st;
  } catch {
    return d;
  }
}

export function save(s: GameState) {
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* storage unavailable: play on */ }
}

export function clearSave() {
  try { localStorage.removeItem(KEY); } catch { /* ignore */ }
}

export function ladderFor(nft: Nft): number[] {
  const l = BASE_LADDER.slice();
  if (nft.headStart) l[0] = 1.3;
  return l;
}

/** Bet × Current Multiplier × NFT Bonus */
export function payoutFor(nft: Nft, streak: number, bet: number): number {
  if (streak < 1) return 0;
  return Math.round(bet * ladderFor(nft)[Math.min(streak, MAX_STREAK) - 1] * (1 + nft.bonus));
}
