'use client';

import React, { useEffect, useState } from 'react';
import { Cookie, ShieldCheck, X } from 'lucide-react';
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
      const saved = localStorage.getItem(CONSENT_STORAGE_KEY);
      if (!saved) {
        setIsOpen(true);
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

  if (!mounted || !isOpen) return null;

  return (
    <div
      role="dialog"
      aria-label="Privacy and cache preferences"
      className="fixed bottom-4 inset-x-3 sm:left-auto sm:right-5 sm:w-full sm:max-w-xl z-50"
    >
      <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white/95 dark:bg-zinc-900/95 backdrop-blur-md shadow-2xl p-4 sm:p-5 space-y-4">
        {/* Header */}
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 shrink-0 rounded-xl bg-blue-50 dark:bg-blue-950/60 border border-blue-200/80 dark:border-blue-800/60 flex items-center justify-center text-blue-600 dark:text-blue-400">
            <Cookie className="w-5 h-5" />
          </div>
          <div className="min-w-0 flex-1">
            <h2 className="text-base font-bold tracking-tight text-zinc-900 dark:text-zinc-100">
              Your privacy, your choice
            </h2>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1 leading-relaxed">
              We use essential cookies to keep you signed in and your connected portals
              (SimpleWallet, EG Payment) secure. Optional cache &amp; preferences make pages load instantly.
            </p>
          </div>
          <button
            type="button"
            onClick={() => saveConsent(true, true)}
            aria-label="Close consent banner"
            className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Toggle Rows */}
        <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50/90 dark:bg-zinc-950/60 divide-y divide-zinc-200 dark:divide-zinc-800">
          {/* Essential (Always On) */}
          <div className="flex items-center justify-between gap-4 px-3.5 py-3">
            <div>
              <p className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                Essential
              </p>
              <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                Sign-in, security and portal sessions. Always on.
              </p>
            </div>
            <button
              type="button"
              disabled
              aria-checked="true"
              role="switch"
              className="relative inline-flex h-5 w-9 shrink-0 items-center rounded-full bg-blue-600/60 cursor-not-allowed"
            >
              <span className="inline-block h-3.5 w-3.5 translate-x-4 rounded-full bg-white shadow-xs" />
            </button>
          </div>

          {/* Fast Cache */}
          <div className="flex items-center justify-between gap-4 px-3.5 py-3">
            <div>
              <p className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                Fast Cache (0ms Load)
              </p>
              <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                Stores masked snapshot in browser cache for instant page speed.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={fastCache}
              onClick={() => setFastCache((v) => !v)}
              className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                fastCache ? 'bg-blue-600' : 'bg-zinc-300 dark:bg-zinc-700'
              }`}
            >
              <span
                className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow-xs transition-transform ${
                  fastCache ? 'translate-x-4' : 'translate-x-1'
                }`}
              />
            </button>
          </div>

          {/* Preferences */}
          <div className="flex items-center justify-between gap-4 px-3.5 py-3">
            <div>
              <p className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                Preferences
              </p>
              <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                Remembers dark mode, language and UI layout settings.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={preferences}
              onClick={() => setPreferences((v) => !v)}
              className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                preferences ? 'bg-blue-600' : 'bg-zinc-300 dark:bg-zinc-700'
              }`}
            >
              <span
                className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow-xs transition-transform ${
                  preferences ? 'translate-x-4' : 'translate-x-1'
                }`}
              />
            </button>
          </div>
        </div>

        {/* Action Buttons */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          <button
            type="button"
            onClick={() => saveConsent(true, true)}
            className="px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition-colors shadow-xs cursor-pointer"
          >
            Accept all
          </button>
          <button
            type="button"
            onClick={() => saveConsent(false, false)}
            className="px-3.5 py-2 rounded-xl bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-zinc-900 dark:text-zinc-100 text-xs font-semibold transition-colors cursor-pointer"
          >
            Essential only
          </button>
          <button
            type="button"
            onClick={() => saveConsent(fastCache, preferences)}
            className="px-3.5 py-2 rounded-xl border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-zinc-800 dark:text-zinc-200 text-xs font-semibold transition-colors cursor-pointer"
          >
            Save my selection
          </button>
        </div>

        {/* Footer Policy Note */}
        <div className="pt-0.5">
          <button
            type="button"
            onClick={() => setShowPolicy((v) => !v)}
            className="text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
          >
            {showPolicy ? 'Hide cache & privacy note' : 'Read our cache & privacy note'}
          </button>
          {showPolicy && (
            <div className="mt-2 p-2.5 rounded-xl bg-zinc-50 dark:bg-zinc-950/60 border border-zinc-200 dark:border-zinc-800 flex items-start gap-2 text-[11px] text-zinc-500 dark:text-zinc-400">
              <ShieldCheck className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
              <span>
                Cached data only keeps masked phone numbers (e.g. ••••••1234) in your browser session
                and is automatically cleared when you sign out.
              </span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
