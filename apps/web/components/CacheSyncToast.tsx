'use client';

import React, { useEffect, useState } from 'react';
import { CheckCircle2, RefreshCw, Zap, X } from 'lucide-react';

interface CacheSyncToastProps {
  /** Set true when initial render hydrated from client-side cache */
  cacheHit: boolean;
  /** Set true once the first live background fetch completes */
  liveSynced: boolean;
}

/**
 * Sleek, non-intrusive floating toast that informs the user when instant
 * cached data is displayed and smoothly confirms when live data finishes syncing.
 */
export function CacheSyncToast({ cacheHit, liveSynced }: CacheSyncToastProps) {
  const [visible, setVisible] = useState(false);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    if (cacheHit && !dismissed) {
      setVisible(true);
    }
  }, [cacheHit, dismissed]);

  useEffect(() => {
    if (!visible || !liveSynced) return;
    const timer = setTimeout(() => {
      setVisible(false);
    }, 2400);
    return () => clearTimeout(timer);
  }, [visible, liveSynced]);

  if (!visible || dismissed) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-5 right-5 z-50 max-w-xs sm:max-w-sm transition-all duration-300 ease-out"
    >
      <div
        className={`flex items-center gap-3 px-4 py-2.5 rounded-2xl border shadow-xl backdrop-blur-md transition-colors duration-300 ${
          liveSynced
            ? 'bg-emerald-950/90 border-emerald-500/40 text-emerald-50'
            : 'bg-zinc-900/90 border-indigo-500/40 text-zinc-100'
        }`}
      >
        <div
          className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl ${
            liveSynced
              ? 'bg-emerald-500/20 text-emerald-400'
              : 'bg-indigo-500/20 text-indigo-400'
          }`}
        >
          {liveSynced ? (
            <CheckCircle2 className="w-4 h-4" />
          ) : (
            <Zap className="w-4 h-4 animate-pulse" />
          )}
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 text-xs font-semibold leading-tight">
            <span>{liveSynced ? 'Live Data Synced' : 'Instant Cache Loaded'}</span>
            {!liveSynced && (
              <RefreshCw className="w-3 h-3 text-indigo-400 animate-spin" />
            )}
          </div>
          <p className="text-[11px] text-zinc-300/80 leading-tight mt-0.5">
            {liveSynced
              ? 'Up to date with latest server records.'
              : 'Showing cached view while syncing live...'}
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            setDismissed(true);
            setVisible(false);
          }}
          aria-label="Dismiss notification"
          className="p-1 rounded-lg text-zinc-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}
