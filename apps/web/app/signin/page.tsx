'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  ShieldCheck,
  Mail,
  Lock,
  AlertCircle,
  ArrowRight,
  Loader2,
  MessageCircle,
  Smartphone,
  KeyRound,
  Download,
} from 'lucide-react';

export default function SignInPage() {
  const [loginMode, setLoginMode] = useState<'email' | 'whatsapp'>('email');

  // Email/Password state
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  // WhatsApp OTP state
  const [waPhone, setWaPhone] = useState('');
  const [waOtp, setWaOtp] = useState('');
  const [waChallengeToken, setWaChallengeToken] = useState<string | null>(null);
  const [waSuccessMsg, setWaSuccessMsg] = useState<string | null>(null);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [gpsStatus, setGpsStatus] = useState<'pending' | 'ready' | 'denied'>('pending');
  const gpsRef = useRef<{ lat: number; lon: number; accuracy: number } | null>(null);

  const captureGpsLocation = (timeoutMs = 4500): Promise<{ lat: number; lon: number; accuracy: number } | null> => {
    if (gpsRef.current) return Promise.resolve(gpsRef.current);
    if (typeof window === 'undefined' || !('geolocation' in navigator)) {
      setGpsStatus('denied');
      return Promise.resolve(null);
    }

    const tryGet = (highAccuracy: boolean, ms: number) =>
      new Promise<{ lat: number; lon: number; accuracy: number } | null>((resolve) => {
        const timer = setTimeout(() => resolve(null), ms);
        navigator.geolocation.getCurrentPosition(
          (pos) => {
            clearTimeout(timer);
            const loc = {
              lat: pos.coords.latitude,
              lon: pos.coords.longitude,
              accuracy: pos.coords.accuracy,
            };
            gpsRef.current = loc;
            setGpsStatus('ready');
            resolve(loc);
          },
          () => {
            clearTimeout(timer);
            resolve(null);
          },
          { enableHighAccuracy: highAccuracy, timeout: ms, maximumAge: 60_000 },
        );
      });

    return (async () => {
      const accurate = await tryGet(true, timeoutMs);
      if (accurate) return accurate;
      const fallback = await tryGet(false, 3000);
      if (!fallback) setGpsStatus('denied');
      return fallback;
    })();
  };

  useEffect(() => {
    void captureGpsLocation(6000);
  }, []);

  const redirectAfterLogin = () => {
    const searchParams = new URLSearchParams(window.location.search);
    const nextPath = searchParams.get('next') || '/';
    window.location.href = nextPath;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);

    try {
      const clientLocation = await captureGpsLocation(2500);
      const res = await fetch('/api/v1/auth/signin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password, clientLocation }),
      });

      let json: { error?: string } = {};
      try {
        json = await res.json();
      } catch {
        // Safe parsing in case of non-JSON response
      }

      if (!res.ok) {
        setError(json.error || `Failed to authenticate (${res.status})`);
        setLoading(false);
        return;
      }

      redirectAfterLogin();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'An unexpected error occurred';
      setError(msg);
      setLoading(false);
    }
  };

  const handleSendWhatsAppOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setWaSuccessMsg(null);
    setLoading(true);

    try {
      const res = await fetch('/api/v1/auth/whatsapp-otp/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: waPhone }),
      });

      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        challengeToken?: string;
        error?: string;
      };

      if (!res.ok || !json.challengeToken) {
        setError(json.error || `Failed to send WhatsApp OTP (${res.status})`);
        setLoading(false);
        return;
      }

      setWaChallengeToken(json.challengeToken);
      setWaSuccessMsg('6-digit OTP sent to your WhatsApp! Valid for 5 minutes.');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Network error sending OTP');
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyWhatsAppOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!waChallengeToken) return;
    setError(null);
    setLoading(true);

    try {
      const clientLocation = await captureGpsLocation(2500);
      const res = await fetch('/api/v1/auth/whatsapp-otp/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phone: waPhone,
          otp: waOtp,
          challengeToken: waChallengeToken,
          clientLocation,
        }),
      });

      const json = (await res.json().catch(() => ({}))) as { error?: string };

      if (!res.ok) {
        setError(json.error || `OTP verification failed (${res.status})`);
        setLoading(false);
        return;
      }

      redirectAfterLogin();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Network error verifying OTP');
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-950 flex flex-col justify-center items-center p-4">
      <div className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-xl p-6 sm:p-8 shadow-xl">
        <div className="flex items-center gap-3 mb-6">
          <div className="w-10 h-10 rounded-lg bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center text-emerald-400">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-white">Sign In to WalletSync</h1>
            <p className="text-xs text-slate-400">Choose your preferred login method</p>
          </div>
        </div>

        {/* Auth Method Tabs */}
        <div className="grid grid-cols-2 gap-2 p-1 mb-6 bg-slate-950 border border-slate-800 rounded-lg">
          <button
            type="button"
            onClick={() => {
              setLoginMode('email');
              setError(null);
            }}
            className={`py-2 px-3 rounded-md text-xs font-semibold flex items-center justify-center gap-1.5 transition ${
              loginMode === 'email'
                ? 'bg-slate-800 text-white shadow-sm'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Mail className="w-3.5 h-3.5" />
            <span>Email & Password</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setLoginMode('whatsapp');
              setError(null);
            }}
            className={`py-2 px-3 rounded-md text-xs font-semibold flex items-center justify-center gap-1.5 transition ${
              loginMode === 'whatsapp'
                ? 'bg-emerald-600/20 text-emerald-400 border border-emerald-500/30 shadow-sm'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <MessageCircle className="w-3.5 h-3.5" />
            <span>WhatsApp OTP</span>
          </button>
        </div>

        {error && (
          <div className="mb-5 p-3 bg-rose-500/10 border border-rose-500/20 rounded-lg flex items-start gap-3 text-rose-400 text-sm">
            <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        {waSuccessMsg && loginMode === 'whatsapp' && (
          <div className="mb-5 p-3 bg-emerald-500/10 border border-emerald-500/20 rounded-lg flex items-start gap-3 text-emerald-400 text-xs">
            <MessageCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{waSuccessMsg}</span>
          </div>
        )}

        {loginMode === 'email' ? (
          <>
            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">Email Address</label>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-500">
                    <Mail className="w-4 h-4" />
                  </div>
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="user@example.com"
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg pl-9 pr-3.5 py-2 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">Password</label>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-500">
                    <Lock className="w-4 h-4" />
                  </div>
                  <input
                    type="password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••••••"
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg pl-9 pr-3.5 py-2 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full mt-2 bg-emerald-600 hover:bg-emerald-500 text-white font-medium py-2.5 rounded-lg text-sm flex items-center justify-center gap-2 transition disabled:opacity-50"
              >
                {loading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Signing In...</span>
                  </>
                ) : (
                  <>
                    <span>Sign In</span>
                    <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </button>
            </form>

            <div className="mt-4 pt-4 border-t border-slate-800 text-center">
              <button
                type="button"
                disabled={loading}
                onClick={() => {
                  setEmail('retailer@walletsync.test');
                  setPassword('RetailerPass123!');
                  setTimeout(() => {
                    const form = document.querySelector('form') as HTMLFormElement | null;
                    form?.requestSubmit();
                  }, 50);
                }}
                className="w-full py-2 px-3 text-xs font-semibold rounded-lg bg-slate-800/80 hover:bg-slate-800 text-emerald-400 border border-slate-700/80 transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
              >
                ⚡ Quick Sign In (1-Click)
              </button>
            </div>
          </>
        ) : !waChallengeToken ? (
          <form onSubmit={handleSendWhatsAppOtp} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Authorized WhatsApp Number
              </label>
              <div className="relative">
                <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-500">
                  <Smartphone className="w-4 h-4" />
                </div>
                <input
                  type="tel"
                  required
                  value={waPhone}
                  onChange={(e) => setWaPhone(e.target.value)}
                  placeholder="6295051584"
                  maxLength={13}
                  className="w-full bg-slate-950 border border-slate-800 rounded-lg pl-9 pr-3.5 py-2 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500"
                />
              </div>
              <p className="mt-1.5 text-[11px] text-slate-500">
                Enter your 10-digit WhatsApp number to receive a 6-digit login OTP.
              </p>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full bg-emerald-600 hover:bg-emerald-500 text-white font-medium py-2.5 rounded-lg text-sm flex items-center justify-center gap-2 transition disabled:opacity-50"
            >
              {loading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Sending OTP...</span>
                </>
              ) : (
                <>
                  <MessageCircle className="w-4 h-4" />
                  <span>Send OTP on WhatsApp</span>
                </>
              )}
            </button>
          </form>
        ) : (
          <form onSubmit={handleVerifyWhatsAppOtp} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Enter 6-Digit WhatsApp OTP
              </label>
              <div className="relative">
                <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-500">
                  <KeyRound className="w-4 h-4" />
                </div>
                <input
                  type="text"
                  inputMode="numeric"
                  pattern="\d{6}"
                  maxLength={6}
                  required
                  value={waOtp}
                  onChange={(e) => setWaOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="123456"
                  className="w-full bg-slate-950 border border-slate-800 rounded-lg pl-9 pr-3.5 py-2 text-sm tracking-widest font-mono text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={loading || waOtp.length !== 6}
              className="w-full bg-emerald-600 hover:bg-emerald-500 text-white font-medium py-2.5 rounded-lg text-sm flex items-center justify-center gap-2 transition disabled:opacity-50"
            >
              {loading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Verifying...</span>
                </>
              ) : (
                <>
                  <span>Verify & Sign In</span>
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>

            <div className="flex items-center justify-between text-xs text-slate-400 pt-1">
              <button
                type="button"
                onClick={() => {
                  setWaChallengeToken(null);
                  setWaOtp('');
                  setWaSuccessMsg(null);
                  setError(null);
                }}
                className="hover:text-white underline"
              >
                Change number
              </button>
              <button
                type="button"
                disabled={loading}
                onClick={handleSendWhatsAppOtp}
                className="text-emerald-400 hover:text-emerald-300 underline"
              >
                Resend OTP
              </button>
            </div>
          </form>
        )}

        <div className="mt-4 flex items-center justify-center">
          {gpsStatus === 'ready' ? (
            <span className="text-[11px] text-emerald-400/90">
              📍 Precise GPS location ready
            </span>
          ) : gpsStatus === 'denied' ? (
            <button
              type="button"
              onClick={() => void captureGpsLocation(5000)}
              className="text-[11px] text-amber-400 hover:underline cursor-pointer"
            >
              📍 Location blocked — click to retry or allow in browser address bar
            </button>
          ) : (
            <span className="text-[11px] text-slate-500">
              📍 Detecting precise location...
            </span>
          )}
        </div>

        <div className="mt-4 pt-5 border-t border-slate-800 text-center">
          <p className="text-sm text-slate-400">
            Don&apos;t have an account?{' '}
            <Link href="/signup" className="text-emerald-400 hover:text-emerald-300 font-medium">
              Create Workspace
            </Link>
          </p>
          <a
            href="/downloads/walletsync-extension.zip"
            download="walletsync-extension.zip"
            className="mt-3.5 inline-flex w-full items-center justify-center gap-2 rounded-xl border border-slate-700/80 bg-slate-800/60 hover:bg-slate-800 hover:border-emerald-500/50 px-4 py-2.5 text-xs font-medium text-slate-200 transition-all"
          >
            <Download className="w-4 h-4 text-emerald-400" />
            <span>Download Chrome Extension (.zip)</span>
          </a>
        </div>
      </div>
    </div>
  );
}
