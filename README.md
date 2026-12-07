# ENV//DevOps

A daily game on Reddit, built with Devvit Web. Every day brings a fresh set of
server environments to rescue — hunt the hidden blocks, compile the code, and
unlock THE MERGE.

## The game

You are the operator on call. Six environments are down, from LOCALHOST to
THE CLOUD, and every one of them needs you:

1. **LOCALHOST** — 3 blocks
2. **DEV** — 4 blocks
3. **QA** — 5 blocks
4. **STAGING** — 5 blocks
5. **PRODUCTION** — 6 blocks
6. **THE CLOUD** — 7 blocks

Difficulty ramps on grid size and block count only — no gimmicks. Your
operator callsign defaults to your Reddit username; tap it to change it.

## How to play

1. **PING the grid.** Tap a tile to ping it. Each ping reports how hot or
   cold you are — the closer the nearest hidden block, the hotter the tile.
   Pings cost bandwidth, so make them count.
2. **DIG to recover.** Once a ping locates a block, switch to DIG and tap
   the tile to extract it. Blind digs are free, but only a real block pays
   out.
3. **Recover every block.** Find all of an environment's blocks to clear it.
4. **COMPILE.** Once the blocks are recovered, put the code lines back in
   the correct order. One line out of place and the compile fails.
5. **Clear all six environments to unlock THE MERGE**, the finale. Your
   progress and streaks are saved server-side.

Clearing QA unlocks **A.G.E.N.T.**, which spends banked auto-pings that
accrue one every 30 minutes, up to 6.

## Daily play

Layouts are seeded from the date, so every day is a new puzzle. Play daily
to build your streak.

## Development

Built with Devvit Web, React 19, Tailwind CSS, Vite, Hono, and tRPC.

- `npm run dev` — playtest live on Reddit
- `npm run build` — build client and server
- `npm run deploy` — type-check, lint, and upload a new version
- `npm run lint` — run ESLint
- `npm run test:types` — run the TypeScript compiler
