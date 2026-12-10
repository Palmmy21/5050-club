# 50/50 CLUB

A Wild West saloon coin-flip game in 3D. Call heads or tails on a silver dollar, then cash out or push your luck up a five-step bounty ladder (1.2x → 4.0x). Collect sheriff-badge NFT passes from the Bounty Strongbox. Demo GEMS only, no real money: tap your balance to open the Frontier Bank and top up any amount (up to 1,000,000 per top-up) for free.

Built with **TypeScript + Vite + Three.js**. All sound is synthesized live with the Web Audio API.

## Provably fair

Each flip is one draw from the browser's CSPRNG. The last bit decides the side:

```ts
const raw  = crypto.getRandomValues(new Uint32Array(1))[0];
const side = (raw & 1) === 0 ? 'HEADS' : 'TAILS';
```

The result is decided before the toss animation starts. Each flip is hashed with SHA-256. The in-game Assay Office shows the raw number, its 32-bit binary with the deciding bit, and the hash. It can also simulate 1,000 flips.

## Run it

```bash
npm install
npm run dev      # http://localhost:5173  (phone layouts: /devices.html)
npm run build    # dist/index.html: one self-contained file, works offline
```

## Layout

| Path | What it does |
| --- | --- |
| `src/loader.ts` | Loading screen: poster backdrop, gold coin that fills as the game loads, "Enter the saloon" |
| `src/assets/poster.webp` | Key art used on the loading screen |
| `src/main.ts` | Game flow, HUD, drawer, modals, input |
| `src/game/rng.ts` | CSPRNG coin toss, SHA-256, 1,000-flip simulator |
| `src/game/state.ts` | Rules: ladder, NFT passes, payouts, localStorage save |
| `src/game/audio.ts` | Web Audio synth (guitar plucks, ricochet, heartbeat, wind) |
| `src/scene/world.ts` | Three.js scene, coin toss physics, camera, effects |
| `src/scene/textures.ts` | Procedural coin faces, wood, felt |
| `src/style.css` | Leather-and-brass HUD, phone portrait and landscape layouts |

Keys: `H` heads · `T` tails · `C` cash out.
