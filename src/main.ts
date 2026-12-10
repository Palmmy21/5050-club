import '@fontsource/rye/400.css';
import '@fontsource/oswald/400.css';
import '@fontsource/oswald/500.css';
import '@fontsource/oswald/600.css';
import '@fontsource/oswald/700.css';
import './style.css';
import { track, entered } from './loader';

import { World } from './scene/world';
import { makeProof, sha256, simulate, toBinary32, crand, SIDE_NAME, type Side } from './game/rng';
import { sfx, setMuted, unlockAudio } from './game/audio';
import {
  NFTS, NFT_ORDER, RANKS, MAX_STREAK, PULL_COST, SHIELD_COOLDOWN, CASHBACK, ODDS, BET_OPTIONS,
  TOPUP_MAX, BALANCE_MAX, TOPUP_PACKS,
  load, save, clearSave, defaults, ladderFor, payoutFor,
  type NftId, type HistoryEntry, type Outcome, type Round,
} from './game/state';

{
  const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
  const fmt = (n: number) => Math.round(n).toLocaleString('en-US');
  const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
  const wait = (ms: number) => new Promise<void>(r => setTimeout(r, ms));
  const HOLD_MS = 700;
  const RARITY_COLOR = { Common: '#8a8f98', Rare: '#c8902a', Legendary: '#d4501f' } as const;
  const GLOW = { Common: '#f0f0f0', Rare: '#ffd257', Legendary: '#ff7a3d' } as const;

  const S = load();
  let busy = false;
  let lostStep = -1;
  let shownBalance = S.balance;
  let shownPayout = 0;
  let inspect: HistoryEntry | null = null;
  const sim = { n: 0, heads: 0 };
  const previews = new Map<NftId, string>();

  const world = new World($<HTMLCanvasElement>('scene'));
  world.setSkin(S.equipped);
  setMuted(S.muted);

  const cur = () => NFTS[S.equipped];
  const betAmount = () => (S.bet === 'max' ? S.balance : S.bet);
  // While the coin is in the air the HUD shows the pre-toss state, so nothing spoils the result.
  let frozen: { round: Round | null; balance: number; shield: { ready: boolean; cd: number } } | null = null;
  const vRound = () => (frozen ? frozen.round : S.round);
  const vBal = () => (frozen ? frozen.balance : S.balance);
  const vShield = () => (frozen ? frozen.shield : S.shield);
  const deciding = () => { const r = vRound(); return !!r && r.streak >= 1; };

  // ---------- small UI helpers ----------
  function toast(text: string) {
    const t = document.createElement('div');
    t.className = 'toast'; t.textContent = text;
    $('toasts').appendChild(t);
    setTimeout(() => t.remove(), 2700);
  }
  function setStatus(text: string, tone = '') {
    const el = $('status');
    el.textContent = text; el.className = `status ${tone}`;
  }
  function stamp(text: string, cls: string, call = '') {
    const el = $('stamp'), c = $('callout');
    el.className = 'stamp'; c.className = 'callout';
    void el.offsetWidth;
    el.textContent = text; el.className = `stamp show ${cls}`;
    if (call) { c.textContent = call; c.className = 'callout show'; }
  }
  function tween(from: number, to: number, ms: number, step: (v: number) => void) {
    const t0 = performance.now();
    const f = (now: number) => {
      const k = Math.min(1, (now - t0) / ms), e = 1 - Math.pow(1 - k, 3);
      step(from + (to - from) * e);
      if (k < 1) requestAnimationFrame(f);
    };
    requestAnimationFrame(f);
  }
  async function copy(text: string) {
    try { await navigator.clipboard.writeText(text); toast('Hash copied to clipboard'); }
    catch {
      const ta = document.createElement('textarea');
      ta.value = text; document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); toast('Hash copied to clipboard'); } catch { toast('Copy not allowed here — select the hash manually'); }
      ta.remove();
    }
  }
  function preview(id: NftId) {
    let url = previews.get(id);
    if (!url) { url = world.previewURL(id); previews.set(id, url); }
    return url;
  }

  // ---------- rendering ----------
  function renderHeader() {
    const el = $('balance');
    if (vBal() !== shownBalance) {
      el.classList.remove('up', 'down');
      el.classList.add(vBal() > shownBalance ? 'up' : 'down');
      const from = shownBalance;
      shownBalance = vBal();
      tween(from, vBal(), 650, v => (el.textContent = fmt(v)));
      setTimeout(() => el.classList.remove('up', 'down'), 900);
    } else el.textContent = fmt(vBal());
    const n = cur();
    $('nftName').textContent = n.name;
    $('nftDot').style.setProperty('--c', n.color);
    $('muteIcon').innerHTML = S.muted
      ? '<path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M17 9l5 6M22 9l-5 6"/>'
      : '<path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12"/>';
    $('muteBtn').setAttribute('aria-label', S.muted ? 'Unmute sound' : 'Mute sound');
  }

  function renderTrail() {
    const L = ladderFor(cur());
    const s = vRound()?.streak ?? 0;
    $('trail').innerHTML = L.map((m, i) => {
      const cls = i === lostStep ? 'lost' : i < s ? `done${i === s - 1 ? ' current' : ''}` : i === s && (deciding() || !vRound()) ? 'next' : '';
      return `<li class="${cls}"><div class="tag">${m.toFixed(1)}x</div><span class="rank">${RANKS[i]}</span></li>`;
    }).join('');
    $('trailFill').style.width = `${s <= 1 ? 0 : ((s - 1) / 4) * 100}%`;
    const left = MAX_STREAK - s;
    $('goal').textContent = s === 0
      ? 'Win 5 in a row to become a Legend (4.0x)'
      : left === 1 ? 'One more win and you’re a LEGEND' : `${left} wins from Legend · ${RANKS[s - 1]} now`;
    const tag = $('shieldTag');
    if (cur().shield) {
      tag.hidden = false;
      tag.className = `shield${vShield().ready ? '' : ' cool'}`;
      tag.textContent = vShield().ready ? '★ Badge shield ready (streak 2+)' : `Badge re-forging · ${vShield().cd} round${vShield().cd === 1 ? '' : 's'}`;
    } else tag.hidden = true;
  }

  function renderPayout() {
    const n = cur(), r = vRound(), L = ladderFor(n);
    const bonus = n.bonus ? ` · +${Math.round(n.bonus * 100)}% pass bonus` : '';
    let label: string, value: number, sub: string;
    if (r && r.streak >= 1) {
      value = payoutFor(n, r.streak, r.bet);
      label = `Streak ${r.streak} · ${L[r.streak - 1].toFixed(1)}x on ${fmt(r.bet)}${bonus}`;
      const next = payoutFor(n, r.streak + 1, r.bet);
      const saves = n.shield && vShield().ready && r.streak >= 2;
      sub = `Push: 50% → <b>${fmt(next)}</b> · 50% → <i>${saves ? 'badge saves you' : 'lose it all'}</i>`;
    } else if (r) {
      value = r.bet; label = `Riding on ${fmt(r.bet)} GEMS…`; sub = '';
    } else {
      const bet = Math.max(0, betAmount());
      value = payoutFor(n, 1, bet);
      label = `First win pays ${L[0].toFixed(1)}x${bonus}`;
      sub = `Ride all five → <b>${fmt(payoutFor(n, 5, bet))}</b>`;
    }
    $('payoutLabel').textContent = label;
    $('payoutSub').innerHTML = sub;
    const el = $('payoutValue');
    if (value !== shownPayout) { const from = shownPayout; shownPayout = value; tween(from, value, 450, v => (el.textContent = fmt(v))); }
  }

  function renderBets() {
    const colors: Record<string, string> = { 10: '#2f6fb5', 50: '#b3202a', 100: '#1f7a46', 250: '#5b2a86', max: '#1b1b1f' };
    $('betChips').innerHTML = BET_OPTIONS.map(b => {
      const key = String(b), on = S.bet === b;
      const dis = b === 'max' ? vBal() < 1 : b > vBal();
      return `<button type="button" class="bet-chip${on ? ' on' : ''}" data-bet="${key}" style="--cc:${colors[key]}" ${dis ? 'disabled' : ''} aria-pressed="${on}">${b === 'max' ? 'MAX' : b}</button>`;
    }).join('');
    $('betRow').classList.toggle('locked', !!vRound() || busy);
    $('refillBtn').hidden = !(vBal() < 10 && !vRound());
  }

  function renderActions() {
    const dec = deciding();
    $('pickGroup').hidden = dec;
    $('decideGroup').hidden = !dec;
    for (const id of ['headsBtn', 'tailsBtn', 'claimBtn', 'pushH', 'pushT']) $<HTMLButtonElement>(id).disabled = busy;
    if (dec && vRound()) {
      const n = cur(), r = vRound()!, L = ladderFor(n);
      $('claimMain').textContent = `CASH OUT ${fmt(payoutFor(n, r.streak, r.bet))}`;
      $('claimSub').textContent = `walk away a ${RANKS[r.streak - 1]} · key C`;
      const nx = `→ ${L[r.streak].toFixed(1)}x · ${fmt(payoutFor(n, r.streak + 1, r.bet))}${r.streak >= 3 ? ' · hold' : ''}`;
      $('pushSubH').textContent = nx; $('pushSubT').textContent = nx;
      const armed = r.streak >= 3 && !busy;
      $('pushH').classList.toggle('armed', armed); $('pushT').classList.toggle('armed', armed);
    }
  }

  function passPoster(id: NftId, i: number) {
    const n = NFTS[id], owned = !!S.unlocked[id], eq = S.equipped === id;
    const perks = [
      n.bonus ? `+${Math.round(n.bonus * 100)}% on every cash-out` : 'No payout bonus',
      n.perk, `Coin: ${n.skin}`,
    ];
    const btn = eq ? '<button class="p-btn" disabled>Equipped</button>'
      : owned ? `<button class="p-btn" data-equip="${id}" type="button">Equip</button>`
        : '<button class="p-btn" data-tab-go="box" type="button">Win it in the Strongbox</button>';
    return `<article class="poster${owned ? '' : ' locked'}${eq ? ' equipped' : ''}" style="--rot:${[-0.6, 0.5, -0.4][i]}deg">
      <div class="p-art" style="background-image:url(${preview(id)})"></div>
      <div><div class="p-wanted">WANTED</div><div class="p-name">${n.name}</div>
      <span class="p-rarity" style="--rc:${RARITY_COLOR[n.rarity]}">${n.rarity.toUpperCase()}</span>
      <ul class="p-perks">${perks.map(p => `<li>${p}</li>`).join('')}</ul>${btn}</div></article>`;
  }

  function renderDrawer() {
    $('passes').innerHTML = NFT_ORDER.map(passPoster).join('');
    $('oddsBody').innerHTML = ODDS.map(([id, p]) => `<tr><td>${NFTS[id].name}</td><td>${Math.round(p * 100)}%</td><td>+${CASHBACK[id]} GEMS</td></tr>`).join('');
    $<HTMLButtonElement>('pullBtn').disabled = busy || S.balance < PULL_COST;
    const tagFor: Record<Outcome, [string, string]> = { win: ['WIN', '#8cf0a8'], max: ['LEGEND', '#ffb347'], shield: ['SAVED', '#7fe3ff'], loss: ['BUST', '#ff8a7a'] };
    $('history').innerHTML = S.history.length ? S.history.map(h => {
      const [tag, col] = tagFor[h.outcome];
      const time = new Date(h.t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      return `<li class="h-item" data-id="${h.id}" style="--hc:${col}" title="Inspect this flip">
        <div class="h-top"><span class="h-tag">${tag}${h.outcome === 'win' ? ' · S' + h.streak : ''}</span>
        <span class="h-flip">Called ${SIDE_NAME[h.pick]} → ${SIDE_NAME[h.side]}${h.claimed ? ` · +${fmt(h.claimed)}` : ''}</span>
        <span class="h-time">${time}</span></div>
        <div class="h-hash"><code>${esc(h.hash)}</code><button class="copy" type="button" data-copy="${esc(h.hash)}">Copy</button></div></li>`;
    }).join('') : '<li class="h-empty">No flips yet. Your trail starts here.</li>';
    const st = S.stats;
    const hp = st.flips ? ((st.heads / st.flips) * 100).toFixed(1) + '%' : '—';
    const wr = st.flips ? ((st.wins / st.flips) * 100).toFixed(1) + '%' : '—';
    $('stats').innerHTML = [
      [fmt(st.flips), 'Flips'], [hp, 'Heads'], [wr, 'Calls won'],
      [String(st.bestStreak), 'Best streak'], [fmt(st.claimed), 'Cashed out'], [fmt(st.biggest), 'Biggest haul'],
    ].map(([b, s]) => `<div class="stat"><b>${b}</b><span>${s}</span></div>`).join('');
  }

  function render() {
    renderHeader(); renderTrail(); renderPayout(); renderBets(); renderActions(); renderDrawer();
    if (!$('bankModal').hidden) renderBank();
  }

  function updateTension() {
    const s = S.round && !busy ? S.round.streak : 0;
    world.setTension([0, 0.1, 0.35, 0.6, 0.85][Math.min(s, 4)]);
    const bpm = s >= 2 ? 56 + s * 14 : 0;
    sfx.heartbeat(S.muted ? 0 : bpm);
    const v = $('vignette');
    v.classList.toggle('tense', s >= 2);
    v.style.setProperty('--beat', bpm ? `${60 / bpm}s` : '1s');
  }

  // ---------- game flow ----------
  function endRound() {
    S.round = null;
    if (!S.shield.ready) {
      S.shield.cd -= 1;
      if (S.shield.cd <= 0) S.shield = { ready: true, cd: 0 };
    }
  }

  function settle(): number {
    const r = S.round!;
    const p = payoutFor(cur(), r.streak, r.bet);
    S.balance += p;
    S.stats.claims++; S.stats.claimed += p; S.stats.biggest = Math.max(S.stats.biggest, p);
    endRound();
    return p;
  }

  async function flip(pick: Side) {
    if (busy) return;
    unlockAudio();
    const nft = cur();
    if (!S.round) {
      const bet = betAmount();
      if (bet < 1 || bet > S.balance) {
        setStatus(S.balance < 1 ? 'Your pockets are empty: tap your balance to top up demo GEMS.' : `Not enough GEMS for a ${fmt(bet)} stake.`, 'bad');
        render(); return;
      }
      S.balance -= bet; S.stats.wagered += bet; S.stats.rounds++;
      S.round = { bet, streak: 0 };
    }
    const r = S.round;
    busy = true;
    lostStep = -1;
    const before = r.streak;
    frozen = { round: { ...r }, balance: S.balance, shield: { ...S.shield } };
    S.nonce += 1;
    const proof = await makeProof(S.nonce);  // the result exists before any animation
    const win = proof.side === pick;
    S.stats.flips++; S.stats[proof.side === 'H' ? 'heads' : 'tails']++;
    let outcome: Outcome, paid = 0;
    if (win) {
      r.streak++; S.stats.wins++; S.stats.bestStreak = Math.max(S.stats.bestStreak, r.streak);
      outcome = 'win';
      if (r.streak >= MAX_STREAK) { outcome = 'max'; paid = settle(); }
    } else {
      S.stats.losses++;
      if (before >= 2 && nft.shield && S.shield.ready) {
        S.shield = { ready: false, cd: SHIELD_COOLDOWN }; S.stats.shields++; outcome = 'shield';
      } else { outcome = 'loss'; endRound(); }
    }
    const entry: HistoryEntry = {
      id: proof.nonce, t: Date.now(), pick, side: proof.side, raw: proof.raw, bit: proof.bit, seed: proof.seed,
      input: proof.input, hash: proof.hash, outcome, streak: win ? r.streak : before, bet: r.bet, claimed: paid || undefined,
    };
    S.history.unshift(entry);
    S.history.length = Math.min(S.history.length, 50);
    save(S);

    // --- the show ---
    setStatus(before >= 2 ? 'Everything rides on this one…' : `You called ${SIDE_NAME[pick]}…`, before >= 2 ? 'gold' : '');
    renderBets(); renderActions(); renderPayout();
    world.setTension(before >= 2 ? 0.5 + before * 0.1 : 0);
    document.body.classList.toggle('showdown', before >= 2);
    sfx.heartbeat(!S.muted && before >= 2 ? 100 + before * 18 : 0);
    sfx.toss(); sfx.whoosh();
    await world.flip(proof.side, before, () => { sfx.heartbeat(0); sfx.land(); sfx.rattle(700 + before * 200); });
    document.body.classList.remove('showdown');
    busy = false;
    frozen = null;

    const L = ladderFor(nft);
    if (outcome === 'win') {
      stamp(`${SIDE_NAME[proof.side]}!`, 'win', RANKS[r.streak - 1].toUpperCase());
      sfx.streak(r.streak);
      const next = payoutFor(nft, r.streak + 1, r.bet);
      setStatus(r.streak >= 3
        ? `${L[r.streak - 1].toFixed(1)}x. Bank ${fmt(payoutFor(nft, r.streak, r.bet))}… or ride for ${fmt(next)}?`
        : `Streak ${r.streak}! Cash out ${fmt(payoutFor(nft, r.streak, r.bet))} or push for ${fmt(next)}.`, 'good');
    } else if (outcome === 'max') {
      stamp('LEGEND!', 'max', '4.0x · AUTO CASH-OUT');
      sfx.streak(5);
      setTimeout(() => sfx.claim(true), 420);
      world.coinShower(3);
      setStatus(`Five straight. ${fmt(paid)} GEMS hauled in — they’ll sing about this one.`, 'gold');
    } else if (outcome === 'shield') {
      stamp('SAVED!', 'shield', 'BADGE TOOK THE BULLET');
      world.shieldBreak(); sfx.shield();
      setStatus(`${SIDE_NAME[proof.side]} — your badge shattered, but streak ${r.streak} lives. Cash out or push again.`, 'cyan');
    } else {
      stamp('BUSTED', 'loss', before >= 2 ? `${RANKS[before - 1].toUpperCase()} NO MORE` : '');
      sfx.lose(); world.lossShake();
      lostStep = before;
      const v = $('vignette'); v.classList.add('bust'); setTimeout(() => v.classList.remove('bust'), 1300);
      setTimeout(() => { lostStep = -1; renderTrail(); }, 1400);
      const lostPot = before ? payoutFor(nft, before, entry.bet) : entry.bet;
      setStatus(before ? `${SIDE_NAME[proof.side]}. ${fmt(lostPot)} GEMS gone with the wind. Saddle up again?` : `${SIDE_NAME[proof.side]}. Lost ${fmt(entry.bet)} GEMS — call it again, partner.`, 'bad');
    }
    render();
    updateTension();
  }

  function claim() {
    if (busy || !deciding()) return;
    unlockAudio();
    const st = S.round!.streak;
    const p = settle();
    if (S.history[0]) S.history[0].claimed = p;
    save(S);
    sfx.claim(st >= 3);
    world.coinShower(st >= 4 ? 3 : st >= 2 ? 2 : 1);
    stamp(`+${fmt(p)}`, 'win', 'CASHED OUT');
    setStatus(`Smart money. ${fmt(p)} GEMS in the saddlebag.`, 'good');
    render();
    updateTension();
  }

  function equip(id: NftId) {
    if (S.round) { toast('Finish this round before switching passes.'); return; }
    if (!S.unlocked[id]) return;
    S.equipped = id;
    world.setSkin(id);
    save(S); sfx.spur();
    toast(`${NFTS[id].name} equipped`);
    render();
  }

  async function pull() {
    if (busy || S.balance < PULL_COST) return;
    unlockAudio();
    busy = true;
    S.balance -= PULL_COST; S.stats.pulls++;
    const roll = crand();
    let acc = 0, id: NftId = 'drifter';
    for (const [k, p] of ODDS) { acc += p; if (roll < acc) { id = k; break; } }
    const dupe = !!S.unlocked[id];
    const cash = dupe ? CASHBACK[id] : 0;
    if (dupe) S.balance += cash; else S.unlocked[id] = true;
    save(S);
    render();
    await reveal(id, dupe, cash);
    busy = false;
    render();
  }

  function reveal(id: NftId, dupe: boolean, cash: number): Promise<void> {
    return new Promise(async done => {
      const n = NFTS[id], modal = $('revealModal'), chest = $('chest'), rays = $('rays'), card = $('revealCard'), acts = $('revealActions');
      modal.hidden = false; acts.hidden = true;
      chest.className = 'chest big shake'; chest.style.setProperty('--s', '2px');
      rays.className = 'rays'; card.className = 'reveal-card'; card.innerHTML = '';
      $('revealStage').style.setProperty('--glow', GLOW[n.rarity]);
      sfx.gachaShake();
      await wait(450); chest.style.setProperty('--s', '5px');
      await wait(450); chest.classList.add('leak');                   // light leaks out: the true rarity colour
      await wait(500); chest.className = 'chest big open'; rays.className = 'rays on';
      sfx.gachaReveal(n.rarity);
      if (n.rarity !== 'Common') world.coinShower(n.rarity === 'Legendary' ? 3 : 1);
      await wait(250);
      card.innerHTML = `<article class="poster"><div class="p-wanted">${dupe ? 'ALREADY IN YOUR SADDLEBAG' : 'NEW PASS · WANTED'}</div>
        <div class="p-art" style="background-image:url(${preview(id)})"></div>
        <div class="p-name">${n.name}</div><span class="p-rarity" style="--rc:${RARITY_COLOR[n.rarity]}">${n.rarity.toUpperCase()}</span>
        <ul class="p-perks"><li>${n.bonus ? `+${Math.round(n.bonus * 100)}% on every cash-out` : 'No payout bonus'}</li><li>${n.perk}</li></ul>
        ${dupe ? `<div class="dupe">Duplicate → +${cash} GEMS back</div>` : ''}</article>`;
      card.classList.add('show');
      const canEquip = S.equipped !== id && !S.round;
      $('revealEquip').hidden = !canEquip;
      acts.hidden = false;
      const close = (doEquip: boolean) => {
        modal.hidden = true;
        $('revealEquip').onclick = null; $('revealClose').onclick = null;
        if (doEquip) equip(id);
        done();
      };
      $('revealEquip').onclick = () => close(true);
      $('revealClose').onclick = () => close(false);
      ($(canEquip ? 'revealEquip' : 'revealClose')).focus();
    });
  }

  // ---------- provably fair modal ----------
  function openFair(e?: HistoryEntry) {
    inspect = e ?? S.history[0] ?? null;
    const has = !!inspect;
    $('fEmpty').hidden = has; $('fData').hidden = !has;
    $('fVerifyOut').textContent = ''; $('fVerifyOut').className = 'verify';
    if (inspect) {
      const h = inspect, bin = toBinary32(h.raw);
      $('fTitle').textContent = `Flip #${h.id}${h === S.history[0] ? ' (latest)' : ''}`;
      $('fRaw').textContent = String(h.raw);
      $('fBin').innerHTML = `${bin.slice(0, 8)} ${bin.slice(8, 16)} ${bin.slice(16, 24)} ${bin.slice(24, 31)}<span class="lsb">${bin[31]}</span>`;
      $('fBit').textContent = `LSB = ${h.bit} → ${SIDE_NAME[h.side]} (you called ${SIDE_NAME[h.pick]})`;
      $('fInput').textContent = h.input;
      $('fHash').textContent = h.hash;
    }
    const st = S.stats;
    $('sessionSplit').textContent = st.flips
      ? `Your real flips so far: ${fmt(st.flips)} · heads ${((st.heads / st.flips) * 100).toFixed(1)}% · tails ${((st.tails / st.flips) * 100).toFixed(1)}%.`
      : '';
    $('fairModal').hidden = false;
    ($('fairModal').querySelector('.x') as HTMLElement).focus();
  }

  function runSim() {
    const r = simulate(1000);
    sim.n += r.n; sim.heads += r.heads;
    const hp = (r.heads / r.n) * 100;
    $('simOut').hidden = false;
    $('sbH').style.width = `${hp}%`; $('sbT').style.width = `${100 - hp}%`;
    $('simH').textContent = `Heads ${hp.toFixed(1)}% (${r.heads})`;
    $('simT').textContent = `Tails ${(100 - hp).toFixed(1)}% (${r.tails})`;
    const inside = Math.abs(hp - 50) <= 3.1;
    $('simNote').textContent = `Longest run: ${r.longest}. A fair coin lands between 46.9% and 53.1% in 95% of 1,000-flip runs — this run is ${inside ? 'inside' : 'outside (it happens 1 time in 20)'}. All runs so far: ${fmt(sim.n)} flips, heads ${((sim.heads / sim.n) * 100).toFixed(2)}%.`;
    sfx.spur();
  }

  // ---------- drawer ----------
  function openDrawer(tab?: string) {
    if (tab) switchTab(tab);
    $('drawer').classList.add('open'); document.body.classList.add('drawer-open'); layoutFocus();
    $('bagBtn').setAttribute('aria-expanded', 'true');
  }
  function closeDrawer() { $('drawer').classList.remove('open'); document.body.classList.remove('drawer-open'); layoutFocus(); $('bagBtn').setAttribute('aria-expanded', 'false'); }
  function switchTab(name: string) {
    document.querySelectorAll<HTMLElement>('.tab').forEach(t => { const on = t.dataset.tab === name; t.classList.toggle('on', on); t.setAttribute('aria-selected', String(on)); });
    document.querySelectorAll<HTMLElement>('.panel').forEach(p => (p.hidden = p.dataset.panel !== name));
  }

  // ---------- layout: keep the coin in the free space between panels ----------
  function layoutFocus() {
    const W = innerWidth, H = innerHeight;
    const hud = document.querySelector('.hud-top')!.getBoundingClientRect();
    const trail = $('trail').closest('.trail')!.getBoundingClientRect();
    const con = $('console').getBoundingClientRect();
    let left = 0, right = W, top = Math.max(hud.bottom, trail.bottom), bottom = H;
    const docked = con.top < H * 0.4 && con.left > W * 0.35;   // landscape phone: console on the right
    if (docked) { right = con.left; top = hud.bottom; if (trail.right < con.left) top = Math.max(top, trail.bottom); }
    else bottom = con.top;
    const d = $('drawer');
    if (d.classList.contains('open') && W >= 1100) right = Math.min(right, W - d.offsetWidth);
    const fw = Math.max(80, right - left), fh = Math.max(80, bottom - top);
    const cx = left + fw / 2, cy = top + fh / 2;
    world.setFocus(cx, cy, Math.min(fh * 0.72, fw * 0.6, 340));
    document.body.style.setProperty('--fx', `${cx}px`);
    document.body.style.setProperty('--fy', `${cy}px`);
  }
  const layoutObs = new ResizeObserver(() => layoutFocus());
  layoutObs.observe($('console'));
  layoutObs.observe($('trail'));
  addEventListener('resize', layoutFocus);

  // ---------- events ----------
  $('headsBtn').addEventListener('click', () => flip('H'));
  $('tailsBtn').addEventListener('click', () => flip('T'));
  $('claimBtn').addEventListener('click', claim);

  const needHold = () => !!S.round && S.round.streak >= 3;
  function bindPush(btn: HTMLButtonElement, side: Side) {
    let timer = 0, t0 = 0;
    btn.style.setProperty('--hold', `${HOLD_MS}ms`);
    btn.addEventListener('pointerdown', () => {
      if (btn.disabled || !needHold()) return;
      unlockAudio();
      t0 = performance.now();
      btn.classList.add('holding'); sfx.heartbeatOnce(0.35);
      timer = window.setTimeout(() => { timer = 0; btn.classList.remove('holding'); flip(side); }, HOLD_MS);
    });
    const cancel = () => {
      if (!timer) return;
      clearTimeout(timer); timer = 0; btn.classList.remove('holding');
      if (performance.now() - t0 < HOLD_MS) setStatus('Hold the button to push — no take-backs, partner.', 'gold');
    };
    ['pointerup', 'pointerleave', 'pointercancel'].forEach(ev => btn.addEventListener(ev, cancel));
    btn.addEventListener('click', e => {
      if (needHold() && e.detail !== 0) return; // pointer users must hold; keyboard activates directly
      flip(side);
    });
  }
  bindPush($('pushH'), 'H');
  bindPush($('pushT'), 'T');

  $('betChips').addEventListener('click', e => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-bet]');
    if (!b || S.round) return;
    S.bet = b.dataset.bet === 'max' ? 'max' : Number(b.dataset.bet);
    save(S); unlockAudio(); sfx.click();
    render();
  });
  // ---------- demo bank: top up any amount of play GEMS ----------
  const parseAmt = (v: string) => Number(v.replace(/[^0-9]/g, '').slice(0, 10)) || 0;
  const amtInput = $<HTMLInputElement>('topAmt');
  let topAmount = 1000;
  const room = () => Math.max(0, BALANCE_MAX - S.balance);

  function setAmount(n: number, fromTyping = false) {
    topAmount = Math.max(0, Math.min(TOPUP_MAX, Math.floor(n)));
    if (!fromTyping || parseAmt(amtInput.value) > TOPUP_MAX) amtInput.value = topAmount ? fmt(topAmount) : '';
    renderBank();
  }
  function bankError(): string {
    if (busy) return 'Hold your horses: wait for the coin to land.';
    if (!topAmount) return 'Type how many GEMS to add.';
    if (!room()) return `Your purse is full (${fmt(BALANCE_MAX)} max).`;
    return '';
  }
  function renderBank() {
    $('bankBal').textContent = fmt(S.balance);
    $('packs').innerHTML = TOPUP_PACKS.map((n, i) => `<button type="button" class="pack${n === topAmount ? ' on' : ''}" data-pack="${n}" aria-pressed="${n === topAmount}">
      <span class="pack-coins" style="--n:${Math.min(5, i + 1)}">${'<i></i>'.repeat(Math.min(5, i + 1))}</span>
      <b>${fmt(n)}</b><small>GEMS</small></button>`).join('');
    const err = bankError();
    const add = Math.min(topAmount, room());
    $('topErr').textContent = err || (add < topAmount ? `Only ${fmt(add)} fits under the ${fmt(BALANCE_MAX)} cap.` : '');
    $<HTMLButtonElement>('topBtn').disabled = !!err;
    $('topMain').textContent = `ADD ${fmt(add || topAmount)} GEMS`;
    $('topups').innerHTML = S.topups.length ? S.topups.map(t => {
      const when = new Date(t.t).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
      return `<li><b>+${fmt(t.amount)}</b><span>${when}</span></li>`;
    }).join('') : '<li class="h-empty">No top-ups yet.</li>';
    $('topTotal').textContent = S.stats.toppedUp ? `Total added so far: ${fmt(S.stats.toppedUp)} demo GEMS` : '';
  }
  function openBank() {
    unlockAudio(); sfx.click();
    renderBank();
    $('bankModal').hidden = false;
    // only grab focus with a mouse: on phones it would pop the keyboard over the packs
    if (matchMedia('(pointer: fine)').matches) { amtInput.focus({ preventScroll: true }); amtInput.select(); }
    else ($('bankModal').querySelector('.x') as HTMLElement).focus({ preventScroll: true });
  }
  function closeBank() { $('bankModal').hidden = true; }
  function topUp() {
    if (bankError()) { renderBank(); return; }
    const add = Math.min(topAmount, room());
    S.balance += add;
    S.stats.toppedUp += add;
    S.topups.unshift({ t: Date.now(), amount: add });
    S.topups = S.topups.slice(0, 20);
    save(S);
    sfx.land(1.2); setTimeout(() => sfx.land(0.7), 110);
    const pop = $('bankPop');
    pop.classList.remove('show'); void pop.offsetWidth;
    pop.textContent = `+${fmt(add)}`; pop.classList.add('show');
    const bb = $('bankBal'); bb.classList.remove('bump'); void bb.offsetWidth; bb.classList.add('bump');
    render();
    if (lostStep < 0 && !S.round) setStatus('Fresh GEMS in the purse. Pick your stake, then call it, partner.', 'gold');
  }

  $('balanceBtn').addEventListener('click', openBank);
  $('refillBtn').addEventListener('click', openBank);
  $('bankModal').addEventListener('click', e => {
    const t = e.target as HTMLElement;
    if (t.closest('[data-close]')) { closeBank(); return; }
    const pack = t.closest<HTMLElement>('[data-pack]');
    if (pack) { sfx.click(); setAmount(Number(pack.dataset.pack)); return; }
    const step = t.closest<HTMLElement>('[data-step]');
    if (step) { sfx.click(); setAmount(topAmount + Number(step.dataset.step)); return; }
    const q = t.closest<HTMLElement>('[data-add]');
    if (q) { sfx.click(); setAmount(q.dataset.add === '0' ? 0 : topAmount + Number(q.dataset.add)); }
  });
  amtInput.addEventListener('input', () => setAmount(parseAmt(amtInput.value), true));
  amtInput.addEventListener('blur', () => { amtInput.value = topAmount ? fmt(topAmount) : ''; });
  amtInput.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); topUp(); } });
  $('topBtn').addEventListener('click', topUp);

  $('muteBtn').addEventListener('click', () => {
    S.muted = !S.muted; save(S); unlockAudio(); setMuted(S.muted); updateTension(); renderHeader();
  });
  $('fairBtn').addEventListener('click', () => openFair());
  $('nftBadge').addEventListener('click', () => openDrawer('passes'));
  $('bagBtn').addEventListener('click', () => ($('drawer').classList.contains('open') ? closeDrawer() : openDrawer()));
  $('bagMini').addEventListener('click', () => openDrawer());
  $('drawerClose').addEventListener('click', closeDrawer);
  document.querySelectorAll<HTMLElement>('.tab').forEach(t => t.addEventListener('click', () => switchTab(t.dataset.tab!)));
  $('pullBtn').addEventListener('click', pull);

  $('drawer').addEventListener('click', e => {
    const el = e.target as HTMLElement;
    const cp = el.closest<HTMLElement>('[data-copy]');
    if (cp) { e.stopPropagation(); copy(cp.dataset.copy!); return; }
    const eq = el.closest<HTMLElement>('[data-equip]');
    if (eq) { equip(eq.dataset.equip as NftId); return; }
    const go = el.closest<HTMLElement>('[data-tab-go]');
    if (go) { switchTab(go.dataset.tabGo!); return; }
    const item = el.closest<HTMLElement>('.h-item');
    if (item) { const h = S.history.find(x => x.id === Number(item.dataset.id)); if (h) openFair(h); }
  });

  $('fairModal').addEventListener('click', e => { if ((e.target as HTMLElement).closest('[data-close]')) $('fairModal').hidden = true; });
  $('simBtn').addEventListener('click', runSim);
  $('fCopy').addEventListener('click', () => inspect && copy(inspect.hash));
  $('fVerify').addEventListener('click', async () => {
    if (!inspect) return;
    const again = await sha256(inspect.input);
    const ok = again === inspect.hash && (inspect.raw & 1) === inspect.bit;
    const out = $('fVerifyOut');
    out.textContent = ok ? '✓ Hash matches · LSB checks out' : '✗ Mismatch';
    out.className = `verify ${ok ? 'ok' : 'bad'}`;
  });

  let resetArmed = 0;
  $('resetBtn').addEventListener('click', () => {
    const b = $('resetBtn');
    if (!resetArmed) {
      b.textContent = 'Tap again to wipe balance, passes and history';
      resetArmed = window.setTimeout(() => { resetArmed = 0; b.textContent = 'Reset demo data'; }, 3500);
      return;
    }
    clearTimeout(resetArmed); resetArmed = 0; b.textContent = 'Reset demo data';
    clearSave();
    Object.assign(S, defaults());
    world.setSkin(S.equipped); setMuted(S.muted);
    lostStep = -1;
    toast('Fresh start — 1,000 demo GEMS.');
    render(); updateTension();
  });

  addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      if (!$('fairModal').hidden) $('fairModal').hidden = true;
      else if (!$('bankModal').hidden) closeBank();
      else if (!$('revealModal').hidden) $('revealClose').click();
      else closeDrawer();
      return;
    }
    if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
    if (!$('fairModal').hidden || !$('revealModal').hidden || !$('bankModal').hidden) return;
    const k = e.key.toLowerCase();
    if (k === 'h' || k === 't') { e.preventDefault(); flip(k === 'h' ? 'H' : 'T'); }
    else if (k === 'c') { e.preventDefault(); claim(); }
  });

  // first gesture unlocks audio (browser autoplay rules)
  addEventListener('pointerdown', () => unlockAudio(), { once: true });

  // ---------- boot ----------
  render();
  layoutFocus();
  if (deciding()) setStatus(`Welcome back — streak ${S.round!.streak} is still riding. Cash out or push.`, 'gold');
  updateTension();
  const fontsReady = Promise.all([
    document.fonts.load('100px "Rye"'), document.fonts.load('500 40px "Oswald"'), document.fonts.load('600 40px "Oswald"'),
  ]).catch(() => undefined);
  const skinsReady = track('fonts', 3, Promise.race([fontsReady, wait(2500)])).then(async () => {
    previews.clear();
    world.refreshSkins(S.equipped);
    renderDrawer();
    // let the scene draw a couple of frames with the final skins before revealing it
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  });
  track('scene', 3, skinsReady);
  entered.then(() => {
    unlockAudio();
    sfx.land();
    if (innerWidth >= 1280) openDrawer('passes');
  });
}
