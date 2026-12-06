// ---------------------------------------------------------------------------
// ENV//DevOps — shared code (src/shared/envops.ts)
// One source of truth for client + server: environment specs, the seeded
// layout math, and the API request/response types (template pattern:
// src/shared/api.ts, extended here so the client and server can never
// disagree about a layout).
//
// Phase 3 (Dec 4-5): server + Redis persistence. The daily seed is the UTC
// date (getUTC*), so the client and the server always derive the same day
// even across timezones. NOTE: v3 used the player's local date; v4 moves
// to UTC, so layouts shift once on the day the player updates.
//
// Phase 4 (Dec 6): Envs 4–6 playable. Same plain PING mechanic (Miles
// decided Dec 3: difficulty ramps on grid size and block count only — no
// interference/flaky wrinkles). Bandwidths are calibrated from the Dec 2
// playtest (ring-triangulating player: ~2.4–3.3 pings per block; budgets
// target ~75% usage for a good run, i.e. ~2.5 pings/block + ~25% slack):
//   ENV 04 (5 blocks) -> 17, ENV 05 (6) -> 19, ENV 06 (7) -> 21.
// These DELIBERATELY differ from design doc §3 (15/16/16): at those
// numbers ENV 05 would need ~15 pings against a 16 budget and ENV 06
// ~17–18 against 16 — both near-unwinnable. Miles's Dec 6 playtest is
// the real calibration; tune from his result cards, as with Envs 1–3.
// ---------------------------------------------------------------------------

export type EnvSpec = {
  id: number;
  name: string;
  size: number;
  blocks: number;
  bandwidth: number;
  module: string;
  flavor: string;
  lines: string[];
};

export const ENVIRONMENTS: EnvSpec[] = [
  {
    id: 1,
    name: 'LOCALHOST',
    size: 5,
    blocks: 3,
    bandwidth: 15,
    module: 'connect()',
    flavor: 'It works on my machine.',
    lines: [
      "const link = openChannel('localhost');",
      "link.authenticate('root');",
      'link.connect();',
    ],
  },
  {
    id: 2,
    name: 'DEV',
    size: 6,
    blocks: 4,
    // Calibration (2026-12-02 playtest): Miles used 13 of 14 (93%) — the
    // budget is 16.
    bandwidth: 16,
    module: 'fetch(signal)',
    flavor: 'Ship it and see.',
    lines: [
      "const link = openChannel('dev');",
      "link.authenticate('dev-key');",
      'const signal = link.listen();',
      'signal.fetch();',
    ],
  },
  {
    id: 3,
    name: 'QA',
    size: 6,
    blocks: 5,
    // Calibration (2026-12-01 sim): a ring-triangulating player needs ~2.5
    // pings per block, so 5 blocks need ~13 pings; 14 left no slack for a
    // miss, so the budget is 16.
    bandwidth: 16,
    module: 'test(all)',
    flavor: 'Break it before prod does.',
    lines: [
      "const suite = openTests('qa');",
      "suite.load('all');",
      'suite.run();',
      "suite.assert('passing');",
      'suite.report();',
    ],
  },
  {
    id: 4,
    name: 'STAGING',
    size: 7,
    blocks: 5,
    // Calibration (Dec 2 playtest data): ~2.5 pings/block + slack -> 17.
    // Design doc §3 said 15; a good player would use ~13 of them (87%).
    bandwidth: 17,
    module: 'stage(release)',
    flavor: 'Almost prod. Almost.',
    lines: [
      "const release = openRelease('staging');",
      "release.load('candidate');",
      "release.check('smoke');",
      'release.stage();',
      "release.verify('green');",
      "release.hold('prod-gate');",
    ],
  },
  {
    id: 5,
    name: 'PRODUCTION',
    size: 8,
    blocks: 6,
    // Calibration: ~2.5 pings/block + slack -> 19. Design doc §3 said 16;
    // a good player would need ~15, a cold one would bust it.
    bandwidth: 19,
    module: 'deploy()',
    flavor: 'No pressure.',
    lines: [
      "const prod = openChannel('production');",
      "prod.authenticate('deploy-key');",
      "const release = prod.pull('staged');",
      "release.backup('current');",
      'release.deploy();',
      "release.smoke('live');",
      "release.announce('online');",
    ],
  },
  {
    id: 6,
    name: 'THE CLOUD',
    size: 8,
    blocks: 7,
    // Calibration: ~2.5 pings/block + slack -> 21. Design doc §3 said 16;
    // a good player would need ~17–18 — 16 would be near-unwinnable.
    bandwidth: 21,
    module: 'scale(global)',
    flavor: 'Every server, everywhere.',
    lines: [
      "const cloud = openCloud('global');",
      "cloud.authenticate('root');",
      'const fleet = cloud.discover();',
      "fleet.balance('worldwide');",
      "fleet.scale('all-regions');",
      "fleet.verify('healthy');",
      "fleet.sync('edge');",
      "fleet.announce('everywhere');",
    ],
  },
];

export const ENVIRONMENTS_TOTAL = 6;

// THE MERGE (merge-finale-spec.md §1): the finale unlocks when the player
// has compiled this many modules. 6 is the full launch. If Dec 6 runs
// long, flip this to 5 — the merge then runs with the first five modules
// (connect, fetch, test, stage, deploy) and drops scale(global). The
// server and the client both read this one constant, so the fallback is a
// single-line change, never a hunt.
export const MERGE_MIN_MODULES = 6;

// A.G.E.N.T. away-progress rules (design doc §4): one auto-ping per 30
// minutes of real time while unlocked, banked up to 6. The Agent never
// completes an Environment — it only banks pings the player spends.
export const AGENT_TICK_MS = 30 * 60 * 1000;
export const AGENT_MAX_BANKED = 6;

// --- seeded PRNG (mulberry32) + FNV-1a date hash, design doc §5 -----------

export const hashString = (s: string): number => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
};

export const mulberry32 = (seed: number) => {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

// UTC date key (YYYY-MM-DD) — the daily seed. UTC, not local time, so the
// server and every player derive the same layout for the same day.
export const utcTodayKey = (d: Date = new Date()): string => {
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};

export const chebyshev = (a: number, b: number, size: number): number => {
  const ax = a % size;
  const ay = Math.floor(a / size);
  const bx = b % size;
  const by = Math.floor(b / size);
  return Math.max(Math.abs(ax - bx), Math.abs(ay - by));
};

export const manhattan = (a: number, b: number, size: number): number => {
  const ax = a % size;
  const ay = Math.floor(a / size);
  const bx = b % size;
  const by = Math.floor(b / size);
  return Math.abs(ax - bx) + Math.abs(ay - by);
};

// Place blocks so no two are adjacent (min Chebyshev distance 2).
export const buildLayout = (size: number, blockCount: number, seed: number): number[] => {
  const rand = mulberry32(seed);
  const cells = Array.from({ length: size * size }, (_, i) => i);
  for (let i = cells.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const a = cells[i] as number;
    const b = cells[j] as number;
    cells[i] = b;
    cells[j] = a;
  }
  const placed: number[] = [];
  for (const cell of cells) {
    if (placed.length >= blockCount) break;
    if (placed.every((p) => chebyshev(p, cell, size) >= 2)) {
      placed.push(cell);
    }
  }
  return placed.sort((a, b) => a - b);
};

// Seeded shuffle of the code lines, so the tray is never in true order.
export const shuffledLines = (seed: number, count: number): number[] => {
  const rand = mulberry32(seed);
  const order = Array.from({ length: count }, (_, i) => i);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const a = order[i] as number;
    const b = order[j] as number;
    order[i] = b;
    order[j] = a;
  }
  // Never hand the player the true order for free.
  if (count > 1 && order.every((v, i) => v === i)) {
    const first = order[0] as number;
    order[0] = order[1] as number;
    order[1] = first;
  }
  return order;
};

export type Layout = {
  envId: number;
  date: string;
  blocks: number[];
  trayOrder: number[];
};

// The full daily layout for one Environment: block tiles + compile-tray
// order, both derived from the same date seed. Client and server call this
// with the same inputs and get the same answer — the client uses it as its
// offline fallback when the server layout fetch fails.
export const generateLayout = (envId: number, date: string): Layout | null => {
  const spec = ENVIRONMENTS[envId - 1];
  if (!spec) return null;
  return {
    envId,
    date,
    blocks: buildLayout(spec.size, spec.blocks, hashString(`${date}:env${envId}`)),
    trayOrder: shuffledLines(hashString(`${date}:env${envId}:tray`), spec.lines.length),
  };
};

// --- API types (client <-> server) -----------------------------------------

export type ErrorResponse = {
  status: 'error';
  message: string;
};

export type PlayerState = {
  username: string;
  callsign: string;
  streak: number;
  lastPlayedDay: string;
  clearedEnvs: number[];
  agentUnlocked: boolean;
  compiledModules: string[];
};

export type StateResponse = {
  type: 'state';
  date: string;
  state: PlayerState;
};

export type ProgressBody = {
  envId: number;
  date: string;
  pingsUsed: number;
  timeSec: number;
  compileAttempts: number;
};

export type ProgressResponse = {
  type: 'progress';
  state: PlayerState;
  recorded: boolean;
};

export type AgentResponse = {
  type: 'agent';
  unlocked: boolean;
  bankedPings: number;
  nextPingInSec: number;
};

export type AgentPingResponse = {
  type: 'agent-ping';
  applied: boolean;
  bankedPings: number;
};

export type LayoutResponse = {
  type: 'layout';
  layout: Layout;
};

// Campaign receipts for the victory screen (merge-finale-spec.md §3).
// The server accumulates these from the per-Environment clears it already
// records — totals, not per-day detail, so the victory screen is honest
// about the whole campaign.
export type CampaignStats = {
  daysPlayed: number;
  totalPings: number;
  bestTimeSec: number | null;
  totalCompileAttempts: number;
  agentBanked: number;
  agentSpent: number;
  streak: number;
};

export type MergeResponse = {
  type: 'merge';
  status: 'locked' | 'ready' | 'done';
  compiled: number;
  needed: number;
  done: boolean;
  modules: string[];
  campaign: CampaignStats | null;
};

// Phase 4 (Dec 6) merge contract (merge-finale-spec.md §4): the client
// submits module ids in pipeline order; the server validates against the
// true order and returns the first conflict position — the same
// first-wrong grammar as COMPILE. The merge is recorded in Redis once,
// idempotently. These types are carried now so the Dec 6 build wires
// straight into them; the server still answers GET only until then.
export type MergeSubmitBody = {
  order: string[];
};

export type MergeSubmitResponse = {
  type: 'merge-submit';
  success: boolean;
  conflictAt?: number;
  expected?: string;
  got?: string;
  modules?: string[];
};
