import './index.css';

import { StrictMode, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { useCounter } from './hooks/useCounter';
import {
  ENVIRONMENTS,
  ENVIRONMENTS_TOTAL,
  MERGE_MIN_MODULES,
  generateLayout,
  hashString,
  manhattan,
  shuffledLines,
  utcTodayKey,
} from '../shared/envops';
import type {
  AgentPingResponse,
  AgentResponse,
  CampaignStats,
  EnvSpec,
  ErrorResponse,
  Layout,
  LayoutResponse,
  MergeResponse,
  MergeSubmitBody,
  MergeSubmitResponse,
  ProgressBody,
  ProgressResponse,
  StateResponse,
} from '../shared/envops';

// ---------------------------------------------------------------------------
// ENV//DevOps — Dec 6 build: THE MERGE finale (merge-finale-spec.md)
// All six Environments, same plain PING mechanic (Miles decided Dec 3:
// difficulty ramps on grid size and block count only — no wrinkles).
//   ENV 01 LOCALHOST   5x5 · 3 blocks · 15 bandwidth · 3-line compile · connect()
//   ENV 02 DEV         6x6 · 4 blocks · 16 bandwidth · 4-line compile · fetch(signal)
//   ENV 03 QA          6x6 · 5 blocks · 16 bandwidth · 5-line compile · test(all)
//   ENV 04 STAGING     7x7 · 5 blocks · 17 bandwidth · 6-line compile · stage(release)
//   ENV 05 PRODUCTION  8x8 · 6 blocks · 19 bandwidth · 7-line compile · deploy()
//   ENV 06 THE CLOUD   8x8 · 7 blocks · 21 bandwidth · 8-line compile · scale(global)
// Clearing ENV 03 unlocks A.G.E.N.T. (auto-pings spent from the server-
// banked pings that accrue 1 per 30 real minutes, cap 6). Clearing the
// last Environment unlocks THE MERGE: order the compiled modules into
// the pipeline (same first-wrong-line grammar as COMPILE), then the
// victory screen — TECHNOLOGY SAVED. The server validates the merge
// (POST /api/merge); the client never decides it alone. Cut-to-5
// fallback: flip MERGE_MIN_MODULES to 5 in shared/envops.ts and the
// finale runs with five modules (scale(global) drops).
// Bandwidths for Envs 4–6 are calibrated from the Dec 2 playtest
// (~2.5 pings/block + ~25% slack); they deliberately differ from design
// doc §3 (15/16/16), which would leave ENV 05–06 near-unwinnable.
// Persistence (Phase 3): the server is the source of truth for cleared
// Envs, streak, Agent unlock + banked pings — via /api/state, /api/progress
// and /api/agent. Layouts are date-seeded (UTC date + env id), generated
// server-side and prefetched; the shared generator is the offline fallback,
// so a failed fetch never bricks the game.
// Sound pass (v6.1, Miles's request, Dec 6): Web Audio synth bleeps, no
// audio assets — ping pitch follows the heat (COLD low, HOT high), a thud
// for an empty dig, an arpeggio for a recovered block, a bleep per line
// picked in COMPILE / THE MERGE, a buzz on compiler errors, chimes on a
// clear and on the victory screen. SOUND ON/OFF sits beside PING/DIG.
// Merge fix (v6.2, Dec 6): the merge tray now refreshes from the server
// every time THE MERGE opens, and a server rejection shows the server's
// own message — v6.1 validated a load-time snapshot against live server
// state and mislabeled the resulting 400 as SERVER UNREACHABLE.
// Merge entry fix (v6.3, Dec 6): the setup screen gains a RUN THE MERGE
// button once every required Environment is cleared — in v6.2 the only
// merge entry points lived on result screens, so a player who reloaded
// after clearing all six had no path back to the finale.
// ---------------------------------------------------------------------------

type Screen = 'setup' | 'search' | 'compile' | 'result' | 'merge' | 'victory';

type Mode = 'ping' | 'dig';

// Heat color for a latency reading: cold (far) -> hot (close).
const heatClass = (distance: number): string => {
  if (distance <= 0) return 'border-red-400/70 bg-red-500/25 text-red-200';
  if (distance <= 2) return 'border-amber-400/60 bg-amber-500/20 text-amber-200';
  if (distance <= 4) return 'border-teal-400/50 bg-teal-500/15 text-teal-200';
  return 'border-sky-400/50 bg-sky-500/15 text-sky-200';
};

const heatLabel = (distance: number): string => {
  if (distance <= 0) return 'HOT';
  if (distance <= 2) return 'WARM';
  if (distance <= 4) return 'COOL';
  return 'COLD';
};

// --- sound: Web Audio synth, zero audio assets -----------------------------
// Every sound is a tiny oscillator blip generated in code, so the game
// ships no audio files. Pitch follows the heat — the warmer the ping, the
// higher the note — so your ears triangulate along with the ring highlight.
type SfxKind =
  | 'cold'
  | 'cool'
  | 'warm'
  | 'hot'
  | 'dig'
  | 'found'
  | 'bleep'
  | 'error'
  | 'success'
  | 'agent'
  | 'victory';

const pingSfxKind = (distance: number): SfxKind => {
  if (distance <= 0) return 'hot';
  if (distance <= 2) return 'warm';
  if (distance <= 4) return 'cool';
  return 'cold';
};

type NoteSpec = {
  freq: number;
  endFreq?: number;
  type: OscillatorType;
  dur: number;
  gain: number;
  delay: number;
};

const NOTE_SEQUENCES: Record<SfxKind, NoteSpec[]> = {
  cold: [{ freq: 165, endFreq: 130, type: 'sine', dur: 0.1, gain: 0.5, delay: 0 }],
  cool: [{ freq: 262, type: 'sine', dur: 0.09, gain: 0.5, delay: 0 }],
  warm: [{ freq: 392, type: 'triangle', dur: 0.09, gain: 0.55, delay: 0 }],
  hot: [
    { freq: 622, type: 'square', dur: 0.06, gain: 0.3, delay: 0 },
    { freq: 932, type: 'square', dur: 0.09, gain: 0.3, delay: 0.06 },
  ],
  dig: [{ freq: 98, endFreq: 55, type: 'sawtooth', dur: 0.15, gain: 0.5, delay: 0 }],
  found: [
    { freq: 523, type: 'triangle', dur: 0.08, gain: 0.5, delay: 0 },
    { freq: 659, type: 'triangle', dur: 0.08, gain: 0.5, delay: 0.07 },
    { freq: 784, type: 'triangle', dur: 0.12, gain: 0.55, delay: 0.14 },
  ],
  bleep: [{ freq: 740, type: 'square', dur: 0.05, gain: 0.2, delay: 0 }],
  error: [{ freq: 147, endFreq: 110, type: 'sawtooth', dur: 0.18, gain: 0.4, delay: 0 }],
  success: [
    { freq: 440, type: 'triangle', dur: 0.09, gain: 0.5, delay: 0 },
    { freq: 554, type: 'triangle', dur: 0.09, gain: 0.5, delay: 0.08 },
    { freq: 659, type: 'triangle', dur: 0.09, gain: 0.5, delay: 0.16 },
    { freq: 880, type: 'triangle', dur: 0.16, gain: 0.55, delay: 0.24 },
  ],
  agent: [{ freq: 440, type: 'sine', dur: 0.28, gain: 0.3, delay: 0 }],
  victory: [
    { freq: 392, type: 'triangle', dur: 0.1, gain: 0.5, delay: 0 },
    { freq: 523, type: 'triangle', dur: 0.1, gain: 0.5, delay: 0.09 },
    { freq: 659, type: 'triangle', dur: 0.1, gain: 0.5, delay: 0.18 },
    { freq: 784, type: 'triangle', dur: 0.1, gain: 0.5, delay: 0.27 },
    { freq: 1047, type: 'triangle', dur: 0.22, gain: 0.55, delay: 0.36 },
  ],
};

let sharedAudioCtx: AudioContext | null = null;

const getAudioCtx = (): AudioContext | null => {
  try {
    if (typeof window === 'undefined') return null;
    const Ctor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!Ctor) return null;
    if (!sharedAudioCtx) sharedAudioCtx = new Ctor();
    if (sharedAudioCtx.state === 'suspended') void sharedAudioCtx.resume();
    return sharedAudioCtx;
  } catch {
    return null;
  }
};

const playSfx = (kind: SfxKind): void => {
  const ctx = getAudioCtx();
  if (!ctx) return;
  try {
    const master = ctx.createGain();
    master.gain.value = 0.16;
    master.connect(ctx.destination);
    const start = ctx.currentTime + 0.01;
    for (const note of NOTE_SEQUENCES[kind]) {
      const osc = ctx.createOscillator();
      const envelope = ctx.createGain();
      const t0 = start + note.delay;
      osc.type = note.type;
      osc.frequency.setValueAtTime(note.freq, t0);
      if (note.endFreq !== undefined) {
        osc.frequency.exponentialRampToValueAtTime(note.endFreq, t0 + note.dur);
      }
      envelope.gain.setValueAtTime(0.0001, t0);
      envelope.gain.exponentialRampToValueAtTime(note.gain, t0 + 0.012);
      envelope.gain.exponentialRampToValueAtTime(0.0001, t0 + note.dur);
      osc.connect(envelope);
      envelope.connect(master);
      osc.start(t0);
      osc.stop(t0 + note.dur + 0.05);
    }
  } catch {
    // Sound is garnish — it never breaks the game.
  }
};

// Grid columns per Environment size. Static class names (Tailwind scans
// source for literals), so a lookup map — never a computed `grid-cols-${n}`.
const GRID_COLS: Record<number, string> = {
  5: 'grid-cols-5',
  6: 'grid-cols-6',
  7: 'grid-cols-7',
  8: 'grid-cols-8',
};

const formatTime = (seconds: number): string => {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
};

const StatCell = ({
  label,
  value,
  accent = false,
}: {
  label: string;
  value: string;
  accent?: boolean;
}) => (
  <div className="flex flex-col items-center gap-1 px-3 py-2">
    <span className="font-mono text-[0.6rem] tracking-[0.25em] text-zinc-500">
      {label}
    </span>
    <span
      className={`font-mono text-sm font-bold tracking-widest ${
        accent ? 'text-teal-300' : 'text-zinc-300'
      }`}
    >
      {value}
    </span>
  </div>
);

type PingReading = { latency: number; agent?: boolean };

// The server's error shape ({ status: 'error', message }) — it carries no
// 'type' field, so it cannot be discriminated from the success shapes by
// 'type' alone; this guard checks the one field only it has.
const isErrorResponse = (value: unknown): value is ErrorResponse =>
  typeof value === 'object' &&
  value !== null &&
  (value as { status?: unknown }).status === 'error';

// Module-level helper: the React Compiler flags Date.now() as impure
// inside the component, so the clock read lives outside it.
function secondsSince(startedAt: number): number {
  return Math.max(1, Math.round((Date.now() - startedAt) / 1000));
}

export const App = () => {
  const { username, loading } = useCounter();

  // --- setup ---------------------------------------------------------------
  const [screen, setScreen] = useState<Screen>('setup');
  const [callsign, setCallsign] = useState('');
  const [callsignEdited, setCallsignEdited] = useState(false);

  // --- campaign state (server is the source of truth; local state is the
  //     offline fallback, so the game never bricks on a failed fetch) --------
  const [currentEnvId, setCurrentEnvId] = useState(1);
  const [clearedEnvs, setClearedEnvs] = useState<number[]>([]);
  const [agentUnlocked, setAgentUnlocked] = useState(false);
  const [justUnlockedAgent, setJustUnlockedAgent] = useState(false);
  const [serverStreak, setServerStreak] = useState<number | null>(null);
  const [serverBanked, setServerBanked] = useState(0);
  const [serverOnline, setServerOnline] = useState(false);
  const [serverLayouts, setServerLayouts] = useState<Record<number, Layout>>({});
  const [compileAttempts, setCompileAttempts] = useState(1);

  // --- THE MERGE (Dec 6 finale) -------------------------------------------
  // mergeModules: the compiled modules in pipeline order, from the server.
  // The tray shuffles them; the server validates the submitted order.
  const [mergeModules, setMergeModules] = useState<string[]>([]);
  const [mergeOrder, setMergeOrder] = useState<string[]>([]);
  const [mergeError, setMergeError] = useState<string | null>(null);
  const [mergeAttempts, setMergeAttempts] = useState(0);
  const [mergeHint, setMergeHint] = useState<string | null>(null);
  const [mergeDone, setMergeDone] = useState(false);
  const [campaign, setCampaign] = useState<CampaignStats | null>(null);
  const [mergeSubmitting, setMergeSubmitting] = useState(false);
  const mergeReady = clearedEnvs.length >= MERGE_MIN_MODULES;

  // The template tsconfig enables noUncheckedIndexedAccess, so indexed
  // lookups are typed as possibly undefined — narrow them once, here.
  const env: EnvSpec = ENVIRONMENTS[currentEnvId - 1] ?? (ENVIRONMENTS[0] as EnvSpec);
  const nextEnv: EnvSpec = ENVIRONMENTS[env.id] ?? env;

  // --- environment state -----------------------------------------------------
  // UTC date key: the server and every player derive the same day.
  const dateKey = useMemo(() => utcTodayKey(), []);
  // The server layout, when prefetched, wins; the shared generator is the
  // offline fallback and produces the identical layout for the same seed.
  const localLayout = useMemo(
    () => generateLayout(currentEnvId, dateKey),
    [currentEnvId, dateKey],
  );
  const serverLayout = serverLayouts[currentEnvId];
  const activeLayout =
    serverLayout && serverLayout.date === dateKey ? serverLayout : localLayout;
  const blockTiles = useMemo(() => activeLayout?.blocks ?? [], [activeLayout]);
  const trayOrder = useMemo(() => activeLayout?.trayOrder ?? [], [activeLayout]);
  // Which code line each block tile carries (seeded, not in true order).
  const blockLine = useMemo(() => {
    const map: Record<number, number> = {};
    blockTiles.forEach((tile, i) => {
      const line = trayOrder[i];
      if (line !== undefined) map[tile] = line;
    });
    return map;
  }, [blockTiles, trayOrder]);

  // The code line a recovered block carries, as display text.
  const lineForTile = (tile: number): string => {
    const idx = blockLine[tile];
    return idx === undefined ? '' : (env.lines[idx] ?? '');
  };

  const [bandwidthUsed, setBandwidthUsed] = useState(0);
  const [pinged, setPinged] = useState<Record<number, PingReading>>({});
  const [dugEmpty, setDugEmpty] = useState<number[]>([]);
  const [foundTiles, setFoundTiles] = useState<number[]>([]);
  const [compileOrder, setCompileOrder] = useState<number[]>([]);
  const [compileError, setCompileError] = useState<string | null>(null);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [mode, setMode] = useState<Mode>('ping');
  const [soundOn, setSoundOn] = useState(true);
  const soundOnRef = useRef(true);
  const sfx = (kind: SfxKind): void => {
    if (soundOnRef.current) playSfx(kind);
  };
  const toggleSound = (): void => {
    const next = !soundOn;
    setSoundOn(next);
    soundOnRef.current = next;
    if (next) playSfx('bleep');
  };
  const [notice, setNotice] = useState<string | null>(null);
  const [lastPing, setLastPing] = useState<{ tile: number; distance: number } | null>(null);
  const [agentPingDone, setAgentPingDone] = useState(false);

  // Derive the default callsign from the username during render.
  // (React's recommended replacement for syncing state in an effect.)
  if (username && !callsignEdited && callsign !== username) {
    setCallsign(username);
  }

  // Phase 3 sync: restore the save, the Agent's banked pings, and today's
  // server layouts. Any failure leaves local state untouched — the game
  // plays identically offline, it just does not persist that session.
  useEffect(() => {
    const sync = async () => {
      try {
        const res = await fetch('/api/state');
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as StateResponse;
        if (data.type !== 'state') throw new Error('Unexpected response');
        setClearedEnvs(data.state.clearedEnvs);
        setAgentUnlocked(data.state.agentUnlocked);
        setServerStreak(data.state.streak);
        setServerOnline(true);
      } catch (error) {
        console.error('Failed to load save state', error);
      }
      try {
        const res = await fetch('/api/agent');
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as AgentResponse;
        if (data.type === 'agent' && data.unlocked) {
          setServerBanked(data.bankedPings);
        }
      } catch (error) {
        console.error('Failed to load Agent state', error);
      }
      // THE MERGE status: whether the finale is done, and the campaign
      // receipts for the victory screen.
      try {
        const res = await fetch('/api/merge');
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as MergeResponse;
        if (data.type === 'merge') {
          setMergeModules(data.modules);
          setMergeDone(data.done);
          setCampaign(data.campaign);
        }
      } catch (error) {
        console.error('Failed to load merge status', error);
      }
      // Prefetch today's layouts so the server is the source of truth;
      // the shared generator below is the identical fallback.
      const today = utcTodayKey();
      for (const envId of [1, 2, 3, 4, 5, 6]) {
        try {
          const res = await fetch(`/api/layout?env=${envId}&date=${today}`);
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const data = (await res.json()) as LayoutResponse;
          if (data.type === 'layout') {
            setServerLayouts((prev) => ({ ...prev, [envId]: data.layout }));
          }
        } catch (error) {
          console.error(`Failed to prefetch layout for ENV 0${envId}`, error);
        }
      }
    };
    void sync();
  }, []);

  // A.G.E.N.T. auto-ping: once per shift, one free amber ping on an unprobed
  // rack, spent from the server-banked pings (1 per 30 real minutes, cap 6).
  // If the server is unreachable, the local once-per-shift ping still fires
  // so the game never degrades in the playtest.
  useEffect(() => {
    if (screen !== 'search' || !agentUnlocked || agentPingDone) return;
    const timer = setTimeout(() => {
      void (async () => {
        // Spend one banked ping on the server. No banked pings: the Agent
        // waits. Server unreachable: the local ping still fires.
        if (serverOnline) {
          try {
            const res = await fetch('/api/agent/ping', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({}),
            });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const data = (await res.json()) as AgentPingResponse;
            if (data.type === 'agent-ping' && !data.applied) {
              setAgentPingDone(true);
              setNotice(
                'A.G.E.N.T. has no pings banked yet — it earns one every 30 minutes while you are away.',
              );
              return;
            }
            setServerBanked(data.bankedPings);
          } catch (error) {
            console.error('Failed to spend an Agent ping', error);
          }
        }
        const candidates = Array.from({ length: env.size * env.size }, (_, i) => i).filter(
          (tile) =>
            pinged[tile] === undefined &&
            !foundTiles.includes(tile) &&
            !dugEmpty.includes(tile),
        );
        if (candidates.length === 0) {
          setAgentPingDone(true);
          return;
        }
        const tile = candidates[Math.floor(Math.random() * candidates.length)];
        if (tile === undefined) {
          setAgentPingDone(true);
          return;
        }
        const remaining = blockTiles.filter((t) => !foundTiles.includes(t));
        if (remaining.length === 0) {
          setAgentPingDone(true);
          return;
        }
        const nearest = Math.min(...remaining.map((t) => manhattan(tile, t, env.size)));
        const latency = 18 + 14 * nearest;
        setPinged((prev) => ({ ...prev, [tile]: { latency, agent: true } }));
        if (soundOnRef.current) playSfx('agent');
        setNotice(
          `A.G.E.N.T. AUTO-PING ${latency}ms — ${heatLabel(nearest)} (amber). Free — no bandwidth spent.`,
        );
        setAgentPingDone(true);
      })();
    }, 900);
    return () => clearTimeout(timer);
  }, [screen, agentUnlocked, agentPingDone, blockTiles, dugEmpty, env.size, foundTiles, pinged, serverOnline]);

  const shiftDate = new Date().toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });

  const canStart = callsign.trim().length > 0;
  const bandwidthLeft = env.bandwidth - bandwidthUsed;
  const allFound = foundTiles.length === env.blocks;
  const nextEnvId = [1, 2, 3, 4, 5, 6].find((id) => !clearedEnvs.includes(id)) ?? 1;

  const resetEnvironment = () => {
    setMode('ping');
    setLastPing(null);
    setBandwidthUsed(0);
    setPinged({});
    setDugEmpty([]);
    setFoundTiles([]);
    setCompileOrder([]);
    setCompileError(null);
    setNotice(null);
    setAgentPingDone(false);
    setCompileAttempts(1);
  };

  const startShift = (envId: number) => {
    setCurrentEnvId(envId);
    resetEnvironment();
    setJustUnlockedAgent(false);
    setStartedAt(Date.now());
    setScreen('search');
  };

  const handleTileClick = (tile: number) => {
    if (foundTiles.includes(tile) || dugEmpty.includes(tile)) return;
    if (foundTiles.length >= env.blocks) return; // all recovered: go COMPILE

    if (mode === 'ping') {
      const reading = pinged[tile];
      if (reading !== undefined) {
        // Direct hit: distance 0 means the block is on this tile. The tile
        // pulses and relabels as a DIG prompt — one tap extracts it.
        if (Math.round((reading.latency - 18) / 14) === 0) {
          setFoundTiles((prev) => [...prev, tile]);
          sfx('found');
          setNotice(
            `BLOCK RECOVERED — ${lineForTile(tile)} (${foundTiles.length + 1}/${env.blocks}). Old pings may be stale — fresh pings triangulate the next block.`,
          );
          return;
        }
        setNotice('Already pinged — switch to DIG mode to dig this rack.');
        return;
      }
      // PING: costs 1 bandwidth, returns latency to the nearest uncollected block.
      if (bandwidthUsed >= env.bandwidth) {
        sfx('error');
        setNotice('BANDWIDTH DEPLETED — reboot the shift to refill.');
        return;
      }
      const remaining = blockTiles.filter((t) => !foundTiles.includes(t));
      const nearest = Math.min(
        ...remaining.map((t) => manhattan(tile, t, env.size)),
      );
      const latency = 18 + 14 * nearest;
      setPinged((prev) => ({ ...prev, [tile]: { latency } }));
      setLastPing({ tile, distance: nearest });
      setBandwidthUsed((prev) => prev + 1);
      sfx(pingSfxKind(nearest));
      setNotice(
        nearest === 0
          ? 'DIRECT HIT — tap this rack again to extract the block.'
          : `PING ${latency}ms — ${heatLabel(nearest)}. The glowing ring is exactly ${nearest} step${
              nearest === 1 ? '' : 's'
            } away. ${nearest <= 2 ? 'Switch to DIG and dig a ring tile.' : 'Ping a ring tile to narrow it down.'}`,
      );
      return;
    }

    // DIG mode: free. Only reveals a block if one is actually there.
    if (blockTiles.includes(tile)) {
      setFoundTiles((prev) => [...prev, tile]);
      sfx('found');
      setNotice(
        `BLOCK RECOVERED — ${lineForTile(tile)} (${foundTiles.length + 1}/${env.blocks}). Old pings may be stale — fresh pings triangulate the next block.`,
      );
    } else {
      setDugEmpty((prev) => [...prev, tile]);
      sfx('dig');
      setNotice('DIG: empty rack. Nothing but dust and old cables.');
    }
  };

  const runCompile = () => {
    if (compileOrder.length < env.lines.length) {
      sfx('error');
      setCompileError(
        `Compiler: ${env.lines.length - compileOrder.length} block(s) missing from the sequence.`,
      );
      return;
    }
    const firstWrong = compileOrder.findIndex((line, i) => line !== i);
    if (firstWrong === -1) {
      const seconds = startedAt ? secondsSince(startedAt) : elapsedSec;
      setElapsedSec(seconds);
      setClearedEnvs((prev) =>
        prev.includes(env.id) ? prev : [...prev, env.id],
      );
      if (env.id === 3 && !agentUnlocked) {
        setAgentUnlocked(true);
        setJustUnlockedAgent(true);
      }
      // Phase 3: persist the clear. Fire-and-forget — the local result
      // card already shows, and a failed save never blocks the game.
      const body: ProgressBody = {
        envId: env.id,
        date: dateKey,
        pingsUsed: bandwidthUsed,
        timeSec: seconds,
        compileAttempts,
      };
      void (async () => {
        try {
          const res = await fetch('/api/progress', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
          });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const data = (await res.json()) as ProgressResponse;
          if (data.type === 'progress') {
            setClearedEnvs(data.state.clearedEnvs);
            setAgentUnlocked(data.state.agentUnlocked);
            setServerStreak(data.state.streak);
          }
        } catch (error) {
          console.error('Failed to save progress', error);
        }
      })();
      sfx('success');
      setCompileError(null);
      setScreen('result');
      return;
    }
    setCompileAttempts((prev) => prev + 1);
    const expectedLine = env.lines[firstWrong] ?? '';
    const gotIdx = compileOrder[firstWrong];
    const gotLine = gotIdx === undefined ? '' : (env.lines[gotIdx] ?? '');
    sfx('error');
    setCompileError(
      `Line ${firstWrong + 1}: expected '${expectedLine}' — got '${gotLine}'.`,
    );
  };

  // THE MERGE tray: the compiled modules, shuffled so the tray never
  // deals the true pipeline order — the same rule as the COMPILE tray.
  const mergeTray = useMemo(() => {
    if (mergeModules.length === 0) return [];
    const order = shuffledLines(hashString(`${dateKey}:merge`), mergeModules.length);
    return order
      .map((i) => mergeModules[i])
      .filter((m): m is string => m !== undefined);
  }, [mergeModules, dateKey]);

  // Submit the merge. The server validates the order and returns the
  // first conflict — the client never decides the merge alone.
  const runMerge = () => {
    if (mergeOrder.length < mergeModules.length) {
      sfx('error');
      setMergeError(
        `MERGE: ${mergeModules.length - mergeOrder.length} module(s) missing from the pipeline.`,
      );
      return;
    }
    setMergeSubmitting(true);
    const body: MergeSubmitBody = { order: mergeOrder };
    void (async () => {
      try {
        const res = await fetch('/api/merge', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        const parsed: unknown = await res.json().catch(() => null);
        // A 400 from the server is a real answer (the finale is locked, or
        // the tray drifted from the server's compiled count) — surface its
        // message instead of mislabeling it as a network failure.
        if (isErrorResponse(parsed)) {
          sfx('error');
          setMergeError(
            `MERGE REJECTED — ${parsed.message}. Reload the post to resync, then try again.`,
          );
          return;
        }
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = parsed as MergeSubmitResponse | null;
        if (data === null || data.type !== 'merge-submit') {
          throw new Error('Unexpected response');
        }
        if (data.success) {
          sfx('victory');
          setMergeDone(true);
          setMergeError(null);
          setMergeHint(null);
          // Refresh the campaign receipts for the victory screen.
          try {
            const statusRes = await fetch('/api/merge');
            if (statusRes.ok) {
              const status = (await statusRes.json()) as MergeResponse;
              if (status.type === 'merge') setCampaign(status.campaign);
            }
          } catch (error) {
            console.error('Failed to refresh merge status', error);
          }
          setScreen('victory');
          return;
        }
        // A conflict is information, same as COMPILE — no punishment.
        sfx('error');
        const attempts = mergeAttempts + 1;
        setMergeAttempts(attempts);
        const slot = (data.conflictAt ?? 0) + 1;
        setMergeError(
          `MERGE CONFLICT — Slot ${slot}: expected '${data.expected ?? ''}' — got '${data.got ?? ''}'.`,
        );
        // The Agent's one assist, after two misses: it names the correct
        // module for the slot the player got wrong. It never solves the
        // merge — the finale belongs to the player.
        if (attempts >= 2 && data.expected) {
          setMergeHint(
            `A.G.E.N.T. HINT — Slot ${slot} is '${data.expected}'. One hint, then it's all you.`,
          );
        }
      } catch (error) {
        console.error('Failed to submit the merge', error);
        sfx('error');
        setMergeError('MERGE SERVER UNREACHABLE — the App is still yours to build. Try again.');
      } finally {
        setMergeSubmitting(false);
      }
    })();
  };

  const startMerge = () => {
    setMergeOrder([]);
    setMergeError(null);
    setMergeHint(null);
    setMergeAttempts(0);
    setScreen('merge');
    // Refresh the finale state so the tray matches the server's live
    // compiled count — the load-time snapshot goes stale when the player
    // clears an Environment in the same session they attempt the merge.
    void (async () => {
      try {
        const res = await fetch('/api/merge');
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as MergeResponse;
        if (data.type === 'merge') {
          setMergeModules(data.modules);
          setMergeDone(data.done);
          setCampaign(data.campaign);
        }
      } catch (error) {
        console.error('Failed to refresh merge status', error);
      }
    })();
  };

  const hintText =
    bandwidthUsed === 0 && foundTiles.length === 0
      ? 'PING mode: tap a rack to ping it. The glowing ring marks the tiles exactly that far away. Switch to DIG to dig one.'
      : allFound
        ? 'All blocks recovered. Head to COMPILE and put the code in order.'
        : mode === 'ping'
          ? 'Hot = close. Ping a glowing ring tile to narrow it down, then switch to DIG.'
          : 'DIG mode: tap a rack to dig it. Blind digs are free — but only a block pays out.';

  return (
    <div className="relative flex min-h-screen flex-col items-center justify-center gap-6 overflow-hidden bg-zinc-950 px-4 py-8 text-zinc-100">
      {/* server-room grid backdrop */}
      <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(rgba(94,234,212,0.05)_1px,transparent_1px),linear-gradient(90deg,rgba(94,234,212,0.05)_1px,transparent_1px)] bg-[size:28px_28px]" />

      <header className="relative flex flex-col items-center gap-2 text-center">
        <span className="font-mono text-[0.65rem] tracking-[0.4em] text-teal-300">
          INCOMING TRANSMISSION // ALL SERVERS DARK
        </span>
        <h1 className="bg-gradient-to-b from-zinc-50 via-zinc-300 to-zinc-500 bg-clip-text font-serif text-5xl font-bold tracking-tight text-transparent drop-shadow-[0_0_18px_rgba(94,234,212,0.35)] md:text-6xl">
          ENV<span className="text-teal-300">//</span>DevOps
        </h1>
        <p className="max-w-md text-sm text-zinc-400">
          The world's servers went dark. Search the Environments, rebuild the
          code, merge the App — and save Technology itself.
        </p>
      </header>

      {screen === 'setup' && (
        <main className="relative flex w-full max-w-md flex-col gap-5 rounded-lg border border-teal-400/25 bg-zinc-900/80 p-5">
          <h2 className="font-mono text-sm font-bold tracking-[0.3em] text-zinc-200">
            SETUP YOUR DEVOP
          </h2>

          <label className="flex flex-col gap-2">
            <span className="font-mono text-[0.65rem] tracking-[0.25em] text-zinc-500">
              OPERATOR CALLSIGN
            </span>
            <input
              className="rounded border border-zinc-700 bg-black/40 px-3 py-2 font-mono text-sm tracking-wider text-teal-100 outline-none transition-colors placeholder:text-zinc-600 focus:border-teal-300"
              value={callsign}
              placeholder={loading ? 'IDENTIFYING OPERATOR…' : 'ENTER CALLSIGN'}
              onChange={(event) => {
                setCallsign(event.target.value);
                setCallsignEdited(true);
              }}
              maxLength={24}
            />
          </label>

          <div className="flex items-stretch justify-between divide-x divide-zinc-800 rounded border border-zinc-800 bg-black/30">
            <StatCell label="STREAK" value={serverStreak === null ? '—' : String(serverStreak)} />
            <StatCell label="ENVIRONMENTS" value={`${clearedEnvs.length}/${ENVIRONMENTS_TOTAL}`} />
            <StatCell
              label="AGENT"
              value={
                agentUnlocked
                  ? serverBanked > 0
                    ? `ONLINE · ${serverBanked}`
                    : 'ONLINE'
                  : 'LOCKED'
              }
              accent={agentUnlocked}
            />
          </div>

          {agentUnlocked && serverBanked > 0 && (
            <p className="text-center font-mono text-[0.65rem] tracking-[0.2em] text-amber-300">
              A.G.E.N.T. BANKED {serverBanked} PING{serverBanked === 1 ? '' : 'S'} WHILE YOU WERE
              AWAY — ONE FIRES FREE NEXT SHIFT
            </p>
          )}

          {/* pipeline progress: all six Environments playable */}
          <div className="flex flex-col gap-1">
            <div className="flex items-center justify-between gap-1">
              {[1, 2, 3, 4, 5, 6].map((id) => {
                const cleared = clearedEnvs.includes(id);
                const isNext = id === nextEnvId;
                return (
                  <div
                    key={id}
                    className={`flex h-8 flex-1 items-center justify-center rounded border font-mono text-xs font-bold ${
                      cleared
                        ? 'border-teal-300 bg-teal-400/30 text-teal-100'
                        : isNext
                          ? 'border-teal-400/60 bg-zinc-900 text-teal-300'
                          : 'border-zinc-700 bg-zinc-900 text-zinc-500'
                    }`}
                  >
                    {`0${id}`}
                  </div>
                );
              })}
            </div>
            <span className="text-center font-mono text-[0.6rem] tracking-[0.25em] text-zinc-600">
              PIPELINE // SIX ENVIRONMENTS — THE MERGE AWAITS
            </span>
          </div>

          {mergeDone && (
            <div className="rounded border border-teal-300/60 bg-teal-400/10 px-4 py-3 text-center">
              <span className="font-mono text-[0.65rem] tracking-[0.25em] text-teal-300">
                THE APP — ONLINE
              </span>
              <p className="mt-1 text-sm text-zinc-300">
                You rebuilt the App. Every server, everywhere, is back online.
              </p>
              <button
                className="mt-2 font-mono text-[0.65rem] tracking-[0.25em] text-teal-200 underline transition-colors hover:text-teal-100"
                onClick={() => setScreen('victory')}
              >
                VIEW VICTORY →
              </button>
            </div>
          )}

          {!mergeDone && clearedEnvs.length >= MERGE_MIN_MODULES && (
            <button
              className="rounded border border-teal-300 bg-teal-400/20 px-8 py-3 font-mono text-sm font-bold tracking-[0.25em] text-teal-100 shadow-[0_0_18px_rgba(94,234,212,0.35)] transition-colors hover:bg-teal-400/30"
              onClick={startMerge}
            >
              RUN THE MERGE — BUILD THE APP
            </button>
          )}

          <button
            className="rounded bg-teal-400 px-8 py-3 font-mono text-sm font-bold tracking-[0.25em] text-zinc-950 transition-colors hover:bg-teal-300 disabled:cursor-not-allowed disabled:opacity-40"
            onClick={() => startShift(nextEnvId)}
            disabled={!canStart}
          >
            START SHIFT — ENV 0{nextEnvId}
          </button>
          <span className="text-center font-mono text-[0.65rem] tracking-[0.25em] text-zinc-600">
            SHIFT DATE // {shiftDate.toUpperCase()}
          </span>
        </main>
      )}

      {screen === 'search' && (
        <main className="relative flex w-full max-w-md flex-col gap-4 rounded-lg border border-teal-400/25 bg-zinc-900/80 p-5">
          <div className="flex items-baseline justify-between">
            <h2 className="font-mono text-sm font-bold tracking-[0.3em] text-zinc-200">
              ENV 0{env.id} // {env.name}
            </h2>
            <span className="font-mono text-[0.65rem] tracking-[0.25em] text-teal-300">
              BLOCKS {foundTiles.length}/{env.blocks}
            </span>
          </div>

          {/* bandwidth meter */}
          <div className="flex flex-col gap-1">
            <div className="flex justify-between font-mono text-[0.65rem] tracking-[0.25em] text-zinc-500">
              <span>BANDWIDTH</span>
              <span>
                {bandwidthLeft}/{env.bandwidth}
              </span>
            </div>
            <div className="flex gap-1">
              {Array.from({ length: env.bandwidth }, (_, i) => (
                <div
                  key={i}
                  className={`h-2 flex-1 rounded-sm ${
                    i < bandwidthLeft ? 'bg-teal-400' : 'bg-zinc-800'
                  }`}
                />
              ))}
            </div>
          </div>

          {/* mode toggle */}
          <div className="flex gap-2">
            <button
              className={`flex-1 rounded px-4 py-2 font-mono text-sm font-bold tracking-[0.25em] transition-colors ${
                mode === 'ping'
                  ? 'bg-teal-400 text-zinc-950'
                  : 'border border-zinc-700 text-zinc-400 hover:border-teal-400/60 hover:text-teal-200'
              }`}
              onClick={() => setMode('ping')}
            >
              PING
            </button>
            <button
              className={`flex-1 rounded px-4 py-2 font-mono text-sm font-bold tracking-[0.25em] transition-colors ${
                mode === 'dig'
                  ? 'bg-teal-400 text-zinc-950'
                  : 'border border-zinc-700 text-zinc-400 hover:border-teal-400/60 hover:text-teal-200'
              }`}
              onClick={() => setMode('dig')}
            >
              DIG
            </button>
            <button
              className={`rounded px-3 py-2 font-mono text-sm font-bold tracking-[0.2em] transition-colors ${
                soundOn
                  ? 'border border-teal-400/60 text-teal-200'
                  : 'border border-zinc-700 text-zinc-500 hover:text-zinc-300'
              }`}
              onClick={toggleSound}
            >
              {soundOn ? 'SOUND ON' : 'SOUND OFF'}
            </button>
          </div>

          {/* rack grid */}
          <div className={`grid gap-2 ${GRID_COLS[env.size] ?? 'grid-cols-6'}`}>
            {Array.from({ length: env.size * env.size }, (_, tile) => {
              const isFound = foundTiles.includes(tile);
              const isDug = dugEmpty.includes(tile);
              const reading = pinged[tile];
              const isPinged = reading !== undefined;
              const distance = isPinged
                ? Math.round((reading.latency - 18) / 14)
                : null;
              const onRing =
                lastPing !== null &&
                !isFound &&
                !isDug &&
                !isPinged &&
                manhattan(tile, lastPing.tile, env.size) === lastPing.distance;
              const isFirstPingHint =
                bandwidthUsed === 0 && tile === Math.floor((env.size * env.size) / 2);
              return (
                <button
                  key={tile}
                  onClick={() => handleTileClick(tile)}
                  disabled={isFound || isDug}
                  className={`flex aspect-square flex-col items-center justify-center rounded border font-mono text-[0.65rem] leading-tight transition-colors ${
                    isFound
                      ? 'border-teal-300 bg-teal-400/30 text-teal-100 shadow-[0_0_12px_rgba(94,234,212,0.4)]'
                      : isDug
                        ? 'border-zinc-800 bg-zinc-900 text-zinc-600'
                        : isPinged && reading.agent
                          ? 'border-amber-400/70 bg-amber-500/25 text-amber-200'
                          : isPinged
                            ? heatClass(distance ?? 99)
                            : onRing
                              ? 'border-teal-300 bg-teal-500/20 text-teal-100 ring-1 ring-teal-300/70'
                              : isFirstPingHint
                              ? 'animate-pulse border-teal-300 bg-zinc-900 text-zinc-400'
                              : 'border-zinc-700 bg-zinc-900 text-zinc-500 hover:border-teal-400/60 hover:text-zinc-300'
                  }`}
                >
                  {isFound ? (
                    <span className="text-sm font-bold">&lt;/&gt;</span>
                  ) : isDug ? (
                    <span>×</span>
                  ) : isPinged && distance === 0 ? (
                    <span className="animate-pulse text-sm font-bold">DIG</span>
                  ) : isPinged ? (
                    <>
                      <span className="font-bold">{reading.latency}ms</span>
                      <span className="text-[0.55rem] tracking-widest">
                        {reading.agent ? 'AUTO' : heatLabel(distance ?? 99)}
                      </span>
                    </>
                  ) : (
                    <span className="text-zinc-600">·</span>
                  )}
                </button>
              );
            })}
          </div>

          <p className="min-h-[2.5rem] text-center font-mono text-[0.7rem] leading-relaxed text-zinc-400">
            {notice ?? hintText}
          </p>

          {allFound ? (
            <button
              className="rounded bg-teal-400 px-8 py-3 font-mono text-sm font-bold tracking-[0.25em] text-zinc-950 transition-colors hover:bg-teal-300"
              onClick={() => {
                setCompileError(null);
                setScreen('compile');
              }}
            >
              PROCEED TO COMPILE
            </button>
          ) : bandwidthLeft === 0 ? (
            <button
              className="rounded border border-amber-400/60 px-8 py-3 font-mono text-sm font-bold tracking-[0.25em] text-amber-200 transition-colors hover:border-amber-300"
              onClick={() => {
                resetEnvironment();
                setNotice('SHIFT REBOOTED — bandwidth refilled (prototype).');
              }}
            >
              REBOOT SHIFT
            </button>
          ) : null}

          <div className="rounded border border-zinc-800 bg-black/30 px-4 py-3">
            <span className="font-mono text-[0.65rem] tracking-[0.25em] text-zinc-500">
              A.G.E.N.T. // AUTONOMOUS GENERATIVE ENVIRONMENT TECHNICIAN
            </span>
            <p className="mt-1 font-mono text-sm font-bold tracking-widest text-zinc-300">
              {agentUnlocked
                ? 'STATUS: ONLINE — 1 AUTO-PING PER SHIFT · BANKS 1 EVERY 30 MIN'
                : 'STATUS: LOCKED — CLEAR ENV 03 TO UNLOCK'}
            </p>
          </div>

          <button
            className="font-mono text-[0.65rem] tracking-[0.25em] text-zinc-600 transition-colors hover:text-zinc-300"
            onClick={() => setScreen('setup')}
          >
            ← ABANDON SHIFT
          </button>
        </main>
      )}

      {screen === 'compile' && (
        <main className="relative flex w-full max-w-md flex-col gap-4 rounded-lg border border-teal-400/25 bg-zinc-900/80 p-5">
          <div className="flex items-baseline justify-between">
            <h2 className="font-mono text-sm font-bold tracking-[0.3em] text-zinc-200">
              COMPILE // {env.module}
            </h2>
            <span className="font-mono text-[0.65rem] tracking-[0.25em] text-teal-300">
              {env.flavor.toUpperCase()}
            </span>
          </div>

          <p className="text-sm leading-relaxed text-zinc-400">
            Order the recovered blocks into working code. Tap a block to move
            it between the tray and the sequence — the compiler will tell you
            the first line you got wrong.
          </p>

          {/* sequence under construction */}
          <div className="flex flex-col gap-2">
            {compileOrder.length === 0 && (
              <div className="rounded border border-dashed border-zinc-700 px-3 py-4 text-center font-mono text-[0.7rem] tracking-widest text-zinc-600">
                SEQUENCE EMPTY — TAP BLOCKS BELOW TO ADD THEM
              </div>
            )}
            {compileOrder.map((line, i) => (
              <button
                key={`seq-${line}`}
                onClick={() => {
                  sfx('bleep');
                  setCompileOrder((prev) => prev.filter((l) => l !== line));
                }}
                className="rounded border border-teal-400/50 bg-teal-400/10 px-3 py-2 text-left font-mono text-sm text-teal-100 transition-colors hover:border-teal-300"
              >
                <span className="mr-2 text-zinc-500">{i + 1}.</span>
                {env.lines[line]}
              </button>
            ))}
          </div>

          {/* tray */}
          <div className="flex flex-col gap-2 border-t border-zinc-800 pt-3">
            <span className="font-mono text-[0.65rem] tracking-[0.25em] text-zinc-500">
              BLOCK TRAY
            </span>
            {trayOrder
              .filter((line) => !compileOrder.includes(line))
              .map((line) => (
                <button
                  key={`tray-${line}`}
                  onClick={() => {
                    sfx('bleep');
                    setCompileOrder((prev) => [...prev, line]);
                  }}
                  className="rounded border border-zinc-700 bg-zinc-900 px-3 py-2 text-left font-mono text-sm text-zinc-300 transition-colors hover:border-teal-400/60 hover:text-teal-100"
                >
                  {env.lines[line]}
                </button>
              ))}
          </div>

          {compileError && (
            <p className="rounded border border-red-400/50 bg-red-500/10 px-3 py-2 font-mono text-[0.75rem] leading-relaxed text-red-200">
              {compileError}
            </p>
          )}

          <button
            className="rounded bg-teal-400 px-8 py-3 font-mono text-sm font-bold tracking-[0.25em] text-zinc-950 transition-colors hover:bg-teal-300"
            onClick={runCompile}
          >
            COMPILE
          </button>

          <button
            className="font-mono text-[0.65rem] tracking-[0.25em] text-zinc-600 transition-colors hover:text-zinc-300"
            onClick={() => setScreen('search')}
          >
            ← BACK TO SEARCH
          </button>
        </main>
      )}

      {screen === 'merge' && (
        <main className="relative flex w-full max-w-md flex-col gap-4 rounded-lg border border-teal-400/25 bg-zinc-900/80 p-5">
          <div className="flex items-baseline justify-between">
            <h2 className="font-mono text-sm font-bold tracking-[0.3em] text-zinc-200">
              THE MERGE // THE APP
            </h2>
            <span className="font-mono text-[0.65rem] tracking-[0.25em] text-teal-300">
              {mergeModules.length} MODULES
            </span>
          </div>

          <p className="text-sm leading-relaxed text-zinc-400">
            You already know the answer — the Environments <em>are</em> the
            pipeline, in order. Tap a module to add it to the pipeline, tap
            it again to take it out. The compiler will tell you the first
            slot you got wrong.
          </p>

          {/* pipeline under construction */}
          <div className="flex flex-col gap-2">
            {mergeOrder.length === 0 && (
              <div className="rounded border border-dashed border-zinc-700 px-3 py-4 text-center font-mono text-[0.7rem] tracking-widest text-zinc-600">
                PIPELINE EMPTY — TAP MODULES BELOW TO ADD THEM
              </div>
            )}
            {mergeOrder.map((module, i) => (
              <button
                key={`pipe-${module}`}
                onClick={() => {
                  sfx('bleep');
                  setMergeOrder((prev) => prev.filter((m) => m !== module));
                }}
                className="rounded border border-teal-400/50 bg-teal-400/10 px-3 py-2 text-left font-mono text-sm text-teal-100 transition-colors hover:border-teal-300"
              >
                <span className="mr-2 text-zinc-500">{i + 1}.</span>
                {module}
              </button>
            ))}
          </div>

          {/* module tray */}
          <div className="flex flex-col gap-2 border-t border-zinc-800 pt-3">
            <span className="font-mono text-[0.65rem] tracking-[0.25em] text-zinc-500">
              MODULE TRAY
            </span>
            {mergeTray
              .filter((module) => !mergeOrder.includes(module))
              .map((module) => (
                <button
                  key={`tray-${module}`}
                  onClick={() => {
                    sfx('bleep');
                    setMergeOrder((prev) => [...prev, module]);
                  }}
                  className="rounded border border-zinc-700 bg-zinc-900 px-3 py-2 text-left font-mono text-sm text-zinc-300 transition-colors hover:border-teal-400/60 hover:text-teal-100"
                >
                  {module}
                </button>
              ))}
          </div>

          {mergeError && (
            <p className="rounded border border-red-400/50 bg-red-500/10 px-3 py-2 font-mono text-[0.75rem] leading-relaxed text-red-200">
              {mergeError}
            </p>
          )}

          {mergeHint && (
            <p className="rounded border border-amber-400/60 bg-amber-500/10 px-3 py-2 font-mono text-[0.75rem] leading-relaxed text-amber-200">
              {mergeHint}
            </p>
          )}

          <button
            className="rounded bg-teal-400 px-8 py-3 font-mono text-sm font-bold tracking-[0.25em] text-zinc-950 transition-colors hover:bg-teal-300 disabled:cursor-not-allowed disabled:opacity-40"
            onClick={runMerge}
            disabled={mergeSubmitting}
          >
            {mergeSubmitting ? 'MERGING…' : 'MERGE'}
          </button>

          <button
            className="font-mono text-[0.65rem] tracking-[0.25em] text-zinc-600 transition-colors hover:text-zinc-300"
            onClick={() => setScreen('result')}
          >
            ← BACK TO RESULT
          </button>
        </main>
      )}

      {screen === 'victory' && (
        <main className="relative flex w-full max-w-md flex-col gap-4 rounded-lg border border-teal-400/25 bg-zinc-900/80 p-5 text-center">
          <span className="font-mono text-[0.65rem] tracking-[0.4em] text-teal-300">
            ALL SERVERS RESPONDING
          </span>
          <h2 className="bg-gradient-to-b from-zinc-50 via-zinc-300 to-zinc-500 bg-clip-text font-serif text-4xl font-bold tracking-tight text-transparent drop-shadow-[0_0_18px_rgba(94,234,212,0.35)]">
            TECHNOLOGY SAVED.
          </h2>
          <p className="text-sm text-zinc-400">
            You rebuilt the App. Every server, everywhere, is back online.
          </p>

          {/* the world coming back: the grid lights up row by row */}
          <div className="mx-auto grid w-full max-w-[240px] grid-cols-8 gap-1">
            {Array.from({ length: 64 }, (_, i) => (
              <div
                key={i}
                className="aspect-square animate-pulse rounded-sm bg-teal-400/70"
                style={{ animationDelay: `${Math.floor(i / 8) * 220}ms` }}
              />
            ))}
          </div>
          {/* dot-grid world map reconnecting */}
          <div className="mx-auto flex w-full max-w-[240px] flex-col gap-1.5">
            {[5, 9, 12, 12, 10, 6].map((count, row) => (
              <div key={row} className="flex justify-center gap-1.5">
                {Array.from({ length: count }, (_, i) => (
                  <span
                    key={i}
                    className="h-1.5 w-1.5 animate-pulse rounded-full bg-teal-300/80"
                    style={{ animationDelay: `${(row * 2 + i) * 90}ms` }}
                  />
                ))}
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-stretch justify-center divide-x divide-zinc-800 rounded border border-zinc-800 bg-black/30">
            <StatCell
              label="DAYS PLAYED"
              value={campaign ? String(campaign.daysPlayed) : '—'}
            />
            <StatCell
              label="TOTAL PINGS"
              value={campaign ? String(campaign.totalPings) : '—'}
              accent
            />
            <StatCell
              label="BEST TIME"
              value={
                campaign && campaign.bestTimeSec !== null
                  ? formatTime(campaign.bestTimeSec)
                  : '—'
              }
            />
            <StatCell
              label="STREAK"
              value={campaign ? String(campaign.streak) : '—'}
            />
            <StatCell
              label="AGENT BANKED"
              value={campaign ? String(campaign.agentBanked) : '—'}
            />
            <StatCell
              label="AGENT SPENT"
              value={campaign ? String(campaign.agentSpent) : '—'}
            />
          </div>

          <p className="text-sm leading-relaxed text-zinc-400">
            Operator <span className="font-mono text-teal-200">{callsign}</span>{' '}
            merged {mergeModules.length} modules in {mergeAttempts + 1}{' '}
            {mergeAttempts + 1 === 1 ? 'attempt' : 'attempts'}. Post your
            victory in the comments — how many merges did it take you?
          </p>

          <button
            className="rounded bg-teal-400 px-8 py-3 font-mono text-sm font-bold tracking-[0.25em] text-zinc-950 transition-colors hover:bg-teal-300"
            onClick={() => setScreen('setup')}
          >
            ← RETURN TO SETUP
          </button>
        </main>
      )}

      {screen === 'result' && (
        <main className="relative flex w-full max-w-md flex-col gap-4 rounded-lg border border-teal-400/25 bg-zinc-900/80 p-5 text-center">
          <h2 className="font-mono text-sm font-bold tracking-[0.3em] text-teal-300">
            ENV 0{env.id} // {env.name} — COMPILED
          </h2>
          <p className="font-serif text-2xl text-zinc-100">
            {env.module} is back online.
          </p>
          <p className="text-sm text-zinc-400">{env.flavor}</p>

          {justUnlockedAgent && (
            <div className="rounded border border-amber-400/60 bg-amber-500/10 px-4 py-3">
              <span className="font-mono text-[0.65rem] tracking-[0.25em] text-amber-300">
                A.G.E.N.T. UNLOCKED
              </span>
              <p className="mt-1 text-sm leading-relaxed text-amber-100">
                Your Agent now auto-pings one rack per shift — free. It banks
                one ping every 30 minutes while you're away, up to 6.
              </p>
            </div>
          )}

          <div className="flex items-stretch justify-between divide-x divide-zinc-800 rounded border border-zinc-800 bg-black/30">
            <StatCell label="PINGS USED" value={`${bandwidthUsed}`} accent />
            <StatCell label="BANDWIDTH LEFT" value={`${bandwidthLeft}`} />
            <StatCell label="TIME" value={formatTime(elapsedSec)} />
          </div>

          <p className="text-sm leading-relaxed text-zinc-400">
            Operator <span className="font-mono text-teal-200">{callsign}</span>{' '}
            recovered the <span className="font-mono">{env.module}</span>{' '}
            module. Post your result in the comments — how many pings did it
            take you?
          </p>

          {env.id < 6 ? (
            <div className="rounded border border-zinc-800 bg-black/30 px-4 py-3 text-left">
              <span className="font-mono text-[0.65rem] tracking-[0.25em] text-zinc-500">
                NEXT // ENV 0{nextEnv.id}{' '}
                {nextEnv.name} —{' '}
                {nextEnv.module}
              </span>
              <p className="mt-1 text-sm text-zinc-400">
                {nextEnv.flavor} Same DevOp, bigger grid.
              </p>
            </div>
          ) : null}

          {mergeDone ? (
            <div className="rounded border border-teal-300/60 bg-teal-400/10 px-4 py-3 text-left">
              <span className="font-mono text-[0.65rem] tracking-[0.25em] text-teal-300">
                THE APP — ONLINE
              </span>
              <p className="mt-1 text-sm text-zinc-300">
                The merge is done. Technology is saved.
              </p>
            </div>
          ) : mergeReady ? (
            <div className="rounded border border-teal-300/60 bg-teal-400/10 px-4 py-3 text-left">
              <span className="font-mono text-[0.65rem] tracking-[0.25em] text-teal-300">
                ALL MODULES COMPILED — THE MERGE IS READY
              </span>
              <p className="mt-1 text-sm text-zinc-300">
                {mergeModules.join(', ')} — {mergeModules.length} modules, one
                App. Order them into the pipeline and bring the world back
                online.
              </p>
            </div>
          ) : (
            <div className="rounded border border-zinc-800 bg-black/30 px-4 py-3 text-left">
              <span className="font-mono text-[0.65rem] tracking-[0.25em] text-zinc-500">
                THE MERGE // {clearedEnvs.length}/{MERGE_MIN_MODULES} MODULES
              </span>
              <p className="mt-1 text-sm text-zinc-400">
                Compile every Environment and the merge unlocks.
              </p>
            </div>
          )}

          {env.id < 6 ? (
            <button
              className="rounded bg-teal-400 px-8 py-3 font-mono text-sm font-bold tracking-[0.25em] text-zinc-950 transition-colors hover:bg-teal-300"
              onClick={() => startShift(env.id + 1)}
            >
              PROCEED TO ENV 0{env.id + 1}
            </button>
          ) : null}
          {mergeReady && !mergeDone ? (
            <button
              className="rounded bg-teal-400 px-8 py-3 font-mono text-sm font-bold tracking-[0.25em] text-zinc-950 transition-colors hover:bg-teal-300"
              onClick={startMerge}
            >
              MERGE THE APP
            </button>
          ) : null}
          {mergeDone ? (
            <button
              className="rounded bg-teal-400 px-8 py-3 font-mono text-sm font-bold tracking-[0.25em] text-zinc-950 transition-colors hover:bg-teal-300"
              onClick={() => setScreen('victory')}
            >
              VIEW VICTORY
            </button>
          ) : null}
          <button
            className="rounded border border-zinc-700 px-8 py-3 font-mono text-sm font-bold tracking-[0.25em] text-zinc-300 transition-colors hover:border-teal-300 hover:text-teal-200"
            onClick={() => startShift(env.id)}
          >
            REPLAY ENV 0{env.id}
          </button>
          <button
            className="font-mono text-[0.65rem] tracking-[0.25em] text-zinc-600 transition-colors hover:text-zinc-300"
            onClick={() => setScreen('setup')}
          >
            ← RETURN TO SETUP
          </button>
        </main>
      )}

      <footer className="relative font-mono text-[0.65rem] tracking-[0.3em] text-zinc-600">
        A DAILY GAME // A NEW ENVIRONMENT EVERY DAY
      </footer>
    </div>
  );
};

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
