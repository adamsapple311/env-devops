// ---------------------------------------------------------------------------
// ENV//DevOps — Phase 3 server (DROP-IN REPLACEMENT for
// src/server/routes/api.ts in the Devvit React template).
//
// The template mounts this router at /api (src/server/index.ts:
// app.route('/api', api)). It is Hono, not Express — the template moved to
// Hono in 0.15; the design doc §8 originally said Express and has been
// corrected.
//
// Identity: per the template's own pattern, keys are scoped by
// `${postId}:${username}` (Devvit docs example: redis.set(`${postId}:${username}`, ...)).
// The server knows who is playing — no login to build.
//
// What Phase 3 owns: profile + streak + progress persistence, the daily
// layout (server-generated, same seed as the client fallback), and
// A.G.E.N.T. away-progress. The game loop itself stays client-side
// (verified in v3); the server is the source of truth for *what persists
// across sessions*, not for each ping. Per-ping server validation is a
// Phase 4+ hardening step, not a launch blocker.
//
// Redis keys (design doc §8):
//   envops:{postId}:{username}:profile   { callsign }
//   envops:{postId}:{username}:progress  { clearedEnvs, agentUnlocked, lastPlayedDay, streak }
//   envops:{postId}:{username}:agent     { lastTickMs, bankedPings }
//   envops:{postId}:{username}:env:{n}:{date}  { pingsUsed, timeSec, compileAttempts }
// ---------------------------------------------------------------------------

import { Hono } from 'hono';

import { context, reddit, redis } from '@devvit/web/server';

import {
  AGENT_MAX_BANKED,
  AGENT_TICK_MS,
  ENVIRONMENTS,
  ENVIRONMENTS_TOTAL,
  generateLayout,
  utcTodayKey,
} from '../../shared/envops';
import type {
  AgentPingResponse,
  AgentResponse,
  ErrorResponse,
  LayoutResponse,
  MergeResponse,
  PlayerState,
  ProgressBody,
  ProgressResponse,
  StateResponse,
} from '../../shared/envops';

export const api = new Hono();

// --- stored shapes ----------------------------------------------------------

type StoredProgress = {
  clearedEnvs: number[];
  agentUnlocked: boolean;
  lastPlayedDay: string;
  streak: number;
};

type StoredAgent = {
  lastTickMs: number;
  bankedPings: number;
};

type StoredProfile = {
  callsign: string;
};

type EnvDayRecord = {
  pingsUsed: number;
  timeSec: number;
  compileAttempts: number;
};

const emptyProgress = (): StoredProgress => ({
  clearedEnvs: [],
  agentUnlocked: false,
  lastPlayedDay: '',
  streak: 0,
});

const emptyAgent = (nowMs: number): StoredAgent => ({
  lastTickMs: nowMs,
  bankedPings: 0,
});

// --- pure helpers (exported for unit tests) ---------------------------------

/** Yesterday's UTC date key, for streak math. */
export const yesterdayKey = (today: string): string => {
  const d = new Date(`${today}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return utcTodayKey(d);
};

/**
 * The streak a player actually holds today. A stored streak only survives
 * if they played today or yesterday; older than that, it is broken (0)
 * until they clear an Environment again.
 */
export const liveStreak = (stored: StoredProgress, today: string): number => {
  if (stored.lastPlayedDay === today) return stored.streak;
  if (stored.lastPlayedDay === yesterdayKey(today)) return stored.streak;
  return 0;
};

/**
 * Record a play day. Today already counted: no change. Yesterday: the
 * streak continues (+1). Older: the streak restarts at 1.
 */
export const touchStreak = (stored: StoredProgress, today: string): StoredProgress => {
  if (stored.lastPlayedDay === today) return stored;
  if (stored.lastPlayedDay === yesterdayKey(today)) {
    return { ...stored, lastPlayedDay: today, streak: stored.streak + 1 };
  }
  return { ...stored, lastPlayedDay: today, streak: 1 };
};

/**
 * Accrue A.G.E.N.T. auto-pings: one per 30 minutes of real time since the
 * last tick, banked up to 6. Ticks beyond the cap are lost (the cap is the
 * cap). Returns the updated record.
 */
export const accrueAgent = (stored: StoredAgent, nowMs: number): StoredAgent => {
  const elapsed = nowMs - stored.lastTickMs;
  if (elapsed < AGENT_TICK_MS) return stored;
  const ticks = Math.floor(elapsed / AGENT_TICK_MS);
  const banked = Math.min(AGENT_MAX_BANKED, stored.bankedPings + ticks);
  return {
    lastTickMs: stored.lastTickMs + ticks * AGENT_TICK_MS,
    bankedPings: banked,
  };
};

export const isValidDateKey = (s: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(s);

// --- redis plumbing ---------------------------------------------------------

const getIdentity = async (): Promise<{ scope: string; username: string }> => {
  const { postId } = context;
  if (!postId) throw new Error('postId is required but missing from context');
  const username = await reddit.getCurrentUsername();
  if (!username) throw new Error('Could not determine the current user');
  return { scope: `envops:${postId}:${username}`, username };
};

const readJson = async <T>(key: string, fallback: T): Promise<T> => {
  const raw = await redis.get(key);
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
};

const writeJson = async (key: string, value: unknown): Promise<void> => {
  await redis.set(key, JSON.stringify(value));
};

const readProgress = async (scope: string): Promise<StoredProgress> => {
  const p = await readJson<StoredProgress>(`${scope}:progress`, emptyProgress());
  // Defensive: a corrupt record degrades to a fresh one, never a crash.
  if (
    !Array.isArray(p.clearedEnvs) ||
    typeof p.agentUnlocked !== 'boolean' ||
    typeof p.lastPlayedDay !== 'string' ||
    typeof p.streak !== 'number'
  ) {
    return emptyProgress();
  }
  return p;
};

const readAgent = async (scope: string, nowMs: number): Promise<StoredAgent> => {
  const a = await readJson<StoredAgent>(`${scope}:agent`, emptyAgent(nowMs));
  if (typeof a.lastTickMs !== 'number' || typeof a.bankedPings !== 'number') {
    return emptyAgent(nowMs);
  }
  return a;
};

const toPlayerState = (
  username: string,
  profile: StoredProfile,
  progress: StoredProgress,
  today: string,
): PlayerState => ({
  username,
  callsign: profile.callsign,
  streak: liveStreak(progress, today),
  lastPlayedDay: progress.lastPlayedDay,
  clearedEnvs: progress.clearedEnvs,
  agentUnlocked: progress.agentUnlocked,
  compiledModules: progress.clearedEnvs
    .map((id) => ENVIRONMENTS[id - 1]?.module ?? '')
    .filter((m) => m !== ''),
});

const err = (message: string): ErrorResponse => ({ status: 'error', message });

// Template-shaped init response (src/shared/api.ts in the template).
type InitResponse = {
  type: 'init';
  postId: string;
  count: number;
  username: string;
};

// --- routes -----------------------------------------------------------------

// Template compatibility: the client's useCounter hook fetches /api/init
// for the Reddit username, and the setup screen pre-fills the callsign
// from it. The game routes below replaced the template's counter API, but
// /init must stay — without it the callsign comes up blank and START SHIFT
// stays disabled until the player types one in by hand.
api.get('/init', async (c) => {
  try {
    const { username } = await getIdentity();
    const { postId } = context;
    return c.json<InitResponse>({
      type: 'init',
      postId: postId ?? '',
      count: 0,
      username,
    });
  } catch (error) {
    console.error('API /init error:', error);
    return c.json<ErrorResponse>(err('Could not determine the current user'), 400);
  }
});

api.get('/state', async (c) => {
  try {
    const { scope, username } = await getIdentity();
    const today = utcTodayKey();
    const [profile, progress] = await Promise.all([
      readJson<StoredProfile>(`${scope}:profile`, { callsign: username }),
      readProgress(scope),
    ]);
    return c.json<StateResponse>({
      type: 'state',
      date: today,
      state: toPlayerState(username, profile, progress, today),
    });
  } catch (error) {
    console.error('API /state error:', error);
    return c.json<ErrorResponse>(err('Could not load your save'), 400);
  }
});

api.get('/layout', async (c) => {
  try {
    const envId = Number(c.req.query('env'));
    const date = c.req.query('date') ?? utcTodayKey();
    if (!Number.isInteger(envId) || envId < 1 || envId > ENVIRONMENTS.length) {
      return c.json<ErrorResponse>(err('env must be 1, 2 or 3'), 400);
    }
    if (!isValidDateKey(date)) {
      return c.json<ErrorResponse>(err('date must be YYYY-MM-DD'), 400);
    }
    const layout = generateLayout(envId, date);
    if (!layout) {
      return c.json<ErrorResponse>(err('No layout for that Environment'), 400);
    }
    return c.json<LayoutResponse>({ type: 'layout', layout });
  } catch (error) {
    console.error('API /layout error:', error);
    return c.json<ErrorResponse>(err('Could not generate the layout'), 400);
  }
});

api.post('/progress', async (c) => {
  try {
    const { scope, username } = await getIdentity();
    const body = (await c.req.json()) as ProgressBody;
    const { envId, date, pingsUsed, timeSec, compileAttempts } = body;
    const spec = ENVIRONMENTS[envId - 1];
    if (!spec) {
      return c.json<ErrorResponse>(err('envId must be 1, 2 or 3'), 400);
    }
    if (!isValidDateKey(date)) {
      return c.json<ErrorResponse>(err('date must be YYYY-MM-DD'), 400);
    }
    if (
      !Number.isInteger(pingsUsed) ||
      pingsUsed < 0 ||
      pingsUsed > spec.bandwidth + AGENT_MAX_BANKED
    ) {
      return c.json<ErrorResponse>(err('pingsUsed is out of range'), 400);
    }
    if (!Number.isInteger(timeSec) || timeSec < 0 || timeSec > 86400) {
      return c.json<ErrorResponse>(err('timeSec is out of range'), 400);
    }
    if (!Number.isInteger(compileAttempts) || compileAttempts < 1 || compileAttempts > 50) {
      return c.json<ErrorResponse>(err('compileAttempts is out of range'), 400);
    }

    const today = utcTodayKey();
    const recordKey = `${scope}:env:${envId}:${date}`;
    const existing = await redis.get(recordKey);
    // Idempotent: a re-sent clear (retry, double tap) records nothing twice.
    if (existing) {
      const progress = await readProgress(scope);
      const profile = await readJson<StoredProfile>(`${scope}:profile`, { callsign: username });
      return c.json<ProgressResponse>({
        type: 'progress',
        state: toPlayerState(username, profile, progress, today),
        recorded: false,
      });
    }

    const record: EnvDayRecord = { pingsUsed, timeSec, compileAttempts };
    await writeJson(recordKey, record);

    const progress = await readProgress(scope);
    const withStreak = touchStreak(progress, today);
    const cleared = withStreak.clearedEnvs.includes(envId)
      ? withStreak.clearedEnvs
      : [...withStreak.clearedEnvs, envId];
    const updated: StoredProgress = {
      ...withStreak,
      clearedEnvs: cleared,
      agentUnlocked: withStreak.agentUnlocked || envId === 3,
    };
    await writeJson(`${scope}:progress`, updated);

    // The Agent's clock starts the moment it is unlocked.
    if (envId === 3 && !withStreak.agentUnlocked) {
      await writeJson(`${scope}:agent`, emptyAgent(Date.now()));
    }

    const profile = await readJson<StoredProfile>(`${scope}:profile`, { callsign: username });
    return c.json<ProgressResponse>({
      type: 'progress',
      state: toPlayerState(username, profile, updated, today),
      recorded: true,
    });
  } catch (error) {
    console.error('API /progress error:', error);
    return c.json<ErrorResponse>(err('Could not save your progress'), 400);
  }
});

api.get('/agent', async (c) => {
  try {
    const { scope } = await getIdentity();
    const nowMs = Date.now();
    const progress = await readProgress(scope);
    if (!progress.agentUnlocked) {
      return c.json<AgentResponse>({ type: 'agent', unlocked: false, bankedPings: 0, nextPingInSec: 0 });
    }
    const agent = accrueAgent(await readAgent(scope, nowMs), nowMs);
    await writeJson(`${scope}:agent`, agent);
    const nextPingInSec = Math.max(
      0,
      Math.ceil((agent.lastTickMs + AGENT_TICK_MS - nowMs) / 1000),
    );
    return c.json<AgentResponse>({
      type: 'agent',
      unlocked: true,
      bankedPings: agent.bankedPings,
      nextPingInSec,
    });
  } catch (error) {
    console.error('API /agent error:', error);
    return c.json<ErrorResponse>(err('Could not load the Agent'), 400);
  }
});

api.post('/agent/ping', async (c) => {
  try {
    const { scope } = await getIdentity();
    const nowMs = Date.now();
    const progress = await readProgress(scope);
    if (!progress.agentUnlocked) {
      return c.json<AgentPingResponse>({ type: 'agent-ping', applied: false, bankedPings: 0 });
    }
    const agent = accrueAgent(await readAgent(scope, nowMs), nowMs);
    if (agent.bankedPings <= 0) {
      await writeJson(`${scope}:agent`, agent);
      return c.json<AgentPingResponse>({ type: 'agent-ping', applied: false, bankedPings: 0 });
    }
    const spent = { ...agent, bankedPings: agent.bankedPings - 1 };
    await writeJson(`${scope}:agent`, spent);
    return c.json<AgentPingResponse>({
      type: 'agent-ping',
      applied: true,
      bankedPings: spent.bankedPings,
    });
  } catch (error) {
    console.error('API /agent/ping error:', error);
    return c.json<ErrorResponse>(err('Could not spend an Agent ping'), 400);
  }
});

api.get('/merge', async (c) => {
  try {
    // Phase 4 owns THE MERGE finale. Until then this reports honestly:
    // how many modules are compiled, and that the finale is still locked.
    const { scope } = await getIdentity();
    const progress = await readProgress(scope);
    const compiled = progress.clearedEnvs.length;
    return c.json<MergeResponse>({
      type: 'merge',
      status: compiled >= ENVIRONMENTS_TOTAL ? 'ready' : 'locked',
      compiled,
      needed: ENVIRONMENTS_TOTAL,
    });
  } catch (error) {
    console.error('API /merge error:', error);
    return c.json<ErrorResponse>(err('Could not load the merge status'), 400);
  }
});
