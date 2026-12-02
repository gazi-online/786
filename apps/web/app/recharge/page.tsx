'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { AppLayout } from '@/components/AppLayout';
import { useI18n } from '@/lib/i18n-context';
import { formatPaise, formatKolkataDate } from '@/lib/i18n';
import { getClientCache, setClientCache } from '@/lib/client-cache';
import { CacheSyncToast } from '@/components/CacheSyncToast';
import {
  Zap,
  Clock,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  RefreshCw,
  Smartphone,
  ArrowUpRight,
  Ban,
  Radio,
  Sliders,
  X,
  ChevronDown,
  ChevronUp,
  ShieldCheck,
  MapPin,
} from 'lucide-react';
import {
  lookupTelecomDetails,
  normalizeOperatorName,
  matchIndianCircle,
  INDIAN_CIRCLES,
  OPERATOR_METADATA,
  type TelecomLookupResult,
} from '@/lib/telecom';

interface RechargeOrder {
  id: string;
  source: string;
  service: string;
  operator: string;
  customerNoMasked: string;
  customerLast4: string;
  amountPaise: number;
  status: string;
  failureCode?: string | null;
  failureDetail?: string | null;
  matchedTransactionId?: string | null;
  submittedAt?: string | null;
  reconciledAt?: string | null;
  receiptStatus?: 'sent' | 'failed' | null;
  receiptError?: string | null;
  receiptSentAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export default function RechargePage() {
  const { t } = useI18n();

  // Form State
  const [portal, setPortal] = useState<'simplewallet' | 'egpayment'>('egpayment');
  const [operator, setOperator] = useState('AIRTEL');
  const [customerNo, setCustomerNo] = useState('');
  const [amount, setAmount] = useState('');
  const [confirmDuplicate, setConfirmDuplicate] = useState(false);
  const [sessionRecentMobiles, setSessionRecentMobiles] = useState<Array<{ mobile: string; operator: string }>>([]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [duplicateWarning, setDuplicateWarning] = useState(false);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [idempotencyKey, setIdempotencyKey] = useState<string>(() => crypto.randomUUID());

  // Orders Feed State
  const [orders, setOrders] = useState<RechargeOrder[]>([]);
  const [ordersLimit, setOrdersLimit] = useState<number>(10);
  const [loadingOrders, setLoadingOrders] = useState(true);
  const [cacheHit, setCacheHit] = useState(false);
  const [liveSynced, setLiveSynced] = useState(false);
  const [cancellingOrderId, setCancellingOrderId] = useState<string | null>(null);
  const [selectedOrder, setSelectedOrder] = useState<RechargeOrder | null>(null);

  // Settings & Terminal Status State
  const [rechargeEnabled, setRechargeEnabled] = useState(true);
  const [terminalStatus, setTerminalStatus] = useState<'connected' | 'offline' | 'not_paired'>('offline');
  const [terminalLabel, setTerminalLabel] = useState<string>('POS Terminal');
  const [portalLoggedIn, setPortalLoggedIn] = useState<boolean>(true);

  // Live Portal Stats (Regular Balance & Disc Commission)
  const [portalStats, setPortalStats] = useState<{
    simplewallet: { balancePaise: number | null; commissionPaise: number | null; updatedAt: string | null };
    egpayment: { balancePaise: number | null; commissionPaise: number | null; updatedAt: string | null };
  }>({
    simplewallet: { balancePaise: null, commissionPaise: null, updatedAt: null },
    egpayment: { balancePaise: null, commissionPaise: null, updatedAt: null },
  });

  // Telecom Live Operator & Circle Fetch State
  const [isFetchingTelecom, setIsFetchingTelecom] = useState(false);
  const [telecomLookupData, setTelecomLookupData] = useState<TelecomLookupResult | null>(null);
  const [circle, setCircle] = useState<string>('West Bengal');
  const [isMerchantOverridden, setIsMerchantOverridden] = useState(false);

  // EG Payment Review & 4-Digit M-Pin Modal State
  const [showEgReviewModal, setShowEgReviewModal] = useState(false);
  const [egMPin, setEgMPin] = useState('');

  // Dynamic QR Code Payment Modal State (When EG Payment balance is insufficient)
  const [activeQrPayment, setActiveQrPayment] = useState<{
    orderId: string;
    qrDataUrl: string;
    qrAmount: string | null;
    qrTimer: string | null;
    paid?: boolean;
  } | null>(null);

  // Live query from official portal via extension bridge with graceful offline fallback
  function queryLiveOperatorFromPortal(cleanNo: string, targetPortal: string) {
    setIsFetchingTelecom(true);
    setIsMerchantOverridden(false);
    const reqId = `telecom_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    let resolved = false;

    const messageHandler = (event: MessageEvent) => {
      if (event.source !== window || !event.data || typeof event.data !== 'object') return;
      if (event.data.type === 'WALLETSYNC_PORTAL_OPERATOR_RESULT' && event.data.requestId === reqId) {
        window.removeEventListener('message', messageHandler);
        resolved = true;
        const res = event.data;
        if (res.ok && res.operator) {
          const normOp = normalizeOperatorName(res.operator);
          const normCircle = matchIndianCircle(res.circle || 'West Bengal');
          setOperator(normOp);
          setCircle(normCircle);
          setTelecomLookupData({
            mobile: cleanNo,
            operator: normOp,
            operatorName: (OPERATOR_METADATA[normOp] || OPERATOR_METADATA.AIRTEL).name,
            circle: normCircle,
            circleCode: 'WB',
            brandColor: (OPERATOR_METADATA[normOp] || OPERATOR_METADATA.AIRTEL).brandColor,
            accentColor: (OPERATOR_METADATA[normOp] || OPERATOR_METADATA.AIRTEL).accentColor,
            planType: 'Prepaid',
            isLivePortal: true,
          });
        } else {
          const fallback = lookupTelecomDetails(cleanNo);
          if (fallback) {
            setTelecomLookupData(fallback);
            setOperator(fallback.operator);
            setCircle(fallback.circle);
          }
        }
        setIsFetchingTelecom(false);
      }
    };

    window.addEventListener('message', messageHandler);

    // Dispatch query to web-bridge extension
    window.postMessage(
      {
        type: 'WALLETSYNC_QUERY_PORTAL_OPERATOR',
        requestId: reqId,
        mobile: cleanNo,
        portal: targetPortal,
      },
      '*',
    );

    // Timeout: if bridge or portal does not respond within 7000ms (allowing background tab load + AJAX), fallback to local lookup
    setTimeout(() => {
      if (!resolved) {
        console.warn('[WalletSync Web] Portal lookup timed out at 7s, falling back to offline HLR catalog');
        window.removeEventListener('message', messageHandler);
        const fallback = lookupTelecomDetails(cleanNo);
        if (fallback) {
          setTelecomLookupData(fallback);
          setOperator(fallback.operator);
          setCircle(fallback.circle);
        }
        setIsFetchingTelecom(false);
      }
    }, 7000);
  }

  // Auto-detect operator & circle with loading progress indicator
  function handleMobileNumberChange(raw: string) {
    const clean = raw.replace(/\D/g, '').slice(0, 10);
    setCustomerNo(clean);
    setErrorMessage(null);

    if (clean.length < 10) {
      setIsFetchingTelecom(false);
      setTelecomLookupData(null);
      setIsMerchantOverridden(false);
      return;
    }

    if (clean.length === 10) {
      queryLiveOperatorFromPortal(clean, 'egpayment');
    }
  }

  async function fetchOrders() {
    try {
      const res = await fetch('/api/v1/recharge-orders');
      if (res.ok) {
        const data = await res.json();
        const nextOrders = data.orders || [];
        setOrders(nextOrders);
        setClientCache('recharge_orders', nextOrders);
        setLiveSynced(true);
      }
    } catch {
      // offline fallback
    } finally {
      setLoadingOrders(false);
    }
  }

  async function fetchSettingsAndTerminal() {
    try {
      const [settingsRes, devRes, syncRes] = await Promise.all([
        fetch('/api/v1/recharge-settings'),
        fetch('/api/v1/devices'),
        fetch('/api/v1/sync-events').catch(() => null),
      ]);

      if (syncRes && syncRes.ok) {
        const syncData = await syncRes.json();
        if (syncData.portalStats) {
          setPortalStats((prev) => {
            const next = { ...prev, ...syncData.portalStats };
            setClientCache('portal_stats', next);
            return next;
          });
        }
      }

      if (settingsRes.ok) {
        const sData = await settingsRes.json();
        if (sData.settings) {
          setRechargeEnabled(Boolean(sData.settings.rechargeEnabled));
        }
      }

      if (devRes.ok) {
        const dData = await devRes.json();
        const devList: Array<{ revokedAt?: string | null; lastSeenAt?: string | null; label?: string | null; portalLoggedIn?: boolean }> = dData.devices || [];
        if (devList.length === 0) {
          setTerminalStatus('not_paired');
          setPortalLoggedIn(true);
        } else {
          const activeDev = devList.find((d) => !d.revokedAt) || devList[0];
          const lastSeenMs = activeDev?.lastSeenAt ? new Date(activeDev.lastSeenAt).getTime() : 0;
          const isConnected = lastSeenMs > 0 && Date.now() - lastSeenMs <= 2 * 60 * 1000;
          setTerminalStatus(isConnected ? 'connected' : 'offline');
          setTerminalLabel(activeDev?.label || 'POS Terminal');
          setPortalLoggedIn(activeDev?.portalLoggedIn !== false);
        }
      }
    } catch {
      // ignore
    }
  }

  const hasInFlightOrders = orders.some(
    (o) => o.status === 'queued' || o.status === 'claimed' || o.status === 'submitting',
  );

  useEffect(() => {
    const cachedOrders = getClientCache<RechargeOrder[]>('recharge_orders');
    if (cachedOrders && cachedOrders.length > 0) {
      setOrders(cachedOrders);
      setLoadingOrders(false);
      setCacheHit(true);
    }
    const cachedStats = getClientCache<typeof portalStats>('portal_stats');
    if (cachedStats) {
      setPortalStats((prev) => ({ ...prev, ...cachedStats }));
      setCacheHit(true);
    }
  }, []);

  useEffect(() => {
    fetchOrders();
    fetchSettingsAndTerminal();

    const interval = setInterval(
      () => {
        fetchOrders();
        fetchSettingsAndTerminal();
      },
      hasInFlightOrders ? 1200 : 3500,
    );

    return () => clearInterval(interval);
  }, [hasInFlightOrders]);

  // Real-time SSE for instant 0ms order status transitions
  useEffect(() => {
    let eventSource: EventSource | null = null;

    function connectSSE() {
      try {
        eventSource = new EventSource('/api/v1/stream');

        eventSource.addEventListener('recharge_order.qr_code', (event) => {
          try {
            const data = JSON.parse((event as MessageEvent).data);
            if (data.qrDataUrl) {
              setActiveQrPayment({
                orderId: data.orderId,
                qrDataUrl: data.qrDataUrl,
                qrAmount: data.qrAmount || null,
                qrTimer: data.qrTimer || '9M : 58S',
              });
            }
          } catch {
            // ignore
          }
        });

        eventSource.addEventListener('recharge_order.updated', (event) => {
          try {
            const data = JSON.parse((event as MessageEvent).data);
            if (data.status === 'success' || data.status === 'submitted') {
              setActiveQrPayment((prev) => {
                if (prev && prev.orderId === data.orderId) {
                  return { ...prev, paid: true };
                }
                return prev;
              });
              setTimeout(() => {
                setActiveQrPayment((prev) => (prev?.paid ? null : prev));
              }, 2500);
            }
          } catch {
            // ignore
          }
          fetchOrders();
        });

        eventSource.addEventListener('transaction.updated', (event) => {
          try {
            const data = JSON.parse((event as MessageEvent).data);
            if (data.portal && (data.balancePaise !== undefined || data.commissionPaise !== undefined)) {
              setPortalStats((prev) => ({
                ...prev,
                [data.portal]: {
                  balancePaise: data.balancePaise ?? prev[data.portal as 'simplewallet']?.balancePaise ?? null,
                  commissionPaise: data.commissionPaise ?? prev[data.portal as 'simplewallet']?.commissionPaise ?? null,
                  updatedAt: data.serverTime || new Date().toISOString(),
                },
              }));
            }
          } catch {
            // ignore
          }
          fetchOrders();
        });

        eventSource.addEventListener('portal_stats.updated', (event) => {
          try {
            const data = JSON.parse((event as MessageEvent).data);
            if (data.portal) {
              setPortalStats((prev) => ({
                ...prev,
                [data.portal]: {
                  balancePaise: data.balancePaise ?? prev[data.portal as 'simplewallet']?.balancePaise ?? null,
                  commissionPaise: data.commissionPaise ?? prev[data.portal as 'simplewallet']?.commissionPaise ?? null,
                  updatedAt: data.updatedAt || new Date().toISOString(),
                },
              }));
            }
          } catch {
            // ignore
          }
        });

        eventSource.onerror = () => {
          eventSource?.close();
          setTimeout(connectSSE, 5000);
        };
      } catch {
        // fallback to polling
      }
    }

    connectSSE();

    return () => {
      eventSource?.close();
    };
  }, []);

  async function dispatchOrder(mPinOverride?: string) {
    setErrorMessage(null);
    setSuccessMessage(null);

    const cleanNo = customerNo.replace(/\D/g, '');
    if (cleanNo.length !== 10) {
      setErrorMessage('Please enter a valid 10-digit mobile number.');
      return;
    }

    const parsedAmount = parseFloat(amount);
    if (isNaN(parsedAmount) || parsedAmount <= 0) {
      setErrorMessage('Please enter a valid recharge amount in ₹.');
      return;
    }
    const amountPaise = Math.round(parsedAmount * 100);

    setIsSubmitting(true);

    try {
      const pinToSend = mPinOverride || (portal === 'egpayment' ? egMPin : undefined);
      const res = await fetch('/api/v1/recharge-orders', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': idempotencyKey || crypto.randomUUID(),
        },
        body: JSON.stringify({
          source: portal,
          service: 'Prepaid',
          operator,
          circle,
          customerNo: cleanNo,
          amountPaise,
          confirmDuplicate,
          ...(pinToSend ? { mPin: pinToSend } : {}),
        }),
      });

      const data = await res.json();

      if (res.status === 409) {
        setDuplicateWarning(true);
        setErrorMessage(
          data.error || 'Duplicate recharge detected within 10 minutes. Check the confirmation box to proceed.',
        );
        return;
      }

      if (!res.ok) {
        setErrorMessage(data.error || 'Failed to submit recharge order');
        return;
      }

      setSuccessMessage(`Recharge order queued successfully! ID: ${data.order?.id?.slice(0, 8)}...`);
      setSessionRecentMobiles((prev) => [
        { mobile: cleanNo, operator },
        ...prev.filter((item) => item.mobile !== cleanNo),
      ].slice(0, 3));
      // Immediately notify extension to dispatch without waiting for background interval
      if (typeof window !== 'undefined') {
        window.postMessage({ type: 'WALLETSYNC_DISPATCH_RECHARGE_NOW' }, '*');
      }
      if (data.order) {
        setOrders((prev) => [
          data.order,
          ...prev.filter((o) => o.id !== data.order.id),
        ]);
      }
      setCustomerNo('');
      setAmount('');
      setEgMPin('');
      setCircle('West Bengal');
      setTelecomLookupData(null);
      setIsFetchingTelecom(false);
      setConfirmDuplicate(false);
      setDuplicateWarning(false);
      setIdempotencyKey(crypto.randomUUID());
      await fetchOrders();

      setTimeout(() => {
        setSuccessMessage(null);
      }, 4000);
    } catch {
      setErrorMessage('Network error communicating with recharge server');
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErrorMessage(null);
    setSuccessMessage(null);

    const cleanNo = customerNo.replace(/\D/g, '');
    if (cleanNo.length !== 10) {
      setErrorMessage('Please enter a valid 10-digit mobile number.');
      return;
    }

    const parsedAmount = parseFloat(amount);
    if (isNaN(parsedAmount) || parsedAmount <= 0) {
      setErrorMessage('Please enter a valid recharge amount in ₹.');
      return;
    }

    if (portal === 'egpayment') {
      setShowEgReviewModal(true);
      return;
    }

    await dispatchOrder();
  }

  async function handleCancelOrder(orderId: string) {
    setCancellingOrderId(orderId);
    try {
      const res = await fetch(`/api/v1/recharge-orders/${orderId}/cancel`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });
      if (res.ok) {
        await fetchOrders();
      } else {
        const data = await res.json();
        alert(data.error || 'Could not cancel order');
      }
    } catch {
      alert('Network error cancelling order');
    } finally {
      setCancellingOrderId(null);
    }
  }

  const todayOrders = orders.filter((o) => {
    const oDate = new Date(o.createdAt);
    const today = new Date();
    return (
      oDate.getDate() === today.getDate() &&
      oDate.getMonth() === today.getMonth() &&
      oDate.getFullYear() === today.getFullYear()
    );
  });

  const successToday = todayOrders.filter((o) => o.status === 'success');
  const totalPaiseToday = successToday.reduce((sum, o) => sum + o.amountPaise, 0);

  return (
    <AppLayout>
      {/* Header Banner */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between pb-6 border-b border-zinc-200 dark:border-zinc-800 gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-bold tracking-tight text-zinc-900 dark:text-zinc-50">
              Recharge Automation Hub
            </h1>
            <span
              className={`text-xs font-mono font-semibold px-2 py-0.5 rounded-full border ${rechargeEnabled
                  ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20'
                  : 'bg-zinc-500/10 text-zinc-500 border-zinc-500/20'
                }`}
            >
              {rechargeEnabled ? 'Service Active' : 'Kill Switch Active'}
            </span>
          </div>
          <p className="text-sm text-zinc-500 dark:text-zinc-400 mt-1">
            Automate prepaid mobile recharges across distributor portals via connected browser terminals
          </p>
        </div>

        <div className="flex items-center gap-3">
          <Link
            href="/settings"
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border border-zinc-200 dark:border-zinc-800 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-zinc-700 dark:text-zinc-300 transition-colors cursor-pointer"
          >
            <Sliders className="w-3.5 h-3.5" />
            <span>Safety Controls</span>
          </Link>

          <button
            onClick={() => {
              fetchOrders();
              fetchSettingsAndTerminal();
            }}
            className="p-2 text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100 rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
            title={t.common.refresh}
          >
            <RefreshCw className="w-4 h-4" />
          </button>
        </div>
      </div>

      {!rechargeEnabled && (
        <div className="my-4 p-4 rounded-xl border border-amber-300 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/30 text-amber-900 dark:text-amber-200 flex items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2.5">
            <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
            <span>
              <strong>Automated Recharge is disabled</strong> in tenant settings. Orders cannot be created or dispatched until enabled.
            </span>
          </div>
          <Link
            href="/settings"
            className="px-3 py-1 rounded-md bg-amber-600 text-white font-semibold hover:bg-amber-500 transition-colors"
          >
            Enable in Settings
          </Link>
        </div>
      )}

      {/* Main Two-Panel Recharge Workspace */}
      <div className="my-6 rounded-2xl overflow-hidden shadow-xl border border-zinc-200/80 dark:border-zinc-800 flex flex-col lg:flex-row">
        {/* ───── LEFT PANEL (White / Light, Dark Mode aware) ───── */}
        <div className="flex-1 bg-white dark:bg-zinc-900 p-6 sm:p-8 space-y-5 text-zinc-900 dark:text-zinc-100">
          {/* Header */}
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="text-xl font-bold text-zinc-900 dark:text-zinc-50 tracking-tight">
                New Retailer Recharge
              </h2>
              <p className="text-sm text-zinc-500 dark:text-zinc-400 mt-0.5">
                Prepaid mobile · {circle} circle
              </p>
            </div>
            {portalLoggedIn === false && portal === 'simplewallet' && (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400 border border-rose-200 dark:border-rose-900 text-xs font-semibold">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                Portal Logged Out
              </span>
            )}
          </div>

          {/* Portal Switcher Tabs */}
          <div className="flex rounded-xl border border-zinc-200 dark:border-zinc-800 overflow-hidden bg-zinc-50 dark:bg-zinc-950">
            {(['simplewallet', 'egpayment'] as const).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => {
                  setPortal(p);
                  if (customerNo.length === 10) {
                    queryLiveOperatorFromPortal(customerNo, 'egpayment');
                  }
                }}
                className={`flex-1 py-2.5 text-sm font-semibold transition-colors cursor-pointer ${
                  portal === p
                    ? 'text-indigo-600 dark:text-indigo-400 border-b-2 border-indigo-600 dark:border-indigo-400 bg-white dark:bg-zinc-900'
                    : 'text-zinc-500 dark:text-zinc-400 bg-zinc-50 dark:bg-zinc-950 hover:bg-zinc-100 dark:hover:bg-zinc-900/60'
                }`}
              >
                {p === 'simplewallet' ? 'SimpleWallet' : 'EG Payment'}
              </button>
            ))}
          </div>

          <form id="recharge-page-form" onSubmit={handleSubmit} className="space-y-5">
            {/* Customer Mobile Number */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-sm font-semibold text-zinc-700 dark:text-zinc-300">
                  Customer mobile number
                </label>
                <span
                  className={`text-xs font-mono font-semibold ${
                    customerNo.length === 10 ? 'text-emerald-600 dark:text-emerald-400' : 'text-zinc-400'
                  }`}
                >
                  {customerNo.length}/10
                </span>
              </div>
              <div className="flex items-center rounded-xl border-2 border-indigo-500 bg-white dark:bg-zinc-950 px-4 py-3 gap-3 focus-within:ring-2 focus-within:ring-indigo-500/20">
                <span className="text-sm font-semibold text-zinc-500 dark:text-zinc-400 shrink-0">+91</span>
                <input
                  type="tel"
                  maxLength={10}
                  value={customerNo}
                  onChange={(e) => handleMobileNumberChange(e.target.value)}
                  placeholder="98765 43210"
                  className="flex-1 text-2xl font-semibold tracking-widest text-zinc-900 dark:text-zinc-50 bg-transparent focus:outline-none placeholder:text-zinc-300 dark:placeholder:text-zinc-700 min-w-0"
                  required
                />
                {isFetchingTelecom && (
                  <RefreshCw className="w-4 h-4 text-indigo-500 animate-spin shrink-0" />
                )}
              </div>

              {/* Recent Contacts */}
              {(sessionRecentMobiles.length > 0 || orders.length > 0) && (
                <div className="flex items-center gap-2 mt-2.5 flex-wrap">
                  <span className="text-xs text-zinc-400 font-medium">Recent:</span>
                  {sessionRecentMobiles.length > 0
                    ? sessionRecentMobiles.map((item) => (
                        <button
                          key={item.mobile}
                          type="button"
                          onClick={() => {
                            handleMobileNumberChange(item.mobile);
                            const normOp = normalizeOperatorName(item.operator);
                            if (normOp) {
                              setOperator(normOp);
                              setIsMerchantOverridden(true);
                            }
                          }}
                          className="px-3 py-1 rounded-full border border-zinc-200 bg-zinc-50 hover:bg-zinc-100 text-xs font-mono text-zinc-700 cursor-pointer transition-colors"
                        >
                          •••• {item.mobile.slice(-4)}
                        </button>
                      ))
                    : orders
                        .filter(
                          (o, idx, arr) =>
                            arr.findIndex((x) => x.customerLast4 === o.customerLast4) === idx,
                        )
                        .slice(0, 3)
                        .map((o) => (
                          <button
                            key={o.id}
                            type="button"
                            onClick={() => {
                              const normOp = normalizeOperatorName(o.operator);
                              if (normOp) {
                                setOperator(normOp);
                                setIsMerchantOverridden(true);
                              }
                            }}
                            title="Last 4 digits only (masked for security) — tap to select operator"
                            className="px-3 py-1 rounded-full border border-zinc-200 bg-zinc-50 hover:bg-zinc-100 text-xs font-mono text-zinc-700 cursor-pointer transition-colors"
                          >
                            •••• {o.customerLast4}
                          </button>
                        ))}
                </div>
              )}

              {/* Live Telecom Lookup Status / Circle Picker */}
              {isFetchingTelecom && (
                <div className="mt-2.5 p-2.5 rounded-xl bg-indigo-50/70 border border-indigo-200 flex items-center justify-between text-xs text-indigo-900">
                  <span className="flex items-center gap-2 font-semibold">
                    <RefreshCw className="w-3.5 h-3.5 text-indigo-600 animate-spin" />
                    Fetching live operator & circle...
                  </span>
                  <span className="text-[11px] font-mono text-indigo-600">Syncing Portal</span>
                </div>
              )}

              {telecomLookupData && !isFetchingTelecom && (
                <div className="mt-2.5 px-3 py-2 rounded-xl bg-zinc-50 border border-zinc-200 flex items-center justify-between flex-wrap gap-2 text-xs">
                  <div className="flex items-center gap-2">
                    <span
                      className="px-2 py-0.5 rounded-md text-[11px] font-bold text-white"
                      style={{
                        backgroundColor:
                          (OPERATOR_METADATA[operator as keyof typeof OPERATOR_METADATA] || OPERATOR_METADATA.AIRTEL)
                            .brandColor,
                      }}
                    >
                      {(OPERATOR_METADATA[operator as keyof typeof OPERATOR_METADATA] || OPERATOR_METADATA.AIRTEL).name}
                    </span>
                    <span className="flex items-center gap-1 text-zinc-700 font-medium">
                      <MapPin className="w-3 h-3 text-rose-500" />
                      {circle}
                    </span>
                    {isMerchantOverridden ? (
                      <span className="px-2 py-0.5 rounded-md bg-amber-50 text-amber-700 border border-amber-200 text-[10px] font-semibold flex items-center gap-1">
                        <CheckCircle2 className="w-3 h-3 text-amber-500" />
                        Manual
                      </span>
                    ) : telecomLookupData?.isLivePortal ? (
                      <span className="px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-semibold flex items-center gap-1">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                        Live
                      </span>
                    ) : (
                      <span className="px-2 py-0.5 rounded-md bg-zinc-100 text-zinc-600 border border-zinc-200 text-[10px] font-semibold flex items-center gap-1">
                        <ShieldCheck className="w-3 h-3" />
                        Auto
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => queryLiveOperatorFromPortal(customerNo, portal)}
                      className="text-[11px] text-indigo-600 hover:underline flex items-center gap-1 font-semibold cursor-pointer"
                    >
                      <RefreshCw className="w-3 h-3" />
                      <span>Re-fetch</span>
                    </button>
                    <select
                      value={circle}
                      onChange={(e) => {
                        setCircle(e.target.value);
                        setIsMerchantOverridden(true);
                      }}
                      className="text-xs font-medium py-1 px-2 rounded-lg border border-zinc-200 bg-white text-zinc-800 cursor-pointer focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    >
                      {INDIAN_CIRCLES.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}
            </div>

            {/* Operator Selection */}
            <div>
              <div className="flex items-center justify-between mb-2">
                <span className="text-sm font-semibold text-zinc-700 dark:text-zinc-300">Operator</span>
                <span className="text-xs text-zinc-400">Select customer operator</span>
              </div>
              <div className="grid grid-cols-4 gap-2">
                {[
                  { id: 'AIRTEL', name: 'Airtel' },
                  { id: 'JIO', name: 'Jio' },
                  { id: 'VI', name: 'Vi' },
                  { id: 'BSNL', name: 'BSNL' },
                ].map((op) => (
                  <button
                    key={op.id}
                    type="button"
                    onClick={() => {
                      setOperator(op.id);
                      setIsMerchantOverridden(true);
                    }}
                    className={`py-2.5 rounded-xl border text-sm font-semibold text-center cursor-pointer transition-all ${
                      operator === op.id
                        ? 'border-indigo-600 bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 shadow-xs'
                        : 'border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 text-zinc-700 dark:text-zinc-300 hover:border-zinc-300 dark:hover:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800/60'
                    }`}
                  >
                    {op.name}
                  </button>
                ))}
              </div>
            </div>

            {/* Amount */}
            <div>
              <label className="block text-sm font-semibold text-zinc-700 dark:text-zinc-300 mb-1.5">Amount</label>
              <div className="flex items-center rounded-xl border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-4 py-3 gap-2 focus-within:border-indigo-500 focus-within:ring-2 focus-within:ring-indigo-500/20">
                <span className="text-xl text-zinc-500 dark:text-zinc-400 font-semibold">₹</span>
                <input
                  type="number"
                  min="1"
                  step="1"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  placeholder="0"
                  className="flex-1 text-xl font-semibold text-zinc-900 dark:text-zinc-50 bg-transparent focus:outline-none placeholder:text-zinc-300 dark:placeholder:text-zinc-700"
                  required
                />
              </div>
              {/* Quick Amount Chips */}
              <div className="flex items-center gap-2 mt-2.5 flex-wrap">
                {['19', '199', '299', '666', '799'].map((amt) => (
                  <button
                    key={amt}
                    type="button"
                    onClick={() => setAmount(amt)}
                    className={`px-3.5 py-1.5 rounded-xl border text-xs font-semibold cursor-pointer transition-all ${
                      amount === amt
                        ? 'border-indigo-600 bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300'
                        : 'border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 text-zinc-600 dark:text-zinc-400 hover:border-zinc-300 dark:hover:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800/60'
                    }`}
                  >
                    ₹{amt}
                  </button>
                ))}
              </div>
            </div>

            {/* Duplicate Order Confirmation Warning (409 Guard) */}
            {duplicateWarning && (
              <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-xs space-y-2">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-semibold">Duplicate Recharge Warning</p>
                    <p className="text-[11px] text-amber-700 mt-0.5">
                      An identical recharge for this number and amount was created within the last 10 minutes. Please confirm to proceed.
                    </p>
                  </div>
                </div>
                <label className="flex items-center gap-2 pt-1 font-semibold cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={confirmDuplicate}
                    onChange={(e) => setConfirmDuplicate(e.target.checked)}
                    className="rounded border-amber-400 text-indigo-600 focus:ring-indigo-500 w-4 h-4 cursor-pointer"
                  />
                  <span>I confirm this is an intentional duplicate recharge</span>
                </label>
              </div>
            )}

            {/* Error Banner */}
            {errorMessage && !duplicateWarning && (
              <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-600 text-xs flex items-center gap-2">
                <XCircle className="w-4 h-4 shrink-0" />
                <span>{errorMessage}</span>
              </div>
            )}

            {/* Success Banner */}
            {successMessage && (
              <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-600 text-xs flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{successMessage}</span>
              </div>
            )}
          </form>
        </div>

        {/* ───── RIGHT PANEL (Dark Navy) ───── */}
        <div className="w-full lg:w-80 shrink-0 bg-[#1a1f3a] text-white flex flex-col p-6 sm:p-7 gap-5">
          {/* Wallet Balance Banner */}
          <div className="bg-[#252b4a] rounded-2xl p-4">
            <p className="text-xs text-slate-400 mb-1">
              Wallet balance · {portal === 'egpayment' ? 'EG Payment' : 'SimpleWallet'}
            </p>
            <p className="text-3xl font-bold text-white tracking-tight tabular-nums">
              {portalStats[portal]?.balancePaise !== null && portalStats[portal]?.balancePaise !== undefined
                ? `₹${(portalStats[portal].balancePaise! / 100).toLocaleString('en-IN')}`
                : '—'}
            </p>
            {portal === 'simplewallet' && portalStats.simplewallet.commissionPaise !== null && (
              <p className="text-[11px] text-emerald-400 font-medium mt-1 tabular-nums">
                Disc Commission: {formatPaise(portalStats.simplewallet.commissionPaise)}
              </p>
            )}
          </div>

          {/* Summary Card */}
          <div className="flex-1 space-y-1">
            <h3 className="text-base font-bold text-white mb-3">Summary</h3>
            {[
              {
                label: 'Number',
                value:
                  customerNo.length === 10
                    ? `+91 ${customerNo.slice(0, 5)} ${customerNo.slice(5)}`
                    : '—',
                highlight: customerNo.length === 10,
              },
              {
                label: 'Operator',
                value: operator
                  ? operator === 'JIO'
                    ? 'Jio'
                    : operator === 'AIRTEL'
                      ? 'Airtel'
                      : operator === 'VI'
                        ? 'Vi'
                        : 'BSNL'
                  : '—',
                highlight: Boolean(operator),
              },
              {
                label: 'Portal',
                value: portal === 'egpayment' ? 'EG Payment' : 'SimpleWallet',
                highlight: true,
              },
              {
                label: 'Amount',
                value: amount ? `₹${parseFloat(amount).toLocaleString('en-IN')}` : '₹0',
                highlight: Boolean(amount && parseFloat(amount) > 0),
              },
            ].map((row) => (
              <div key={row.label} className="flex items-center justify-between py-2 border-b border-white/5">
                <span className="text-sm text-slate-400">{row.label}</span>
                <span className={`text-sm ${row.highlight ? 'text-white font-semibold' : 'text-slate-400'}`}>
                  {row.value}
                </span>
              </div>
            ))}
            <div className="flex items-center justify-between py-2">
              <span className="text-sm text-slate-400">Balance after</span>
              <span className="text-sm text-white font-semibold tabular-nums">
                {portalStats[portal]?.balancePaise !== null && portalStats[portal]?.balancePaise !== undefined
                  ? `₹${(
                      portalStats[portal].balancePaise! / 100 -
                      (amount ? parseFloat(amount) || 0 : 0)
                    ).toLocaleString('en-IN')}`
                  : '—'}
              </span>
            </div>
          </div>

          {/* Validation Hint */}
          <p className="text-xs text-slate-400">
            {!rechargeEnabled
              ? 'Automated recharge is disabled in settings.'
              : customerNo.length < 10
                ? 'Enter a 10-digit mobile number.'
                : !operator
                  ? 'Select an operator.'
                  : !amount || parseFloat(amount) <= 0
                    ? 'Enter a valid amount.'
                    : 'Ready to recharge!'}
          </p>

          {/* Action Buttons */}
          <div className="space-y-2.5">
            <button
              type="submit"
              form="recharge-page-form"
              disabled={
                isSubmitting ||
                !rechargeEnabled ||
                customerNo.length !== 10 ||
                !amount ||
                parseFloat(amount) <= 0 ||
                !operator ||
                (duplicateWarning && !confirmDuplicate)
              }
              className="w-full py-3 rounded-2xl bg-[#2d3561] hover:bg-[#3a4480] disabled:opacity-40 text-white font-semibold text-sm transition-colors cursor-pointer flex items-center justify-center gap-2 disabled:cursor-not-allowed"
            >
              {isSubmitting ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  <span>Submitting...</span>
                </>
              ) : (
                <span>Review recharge</span>
              )}
            </button>
            <button
              type="button"
              onClick={() => {
                setCustomerNo('');
                setAmount('');
                setOperator('');
                setErrorMessage(null);
                setSuccessMessage(null);
                setDuplicateWarning(false);
                setConfirmDuplicate(false);
                setTelecomLookupData(null);
                setIsMerchantOverridden(false);
              }}
              className="w-full py-3 rounded-2xl border border-white/20 text-white/80 font-semibold text-sm hover:bg-white/5 transition-colors cursor-pointer"
            >
              Clear
            </button>
          </div>
        </div>
      </div>

      {/* Compact Status & Quick Launch Strip */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 my-6">
        <div className="p-4 rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 shadow-xs flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-zinc-100 dark:bg-zinc-800 flex items-center justify-center text-zinc-600 dark:text-zinc-300">
              <Smartphone className="w-4 h-4" />
            </div>
            <div>
              <p className="text-xs font-bold text-zinc-900 dark:text-zinc-100">Terminal Status</p>
              <p className="text-[11px] text-zinc-500 dark:text-zinc-400">{terminalLabel}</p>
            </div>
          </div>
          <span
            className={`text-[11px] font-mono px-2.5 py-1 rounded-full border font-semibold ${
              terminalStatus === 'connected'
                ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20'
                : 'bg-zinc-500/10 text-zinc-500 border-zinc-500/20'
            }`}
          >
            {terminalStatus === 'connected' ? 'Connected' : 'Offline'}
          </span>
        </div>

        <div className="p-4 rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 shadow-xs flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
              <Zap className="w-4 h-4 fill-current" />
            </div>
            <div>
              <p className="text-xs font-bold text-zinc-900 dark:text-zinc-100">Today&apos;s Automated Sales</p>
              <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                {successToday.length} successful orders
              </p>
            </div>
          </div>
          <p className="text-lg font-bold font-mono text-zinc-900 dark:text-zinc-50 tabular-nums">
            {formatPaise(totalPaiseToday)}
          </p>
        </div>

        <div className="p-4 rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 shadow-xs flex items-center justify-between gap-2">
          <a
            href="https://simplewallet.in/web/MobileRecharge.aspx?mID=822&PID=821"
            target="_blank"
            rel="noreferrer"
            className="flex-1 px-3 py-2 rounded-xl border border-zinc-200 dark:border-zinc-800 hover:bg-zinc-50 dark:hover:bg-zinc-800 text-xs font-semibold flex items-center justify-between text-zinc-700 dark:text-zinc-300 transition-colors"
          >
            <span>SimpleWallet</span>
            <ArrowUpRight className="w-3.5 h-3.5 text-blue-500" />
          </a>
          <a
            href="https://egpayment.com/users/recharge/Prepaid"
            target="_blank"
            rel="noreferrer"
            className="flex-1 px-3 py-2 rounded-xl border border-zinc-200 dark:border-zinc-800 hover:bg-zinc-50 dark:hover:bg-zinc-800 text-xs font-semibold flex items-center justify-between text-zinc-700 dark:text-zinc-300 transition-colors"
          >
            <span>EG Payment</span>
            <ArrowUpRight className="w-3.5 h-3.5 text-amber-500" />
          </a>
        </div>
      </div>

      {/* Bottom Section: Active & Recent Recharge Orders Tracker */}
      <div className="p-5 my-6 rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 shadow-xs space-y-4">
        <div className="flex items-center gap-2">
          <Radio className="w-4 h-4 text-indigo-500 animate-pulse" />
          <h2 className="text-sm font-bold text-zinc-900 dark:text-zinc-100">
            Recharge Orders Queue & Live Tracker
          </h2>
          <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-400 font-semibold">
            Showing {Math.min(ordersLimit, orders.length)} of {orders.length} orders
          </span>
        </div>

        {loadingOrders && orders.length === 0 ? (
          <div className="h-36 rounded-xl bg-zinc-100 dark:bg-zinc-800/60 animate-pulse" />
        ) : orders.length === 0 ? (
          <div className="p-8 rounded-xl border border-dashed border-zinc-200 dark:border-zinc-800 bg-zinc-50/50 dark:bg-zinc-950/20 text-center text-xs text-zinc-500 dark:text-zinc-400 space-y-1">
            <p className="font-semibold text-zinc-700 dark:text-zinc-300">No recharge orders created yet</p>
            <p>Use the form above to dispatch an automated prepaid recharge.</p>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="overflow-x-auto rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950">
              <table className="w-full text-left text-xs">
                <thead className="bg-zinc-50 dark:bg-zinc-900/60 border-b border-zinc-200 dark:border-zinc-800 text-zinc-500 dark:text-zinc-400 font-semibold">
                  <tr>
                    <th className="py-2.5 px-3">Status</th>
                    <th className="py-2.5 px-3">Target Number</th>
                    <th className="py-2.5 px-3">Operator / Portal</th>
                    <th className="py-2.5 px-3 text-right">Amount</th>
                    <th className="py-2.5 px-3 hidden sm:table-cell">Created</th>
                    <th className="py-2.5 px-3 text-right">Action / Reconciliation</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/60">
                  {orders.slice(0, ordersLimit).map((order) => {
                    const isQueued = order.status === 'queued';
                    const isClaimed = order.status === 'claimed';
                    const isSubmitting = order.status === 'submitting';
                    const isSubmitted = order.status === 'submitted';
                    const isSuccess = order.status === 'success';
                    const isFailed = order.status === 'failed';
                    const isCancelled = order.status === 'cancelled';
                    const isActionNeeded = order.status === 'needs_manual_action';

                    return (
                      <tr
                        key={order.id}
                        onClick={() => setSelectedOrder(order)}
                        className="hover:bg-zinc-50/50 dark:hover:bg-zinc-900/30 transition-colors cursor-pointer"
                      >
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          {isQueued && (
                            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-zinc-500/10 text-zinc-600 dark:text-zinc-400 border border-zinc-500/20">
                              <Clock className="w-3 h-3 text-zinc-400 animate-spin" />
                              Queued
                            </span>
                          )}
                          {isClaimed && (
                            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-500/20">
                              <span className="w-1.5 h-1.5 rounded-full bg-blue-500 animate-pulse" />
                              Claimed by Terminal
                            </span>
                          )}
                          {isSubmitting && (
                            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-purple-500/10 text-purple-600 dark:text-purple-400 border border-purple-500/20">
                              <RefreshCw className="w-3 h-3 animate-spin text-purple-500" />
                              Submitting on Portal
                            </span>
                          )}
                          {isSubmitted && (
                            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20">
                              <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse" />
                              Submitted (Awaiting Operator)
                            </span>
                          )}
                          {isSuccess && (
                            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
                              <CheckCircle2 className="w-3 h-3 text-emerald-500" />
                              Success
                            </span>
                          )}
                          {isFailed && order.failureCode === 'logged_out' && (
                            <span
                              className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/20"
                              title={order.failureDetail || 'Portal session logged out'}
                            >
                              <XCircle className="w-3 h-3 text-rose-500" />
                              Portal Logged Out
                            </span>
                          )}
                          {isFailed && order.failureCode !== 'logged_out' && (
                            <span
                              className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/20"
                              title={order.failureDetail || order.failureCode || 'Failed'}
                            >
                              <XCircle className="w-3 h-3 text-rose-500" />
                              Failed
                            </span>
                          )}
                          {isCancelled && (
                            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-zinc-500/10 text-zinc-500 border border-zinc-500/20">
                              <Ban className="w-3 h-3 text-zinc-400" />
                              Cancelled
                            </span>
                          )}
                          {isActionNeeded && (
                            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-orange-500/10 text-orange-600 dark:text-orange-400 border border-orange-500/20">
                              <AlertTriangle className="w-3 h-3 text-orange-500" />
                              Action Required
                            </span>
                          )}
                        </td>

                        <td className="py-2.5 px-3 font-mono font-medium text-zinc-900 dark:text-zinc-100 whitespace-nowrap">
                          {order.customerNoMasked}
                        </td>

                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <span className="font-semibold text-zinc-800 dark:text-zinc-200">{order.operator}</span>
                          <span className="text-zinc-400 mx-1">•</span>
                          <span className="capitalize text-zinc-500">{order.source}</span>
                        </td>

                        <td className="py-2.5 px-3 text-right font-mono font-bold text-zinc-900 dark:text-zinc-100 whitespace-nowrap">
                          {formatPaise(order.amountPaise)}
                        </td>

                        <td className="py-2.5 px-3 text-zinc-400 whitespace-nowrap hidden sm:table-cell">
                          {formatKolkataDate(order.createdAt)}
                        </td>

                        <td className="py-2.5 px-3 text-right whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                          {order.failureCode === 'logged_out' && (
                            <a
                              href={order.source === 'simplewallet' ? 'https://simplewallet.in/web/MobileRecharge.aspx?mID=822&PID=821' : 'https://egpayment.com/users/recharge/Prepaid'}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="px-2 py-1 rounded-md text-[11px] font-semibold bg-indigo-50 dark:bg-indigo-950/40 hover:bg-indigo-100 dark:hover:bg-indigo-900/40 text-indigo-600 dark:text-indigo-400 border border-indigo-200 dark:border-indigo-800 transition-colors inline-flex items-center gap-1 mr-1"
                            >
                              <span>Login</span>
                              <ArrowUpRight className="w-3 h-3" />
                            </a>
                          )}
                          {isQueued && (
                            <button
                              type="button"
                              onClick={() => handleCancelOrder(order.id)}
                              disabled={cancellingOrderId === order.id}
                              className="px-2 py-1 rounded-md text-[11px] font-semibold bg-zinc-100 dark:bg-zinc-800 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-zinc-600 hover:text-rose-600 dark:text-zinc-400 dark:hover:text-rose-400 border border-zinc-200 dark:border-zinc-700 transition-colors cursor-pointer"
                            >
                              {cancellingOrderId === order.id ? 'Cancelling...' : 'Cancel'}
                            </button>
                          )}
                          {order.reconciledAt && (
                            <span className="text-[10px] font-mono text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40 px-2 py-0.5 rounded-full font-semibold border border-emerald-500/20">
                              Reconciled ✓
                            </span>
                          )}
                          {(isSuccess || isSubmitted) && (
                            order.receiptStatus === 'sent' ? (
                              <span
                                className="ml-1.5 text-[10px] font-mono text-emerald-700 dark:text-emerald-300 bg-emerald-500/10 px-2 py-0.5 rounded-full font-semibold border border-emerald-500/20"
                                title={`Customer WhatsApp receipt sent${order.receiptSentAt ? ` at ${formatKolkataDate(order.receiptSentAt)}` : ''}`}
                              >
                                SMS Sent ✓
                              </span>
                            ) : order.receiptStatus === 'failed' ? (
                              <span
                                className="ml-1.5 text-[10px] font-mono text-rose-700 dark:text-rose-300 bg-rose-500/10 px-2 py-0.5 rounded-full font-semibold border border-rose-500/20"
                                title={order.receiptError || 'Customer WhatsApp delivery failed'}
                              >
                                SMS Failed
                              </span>
                            ) : (
                              <span
                                className="ml-1.5 text-[10px] font-mono text-zinc-500 dark:text-zinc-400 bg-zinc-100 dark:bg-zinc-800 px-2 py-0.5 rounded-full font-medium"
                                title="No customer receipt delivery log yet"
                              >
                                SMS —
                              </span>
                            )
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {orders.length > 10 && (
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 px-1 text-xs">
                <div className="flex items-center gap-2">
                  {ordersLimit < orders.length ? (
                    <button
                      type="button"
                      onClick={() => setOrdersLimit((prev) => Math.min(prev + 10, orders.length))}
                      className="px-3.5 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 hover:bg-zinc-100 dark:bg-zinc-900 dark:hover:bg-zinc-800 text-xs font-semibold text-zinc-700 dark:text-zinc-300 flex items-center gap-1.5 cursor-pointer transition-colors shadow-2xs active:scale-95"
                    >
                      <ChevronDown className="w-3.5 h-3.5 text-zinc-500" />
                      <span>Load More Orders ({orders.length - ordersLimit} remaining)</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setOrdersLimit(10)}
                      className="px-3 py-1.5 rounded-lg border border-zinc-200/80 dark:border-zinc-800/80 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-xs font-medium text-zinc-500 hover:text-zinc-700 dark:hover:text-zinc-300 flex items-center gap-1 cursor-pointer transition-colors"
                    >
                      <ChevronUp className="w-3.5 h-3.5 text-zinc-400" />
                      <span>Show Less</span>
                    </button>
                  )}

                  {ordersLimit < orders.length && (
                    <button
                      type="button"
                      onClick={() => setOrdersLimit(orders.length)}
                      className="px-2.5 py-1.5 rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-800 text-xs text-zinc-500 hover:text-zinc-700 dark:hover:text-zinc-300 font-medium cursor-pointer transition-colors"
                    >
                      Show All ({orders.length})
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* ==================================================== */}
      {/* ORDER DETAILS MODAL (Mobile-Friendly Failure & SMS Inspection) */}
      {/* ==================================================== */}
      {selectedOrder && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => setSelectedOrder(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-2xl p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between border-b border-zinc-200 dark:border-zinc-800 pb-3">
              <div>
                <h3 className="text-base font-bold text-zinc-900 dark:text-zinc-100">Order Details</h3>
                <span className="font-mono text-[11px] text-zinc-400">{selectedOrder.id}</span>
              </div>
              <button
                type="button"
                onClick={() => setSelectedOrder(null)}
                className="p-1.5 text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <span className="text-zinc-400 block">Target Number</span>
                <span className="font-mono font-semibold text-zinc-900 dark:text-zinc-100">
                  {selectedOrder.customerNoMasked}
                </span>
              </div>
              <div>
                <span className="text-zinc-400 block">Operator · Portal</span>
                <span className="font-semibold text-zinc-900 dark:text-zinc-100 capitalize">
                  {selectedOrder.operator} · {selectedOrder.source}
                </span>
              </div>
              <div>
                <span className="text-zinc-400 block">Amount</span>
                <span className="font-bold text-base text-zinc-900 dark:text-zinc-100 tabular-nums">
                  {formatPaise(selectedOrder.amountPaise)}
                </span>
              </div>
              <div>
                <span className="text-zinc-400 block">Status</span>
                <span className="font-semibold uppercase text-zinc-900 dark:text-zinc-100">
                  {selectedOrder.status}
                </span>
              </div>
              <div className="col-span-2">
                <span className="text-zinc-400 block">Created</span>
                <span className="text-zinc-700 dark:text-zinc-300">
                  {formatKolkataDate(selectedOrder.createdAt)}
                </span>
              </div>

              {(selectedOrder.failureCode || selectedOrder.failureDetail) && (
                <div className="col-span-2 p-3 rounded-xl bg-rose-500/10 border border-rose-500/20 text-rose-700 dark:text-rose-300 space-y-0.5">
                  <span className="font-semibold block">
                    Failure{selectedOrder.failureCode ? ` (${selectedOrder.failureCode})` : ''}
                  </span>
                  <p className="text-[11px]">{selectedOrder.failureDetail || 'Order failed on portal'}</p>
                </div>
              )}

              <div className="col-span-2">
                <span className="text-zinc-400 block mb-1">Customer WhatsApp Receipt</span>
                {selectedOrder.receiptStatus === 'sent' ? (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/20 text-xs font-semibold">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                    <span>
                      SMS Sent ✓
                      {selectedOrder.receiptSentAt ? ` · ${formatKolkataDate(selectedOrder.receiptSentAt)}` : ''}
                    </span>
                  </span>
                ) : selectedOrder.receiptStatus === 'failed' ? (
                  <div className="p-2.5 rounded-lg bg-rose-500/10 text-rose-700 dark:text-rose-300 border border-rose-500/20 text-xs space-y-0.5">
                    <div className="font-semibold flex items-center gap-1.5">
                      <XCircle className="w-3.5 h-3.5 text-rose-500" />
                      <span>SMS Failed</span>
                    </div>
                    {selectedOrder.receiptError && (
                      <p className="text-[11px] opacity-90">{selectedOrder.receiptError}</p>
                    )}
                  </div>
                ) : (
                  <span className="text-xs text-zinc-500 dark:text-zinc-400">
                    No delivery log recorded yet.
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ==================================================== */}
      {/* EG PAYMENT CONFIRM NUMBER & AMOUNT MODAL WITH M-PIN */}
      {/* ==================================================== */}
      {showEgReviewModal && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4 animate-in fade-in zoom-in-95 duration-200"
        >
          <div
            className="w-full max-w-sm max-h-[90vh] overflow-y-auto bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-3xl p-6 shadow-2xl relative text-zinc-900 dark:text-zinc-100 space-y-5"
          >
            <div className="text-center pb-2 border-b border-zinc-100 dark:border-zinc-800">
              <h3 className="text-base font-bold text-zinc-900 dark:text-zinc-50 tracking-tight">
                Confirm Number & Amount
              </h3>
            </div>

            <div className="text-center space-y-1.5 py-1">
              <div className="text-lg font-bold text-zinc-800 dark:text-zinc-200">
                Operator : <span className="text-indigo-600 dark:text-indigo-400 font-extrabold">{operator === 'VI' ? 'Vi' : operator === 'JIO' ? 'Jio' : operator === 'AIRTEL' ? 'Airtel' : 'BSNL'}</span>
              </div>
              <div className="text-sm font-semibold text-zinc-600 dark:text-zinc-400">
                Circle : <span className="text-zinc-900 dark:text-zinc-100 font-bold">{circle}</span>
              </div>
              <div className="text-2xl font-extrabold tracking-wider text-zinc-900 dark:text-white font-mono">
                Number : {customerNo}
              </div>
              <div className="text-2xl font-black text-zinc-900 dark:text-white">
                Amount : ₹{amount}
              </div>
            </div>

            <div className="space-y-2">
              <label className="block text-xs font-bold text-zinc-800 dark:text-zinc-200">
                M Pin
              </label>
              <input
                type="password"
                inputMode="numeric"
                pattern="[0-9]*"
                maxLength={4}
                autoFocus
                value={egMPin}
                onChange={(e) => setEgMPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                placeholder="Enter your 4 Digit M Pin"
                className="w-full px-4 py-3 text-center text-lg font-bold tracking-widest rounded-2xl border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-transparent placeholder:text-xs placeholder:tracking-normal placeholder:font-normal"
              />
              <p className="text-[11px] font-semibold text-amber-600 dark:text-amber-400 text-center leading-tight">
                Read carefully! Wrong number successful recharge will not be refunded.
              </p>
            </div>

            <div className="grid grid-cols-2 gap-3 pt-2">
              <button
                type="button"
                onClick={() => {
                  setShowEgReviewModal(false);
                  setEgMPin('');
                }}
                className="py-3 px-4 rounded-xl border border-zinc-200 dark:border-zinc-800 text-xs font-bold text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors uppercase tracking-wider cursor-pointer"
              >
                CANCEL
              </button>
              <button
                type="button"
                disabled={egMPin.length !== 4 || isSubmitting}
                onClick={async () => {
                  await dispatchOrder(egMPin);
                  setShowEgReviewModal(false);
                }}
                className="py-3 px-4 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-bold transition-all uppercase tracking-wider cursor-pointer shadow-md shadow-blue-600/30 flex items-center justify-center gap-1.5"
              >
                {isSubmitting ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  'CONFIRM'
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ==================================================== */}
      {/* EG PAYMENT DYNAMIC UPI QR PAYMENT MODAL */}
      {/* ==================================================== */}
      {activeQrPayment && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => {
            if (!activeQrPayment.paid) setActiveQrPayment(null);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-4 animate-in fade-in zoom-in-95 duration-200 cursor-pointer"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-3xl p-6 shadow-2xl relative overflow-hidden text-zinc-900 dark:text-zinc-100 cursor-default space-y-4 text-center"
          >
            <div className="flex items-center justify-between pb-2 border-b border-zinc-100 dark:border-zinc-800">
              <span className="text-xs font-bold text-zinc-500 dark:text-zinc-400">
                EG Payment Gateway
              </span>
              <h3 className="text-base font-bold text-zinc-900 dark:text-zinc-50">
                Payment Processing.
              </h3>
              <button
                type="button"
                onClick={() => setActiveQrPayment(null)}
                className="text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 p-1 rounded-lg transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {activeQrPayment.paid ? (
              <div className="py-8 space-y-3 animate-in zoom-in-90 duration-300">
                <div className="w-16 h-16 rounded-full bg-emerald-100 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center mx-auto shadow-lg shadow-emerald-500/20">
                  <CheckCircle2 className="w-10 h-10" />
                </div>
                <h4 className="text-lg font-bold text-emerald-600 dark:text-emerald-400">
                  Payment Received!
                </h4>
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  Recharge successfully processed on official portal.
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="flex justify-center">
                  <div className="w-8 h-8 border-3 border-blue-600 border-t-transparent rounded-full animate-spin" />
                </div>

                <div className="flex justify-center p-2 bg-white rounded-2xl shadow-inner border border-zinc-200 max-w-[280px] mx-auto">
                  <img
                    src={activeQrPayment.qrDataUrl}
                    alt="EG Payment UPI QR Code"
                    className="w-64 h-64 object-contain rounded-xl"
                  />
                </div>

                <div>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">Order Expiring In</p>
                  <p className="text-lg font-extrabold text-blue-600 tracking-wider">
                    {activeQrPayment.qrTimer || '9M : 58S'}
                  </p>
                </div>

                {activeQrPayment.qrAmount && (
                  <div className="inline-block px-3 py-1 rounded-full bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-900 text-blue-600 dark:text-blue-400 font-bold text-xs">
                    Pay ₹{activeQrPayment.qrAmount.replace(/[^\d.]/g, '')}
                  </div>
                )}

                <p className="text-sm font-bold text-zinc-900 dark:text-white">
                  Scan the QR with any UPI app.
                </p>
                <p className="text-[11px] text-zinc-400">
                  If you are not able to view Qr Scanner, please use different browser.
                </p>
              </div>
            )}
          </div>
        </div>
      )}
      <CacheSyncToast cacheHit={cacheHit} liveSynced={liveSynced} />
    </AppLayout>
  );
}

