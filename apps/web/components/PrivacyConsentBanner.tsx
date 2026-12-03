'use client';

import React, { useEffect, useState } from 'react';
import {
  Cookie,
  Shield,
  ShieldCheck,
  SlidersHorizontal,
  X,
  Zap,
} from 'lucide-react';
import { clearClientCache } from '@/lib/client-cache';

const CONSENT_STORAGE_KEY = 'ws_privacy_consent_v1';

export interface PrivacyConsentState {
  essential: true;
  fastCache: boolean;
  preferences: boolean;
  savedAt: string;
}

export function PrivacyConsentBanner() {
  const [mounted, setMounted] = useState(false);
  const [isOpen, setIsOpen] = useState(false);
  const [fastCache, setFastCache] = useState(true);
  const [preferences, setPreferences] = useState(true);
  const [showPolicy, setShowPolicy] = useState(false);

  useEffect(() => {
    setMounted(true);
    try {
      const raw = localStorage.getItem(CONSENT_STORAGE_KEY);
      if (!raw) {
        setIsOpen(true);
      } else {
        const parsed = JSON.parse(raw) as Partial<PrivacyConsentState>;
        if (typeof parsed.fastCache === 'boolean') setFastCache(parsed.fastCache);
        if (typeof parsed.preferences === 'boolean') setPreferences(parsed.preferences);
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  function saveConsent(nextFastCache: boolean, nextPreferences: boolean) {
    const payload: PrivacyConsentState = {
      essential: true,
      fastCache: nextFastCache,
      preferences: nextPreferences,
      savedAt: new Date().toISOString(),
    };
    setFastCache(nextFastCache);
    setPreferences(nextPreferences);
    try {
      localStorage.setItem(CONSENT_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // ignore storage errors
    }
    if (!nextFastCache) {
      clearClientCache();
    }
    setIsOpen(false);
  }

  if (!mounted) return null;

  if (!isOpen) {
    return (
      <button
        type="button"
        onClick={() => setIsOpen(true)}
        title="Privacy & Cache Preferences"
        aria-label="Open privacy and cache preferences"
        className="fixed bottom-20 sm:bottom-4 left-4 z-40 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-full border border-zinc-200 dark:border-zinc-800 bg-white/85 dark:bg-zinc-900/85 backdrop-blur-md text-[11px] font-medium text-zinc-600 dark:text-zinc-300 shadow-sm hover:shadow-md hover:border-blue-500/40 hover:text-blue-600 dark:hover:text-blue-400 transition-all cursor-pointer"
      >
        <Cookie className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
        <span className="hidden sm:inline">Privacy</span>
      </button>
    );
  }

  return (
    <div
      role="dialog"
      aria-label="Privacy and cache preferences"
      className="fixed bottom-4 left-3 right-3 sm:left-4 sm:right-auto sm:w-full sm:max-w-sm z-50 transition-all duration-300 ease-out"
    >
      <div className="overflow-hidden rounded-2xl border border-zinc-200/90 dark:border-zinc-800 bg-white/95 dark:bg-zinc-900/95 backdrop-blur-xl shadow-[0_20px_60px_-15px_rgba(0,0,0,0.3)]">
        {/* Accent top bar */}
        <div className="h-1 w-full bg-gradient-to-r from-blue-600 via-indigo-500 to-emerald-500" />

        <div className="p-3.5 sm:p-4 space-y-3">
          {/* Header */}
          <div className="flex items-start gap-2.5">
            <div className="w-8 h-8 shrink-0 rounded-xl bg-blue-50 dark:bg-blue-950/60 border border-blue-200/80 dark:border-blue-800/60 flex items-center justify-center text-blue-600 dark:text-blue-400 shadow-2xs">
              <Cookie className="w-4 h-4" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <h2 className="text-sm font-bold tracking-tight text-zinc-900 dark:text-zinc-100">
                  Your privacy, your choice
                </h2>
                <span className="inline-flex items-center px-1.5 py-0.5 rounded-full text-[9px] font-semibold bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 border border-blue-200/70 dark:border-blue-800/50">
                  WalletSync
                </span>
              </div>
              <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5 leading-snug">
                Essential storage secures your login &amp; portals. Fast cache loads pages instantly.
              </p>
            </div>
            <button
              type="button"
              onClick={() => saveConsent(fastCache, preferences)}
              aria-label="Close consent banner"
              className="p-1 rounded-lg text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Toggle Rows */}
          <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50/80 dark:bg-zinc-950/60 divide-y divide-zinc-200/80 dark:divide-zinc-800/80 overflow-hidden">
            {/* Essential */}
            <div className="flex items-center justify-between gap-2.5 px-3 py-2">
              <div className="flex items-center gap-2 min-w-0">
                <Shield className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <p className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                      Essential
                    </p>
                    <span className="px-1.5 py-0.5 rounded text-[9px] font-semibold bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
                      Always On
                    </span>
                  </div>
                  <p className="text-[10px] text-zinc-500 dark:text-zinc-400 truncate">
                    Sign-in, security &amp; portal sessions.
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled
                aria-checked="true"
                role="switch"
                className="relative inline-flex h-4 w-8 shrink-0 items-center rounded-full bg-blue-600/60 cursor-not-allowed"
              >
                <span className="inline-block h-3 w-3 translate-x-4 rounded-full bg-white shadow-xs" />
              </button>
            </div>

            {/* Fast Cache */}
            <div className="flex items-center justify-between gap-2.5 px-3 py-2 hover:bg-zinc-100/60 dark:hover:bg-zinc-900/50 transition-colors">
              <div className="flex items-center gap-2 min-w-0">
                <Zap className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <p className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                      Fast Cache
                    </p>
                    <span className="px-1.5 py-0.5 rounded text-[9px] font-semibold bg-blue-500/10 text-blue-600 dark:text-blue-400">
                      0ms Load
                    </span>
                  </div>
                  <p className="text-[10px] text-zinc-500 dark:text-zinc-400 truncate">
                    Masked snapshot for instant speed.
                  </p>
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={fastCache}
                onClick={() => setFastCache((v) => !v)}
                className={`relative inline-flex h-4 w-8 shrink-0 items-center rounded-full transition-colors focus:outline-hidden focus:ring-2 focus:ring-blue-500/40 cursor-pointer ${
                  fastCache ? 'bg-blue-600' : 'bg-zinc-300 dark:bg-zinc-700'
                }`}
              >
                <span
                  className={`inline-block h-3 w-3 rounded-full bg-white shadow-xs transition-transform ${
                    fastCache ? 'translate-x-4' : 'translate-x-0.5'
                  }`}
                />
              </button>
            </div>

            {/* Preferences */}
            <div className="flex items-center justify-between gap-2.5 px-3 py-2 hover:bg-zinc-100/60 dark:hover:bg-zinc-900/50 transition-colors">
              <div className="flex items-center gap-2 min-w-0">
                <SlidersHorizontal className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                    Preferences
                  </p>
                  <p className="text-[10px] text-zinc-500 dark:text-zinc-400 truncate">
                    Theme, language &amp; dashboard filters.
                  </p>
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={preferences}
                onClick={() => setPreferences((v) => !v)}
                className={`relative inline-flex h-4 w-8 shrink-0 items-center rounded-full transition-colors focus:outline-hidden focus:ring-2 focus:ring-blue-500/40 cursor-pointer ${
                  preferences ? 'bg-blue-600' : 'bg-zinc-300 dark:bg-zinc-700'
                }`}
              >
                <span
                  className={`inline-block h-3 w-3 rounded-full bg-white shadow-xs transition-transform ${
                    preferences ? 'translate-x-4' : 'translate-x-0.5'
                  }`}
                />
              </button>
            </div>
          </div>

          {/* Action Buttons */}
          <div className="grid grid-cols-3 gap-1.5">
            <button
              type="button"
              onClick={() => saveConsent(true, true)}
              className="px-2.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 active:scale-[0.99] text-white text-[11px] font-semibold transition-all shadow-xs cursor-pointer"
            >
              Accept all
            </button>
            <button
              type="button"
              onClick={() => saveConsent(false, false)}
              className="px-2.5 py-2 rounded-xl bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 active:scale-[0.99] text-zinc-900 dark:text-zinc-100 text-[11px] font-semibold transition-all cursor-pointer"
            >
              Essential only
            </button>
            <button
              type="button"
              onClick={() => saveConsent(fastCache, preferences)}
              className="px-2.5 py-2 rounded-xl border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800 active:scale-[0.99] text-zinc-800 dark:text-zinc-200 text-[11px] font-semibold transition-all cursor-pointer"
            >
              Save
            </button>
          </div>

          {/* Footer Policy Note */}
          <div className="flex flex-col gap-1.5">
            <button
              type="button"
              onClick={() => setShowPolicy((v) => !v)}
              className="self-start text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
            >
              {showPolicy ? 'Hide cache & privacy note' : 'Read our cache & privacy note'}
            </button>
            {showPolicy && (
              <div className="p-2 rounded-xl bg-zinc-50 dark:bg-zinc-950/60 border border-zinc-200 dark:border-zinc-800 flex items-start gap-2 text-[10px] text-zinc-500 dark:text-zinc-400">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-500 shrink-0 mt-0.5" />
                <span>
                  Cached data only stores masked phone numbers (e.g. ••••••1234) in your browser session
                  and clears automatically when you sign out.
                </span>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
