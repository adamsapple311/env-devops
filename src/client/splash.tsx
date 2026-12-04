import './index.css';

import { context, requestExpandedMode } from '@devvit/web/client';

import { StrictMode } from 'react';

import { createRoot } from 'react-dom/client';

export const Splash = () => {
  const shiftDate = new Date().toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });

  return (
    <div className="relative flex min-h-screen flex-col items-center justify-center gap-5 overflow-hidden bg-zinc-950 px-4 py-8 text-zinc-100">
      {/* server-room grid backdrop, matches game.tsx */}
      <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(rgba(94,234,212,0.05)_1px,transparent_1px),linear-gradient(90deg,rgba(94,234,212,0.05)_1px,transparent_1px)] bg-[size:28px_28px]" />

      <div className="relative flex flex-col items-center gap-2 text-center">
        <span className="font-mono text-[0.65rem] tracking-[0.4em] text-teal-300">
          INCOMING TRANSMISSION // ALL SERVERS DARK
        </span>
        <h1 className="bg-gradient-to-b from-zinc-50 via-zinc-300 to-zinc-500 bg-clip-text font-serif text-4xl font-bold tracking-tight text-transparent drop-shadow-[0_0_18px_rgba(94,234,212,0.35)] md:text-5xl">
          ENV<span className="text-teal-300">//</span>DevOps
        </h1>
        <p className="max-w-sm text-sm text-zinc-400">
          The world's servers went dark. You are the DevOp who brings them
          back.
        </p>
      </div>

      <div className="relative flex flex-col items-center gap-3">
        <button
          className="rounded bg-teal-400 px-8 py-3 font-mono text-sm font-bold tracking-[0.25em] text-zinc-950 transition-colors hover:bg-teal-300"
          onClick={(e) => requestExpandedMode(e.nativeEvent, 'game')}
        >
          TAP TO START
        </button>
        <span className="font-mono text-[0.65rem] tracking-[0.25em] text-zinc-500">
          {context.username
            ? `READY WHEN YOU ARE, ${context.username.toUpperCase()}`
            : 'READY WHEN YOU ARE, DEVOP'}
        </span>
      </div>

      <footer className="relative font-mono text-[0.65rem] tracking-[0.3em] text-zinc-600">
        A DAILY GAME // {shiftDate.toUpperCase()}
      </footer>
    </div>
  );
};

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Splash />
  </StrictMode>
);