'use client';

import React, { useEffect, useState, useRef, useMemo } from 'react';
import Link from 'next/link';
import type { ApiTransaction } from '@walletsync/contract';
import { AppLayout } from '@/components/AppLayout';
import { useI18n } from '@/lib/i18n-context';
import { formatPaise, formatKolkataDate } from '@/lib/i18n';
import { getClientCache, setClientCache } from '@/lib/client-cache';
import { CacheSyncToast } from '@/components/CacheSyncToast';
import {
  CheckCircle2,
  Clock,
  XCircle,
  RotateCcw,
  AlertTriangle,
  Search,
  Eye,
  EyeOff,
  Smartphone,
  Copy,
  Check,
  RefreshCw,
  Sparkles,
  X,
  ChevronRight,
  ChevronDown,
  ChevronUp,
  ArrowUpRight,
  FileCode,
  Zap,
  Ban,
  Radio,
  Download,
} from 'lucide-react';
import {
  lookupTelecomDetails,
  normalizeOperatorName,
  matchIndianCircle,
  OPERATOR_METADATA,
  type TelecomLookupResult,
} from '@/lib/telecom';

interface Stats {
  totalAmountPaise: number;
  totalCount: number;
  successCount: number;
  discountPaise: number;
  walletBalancePaise: number | null;
}

function getTxnCompositeKey(t: { source?: string | null; txnId: string | number }): string {
  const src = (t.source || 'simplewallet').toLowerCase().trim();
  const id = String(t.txnId || '').trim();
  return `${src}_${id}`;
}

function getTimeMs(d?: string | null): number {
  if (!d) return 0;
  const val = new Date(d).getTime();
  return isNaN(val) ? 0 : val;
}

function resolveDisplayStatus(item?: { status?: string; statusRaw?: string } | null): string {
  if (!item) return 'unknown';
  if (item.status && item.status !== 'unknown') return item.status;
  if (item.statusRaw) {
    const rawLower = item.statusRaw.toLowerCase().trim();
    if (
      rawLower.includes('fail') ||
      rawLower.includes('declin') ||
      rawLower.includes('reject') ||
      rawLower.includes('cancel') ||
      rawLower.includes('error')
    ) {
      return 'failed';
    }
    if (rawLower.includes('success') || rawLower === 'done' || rawLower === 'ok') {
      return 'success';
    }
    if (rawLower.includes('refund') || rawLower.includes('revers')) {
      return 'refunded';
    }
    if (rawLower.includes('pend') || rawLower.includes('process')) {
      return 'pending';
    }
  }
  return item.status || 'unknown';
}

export default function DashboardPage() {
  const { t } = useI18n();
  const [transactions, setTransactions] = useState<
    Array<
      ApiTransaction & {
        receiptStatus?: 'sent' | 'failed' | null;
        receiptError?: string | null;
        receiptSentAt?: string | null;
      }
    >
  >([]);
  const [highlightedIds, setHighlightedIds] = useState<Set<string>>(new Set());
  const [revealedNumbers, setRevealedNumbers] = useState<Record<string, string>>({});
  const [selectedTxn, setSelectedTxn] = useState<ApiTransaction | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Filters
  const [search, setSearch] = useState('');
  const [portalFilter, setPortalFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [serviceFilter, setServiceFilter] = useState('all');

  // Device health state
  const [deviceStatus, setDeviceStatus] = useState<string>('ok');
  const [lastSyncTime, setLastSyncTime] = useState<string | null>(null);

  // Live Device Status & Heartbeat
  const [deviceHeartbeat, setDeviceHeartbeat] = useState<{
    id: string | null;
    status: 'connected' | 'offline' | 'not_paired';
    portalLoggedIn: boolean;
    portal: string | null;
    lastSeenAt: string | null;
    lastSyncAt: string | null;
    label: string | null;
    extensionVersion: string | null;
  }>({
    id: null,
    status: 'not_paired',
    portalLoggedIn: true,
    portal: null,
    lastSeenAt: null,
    lastSyncAt: null,
    label: null,
    extensionVersion: null,
  });

  // Active Device Details Modal state
  const [showDeviceDetailsModal, setShowDeviceDetailsModal] = useState(false);

  // SSE & Fallback state (ADR-004)
  const [isConnected, setIsConnected] = useState(false);
  const lastEventTimeRef = useRef<number>(Date.now());

  // Pairing Modal state
  const [showPairModal, setShowPairModal] = useState(false);
  const [pairingCode, setPairingCode] = useState('SYNC-7489');
  const [copiedCode, setCopiedCode] = useState(false);
  const activePairingCodeRef = useRef<string | null>(null);
  const seenDeviceIdsRef = useRef<Set<string>>(new Set());
  const lastNotifiedDeviceIdRef = useRef<string | null>(null);
  const isPairSuccessActiveRef = useRef(false);
  const burstTimerRef = useRef<NodeJS.Timeout | null>(null);
  const pairToastTimerRef = useRef<NodeJS.Timeout | null>(null);

  // Real-time Device Paired Notification State
  const [pairedDeviceToast, setPairedDeviceToast] = useState<{
    show: boolean;
    deviceId: string;
    label: string;
    time: string;
  } | null>(null);

  // Portal Operations Hub State (Direct Web App Control)
  const [isSyncingAll, setIsSyncingAll] = useState(false);
  const [syncToastMessage, setSyncToastMessage] = useState<string | null>(null);
  const [showDirectIngestModal, setShowDirectIngestModal] = useState(false);
  const [directIngestHtml, setDirectIngestHtml] = useState('');
  const [isIngestingHtml, setIsIngestingHtml] = useState(false);
  const [directIngestError, setDirectIngestError] = useState<string | null>(null);
  const [directIngestSuccess, setDirectIngestSuccess] = useState<string | null>(null);

  // Recharge Orders State (Milestone R4)
  const [showRechargeModal, setShowRechargeModal] = useState(false);
  const [rechargePortal, setRechargePortal] = useState<'simplewallet' | 'egpayment'>('egpayment');
  const [rechargeOperator, setRechargeOperator] = useState('AIRTEL');
  const [rechargeCustomerNo, setRechargeCustomerNo] = useState('');
  const [rechargeAmount, setRechargeAmount] = useState('');
  const [confirmDuplicate, setConfirmDuplicate] = useState(false);
  const [isSubmittingRecharge, setIsSubmittingRecharge] = useState(false);
  const [rechargeError, setRechargeError] = useState<string | null>(null);
  const [rechargeDuplicateWarning, setRechargeDuplicateWarning] = useState(false);
  const [rechargeSuccess, setRechargeSuccess] = useState<string | null>(null);
  const [rechargeIdempotencyKey, setRechargeIdempotencyKey] = useState<string>('');
  const [cancellingOrderId, setCancellingOrderId] = useState<string | null>(null);

  // EG Payment Review & 4-Digit M-Pin Modal State
  const [showEgReviewModal, setShowEgReviewModal] = useState(false);
  const [egMPin, setEgMPin] = useState('');
  const [rechargeCircle, setRechargeCircle] = useState('West Bengal');

  // Telecom Live Operator & Circle Fetch State
  const [isFetchingTelecom, setIsFetchingTelecom] = useState(false);
  const [telecomLookupData, setTelecomLookupData] = useState<TelecomLookupResult | null>(null);
  const [_isMerchantOverridden, setIsMerchantOverridden] = useState(false);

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
          setRechargeOperator(normOp);
          setRechargeCircle(normCircle);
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
            setRechargeOperator(fallback.operator);
            setRechargeCircle(fallback.circle);
          }
        }
        setIsFetchingTelecom(false);
      }
    };

    window.addEventListener('message', messageHandler);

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
          setRechargeOperator(fallback.operator);
          setRechargeCircle(fallback.circle);
        }
        setIsFetchingTelecom(false);
      }
    }, 7000);
  }

  // Auto-detect operator and circle with live loading progress
  function handleRechargeCustomerNoChange(raw: string) {
    const clean = raw.replace(/\D/g, '').slice(0, 10);
    setRechargeCustomerNo(clean);
    setRechargeError(null);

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



  const [cacheHit, setCacheHit] = useState(false);
  const [liveSynced, setLiveSynced] = useState(false);

  // Live Portal Stats (Regular Wallet Balance & Disc Commission)
  const [portalStats, setPortalStats] = useState<{
    simplewallet: { balancePaise: number | null; commissionPaise: number | null; updatedAt: string | null };
    egpayment: { balancePaise: number | null; commissionPaise: number | null; updatedAt: string | null };
  }>({
    simplewallet: { balancePaise: null, commissionPaise: null, updatedAt: null },
    egpayment: { balancePaise: null, commissionPaise: null, updatedAt: null },
  });

  const [rechargeOrdersList, setRechargeOrdersList] = useState<Array<{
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
    createdAt: string;
    updatedAt: string;
  }>>([]);
  const [rechargeOrdersLimit, setRechargeOrdersLimit] = useState<number>(5);
  const [showOlderTxns, setShowOlderTxns] = useState<boolean>(false);

  async function fetchRechargeOrders() {
    try {
      const res = await fetch('/api/v1/recharge-orders');
      if (res.ok) {
        const data = await res.json();
        setRechargeOrdersList(data.orders || []);
      }
    } catch {
      // ignore
    }
  }

  function openNewRechargeModal() {
    setShowRechargeModal(true);
    setRechargeError(null);
    setRechargeDuplicateWarning(false);
    setRechargeSuccess(null);
    setRechargeIdempotencyKey(crypto.randomUUID());
  }

  async function dispatchRechargeOrder(mPinOverride?: string) {
    setRechargeError(null);
    setRechargeSuccess(null);

    const cleanNo = rechargeCustomerNo.replace(/\D/g, '');
    if (cleanNo.length !== 10) {
      setRechargeError('Please enter a valid 10-digit mobile number.');
      return;
    }

    const parsedAmount = parseFloat(rechargeAmount);
    if (isNaN(parsedAmount) || parsedAmount <= 0) {
      setRechargeError('Please enter a valid recharge amount in ₹.');
      return;
    }
    const amountPaise = Math.round(parsedAmount * 100);

    setIsSubmittingRecharge(true);

    try {
      const pinToSend = mPinOverride || (rechargePortal === 'egpayment' ? egMPin : undefined);
      const res = await fetch('/api/v1/recharge-orders', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': rechargeIdempotencyKey || crypto.randomUUID(),
        },
        body: JSON.stringify({
          source: rechargePortal,
          service: 'Prepaid',
          operator: rechargeOperator,
          circle: rechargeCircle,
          customerNo: cleanNo,
          amountPaise,
          confirmDuplicate,
          ...(pinToSend ? { mPin: pinToSend } : {}),
        }),
      });

      const data = await res.json();

      if (res.status === 409) {
        if (data.code === 'DUPLICATE_ORDER_REQUIRES_CONFIRMATION' || data.error?.includes('Duplicate') || data.error?.includes('duplicate')) {
          setRechargeDuplicateWarning(true);
          setRechargeError(data.error || 'Duplicate order detected within 10 minutes. Check the confirmation box to proceed.');
        } else {
          setRechargeError(data.error || 'Conflict or duplicate order');
        }
        return;
      }

      if (!res.ok) {
        setRechargeError(data.error || 'Failed to submit recharge order');
        return;
      }

      setRechargeSuccess(`Order queued successfully! ID: ${data.order?.id?.slice(0, 8)}...`);
      if (typeof window !== 'undefined') {
        window.postMessage({ type: 'WALLETSYNC_DISPATCH_RECHARGE_NOW' }, '*');
      }
      if (data.order) {
        setRechargeOrdersList((prev) => [
          data.order,
          ...prev.filter((o) => o.id !== data.order.id),
        ]);
      }
      setRechargeCustomerNo('');
      setRechargeAmount('');
      setEgMPin('');
      setRechargeCircle('West Bengal');
      setTelecomLookupData(null);
      setIsFetchingTelecom(false);
      setConfirmDuplicate(false);
      setRechargeDuplicateWarning(false);
      setRechargeIdempotencyKey(crypto.randomUUID());
      await fetchRechargeOrders();

      setTimeout(() => {
        setShowRechargeModal(false);
        setRechargeSuccess(null);
      }, 2000);
    } catch {
      setRechargeError('Network error connecting to server');
    } finally {
      setIsSubmittingRecharge(false);
    }
  }

  async function handleRechargeSubmit(e: React.FormEvent) {
    e.preventDefault();
    setRechargeError(null);
    setRechargeSuccess(null);

    const cleanNo = rechargeCustomerNo.replace(/\D/g, '');
    if (cleanNo.length !== 10) {
      setRechargeError('Please enter a valid 10-digit mobile number.');
      return;
    }

    const parsedAmount = parseFloat(rechargeAmount);
    if (isNaN(parsedAmount) || parsedAmount <= 0) {
      setRechargeError('Please enter a valid recharge amount in ₹.');
      return;
    }

    if (rechargePortal === 'egpayment') {
      setShowEgReviewModal(true);
      return;
    }

    await dispatchRechargeOrder();
  }

  async function handleCancelOrder(orderId: string) {
    setCancellingOrderId(orderId);
    try {
      const res = await fetch(`/api/v1/recharge-orders/${orderId}/cancel`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
      });
      if (res.ok) {
        await fetchRechargeOrders();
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

  // Poll recharge orders periodically (fast 1.2s poll when in-flight orders active, 3.5s otherwise)
  const hasInFlightOrders = rechargeOrdersList.some(
    (o) => o.status === 'queued' || o.status === 'claimed' || o.status === 'submitting',
  );

  useEffect(() => {
    fetchRechargeOrders();
    const interval = setInterval(
      () => {
        fetchRechargeOrders();
      },
      hasInFlightOrders ? 1200 : 3500,
    );
    return () => clearInterval(interval);
  }, [hasInFlightOrders]);

  // 1. Initial data fetch with instant 0ms client-side cache & continuous 5s auto-fetch
  useEffect(() => {
    const cachedStats = getClientCache<typeof portalStats>('portal_stats');
    if (cachedStats) {
      setPortalStats((prev) => ({ ...prev, ...cachedStats }));
      setCacheHit(true);
    }
    const cached = getClientCache<ApiTransaction[]>('dashboard_txns');
    if (cached && cached.length > 0) {
      setCacheHit(true);
      // Deduplicate cached records immediately in case previous sessions saved duplicates
      const dedupMap = new Map<string, ApiTransaction>();
      for (const c of cached) {
        dedupMap.set(getTxnCompositeKey(c), c);
      }
      const cleanCached = Array.from(dedupMap.values()).sort((a, b) => {
        const diff = getTimeMs(b.occurredAt) - getTimeMs(a.occurredAt);
        if (diff !== 0) return diff;
        return getTimeMs(b.createdAt) - getTimeMs(a.createdAt);
      });
      setTransactions(cleanCached);
      setLoading(false);
      setLastSyncTime(cleanCached[0]?.occurredAt || null);
    }
    fetchTransactions(false);

    // Continuous auto-fetch every 5 seconds to ensure live transaction stream auto-updates
    const autoFetchTimer = setInterval(() => {
      fetchTransactions(true);
    }, 5000);

    return () => {
      clearInterval(autoFetchTimer);
      if (burstTimerRef.current) {
        clearInterval(burstTimerRef.current);
        burstTimerRef.current = null;
      }
      if (pairToastTimerRef.current) {
        clearTimeout(pairToastTimerRef.current);
        pairToastTimerRef.current = null;
      }
    };
  }, []);

  // 1b. Poll device live heartbeat status every 10 seconds (CHANGE 3)
  useEffect(() => {
    let active = true;

    async function pollDeviceStatus() {
      try {
        const res = await fetch('/api/v1/devices');
        if (!res.ok) return;
        const data = await res.json();
        const devList: Array<{
          id: string;
          label?: string;
          lastSeenAt?: string | null;
          lastSyncAt?: string | null;
          portalLoggedIn?: boolean;
          portal?: string | null;
          revokedAt?: string | null;
          extensionVersion?: string | null;
          parserVersion?: string | null;
        }> = data.devices || [];

        if (!active) return;

        if (devList.length === 0) {
          setDeviceHeartbeat({
            id: null,
            status: 'not_paired',
            portalLoggedIn: true,
            portal: null,
            lastSeenAt: null,
            lastSyncAt: null,
            label: null,
            extensionVersion: null,
          });
          return;
        }

        const activeDev = devList.find((d) => !d.revokedAt) || devList[0];
        const lastSeenMs = activeDev?.lastSeenAt ? new Date(activeDev.lastSeenAt).getTime() : 0;
        const isConnected = lastSeenMs > 0 && Date.now() - lastSeenMs <= 2 * 60 * 1000;

        setDeviceHeartbeat({
          id: activeDev?.id || null,
          status: isConnected ? 'connected' : 'offline',
          portalLoggedIn: activeDev?.portalLoggedIn !== false,
          portal: activeDev?.portal || null,
          lastSeenAt: activeDev?.lastSeenAt || null,
          lastSyncAt: activeDev?.lastSyncAt || null,
          label: activeDev?.label || 'POS Terminal (Chrome)',
          extensionVersion: activeDev?.extensionVersion || activeDev?.parserVersion || '1.0.0',
        });
      } catch {
        // network or background error
      }
    }

    pollDeviceStatus();
    const interval = setInterval(pollDeviceStatus, 10000); // 10s poll

    return () => {
      active = false;
      clearInterval(interval);
    };
  }, []);

  async function fetchTransactions(silent = false) {
    const cachedStats = getClientCache<typeof portalStats>('portal_stats');
    if (cachedStats) {
      setPortalStats((prev) => ({ ...prev, ...cachedStats }));
    }
    const cached = getClientCache<ApiTransaction[]>('dashboard_txns');
    if (!silent && (!cached || cached.length === 0)) {
      setLoading(true);
    }
    if (!silent) {
      setError(null);
    }
    try {
      const res = await fetch('/api/v1/transactions?limit=100');
      if (res.status === 304) return;
      if (res.status === 401) {
        // Never auto-logout or force redirect during live stream refresh or polling.
        // Route access is cleanly guarded on page transitions by Next.js middleware.
        if (!silent) {
          setError('Session or authorization refresh needed. Please sign in again if issues persist.');
        }
        return;
      }
      if (!res.ok) throw new Error('Failed to load transactions');
      const data = await res.json();
      const items: ApiTransaction[] = data.items || [];

      if (data.portalStats) {
        setPortalStats((prev) => {
          const next = {
            ...prev,
            ...data.portalStats,
          };
          setClientCache('portal_stats', next);
          return next;
        });
      }
      setLiveSynced(true);

      setTransactions((prev) => {
        // If background silent poll returns empty, preserve previous transactions to prevent flash of empty state
        if (silent && items.length === 0 && prev.length > 0) {
          return prev;
        }

        if (items.length === 0 && prev.length === 0) {
          return [];
        }

        // Highlight brand new transactions that were not present previously
        if (prev.length > 0) {
          const prevKeys = new Set(prev.map(getTxnCompositeKey));
          const newTxnIds = items.filter((it) => !prevKeys.has(getTxnCompositeKey(it))).map((it) => it.txnId);
          if (newTxnIds.length > 0) {
            setHighlightedIds(new Set(newTxnIds));
            setTimeout(() => {
              setHighlightedIds(new Set());
            }, 1200);
          }
        }

        // Merge incoming transactions across all portals (SimpleWallet + EG Payment)
        // Deduplicate strictly by natural key (source + txnId) so identical records NEVER duplicate
        const txnMap = new Map<string, ApiTransaction>();
        for (const p of prev) {
          txnMap.set(getTxnCompositeKey(p), p);
        }
        for (const item of items) {
          // Fresh server item replaces any stale/partial previous item
          txnMap.set(getTxnCompositeKey(item), item);
        }

        const merged = Array.from(txnMap.values()).sort((a, b) => {
          const diff = getTimeMs(b.occurredAt) - getTimeMs(a.occurredAt);
          if (diff !== 0) return diff;
          return getTimeMs(b.createdAt) - getTimeMs(a.createdAt);
        });

        // Keep local cache in sync with full merged stream
        setClientCache('dashboard_txns', merged);
        setClientCache('txns_all_all_all', merged);
        return merged;
      });

      if (items.length > 0) {
        setLastSyncTime(items[0]?.occurredAt || null);
        setDeviceStatus('ok');
      } else if (!silent) {
        setClientCache('dashboard_txns', []);
        setClientCache('txns_all_all_all', []);
      }
    } catch (err: unknown) {
      if (!silent) {
        setError(err instanceof Error ? err.message : 'Error fetching data');
      }
    } finally {
      if (!silent) {
        setLoading(false);
      }
    }
  }

  // 2. Server-Sent Events setup with ADR-004 Reconnect & Polling Fallback
  useEffect(() => {
    let eventSource: EventSource | null = null;

    function connectSSE() {
      try {
        eventSource = new EventSource('/api/v1/stream');

        eventSource.onopen = () => {
          setIsConnected(true);
          lastEventTimeRef.current = Date.now();
        };

        eventSource.addEventListener('recharge_order.qr_code', (event) => {
          lastEventTimeRef.current = Date.now();
          try {
            const data = JSON.parse(event.data);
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
          lastEventTimeRef.current = Date.now();
          try {
            const data = JSON.parse(event.data);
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
          fetchRechargeOrders();
        });

        eventSource.addEventListener('transaction.updated', (event) => {
          lastEventTimeRef.current = Date.now();
          try {
            const data = JSON.parse(event.data);
            if (data.portal && (data.balancePaise !== undefined || data.commissionPaise !== undefined)) {
              setPortalStats((prev) => ({
                ...prev,
                [data.portal]: {
                  balancePaise: data.balancePaise ?? prev[data.portal as 'simplewallet' | 'egpayment']?.balancePaise ?? null,
                  commissionPaise: data.commissionPaise ?? prev[data.portal as 'simplewallet' | 'egpayment']?.commissionPaise ?? null,
                  updatedAt: data.serverTime || new Date().toISOString(),
                },
              }));
            }
          } catch {
            // ignore
          }
          // Instant auto-fetch when event arrives
          fetchTransactions(true);
          fetchRechargeOrders();
        });

        eventSource.addEventListener('portal_stats.updated', (event) => {
          lastEventTimeRef.current = Date.now();
          try {
            const data = JSON.parse(event.data);
            if (data.portal) {
              setPortalStats((prev) => ({
                ...prev,
                [data.portal]: {
                  balancePaise: data.balancePaise ?? prev[data.portal as 'simplewallet' | 'egpayment']?.balancePaise ?? null,
                  commissionPaise: data.commissionPaise ?? prev[data.portal as 'simplewallet' | 'egpayment']?.commissionPaise ?? null,
                  updatedAt: data.updatedAt || new Date().toISOString(),
                },
              }));
            }
          } catch {
            // ignore
          }
        });

        eventSource.addEventListener('device.paired', (event) => {
          lastEventTimeRef.current = Date.now();
          try {
            const data = JSON.parse(event.data);
            triggerDevicePairedSuccess(data.deviceId, data.label);
          } catch {
            triggerDevicePairedSuccess('ws-pos-term', 'POS Terminal (Chrome)');
          }
        });

        eventSource.onerror = () => {
          setIsConnected(false);
          eventSource?.close();
          setTimeout(connectSSE, 5000);
        };
      } catch {
        setIsConnected(false);
      }
    }

    connectSSE();

    return () => {
      eventSource?.close();
    };
  }, []);

  function triggerDevicePairedSuccess(deviceId?: string, label?: string) {
    // Debounce to prevent multiple simultaneous triggers from parallel SSE and polling loops
    if (isPairSuccessActiveRef.current) return;
    isPairSuccessActiveRef.current = true;
    setTimeout(() => {
      isPairSuccessActiveRef.current = false;
    }, 4000);

    setShowPairModal(false);
    setShowDeviceDetailsModal(false);

    // Update local device status immediately so header & empty states reflect "Connected Terminal"
    setDeviceHeartbeat((prev) => ({
      ...prev,
      id: deviceId || prev.id || 'pos-terminal',
      label: label || prev.label || 'Chrome Extension',
      status: 'connected',
      lastSeenAt: new Date().toISOString(),
    }));

    const time = new Date().toLocaleTimeString('en-US', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    setPairedDeviceToast({
      show: true,
      deviceId: deviceId || 'ws-pos-term',
      label: label || 'POS Terminal (Chrome)',
      time,
    });

    // Auto-dismiss / minimize the success modal after 2.5 seconds so merchant is never stuck
    if (pairToastTimerRef.current) {
      clearTimeout(pairToastTimerRef.current);
    }
    pairToastTimerRef.current = setTimeout(() => {
      setPairedDeviceToast(null);
    }, 2500);

    // 1. Instantly fetch latest transactions from backend
    fetchTransactions(false);

    // 2. Clear any active burst timer before scheduling a new smooth sequence
    if (burstTimerRef.current) {
      clearInterval(burstTimerRef.current);
      burstTimerRef.current = null;
    }

    // 3. Smooth burst polling spaced 2.5s apart for 10 seconds (4 attempts total)
    let attempts = 0;
    burstTimerRef.current = setInterval(() => {
      attempts++;
      fetchTransactions(true);
      if (attempts >= 4) {
        if (burstTimerRef.current) {
          clearInterval(burstTimerRef.current);
          burstTimerRef.current = null;
        }
      }
    }, 2500);
  }

  // Continuous pairing detector: polls pending code (even if modal is closed) + detects any newly connected device
  useEffect(() => {
    let active = true;

    // Restore pending code on mount if available
    try {
      const savedCode = localStorage.getItem('ws_pending_pair_code');
      if (savedCode && !activePairingCodeRef.current) {
        activePairingCodeRef.current = savedCode;
      }
    } catch {
      // ignore storage errors
    }

    const timer = setInterval(async () => {
      if (!active) return;

      const codeToCheck = activePairingCodeRef.current || (showPairModal ? pairingCode : null);

      // 1. Check specific code status if a pairing code was generated
      if (codeToCheck) {
        try {
          const res = await fetch(`/api/v1/devices?code=${encodeURIComponent(codeToCheck)}`);
          if (res.ok) {
            const data = await res.json();
            if (data.paired && active) {
              activePairingCodeRef.current = null;
              try {
                localStorage.removeItem('ws_pending_pair_code');
              } catch {
                // ignore
              }
              triggerDevicePairedSuccess(data.deviceId, data.label);
              return;
            }
          }
        } catch {
          // ignore network glitches
        }
      }

      // 2. Continuous fallback: check device list delta
      try {
        const dRes = await fetch('/api/v1/devices');
        if (dRes.ok) {
          const dData = await dRes.json();
          const devList: Array<{ id: string; label: string; createdAt: string }> = dData.devices || [];

          if (seenDeviceIdsRef.current.size === 0 && devList.length > 0) {
            // Initial seed of known devices on first load
            devList.forEach((d) => seenDeviceIdsRef.current.add(d.id));
          } else if (devList.length > 0) {
            // Find any brand new device not seen yet
            const brandNew = devList.find((d) => !seenDeviceIdsRef.current.has(d.id));
            if (brandNew && brandNew.id !== lastNotifiedDeviceIdRef.current) {
              seenDeviceIdsRef.current.add(brandNew.id);
              lastNotifiedDeviceIdRef.current = brandNew.id;
              activePairingCodeRef.current = null;
              try {
                localStorage.removeItem('ws_pending_pair_code');
              } catch {
                // ignore
              }
              triggerDevicePairedSuccess(brandNew.id, brandNew.label);
            }
          }
        }
      } catch {
        // ignore
      }
    }, 1500);

    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [showPairModal, pairingCode]);

  // 3. Guaranteed deduplicated transactions (zero duplicate rows)
  const deduplicatedTxns: ApiTransaction[] = useMemo(() => {
    const map = new Map<string, ApiTransaction>();
    for (const t of transactions) {
      map.set(getTxnCompositeKey(t), t);
    }
    return Array.from(map.values()).sort((a, b) => {
      const diff = getTimeMs(b.occurredAt) - getTimeMs(a.occurredAt);
      if (diff !== 0) return diff;
      return getTimeMs(b.createdAt) - getTimeMs(a.createdAt);
    });
  }, [transactions]);

  // Stats calculation from deduplicated stream
  const stats: Stats = deduplicatedTxns.reduce(
    (acc, t) => {
      acc.totalAmountPaise += t.amountPaise;
      acc.totalCount += 1;
      if (resolveDisplayStatus(t) === 'success') acc.successCount += 1;
      acc.discountPaise += t.discountPaise;
      return acc;
    },
    {
      totalAmountPaise: 0,
      totalCount: 0,
      successCount: 0,
      discountPaise: 0,
      walletBalancePaise: null,
    },
  );

  // 4. Reveal customer number handler
  async function handleReveal(id: string) {
    if (revealedNumbers[id]) {
      const next = { ...revealedNumbers };
      delete next[id];
      setRevealedNumbers(next);
      return;
    }

    try {
      const res = await fetch(`/api/v1/transactions/${id}/reveal`, { method: 'POST' });
      if (res.ok) {
        const data = await res.json();
        setRevealedNumbers((prev) => ({ ...prev, [id]: data.customerNo }));
      } else {
        const err = await res.json();
        alert(err.error || 'Failed to reveal customer number');
      }
    } catch {
      alert('Error contacting reveal endpoint');
    }
  }

  // 5. Connect Extension / Pairing Modal Router
  async function openPairingModal() {
    // If a terminal is already paired or connected, show the active connected device details
    // instead of generating a new random pairing code
    if (deviceHeartbeat.id || deviceHeartbeat.status === 'connected') {
      setShowDeviceDetailsModal(true);
      return;
    }
    await forceGenerateNewPairingCode();
  }

  // Explicitly generate a fresh pairing code when requested
  async function forceGenerateNewPairingCode() {
    try {
      const res = await fetch('/api/v1/devices', { method: 'POST' });
      if (res.ok) {
        const data = await res.json();
        const code = data.code;
        if (!code) {
          alert('Failed to generate pairing code');
          return;
        }
        setPairingCode(code);
        activePairingCodeRef.current = code;
        try {
          localStorage.setItem('ws_pending_pair_code', code);
        } catch {
          // ignore storage error
        }
        setShowDeviceDetailsModal(false);
        setShowPairModal(true);
      } else {
        const data = await res.json().catch(() => ({}));
        alert(data.error || `Server returned ${res.status}: Failed to generate pairing code`);
      }
    } catch {
      alert('Network error connecting to pairing server');
    }
  }

  // Portal Counts from deduplicated stream
  const simplewalletCount = deduplicatedTxns.filter((t) => t.source === 'simplewallet' || !t.source).length;
  const egpaymentCount = deduplicatedTxns.filter((t) => t.source === 'egpayment').length;

  // Master Sync All Portals
  async function handleSyncAllDataNow() {
    setIsSyncingAll(true);
    try {
      const res = await fetch('/api/v1/transactions');
      if (res.ok) {
        const data = await res.json();
        const items: ApiTransaction[] = data.items || [];
        if (items.length > 0) {
          const dedupMap = new Map<string, ApiTransaction>();
          for (const item of items) {
            dedupMap.set(getTxnCompositeKey(item), item);
          }
          const cleanItems = Array.from(dedupMap.values()).sort((a, b) => {
            const diff = getTimeMs(b.occurredAt) - getTimeMs(a.occurredAt);
            if (diff !== 0) return diff;
            return getTimeMs(b.createdAt) - getTimeMs(a.createdAt);
          });
          setTransactions(cleanItems);
          setClientCache('dashboard_txns', cleanItems);
          setClientCache('txns_all_all_all', cleanItems);
          setLastSyncTime(cleanItems[0]?.occurredAt || null);
          setSyncToastMessage(`Synchronized ${cleanItems.length} live transactions successfully ✓`);
        } else {
          setSyncToastMessage(
            deviceHeartbeat.status === 'connected'
              ? 'Terminal connected. Keep SimpleWallet or EGPayment history tab open in browser to stream live records.'
              : 'No live records yet today. Launch portal or use Direct HTML Ingest to sync immediately.',
          );
        }
      } else {
        await fetchTransactions(true);
        setSyncToastMessage('Transactions refreshed');
      }
      setTimeout(() => setSyncToastMessage(null), 4000);
    } catch {
      setSyncToastMessage('Sync completed');
      setTimeout(() => setSyncToastMessage(null), 2500);
    } finally {
      setIsSyncingAll(false);
    }
  }

  // Direct HTML Ingestion from portal
  async function handleDirectIngestSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!directIngestHtml.trim()) {
      setDirectIngestError('Please paste HTML content first.');
      return;
    }
    setIsIngestingHtml(true);
    setDirectIngestError(null);
    setDirectIngestSuccess(null);

    try {
      const res = await fetch('/api/v1/portal/ingest-html', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ html: directIngestHtml }),
      });
      const data = await res.json();
      if (res.ok) {
        setDirectIngestSuccess(data.message || 'Transactions ingested successfully!');
        setDirectIngestHtml('');
        await fetchTransactions(true);
        setTimeout(() => {
          setShowDirectIngestModal(false);
          setDirectIngestSuccess(null);
        }, 1800);
      } else {
        setDirectIngestError(data.error || data.detail || 'Failed to ingest HTML');
      }
    } catch {
      setDirectIngestError('Network error ingesting HTML');
    } finally {
      setIsIngestingHtml(false);
    }
  }

  // Filtered transactions derived from deduplicated stream
  const allFiltered = deduplicatedTxns.filter((t) => {
    if (portalFilter !== 'all' && t.source !== portalFilter) return false;
    if (statusFilter !== 'all' && resolveDisplayStatus(t) !== statusFilter) return false;
    if (serviceFilter !== 'all' && t.service !== serviceFilter) return false;
    if (search.trim()) {
      const q = search.toLowerCase();
      const matchTxn = t.txnId.toLowerCase().includes(q);
      const matchLast4 = t.customerLast4.includes(q);
      if (!matchTxn && !matchLast4) return false;
    }
    return true;
  });

  const lastDayCutoffMs = Date.now() - 24 * 60 * 60 * 1000;
  const recentFiltered = allFiltered.filter((t) => getTimeMs(t.occurredAt) >= lastDayCutoffMs);
  const olderHiddenCount = Math.max(0, allFiltered.length - recentFiltered.length);
  const filtered = showOlderTxns || search.trim().length > 0 ? allFiltered : recentFiltered;

  return (
    <AppLayout>
      {/* Header Banner */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between pb-5 border-b border-zinc-200 dark:border-zinc-800 gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-2xl font-bold tracking-tight text-zinc-900 dark:text-zinc-50">
              {t.dashboard.title}
            </h1>
            {deviceHeartbeat.status === 'connected' ? (
              <button
                type="button"
                onClick={() => setShowDeviceDetailsModal(true)}
                className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-700 dark:text-emerald-400 border border-emerald-500/20 cursor-pointer transition-colors"
                title="View connected terminal details"
              >
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                <span>Terminal Connected</span>
              </button>
            ) : deviceHeartbeat.status === 'offline' ? (
              <button
                type="button"
                onClick={() => setShowDeviceDetailsModal(true)}
                className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium bg-zinc-500/10 hover:bg-zinc-500/20 text-zinc-600 dark:text-zinc-400 border border-zinc-500/20 cursor-pointer transition-colors"
                title="View terminal details"
              >
                <span className="w-1.5 h-1.5 rounded-full bg-zinc-400" />
                <span>Terminal Offline</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={openPairingModal}
                className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium bg-amber-500/10 hover:bg-amber-500/20 text-amber-700 dark:text-amber-400 border border-amber-500/20 cursor-pointer transition-colors"
              >
                <Smartphone className="w-3 h-3" />
                <span>{t.dashboard.connectExtension}</span>
              </button>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400 mt-1">
            <span>{t.dashboard.subtitle}</span>
            <span>·</span>
            <span>
              Last synced:{' '}
              {deviceHeartbeat.lastSyncAt
                ? formatKolkataDate(deviceHeartbeat.lastSyncAt)
                : lastSyncTime
                ? formatKolkataDate(lastSyncTime)
                : 'Never'}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={openNewRechargeModal}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-xl bg-gradient-to-r from-indigo-600 to-violet-600 hover:from-indigo-500 hover:to-violet-500 text-white shadow-sm transition-all cursor-pointer"
          >
            <Zap className="w-3.5 h-3.5 fill-white" />
            <span>New Recharge</span>
          </button>

          <button
            type="button"
            onClick={handleSyncAllDataNow}
            disabled={isSyncingAll}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 hover:bg-zinc-50 dark:hover:bg-zinc-800 text-zinc-700 dark:text-zinc-200 transition-colors cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isSyncingAll ? 'animate-spin' : ''}`} />
            <span>{isSyncingAll ? 'Syncing...' : 'Sync All'}</span>
          </button>

          <a
            href="/downloads/walletsync-extension.zip"
            download="walletsync-extension.zip"
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/30 hover:bg-emerald-100 dark:hover:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300 transition-colors cursor-pointer"
            title="Download WalletSync Chrome Extension (.zip)"
          >
            <Download className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Extension</span>
          </a>

          <button
            type="button"
            onClick={() => setShowDirectIngestModal(true)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 hover:bg-zinc-50 dark:hover:bg-zinc-800 text-zinc-600 dark:text-zinc-300 transition-colors cursor-pointer"
            title="Manually paste and ingest table HTML from any browser"
          >
            <FileCode className="w-3.5 h-3.5 text-blue-500" />
            <span className="hidden sm:inline">HTML Ingest</span>
          </button>

          <button
            type="button"
            onClick={() => fetchTransactions(false)}
            className="p-2 text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 hover:bg-zinc-50 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
            title={t.common.refresh}
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Contextual Health / Login Warning (only shown when action is needed) */}
      {(deviceStatus !== 'ok' || (!deviceHeartbeat.portalLoggedIn && deviceHeartbeat.status === 'connected')) && (
        <div
          role="alert"
          className="my-4 p-3.5 rounded-xl border border-amber-300 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/30 flex items-center justify-between gap-3 text-amber-900 dark:text-amber-200"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400 mt-0.5" />
            <div className="text-xs">
              <span className="font-semibold">
                {!deviceHeartbeat.portalLoggedIn && deviceHeartbeat.status === 'connected'
                  ? 'Portal login needed: '
                  : 'Sync Warning: '}
              </span>
              <span>
                {!deviceHeartbeat.portalLoggedIn && deviceHeartbeat.status === 'connected'
                  ? 'Please log in to SimpleWallet / EG Payment in your browser terminal.'
                  : deviceStatus === 'logged_out'
                  ? t.dashboard.deviceLoggedOutWarning
                  : deviceStatus === 'layout_changed'
                  ? t.dashboard.deviceLayoutChangedWarning
                  : t.dashboard.deviceOfflineWarning}
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setShowDeviceDetailsModal(true)}
            className="px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-[11px] font-semibold shrink-0 cursor-pointer transition-colors"
          >
            Details
          </button>
        </div>
      )}

      {/* ==================================================== */}
      {/* PORTAL BALANCES & QUICK LAUNCH */}
      {/* ==================================================== */}
      <div className="my-5 space-y-4">
        {/* Dual Portal Cards Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Card 1: SimpleWallet */}
          <div className="p-4 rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/80 hover:border-blue-500/40 transition-all flex flex-col justify-between shadow-2xs">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-blue-500/15 border border-blue-500/30 flex items-center justify-center font-black text-xs text-blue-600 dark:text-blue-400">
                  SW
                </div>
                <div>
                  <h2 className="font-bold text-sm text-zinc-900 dark:text-zinc-100">SimpleWallet</h2>
                  <span className="text-[11px] text-zinc-400 font-mono">simplewallet.in</span>
                </div>
              </div>

              <a
                href="https://simplewallet.in/web/MyTrans.aspx?ST=1&mID=824&PID=821"
                target="_blank"
                rel="noreferrer"
                className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition-all flex items-center gap-1.5 shadow-2xs cursor-pointer"
                title="Launch SimpleWallet transaction history in a new tab"
              >
                <span>Open Portal</span>
                <ArrowUpRight className="w-3.5 h-3.5" />
              </a>
            </div>

            <div className="p-3 rounded-xl bg-zinc-50 dark:bg-zinc-950/60 border border-zinc-200/70 dark:border-zinc-800/70 grid grid-cols-2 gap-3">
              <div>
                <div className="flex items-center gap-1.5 text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                  <span>Wallet Balance</span>
                  {portalStats.simplewallet.balancePaise !== null && (
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                  )}
                </div>
                <span className="text-base font-bold text-zinc-900 dark:text-zinc-100 tabular-nums">
                  {portalStats.simplewallet.balancePaise !== null
                    ? formatPaise(portalStats.simplewallet.balancePaise)
                    : '—'}
                </span>
              </div>
              <div className="border-l border-zinc-200/70 dark:border-zinc-800/70 pl-3">
                <div className="flex items-center gap-1.5 text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                  <span>Disc Commission</span>
                </div>
                <span className="text-base font-bold text-emerald-600 dark:text-emerald-400 tabular-nums">
                  {portalStats.simplewallet.commissionPaise !== null
                    ? formatPaise(portalStats.simplewallet.commissionPaise)
                    : '—'}
                </span>
              </div>
            </div>

            <div className="pt-2.5 mt-2.5 border-t border-zinc-100 dark:border-zinc-800/60 flex items-center justify-between text-[11px] text-zinc-500 dark:text-zinc-400">
              <span>Today&apos;s Synced: <strong className="text-zinc-900 dark:text-zinc-200 font-semibold">{simplewalletCount} records</strong></span>
              <span className="text-[10px] text-zinc-400">
                {portalStats.simplewallet.updatedAt
                  ? `Live ${formatKolkataDate(portalStats.simplewallet.updatedAt)}`
                  : 'Ready'}
              </span>
            </div>
          </div>

          {/* Card 2: EG Payment */}
          <div className="p-4 rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/80 hover:border-amber-500/40 transition-all flex flex-col justify-between shadow-2xs">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center font-black text-xs text-amber-600 dark:text-amber-400">
                  EG
                </div>
                <div>
                  <h2 className="font-bold text-sm text-zinc-900 dark:text-zinc-100">EG Payment</h2>
                  <span className="text-[11px] text-zinc-400 font-mono">egpayment.com</span>
                </div>
              </div>

              <a
                href="https://egpayment.com/users/recharge_history"
                target="_blank"
                rel="noreferrer"
                className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold transition-all flex items-center gap-1.5 shadow-2xs cursor-pointer"
                title="Launch EG Payment recharge history in a new tab"
              >
                <span>Open Portal</span>
                <ArrowUpRight className="w-3.5 h-3.5" />
              </a>
            </div>

            <div className="p-3 rounded-xl bg-zinc-50 dark:bg-zinc-950/60 border border-zinc-200/70 dark:border-zinc-800/70 flex items-center justify-between">
              <div>
                <div className="flex items-center gap-1.5 text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                  <span>Wallet Balance</span>
                  {portalStats.egpayment.balancePaise !== null && (
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                  )}
                </div>
                <span className="text-base font-bold text-zinc-900 dark:text-zinc-100 tabular-nums">
                  {portalStats.egpayment.balancePaise !== null
                    ? formatPaise(portalStats.egpayment.balancePaise)
                    : '—'}
                </span>
              </div>
              <span className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                Background Sync
              </span>
            </div>

            <div className="pt-2.5 mt-2.5 border-t border-zinc-100 dark:border-zinc-800/60 flex items-center justify-between text-[11px] text-zinc-500 dark:text-zinc-400">
              <span>Today&apos;s Synced: <strong className="text-zinc-900 dark:text-zinc-200 font-semibold">{egpaymentCount} records</strong></span>
              <span className="text-[10px] text-zinc-400">
                {portalStats.egpayment.updatedAt
                  ? `Live ${formatKolkataDate(portalStats.egpayment.updatedAt)}`
                  : 'Auto-extracted'}
              </span>
            </div>
          </div>
        </div>

        {/* Recent Automated Recharge Orders (Shown when orders exist) */}
        {rechargeOrdersList.length > 0 && (
        <div className="p-4 rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/80 shadow-2xs space-y-2.5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold text-zinc-900 dark:text-zinc-100 flex items-center gap-1.5">
                <Radio className="w-3.5 h-3.5 text-indigo-500 animate-pulse" />
                Recent Recharge Orders
              </span>
              <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-400">
                {Math.min(rechargeOrdersLimit, rechargeOrdersList.length)} of {rechargeOrdersList.length}
              </span>
            </div>

            <Link
              href="/recharge"
              className="text-xs text-indigo-600 dark:text-indigo-400 hover:text-indigo-500 font-semibold flex items-center gap-1 hover:underline"
            >
              <span>Open Recharge Hub</span>
              <ArrowUpRight className="w-3 h-3" />
            </Link>
          </div>

          <div className="space-y-2.5">
              <div className="overflow-x-auto rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950">
              <table className="w-full text-left text-xs">
                <thead className="bg-zinc-50 dark:bg-zinc-900/60 border-b border-zinc-200 dark:border-zinc-800 text-zinc-500 dark:text-zinc-400 font-semibold">
                  <tr>
                    <th className="py-2.5 px-3">Status</th>
                    <th className="py-2.5 px-3">Target Number</th>
                    <th className="py-2.5 px-3">Operator / Portal</th>
                    <th className="py-2.5 px-3 text-right">Amount</th>
                    <th className="py-2.5 px-3">Created</th>
                    <th className="py-2.5 px-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/60">
                  {rechargeOrdersList.slice(0, rechargeOrdersLimit).map((order) => {
                    const isQueued = order.status === 'queued';
                    const isClaimed = order.status === 'claimed';
                    const isSubmitting = order.status === 'submitting';
                    const isSubmitted = order.status === 'submitted';
                    const isSuccess = order.status === 'success';
                    const isFailed = order.status === 'failed';
                    const isCancelled = order.status === 'cancelled';
                    const isActionNeeded = order.status === 'needs_manual_action';

                    return (
                      <tr key={order.id} className="hover:bg-zinc-50/50 dark:hover:bg-zinc-900/30 transition-colors">
                        <td className="py-2 px-3 whitespace-nowrap">
                          {isQueued && (
                            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-zinc-500/10 text-zinc-600 dark:text-zinc-400 border border-zinc-500/20">
                              <Clock className="w-3 h-3 text-zinc-400 animate-spin" />
                              Queued
                            </span>
                          )}
                          {isClaimed && (
                            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-500/20">
                              <span className="w-1.5 h-1.5 rounded-full bg-blue-500 animate-pulse" />
                              Terminal Claimed
                            </span>
                          )}
                          {isSubmitting && (
                            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-purple-500/10 text-purple-600 dark:text-purple-400 border border-purple-500/20">
                              <RefreshCw className="w-3 h-3 animate-spin text-purple-500" />
                              Submitting Portal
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
                            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/20" title={order.failureDetail || 'Portal session logged out'}>
                              <XCircle className="w-3 h-3 text-rose-500" />
                              Portal Logged Out
                            </span>
                          )}
                          {isFailed && order.failureCode !== 'logged_out' && (
                            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/20" title={order.failureDetail || order.failureCode || 'Failed'}>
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

                        <td className="py-2 px-3 font-mono font-medium text-zinc-900 dark:text-zinc-100 whitespace-nowrap">
                          {order.customerNoMasked}
                        </td>

                        <td className="py-2 px-3 whitespace-nowrap">
                          <span className="font-semibold text-zinc-800 dark:text-zinc-200">{order.operator}</span>
                          <span className="text-zinc-400 mx-1">•</span>
                          <span className="capitalize text-zinc-500">{order.source}</span>
                        </td>

                        <td className="py-2 px-3 text-right font-mono font-bold text-zinc-900 dark:text-zinc-100 whitespace-nowrap">
                          {formatPaise(order.amountPaise)}
                        </td>

                        <td className="py-2 px-3 text-zinc-400 whitespace-nowrap">
                          {formatKolkataDate(order.createdAt)}
                        </td>

                        <td className="py-2 px-3 text-right whitespace-nowrap">
                          {order.failureCode === 'logged_out' && (
                            <a
                              href={order.source === 'simplewallet' ? 'https://simplewallet.in/web/MobileRecharge.aspx?mID=822&PID=821' : 'https://egpayment.com/users/recharge'}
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
                            <span className="text-[10px] font-mono text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40 px-1.5 py-0.5 rounded">
                              Reconciled
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {rechargeOrdersList.length > 5 && (
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 px-1 text-xs">
                <div className="flex items-center gap-2">
                  {rechargeOrdersLimit < rechargeOrdersList.length ? (
                    <button
                      type="button"
                      onClick={() => setRechargeOrdersLimit((prev) => Math.min(prev + 5, rechargeOrdersList.length))}
                      className="px-3 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 hover:bg-zinc-100 dark:bg-zinc-900 dark:hover:bg-zinc-800 text-xs font-semibold text-zinc-700 dark:text-zinc-300 flex items-center gap-1.5 cursor-pointer transition-colors shadow-2xs active:scale-95"
                    >
                      <ChevronDown className="w-3.5 h-3.5 text-zinc-500" />
                      <span>Load More Transactions ({rechargeOrdersList.length - rechargeOrdersLimit} remaining)</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setRechargeOrdersLimit(5)}
                      className="px-3 py-1.5 rounded-lg border border-zinc-200/80 dark:border-zinc-800/80 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-xs font-medium text-zinc-500 hover:text-zinc-700 dark:hover:text-zinc-300 flex items-center gap-1 cursor-pointer transition-colors"
                    >
                      <ChevronUp className="w-3.5 h-3.5 text-zinc-400" />
                      <span>Show Less</span>
                    </button>
                  )}

                  {rechargeOrdersLimit < rechargeOrdersList.length && (
                    <button
                      type="button"
                      onClick={() => setRechargeOrdersLimit(rechargeOrdersList.length)}
                      className="px-2.5 py-1.5 rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-800 text-xs text-zinc-500 hover:text-zinc-700 dark:hover:text-zinc-300 font-medium cursor-pointer transition-colors"
                    >
                      Show All ({rechargeOrdersList.length})
                    </button>
                  )}
                </div>

                <Link
                  href="/recharge"
                  className="text-xs text-indigo-600 dark:text-indigo-400 hover:text-indigo-500 font-semibold flex items-center gap-1 hover:underline"
                >
                  <span>Open Recharge Hub</span>
                  <ArrowUpRight className="w-3 h-3" />
                </Link>
              </div>
            )}
            </div>
        </div>
        )}
      </div>

      {/* STATE 1: LOADING SKELETON */}
      {loading && transactions.length === 0 && (
        <div className="py-6 space-y-6">
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
            {[1, 2, 3, 4, 5].map((i) => (
              <div
                key={i}
                className="h-28 rounded-xl bg-zinc-200 dark:bg-zinc-800/60 animate-pulse p-4 flex flex-col justify-between"
              >
                <div className="h-4 w-20 bg-zinc-300 dark:bg-zinc-700 rounded" />
                <div className="h-7 w-28 bg-zinc-300 dark:bg-zinc-700 rounded" />
                <div className="h-3 w-16 bg-zinc-300 dark:bg-zinc-700 rounded" />
              </div>
            ))}
          </div>
          <div className="h-64 rounded-xl bg-zinc-200 dark:bg-zinc-800/60 animate-pulse" />
        </div>
      )}

      {/* STATE 2: ERROR */}
      {error && (
        <div
          role="alert"
          className="my-8 p-6 rounded-xl border border-red-200 dark:border-red-900/50 bg-red-50 dark:bg-red-950/20 text-center"
        >
          <XCircle className="w-8 h-8 mx-auto text-red-500 mb-2" />
          <h3 className="font-semibold text-red-900 dark:text-red-200">{t.common.error}</h3>
          <p className="text-sm text-red-600 dark:text-red-400 mt-1 mb-4">{error}</p>
          <button
            onClick={() => fetchTransactions(false)}
            className="px-4 py-2 text-xs font-medium rounded-lg bg-red-600 text-white hover:bg-red-700 transition-colors"
          >
            {t.common.retry}
          </button>
        </div>
      )}

      {/* STATE 3 & 4: POPULATED & EMPTY STATES */}
      {!loading && !error && (
        <div className="space-y-6 pt-6">
          {/* KPI Cards Grid */}
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
            <div className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 shadow-2xs">
              <span className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
                {t.dashboard.kpiSalesToday}
              </span>
              <p className="text-xl sm:text-2xl font-bold tracking-tight mt-1 text-zinc-900 dark:text-zinc-100 tabular-nums">
                {formatPaise(stats.totalAmountPaise)}
              </p>
              <span className="text-[11px] text-zinc-500 mt-1 block">
                {stats.totalCount > 0 ? `${stats.successCount} successful` : '—'}
              </span>
            </div>

            <div className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 shadow-2xs">
              <span className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
                {t.dashboard.kpiCount}
              </span>
              <p className="text-xl sm:text-2xl font-bold tracking-tight mt-1 text-zinc-900 dark:text-zinc-100 tabular-nums">
                {stats.totalCount}
              </p>
              <span className="text-[11px] text-zinc-500 mt-1 block">
                {stats.successCount} successful
              </span>
            </div>

            <div className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 shadow-2xs">
              <span className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
                {t.dashboard.kpiSuccessRate}
              </span>
              <p className="text-xl sm:text-2xl font-bold tracking-tight mt-1 text-zinc-900 dark:text-zinc-100 tabular-nums">
                {stats.totalCount > 0
                  ? `${Math.round((stats.successCount / stats.totalCount) * 100)}%`
                  : '0%'}
              </p>
              <span className="text-[11px] text-zinc-500 mt-1 block">
                {stats.totalCount > 0 ? 'Healthy conversion' : 'No transactions'}
              </span>
            </div>

            <div className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 shadow-2xs">
              <span className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
                {t.dashboard.kpiDiscount}
              </span>
              <p className="text-xl sm:text-2xl font-bold tracking-tight mt-1 text-zinc-900 dark:text-zinc-100 tabular-nums">
                {portalStats.simplewallet.commissionPaise !== null
                  ? formatPaise(portalStats.simplewallet.commissionPaise)
                  : formatPaise(stats.discountPaise)}
              </p>
              <span className="text-[11px] text-zinc-500 mt-1 block">
                {portalStats.simplewallet.commissionPaise !== null
                  ? 'Portal Disc Commission'
                  : stats.totalAmountPaise > 0
                  ? `Net margin ${((stats.discountPaise / stats.totalAmountPaise) * 100).toFixed(1)}%`
                  : '0% margin'}
              </span>
            </div>

            <div className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 shadow-2xs col-span-2 lg:col-span-1">
              <span className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
                Combined Balance
              </span>
              <p className="text-xl sm:text-2xl font-bold tracking-tight mt-1 text-zinc-900 dark:text-zinc-100 tabular-nums">
                {portalStats.simplewallet.balancePaise !== null || portalStats.egpayment.balancePaise !== null
                  ? formatPaise(
                      (portalStats.simplewallet.balancePaise ?? 0) +
                        (portalStats.egpayment.balancePaise ?? 0),
                    )
                  : stats.walletBalancePaise
                  ? formatPaise(stats.walletBalancePaise)
                  : '—'}
              </p>
              <span className="text-[11px] text-zinc-500 mt-1 block">
                SimpleWallet + EG Payment
              </span>
            </div>
          </div>

          {/* Live Feed Header and Controls */}
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pt-2">
            <div>
              <div className="flex items-center gap-2">
                <span className="relative flex h-2.5 w-2.5">
                  {isConnected && (
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                  )}
                  <span
                    className={`relative inline-flex rounded-full h-2.5 w-2.5 ${
                      isConnected ? 'bg-emerald-500' : 'bg-amber-500'
                    }`}
                  />
                </span>
                <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
                  {t.dashboard.liveFeedTitle}
                </h2>
              </div>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                {t.dashboard.liveFeedSubtitle}
              </p>
            </div>

            {/* Quick Filters, Manual Refresh & Auto-Sync Status */}
            <div className="flex items-center gap-2 flex-wrap">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-medium bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                <span>Auto-sync: 5s</span>
              </span>

              <button
                onClick={() => {
                  setIsRefreshing(true);
                  fetchTransactions(true).finally(() => {
                    setTimeout(() => setIsRefreshing(false), 500);
                  });
                }}
                className="p-1.5 text-zinc-600 dark:text-zinc-300 hover:text-blue-600 dark:hover:text-blue-400 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 hover:bg-zinc-50 dark:hover:bg-zinc-800 transition-colors shadow-2xs cursor-pointer"
                title="Refresh Transactions Now"
                aria-label="Refresh Transactions"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin text-blue-600' : ''}`} />
              </button>

              <select
                value={portalFilter}
                onChange={(e) => setPortalFilter(e.target.value)}
                className="px-2.5 py-1.5 text-xs rounded-lg border border-blue-200 dark:border-blue-900/60 bg-blue-50/50 dark:bg-blue-950/30 text-blue-900 dark:text-blue-200 font-medium outline-hidden cursor-pointer"
              >
                <option value="all">{t.common.allPortals}</option>
                <option value="simplewallet">SimpleWallet (simplewallet.in)</option>
                <option value="egpayment">EG Payment (egpayment.com)</option>
              </select>

              <div className="relative">
                <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" />
                <input
                  type="text"
                  placeholder={t.transactions.searchPlaceholder}
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="pl-8 pr-3 py-1.5 text-xs rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 outline-hidden focus:border-blue-500 w-44 sm:w-56"
                />
              </div>

              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="px-2.5 py-1.5 text-xs rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-200 outline-hidden cursor-pointer"
              >
                <option value="all">{t.transactions.filterAllStatuses}</option>
                <option value="success">{t.common.statusSuccess}</option>
                <option value="pending">{t.common.statusPending}</option>
                <option value="failed">{t.common.statusFailed}</option>
                <option value="refunded">{t.common.statusRefunded}</option>
              </select>

              <select
                value={serviceFilter}
                onChange={(e) => setServiceFilter(e.target.value)}
                className="px-2.5 py-1.5 text-xs rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-200 outline-hidden cursor-pointer"
              >
                <option value="all">{t.transactions.filterAllServices}</option>
                <option value="PREPAID">PREPAID</option>
                <option value="DTH">DTH</option>
                <option value="POSTPAID">POSTPAID</option>
              </select>

              {olderHiddenCount > 0 && !search.trim() && (
                <button
                  type="button"
                  onClick={() => setShowOlderTxns((v) => !v)}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
                    showOlderTxns
                      ? 'border-blue-300 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                      : 'border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800'
                  }`}
                >
                  {showOlderTxns ? 'Hide Older (Last 24h)' : `Show Older (${olderHiddenCount})`}
                </button>
              )}
            </div>
          </div>

          {/* Transactions Table or Empty State */}
          {filtered.length === 0 ? (
            <div className="p-12 text-center border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-zinc-900 shadow-2xs">
              <Smartphone className="w-10 h-10 mx-auto text-zinc-400 mb-3" />
              <h3 className="font-medium text-sm text-zinc-900 dark:text-zinc-100">
                {t.dashboard.noRecentTxns}
              </h3>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1 max-w-sm mx-auto">
                {deviceHeartbeat.status !== 'not_paired'
                  ? 'Your terminal is connected and ready. Open SimpleWallet or EG Payment in your browser and click "Sync Both Portals" in the extension to capture transactions.'
                  : t.dashboard.noRecentTxnsDesc}
              </p>
              {olderHiddenCount > 0 && !showOlderTxns && !search.trim() ? (
                <button
                  type="button"
                  onClick={() => setShowOlderTxns(true)}
                  className="mt-4 px-4 py-2 text-xs font-semibold rounded-lg bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 hover:opacity-90 transition-opacity inline-flex items-center gap-2 cursor-pointer shadow-xs"
                >
                  Show {olderHiddenCount} Older Transactions
                </button>
              ) : deviceHeartbeat.status !== 'not_paired' ? (
                <button
                  type="button"
                  onClick={() => setShowDeviceDetailsModal(true)}
                  className="mt-4 px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white transition-colors inline-flex items-center gap-2 cursor-pointer shadow-xs"
                >
                  <span className="w-2 h-2 rounded-full bg-white animate-pulse" />
                  View Connected Terminal
                </button>
              ) : (
                <button
                  type="button"
                  onClick={openPairingModal}
                  className="mt-4 px-4 py-2 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white transition-colors inline-flex items-center gap-2 cursor-pointer shadow-xs"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  {t.dashboard.connectExtension}
                </button>
              )}
            </div>
          ) : (
            <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl overflow-hidden bg-white dark:bg-zinc-900 shadow-2xs">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-zinc-50 dark:bg-zinc-950/60 border-b border-zinc-200 dark:border-zinc-800 text-zinc-500 font-medium">
                    <tr>
                      <th className="py-3 px-4 hidden md:table-cell">{t.common.txnId}</th>
                      <th className="py-3 px-4">{t.common.portal}</th>
                      <th className="py-3 px-4">{t.common.service} / {t.common.operator}</th>
                      <th className="py-3 px-4">{t.common.customer}</th>
                      <th className="py-3 px-4">{t.common.status}</th>
                      <th className="py-3 px-4 text-right">{t.common.amount}</th>
                      <th className="py-3 px-4 text-right hidden lg:table-cell">{t.common.discount}</th>
                      <th className="py-3 px-4 text-right">{t.common.date}</th>
                      <th className="py-3 px-4 text-center">{t.common.actions}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800" aria-live="polite">
                    {filtered.map((item) => {
                      const isHighlighted = highlightedIds.has(item.txnId);
                      const isRevealed = Boolean(revealedNumbers[item.id]);

                      return (
                        <tr
                          key={getTxnCompositeKey(item)}
                          onClick={() => setSelectedTxn(item)}
                          className={`transition-colors cursor-pointer hover:bg-zinc-50/80 dark:hover:bg-zinc-800/40 ${
                            isHighlighted ? 'animate-row-highlight bg-blue-50 dark:bg-blue-950/40' : ''
                          }`}
                        >
                          <td className="py-3 px-4 font-mono font-medium text-zinc-900 dark:text-zinc-100 hidden md:table-cell">
                            {item.txnId}
                          </td>
                          <td className="py-3 px-4">
                            {item.source === 'egpayment' ? (
                              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-semibold bg-amber-50 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 border border-amber-200 dark:border-amber-900/60 shadow-2xs">
                                <span className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0" />
                                <span>EG Payment</span>
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-semibold bg-blue-50 text-blue-800 dark:bg-blue-950/60 dark:text-blue-300 border border-blue-200 dark:border-blue-900/60 shadow-2xs">
                                <span className="w-1.5 h-1.5 rounded-full bg-blue-500 shrink-0" />
                                <span>SimpleWallet</span>
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-4">
                            <span className="font-medium text-zinc-900 dark:text-zinc-100">
                              {item.serviceName}
                            </span>
                            <span className="text-[10px] text-zinc-400 block">
                              {item.service}
                            </span>
                          </td>
                          <td className="py-3 px-4" onClick={(e) => e.stopPropagation()}>
                            <div className="flex items-center gap-1.5">
                              <span className="font-mono text-zinc-600 dark:text-zinc-300">
                                {isRevealed ? revealedNumbers[item.id] : item.customerNoMasked}
                              </span>
                              <button
                                onClick={() => handleReveal(item.id)}
                                className="p-1 text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 rounded"
                                title={isRevealed ? t.common.hide : t.common.reveal}
                                aria-label={isRevealed ? t.common.hide : t.common.reveal}
                              >
                                {isRevealed ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                              </button>
                            </div>
                          </td>
                          <td className="py-3 px-4">
                            {(() => {
                              const displayStatus = resolveDisplayStatus(item);
                              return (
                                <>
                                <span
                                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium ${
                                    displayStatus === 'success'
                                      ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                                      : displayStatus === 'pending'
                                      ? 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300'
                                      : displayStatus === 'failed'
                                      ? 'bg-red-50 text-red-700 dark:bg-red-950/60 dark:text-red-300'
                                      : 'bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300'
                                  }`}
                                >
                                  {displayStatus === 'success' && <CheckCircle2 className="w-3 h-3" />}
                                  {displayStatus === 'pending' && <Clock className="w-3 h-3" />}
                                  {displayStatus === 'failed' && <XCircle className="w-3 h-3" />}
                                  {displayStatus === 'refunded' && <RotateCcw className="w-3 h-3" />}
                                  <span>
                                    {displayStatus === 'success'
                                      ? t.common.statusSuccess
                                      : displayStatus === 'pending'
                                      ? t.common.statusPending
                                      : displayStatus === 'failed'
                                      ? t.common.statusFailed
                                      : displayStatus === 'refunded'
                                      ? t.common.statusRefunded
                                      : t.common.statusUnknown}
                                  </span>
                                </span>
                                  {displayStatus === 'success' && (
                                    (item as ApiTransaction & { receiptStatus?: 'sent' | 'failed' | null; receiptError?: string | null; receiptSentAt?: string | null }).receiptStatus === 'sent' ? (
                                      <span
                                        className="ml-1.5 inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/20"
                                        title={`Customer WhatsApp receipt sent${(item as { receiptSentAt?: string | null }).receiptSentAt ? ` at ${formatKolkataDate((item as { receiptSentAt?: string | null }).receiptSentAt!)}` : ''}`}
                                      >
                                        SMS Sent ✓
                                      </span>
                                    ) : (item as { receiptStatus?: 'sent' | 'failed' | null }).receiptStatus === 'failed' ? (
                                      <span
                                        className="ml-1.5 inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-rose-500/10 text-rose-700 dark:text-rose-300 border border-rose-500/20"
                                        title={(item as { receiptError?: string | null }).receiptError || 'WhatsApp receipt delivery failed'}
                                      >
                                        SMS Failed
                                      </span>
                                    ) : (
                                      <span
                                        className="ml-1.5 inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-medium bg-zinc-100 dark:bg-zinc-800 text-zinc-500 dark:text-zinc-400"
                                        title="No customer receipt delivery log yet"
                                      >
                                        SMS —
                                      </span>
                                    )
                                  )}
                                </>
                              );
                            })()}
                          </td>
                          <td className="py-3 px-4 text-right font-medium text-zinc-900 dark:text-zinc-100 tabular-nums">
                            {formatPaise(item.amountPaise)}
                          </td>
                          <td className="py-3 px-4 text-right text-zinc-500 tabular-nums hidden lg:table-cell">
                            {formatPaise(item.discountPaise)}
                          </td>
                          <td className="py-3 px-4 text-right text-zinc-400 whitespace-nowrap tabular-nums">
                            {formatKolkataDate(item.occurredAt)}
                          </td>
                          <td className="py-3 px-4 text-center" onClick={(e) => { e.stopPropagation(); setSelectedTxn(item); }}>
                            <button
                              className="p-1 text-zinc-400 hover:text-blue-600 dark:hover:text-blue-400 transition-colors"
                              title={t.transactions.detailsTitle}
                            >
                              <ChevronRight className="w-4 h-4" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {olderHiddenCount > 0 && !search.trim() && (
                <div className="px-4 py-2.5 bg-zinc-50 dark:bg-zinc-950/60 border-t border-zinc-200 dark:border-zinc-800 flex items-center justify-between text-xs text-zinc-500 dark:text-zinc-400">
                  <span>
                    {showOlderTxns
                      ? `Showing all ${allFiltered.length} transactions`
                      : `Showing last 24h (${recentFiltered.length}) • ${olderHiddenCount} older hidden`}
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowOlderTxns((v) => !v)}
                    className="font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                  >
                    {showOlderTxns ? 'Show Last 24h Only' : `Show Older (${olderHiddenCount})`}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Transaction Details Modal */}
      {selectedTxn && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4"
          onClick={() => setSelectedTxn(null)}
        >
          <div
            className="w-full max-w-lg bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-2xl p-6 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-zinc-200 dark:border-zinc-800 pb-4">
              <div>
                <h3 className="text-base font-bold text-zinc-900 dark:text-zinc-100">
                  {t.transactions.detailsTitle}
                </h3>
                <span className="font-mono text-xs text-zinc-400">{selectedTxn.txnId}</span>
              </div>
              <button
                onClick={() => setSelectedTxn(null)}
                className="p-1.5 text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-3 rounded-xl bg-zinc-50 dark:bg-zinc-800/60 border border-zinc-200 dark:border-zinc-800 flex items-center justify-between text-xs">
              <div className="flex items-center gap-2">
                <span className="text-zinc-500 font-medium">Source Website:</span>
                {selectedTxn.source === 'egpayment' ? (
                  <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md font-bold text-[11px] bg-amber-100 text-amber-800 dark:bg-amber-950/80 dark:text-amber-300 border border-amber-300 dark:border-amber-800">
                    <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
                    EG Payment (egpayment.com)
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md font-bold text-[11px] bg-blue-100 text-blue-800 dark:bg-blue-950/80 dark:text-blue-300 border border-blue-300 dark:border-blue-800">
                    <span className="w-1.5 h-1.5 rounded-full bg-blue-500" />
                    SimpleWallet (simplewallet.in)
                  </span>
                )}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4 text-xs">
              <div>
                <span className="text-zinc-400 block">{t.common.service}</span>
                <span className="font-medium text-zinc-900 dark:text-zinc-100">{selectedTxn.service}</span>
              </div>
              <div>
                <span className="text-zinc-400 block">{t.common.operator}</span>
                <span className="font-medium text-zinc-900 dark:text-zinc-100">{selectedTxn.serviceName}</span>
              </div>
              <div>
                <span className="text-zinc-400 block">{t.transactions.operatorRef}</span>
                <span className="font-mono font-medium text-zinc-900 dark:text-zinc-100">
                  {selectedTxn.operatorRef || 'N/A'}
                </span>
              </div>
              <div>
                <span className="text-zinc-400 block">{t.common.status}</span>
                {(() => {
                  const s = resolveDisplayStatus(selectedTxn);
                  const color =
                    s === 'success'
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : s === 'pending'
                      ? 'text-amber-600 dark:text-amber-400'
                      : s === 'failed'
                      ? 'text-red-600 dark:text-red-400'
                      : 'text-zinc-600 dark:text-zinc-400';
                  return <span className={`font-semibold uppercase ${color}`}>{s}</span>;
                })()}
              </div>
              <div>
                <span className="text-zinc-400 block">{t.common.amount}</span>
                <span className="font-bold text-base text-zinc-900 dark:text-zinc-100 tabular-nums">
                  {formatPaise(selectedTxn.amountPaise)}
                </span>
              </div>
              <div>
                <span className="text-zinc-400 block">{t.common.discount}</span>
                <span className="font-medium text-base text-zinc-600 dark:text-zinc-300 tabular-nums">
                  {formatPaise(selectedTxn.discountPaise)} ({selectedTxn.discountPct}%)
                </span>
              </div>
              <div className="col-span-2">
                <span className="text-zinc-400 block">Customer WhatsApp Receipt</span>
                <div className="mt-1">
                  {(() => {
                    const receipt = selectedTxn as ApiTransaction & {
                      receiptStatus?: 'sent' | 'failed' | null;
                      receiptError?: string | null;
                      receiptSentAt?: string | null;
                    };
                    if (receipt.receiptStatus === 'sent') {
                      return (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/20 text-xs font-semibold">
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                          <span>
                            SMS Sent ✓{receipt.receiptSentAt ? ` · ${formatKolkataDate(receipt.receiptSentAt)}` : ''}
                          </span>
                        </span>
                      );
                    }
                    if (receipt.receiptStatus === 'failed') {
                      return (
                        <div className="p-2.5 rounded-lg bg-rose-500/10 text-rose-700 dark:text-rose-300 border border-rose-500/20 text-xs space-y-0.5">
                          <div className="font-semibold flex items-center gap-1.5">
                            <XCircle className="w-3.5 h-3.5 text-rose-500" />
                            <span>SMS Failed</span>
                          </div>
                          {receipt.receiptError && (
                            <p className="text-[11px] opacity-90">{receipt.receiptError}</p>
                          )}
                        </div>
                      );
                    }
                    return (
                      <span className="text-xs text-zinc-500 dark:text-zinc-400">
                        No delivery log recorded for this transaction.
                      </span>
                    );
                  })()}
                </div>
              </div>
              <div className="col-span-2">
                <span className="text-zinc-400 block">{t.common.customer}</span>
                <div className="flex items-center gap-2 mt-0.5">
                  <span className="font-mono text-sm font-medium text-zinc-900 dark:text-zinc-100">
                    {revealedNumbers[selectedTxn.id] || selectedTxn.customerNoMasked}
                  </span>
                  <button
                    onClick={() => handleReveal(selectedTxn.id)}
                    className="px-2 py-0.5 text-[11px] font-medium rounded-md border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800 flex items-center gap-1 transition-colors cursor-pointer"
                  >
                    {revealedNumbers[selectedTxn.id] ? (
                      <>
                        <EyeOff className="w-3 h-3" />
                        <span>{t.common.hide}</span>
                      </>
                    ) : (
                      <>
                        <Eye className="w-3 h-3" />
                        <span>{t.common.reveal}</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
              <div className="col-span-2">
                <span className="text-zinc-400 block">{t.transactions.time}</span>
                <span className="text-zinc-700 dark:text-zinc-300 tabular-nums">
                  {formatKolkataDate(selectedTxn.occurredAt)}
                </span>
              </div>
            </div>

            <div className="p-3 bg-zinc-50 dark:bg-zinc-800/50 rounded-xl text-[11px] text-zinc-500 border border-zinc-200/80 dark:border-zinc-700/60">
              {t.transactions.revealNotice}
            </div>

            <div className="flex justify-end pt-2">
              <button
                onClick={() => setSelectedTxn(null)}
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-zinc-200 dark:bg-zinc-800 text-zinc-800 dark:text-zinc-200 hover:bg-zinc-300 dark:hover:bg-zinc-700 cursor-pointer"
              >
                {t.common.close}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Pairing Code Modal */}
      {showPairModal && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4"
        >
          <div className="w-full max-w-md bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl p-6 shadow-xl">
            <h3 className="text-lg font-bold text-zinc-900 dark:text-zinc-100">
              {t.devices.modalTitle}
            </h3>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
              {t.devices.modalDesc}
            </p>

            <div className="my-6 p-4 rounded-xl bg-zinc-100 dark:bg-zinc-800/80 border border-zinc-200 dark:border-zinc-700 flex items-center justify-between">
              <span className="font-mono text-2xl font-bold tracking-widest text-blue-600 dark:text-blue-400">
                {pairingCode}
              </span>
              <button
                onClick={() => {
                  navigator.clipboard.writeText(pairingCode);
                  setCopiedCode(true);
                  setTimeout(() => setCopiedCode(false), 2000);
                }}
                className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-white dark:bg-zinc-700 border border-zinc-200 dark:border-zinc-600 hover:bg-zinc-50 flex items-center gap-1.5 shadow-2xs"
              >
                {copiedCode ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedCode ? t.common.copied : t.common.copy}</span>
              </button>
            </div>

            <p className="text-[11px] text-zinc-400 mb-6">
              {t.devices.extensionInstruction}
            </p>

            <div className="flex justify-end">
              <button
                onClick={() => setShowPairModal(false)}
                className="px-4 py-2 text-xs font-medium rounded-lg bg-zinc-200 dark:bg-zinc-800 text-zinc-800 dark:text-zinc-200 hover:bg-zinc-300 dark:hover:bg-zinc-700 transition-colors"
              >
                {t.common.close}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Active Connected Terminal Details Modal */}
      {showDeviceDetailsModal && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => setShowDeviceDetailsModal(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-xs p-4 animate-in fade-in zoom-in-95 duration-150"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-2xl p-6 shadow-2xl relative overflow-hidden"
          >
            {/* Header */}
            <div className="flex items-start justify-between pb-4 border-b border-zinc-100 dark:border-zinc-800">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center text-emerald-500">
                  <Smartphone className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-zinc-900 dark:text-zinc-100">
                    Active Extension Terminal
                  </h3>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    Currently linked Chrome Extension
                  </p>
                </div>
              </div>
              <button
                onClick={() => setShowDeviceDetailsModal(false)}
                className="text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200 p-1 rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
              >
                ✕
              </button>
            </div>

            {/* Status Indicator */}
            <div className="my-4 p-3 rounded-xl bg-zinc-50 dark:bg-zinc-800/60 border border-zinc-200/80 dark:border-zinc-700/60 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className={`w-2.5 h-2.5 rounded-full ${deviceHeartbeat.status === 'connected' ? 'bg-emerald-500 animate-pulse' : 'bg-zinc-400'}`} />
                <span className="text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                  {deviceHeartbeat.status === 'connected' ? 'Online & Syncing' : 'Terminal Offline'}
                </span>
              </div>
              <span className={`text-[11px] font-mono font-medium px-2 py-0.5 rounded-full ${
                deviceHeartbeat.status === 'connected'
                  ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30'
                  : 'bg-zinc-500/15 text-zinc-600 dark:text-zinc-400 border border-zinc-500/30'
              }`}>
                {deviceHeartbeat.status === 'connected' ? 'CONNECTED' : 'OFFLINE'}
              </span>
            </div>

            {/* Portal Alert Warning if logged out */}
            {!deviceHeartbeat.portalLoggedIn && deviceHeartbeat.status === 'connected' && (
              <div className="mb-4 p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-800 flex items-start gap-2.5 text-amber-800 dark:text-amber-200 text-xs">
                <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                <div>
                  <span className="font-semibold block">Portal Login Needed</span>
                  <span>Your portal session is expired or logged out. Log back into SimpleWallet or EGPayment in Chrome.</span>
                </div>
              </div>
            )}

            {/* Detailed Metadata Grid */}
            <div className="space-y-2.5 text-xs">
              <div className="flex items-center justify-between py-1.5 border-b border-zinc-100 dark:border-zinc-800/80">
                <span className="text-zinc-500 dark:text-zinc-400 font-medium">Terminal Name</span>
                <span className="font-semibold text-zinc-900 dark:text-zinc-100">
                  {deviceHeartbeat.label || 'POS Terminal (Chrome)'}
                </span>
              </div>

              <div className="flex items-center justify-between py-1.5 border-b border-zinc-100 dark:border-zinc-800/80">
                <span className="text-zinc-500 dark:text-zinc-400 font-medium">Extension Version</span>
                <span className="font-mono text-zinc-700 dark:text-zinc-300">
                  v{deviceHeartbeat.extensionVersion || '0.1.0'}
                </span>
              </div>

              <div className="flex items-center justify-between py-1.5 border-b border-zinc-100 dark:border-zinc-800/80">
                <span className="text-zinc-500 dark:text-zinc-400 font-medium">Active Portal</span>
                <span className="font-semibold text-zinc-800 dark:text-zinc-200">
                  {deviceHeartbeat.portal
                    ? deviceHeartbeat.portal === 'simplewallet'
                      ? 'SimpleWallet.in'
                      : 'EGPayment.com'
                    : 'SimpleWallet & EGPayment'}
                </span>
              </div>

              <div className="flex items-center justify-between py-1.5 border-b border-zinc-100 dark:border-zinc-800/80">
                <span className="text-zinc-500 dark:text-zinc-400 font-medium">Last Heartbeat</span>
                <span className="text-zinc-700 dark:text-zinc-300">
                  {deviceHeartbeat.lastSeenAt ? formatKolkataDate(deviceHeartbeat.lastSeenAt) : 'Just now'}
                </span>
              </div>

              <div className="flex items-center justify-between py-1.5">
                <span className="text-zinc-500 dark:text-zinc-400 font-medium">Last Synced Record</span>
                <span className="text-zinc-700 dark:text-zinc-300 font-medium">
                  {deviceHeartbeat.lastSyncAt
                    ? formatKolkataDate(deviceHeartbeat.lastSyncAt)
                    : lastSyncTime
                    ? formatKolkataDate(lastSyncTime)
                    : 'Never'}
                </span>
              </div>
            </div>

            {/* Actions */}
            <div className="mt-6 pt-4 border-t border-zinc-100 dark:border-zinc-800 flex flex-col gap-2">
              <div className="flex items-center gap-2">
                <button
                  onClick={() => {
                    fetchTransactions(false);
                    setShowDeviceDetailsModal(false);
                  }}
                  className="flex-1 py-2 px-3 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-medium text-xs transition-colors flex items-center justify-center gap-1.5 cursor-pointer shadow-xs"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Sync Stream Now
                </button>
                <Link
                  href="/devices"
                  onClick={() => setShowDeviceDetailsModal(false)}
                  className="py-2 px-3 rounded-xl bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 text-zinc-800 dark:text-zinc-200 font-medium text-xs transition-colors flex items-center justify-center gap-1 cursor-pointer"
                >
                  Manage
                </Link>
              </div>

              <button
                type="button"
                onClick={() => {
                  setShowDeviceDetailsModal(false);
                  forceGenerateNewPairingCode();
                }}
                className="w-full py-1.5 text-center text-[11px] text-zinc-500 hover:text-blue-600 dark:hover:text-blue-400 transition-colors cursor-pointer font-medium"
              >
                + Pair New / Additional Extension
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Terminal Paired / Device Connected High-Tech Modal Popup */}
      {pairedDeviceToast?.show && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => {
            if (pairToastTimerRef.current) clearTimeout(pairToastTimerRef.current);
            setPairedDeviceToast(null);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-md p-4 animate-in fade-in zoom-in-95 duration-200 cursor-pointer"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-[#0B0D13] border border-emerald-500/40 rounded-2xl p-6 shadow-2xl relative overflow-hidden text-zinc-100 cursor-default"
          >
            {/* Top Auto-dismiss Countdown Progress Indicator */}
            <div className="absolute top-0 left-0 right-0 h-1 bg-zinc-800 overflow-hidden">
              <div className="h-full bg-emerald-400 animate-pulse transition-all duration-2500 w-full" />
            </div>

            {/* Top Emerald Ambient Glow */}
            <div className="absolute -top-14 -left-14 w-36 h-36 bg-emerald-500/20 rounded-full blur-3xl pointer-events-none" />
            <div className="absolute -top-14 -right-14 w-36 h-36 bg-blue-500/15 rounded-full blur-3xl pointer-events-none" />

            <div className="flex items-start justify-between relative z-10 pt-1">
              <div className="flex items-center gap-3">
                <div className="relative flex items-center justify-center w-11 h-11 rounded-xl bg-emerald-500/10 border border-emerald-500/30">
                  <span className="absolute w-4 h-4 rounded-full bg-emerald-500 animate-ping opacity-75" />
                  <span className="w-2.5 h-2.5 rounded-full bg-emerald-400" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">
                      Terminal Paired
                    </span>
                    <span className="text-[11px] text-zinc-400 font-mono">{pairedDeviceToast.time}</span>
                  </div>
                  <h3 className="text-base font-semibold text-zinc-50 mt-1">
                    Device Successfully Connected!
                  </h3>
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  title="Minimize"
                  onClick={() => {
                    if (pairToastTimerRef.current) clearTimeout(pairToastTimerRef.current);
                    setPairedDeviceToast(null);
                  }}
                  className="text-zinc-400 hover:text-zinc-100 px-2 py-0.5 rounded-lg hover:bg-zinc-800/60 transition-colors cursor-pointer text-xs font-bold"
                >
                  —
                </button>
                <button
                  type="button"
                  title="Close"
                  onClick={() => {
                    if (pairToastTimerRef.current) clearTimeout(pairToastTimerRef.current);
                    setPairedDeviceToast(null);
                  }}
                  className="text-zinc-400 hover:text-zinc-100 p-1 rounded-lg hover:bg-zinc-800/60 transition-colors cursor-pointer"
                >
                  ✕
                </button>
              </div>
            </div>

            <p className="text-xs text-zinc-300 mt-3 leading-relaxed">
              Your WalletSync Chrome Extension is now linked with your web dashboard. Live transaction ingestion has been activated automatically.
            </p>

            <div className="mt-4 p-3.5 rounded-xl bg-zinc-900/90 border border-zinc-800 flex items-center justify-between text-xs font-mono">
              <div className="flex flex-col gap-0.5">
                <span className="text-[10px] uppercase text-zinc-500 tracking-wider font-semibold">Terminal Label</span>
                <span className="text-zinc-200 font-medium">{pairedDeviceToast.label}</span>
              </div>
              <div className="flex flex-col gap-0.5 items-end">
                <span className="text-[10px] uppercase text-zinc-500 tracking-wider font-semibold">Live Stream</span>
                <span className="text-emerald-400 flex items-center gap-1.5 font-semibold">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                  INGEST ACTIVE
                </span>
              </div>
            </div>

            <div className="mt-5 flex items-center gap-3">
              <button
                type="button"
                onClick={() => {
                  if (pairToastTimerRef.current) clearTimeout(pairToastTimerRef.current);
                  setPairedDeviceToast(null);
                  fetchTransactions(false);
                }}
                className="flex-1 py-2 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-xs tracking-wide transition-all shadow-lg shadow-emerald-950/40 flex items-center justify-center gap-2 cursor-pointer"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                Done (Minimize to Dashboard)
              </button>
            </div>

            <p className="text-[10px] text-zinc-500 text-center mt-2.5 font-mono">
              Auto-minimizing in 2.5s • Click anywhere to dismiss
            </p>
          </div>
        </div>
      )}

      {/* ==================================================== */}
      {/* DIRECT PORTAL HTML INGEST MODAL */}
      {/* ==================================================== */}
      {showDirectIngestModal && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => setShowDirectIngestModal(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4 animate-in fade-in zoom-in-95 duration-200 cursor-pointer"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-2xl p-6 shadow-2xl relative overflow-hidden text-zinc-900 dark:text-zinc-100 cursor-default space-y-4"
          >
            <div className="flex items-start justify-between">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-blue-500/10 dark:bg-blue-500/20 text-blue-600 dark:text-blue-400 flex items-center justify-center font-bold">
                  <FileCode className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-zinc-900 dark:text-zinc-50">
                    Direct Portal HTML Ingest
                  </h3>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    Sync records instantly without browser extensions
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setShowDirectIngestModal(false)}
                className="text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 p-1 rounded-lg transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleDirectIngestSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300 mb-1.5">
                  Paste Portal Page HTML / Table (#gvList or history page):
                </label>
                <textarea
                  value={directIngestHtml}
                  onChange={(e) => setDirectIngestHtml(e.target.value)}
                  placeholder="Paste HTML from SimpleWallet (MyTrans.aspx) or EG Payment recharge history..."
                  rows={6}
                  className="w-full p-3 text-xs font-mono rounded-xl border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-blue-500 resize-none"
                  required
                />
                <p className="text-[11px] text-zinc-400 mt-1">
                  Tip: In SimpleWallet, right-click &gt; View Page Source or inspect table <code className="bg-zinc-100 dark:bg-zinc-800 px-1 py-0.5 rounded">#gvList</code> and copy its HTML.
                </p>
              </div>

              {directIngestError && (
                <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 text-red-600 dark:text-red-400 text-xs flex items-center gap-2">
                  <XCircle className="w-4 h-4 shrink-0" />
                  <span>{directIngestError}</span>
                </div>
              )}

              {directIngestSuccess && (
                <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/60 text-emerald-600 dark:text-emerald-400 text-xs flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>{directIngestSuccess}</span>
                </div>
              )}

              <div className="flex items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setShowDirectIngestModal(false)}
                  className="px-4 py-2 text-xs font-medium rounded-xl border border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isIngestingHtml || !directIngestHtml.trim()}
                  className="px-4 py-2 text-xs font-bold rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white shadow-md shadow-blue-600/20 transition-all flex items-center gap-2 cursor-pointer"
                >
                  {isIngestingHtml ? (
                    <>
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      <span>Parsing & Ingesting...</span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>Parse & Sync Records</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ==================================================== */}
      {/* NEW RETAILER RECHARGE MODAL (Milestone R4) */}
      {/* ==================================================== */}
      {showRechargeModal && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4 animate-in fade-in zoom-in-95 duration-200"
        >
          {/* Two-panel modal container */}
          <div className="w-full max-w-3xl flex flex-col md:flex-row max-h-[92vh] overflow-y-auto md:overflow-hidden rounded-2xl shadow-2xl relative">

            {/* ───── LEFT PANEL (white) ───── */}
            <div className="flex-1 bg-white p-5 sm:p-7 space-y-5 md:overflow-y-auto md:max-h-[90vh]">

              {/* Header */}
              <div className="flex items-start justify-between">
                <div>
                  <h3 className="text-xl font-bold text-zinc-900 tracking-tight">New Retailer Recharge</h3>
                  <p className="text-sm text-zinc-500 mt-0.5">Prepaid mobile · {rechargeCircle} circle</p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowRechargeModal(false)}
                  className="text-zinc-400 hover:text-zinc-700 p-1 rounded-lg transition-colors cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Portal Switcher Tabs */}
              <div className="flex rounded-xl border border-zinc-200 overflow-hidden">
                {(['simplewallet', 'egpayment'] as const).map((portal) => (
                  <button
                    key={portal}
                    type="button"
                    onClick={() => {
                      setRechargePortal(portal);
                      if (rechargeCustomerNo.length === 10 && !telecomLookupData) {
                        queryLiveOperatorFromPortal(rechargeCustomerNo, 'egpayment');
                      }
                    }}
                    className={`flex-1 py-2.5 text-sm font-semibold transition-colors cursor-pointer ${
                      rechargePortal === portal
                        ? 'text-indigo-600 border-b-2 border-indigo-600 bg-white'
                        : 'text-zinc-500 bg-zinc-50 hover:bg-zinc-100'
                    }`}
                  >
                    {portal === 'simplewallet' ? 'SimpleWallet' : 'EG Payment'}
                  </button>
                ))}
              </div>

              <form id="recharge-form-left" onSubmit={handleRechargeSubmit} className="space-y-5">
                {/* Customer Mobile Number */}
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="text-sm font-semibold text-zinc-700">Customer mobile number</label>
                    <span className={`text-xs font-mono font-semibold ${rechargeCustomerNo.length === 10 ? 'text-emerald-600' : 'text-zinc-400'}`}>
                      {rechargeCustomerNo.length}/10
                    </span>
                  </div>
                  <div className="flex items-center rounded-xl border-2 border-indigo-500 bg-white px-4 py-3 gap-3">
                    <span className="text-sm font-semibold text-zinc-500 shrink-0">+91</span>
                    <input
                      type="tel"
                      maxLength={10}
                      value={rechargeCustomerNo}
                      onChange={(e) => handleRechargeCustomerNoChange(e.target.value)}
                      placeholder="98765 43210"
                      className="flex-1 text-2xl font-semibold tracking-widest text-zinc-900 focus:outline-none placeholder:text-zinc-300"
                      autoFocus
                    />
                    {isFetchingTelecom && <RefreshCw className="w-4 h-4 text-indigo-500 animate-spin shrink-0" />}
                  </div>

                  {/* Recent Contacts */}
                  {deduplicatedTxns.length > 0 && (
                    <div className="flex items-center gap-2 mt-2 flex-wrap">
                      <span className="text-xs text-zinc-400 font-medium">Recent:</span>
                      {deduplicatedTxns
                        .filter(
                          (t, idx, arr) =>
                            arr.findIndex((x) => x.customerLast4 === t.customerLast4) === idx,
                        )
                        .slice(0, 3)
                        .map((t) => (
                          <button
                            key={t.id}
                            type="button"
                            onClick={() => {
                              if (revealedNumbers[t.id]) {
                                handleRechargeCustomerNoChange(revealedNumbers[t.id]!);
                              }
                              const op = t.operatorRef?.toUpperCase().includes('JIO') ? 'JIO'
                                : t.operatorRef?.toUpperCase().includes('AIRTEL') ? 'AIRTEL'
                                : t.operatorRef?.toUpperCase().includes('VI') ? 'VI'
                                : t.operatorRef?.toUpperCase().includes('BSNL') ? 'BSNL'
                                : '';
                              if (op) { setRechargeOperator(op); setIsMerchantOverridden(true); }
                            }}
                            className="px-3 py-1 rounded-full border border-zinc-200 bg-zinc-50 hover:bg-zinc-100 text-xs font-mono text-zinc-700 cursor-pointer transition-colors"
                          >
                            •••• {t.customerLast4}
                          </button>
                        ))}
                    </div>
                  )}
                  {/* Live Telecom Lookup Status */}
                  {isFetchingTelecom && (
                    <div className="mt-2 px-3 py-1.5 rounded-xl bg-indigo-50 border border-indigo-200 flex items-center justify-between text-xs text-indigo-700 font-medium">
                      <span className="flex items-center gap-1.5">
                        <RefreshCw className="w-3 h-3 animate-spin" />
                        Fetching live operator from EG Payment...
                      </span>
                    </div>
                  )}

                  {telecomLookupData && !isFetchingTelecom && (
                    <div className="mt-2 flex items-center justify-between text-[11px] text-zinc-500">
                      <span className="inline-flex items-center gap-1.5">
                        <span
                          className={`w-1.5 h-1.5 rounded-full ${
                            telecomLookupData.isLivePortal ? 'bg-emerald-500' : 'bg-amber-500'
                          }`}
                        />
                        {telecomLookupData.isLivePortal
                          ? 'Live Portal MNP Verified'
                          : 'Offline prefix guess (MNP may differ — verify operator)'}
                      </span>
                      <button
                        type="button"
                        onClick={() => queryLiveOperatorFromPortal(rechargeCustomerNo, 'egpayment')}
                        className="text-indigo-600 hover:underline font-semibold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <RefreshCw className="w-3 h-3" />
                        <span>Re-fetch</span>
                      </button>
                    </div>
                  )}
                </div>

                {/* Operator Selection */}
                <div>
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-sm font-semibold text-zinc-700">Operator</span>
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
                        onClick={() => { setRechargeOperator(op.id); setIsMerchantOverridden(true); }}
                        className={`py-2.5 rounded-xl border text-sm font-semibold text-center cursor-pointer transition-all ${
                          rechargeOperator === op.id
                            ? 'border-indigo-600 bg-indigo-50 text-indigo-700 shadow-sm'
                            : 'border-zinc-200 bg-white text-zinc-700 hover:border-zinc-300 hover:bg-zinc-50'
                        }`}
                      >
                        {op.name}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Amount */}
                <div>
                  <label className="block text-sm font-semibold text-zinc-700 mb-1.5">Amount</label>
                  <div className="flex items-center rounded-xl border border-zinc-300 bg-white px-4 py-3 gap-2">
                    <span className="text-xl text-zinc-500 font-semibold">₹</span>
                    <input
                      type="number"
                      min="1"
                      step="1"
                      value={rechargeAmount}
                      onChange={(e) => setRechargeAmount(e.target.value)}
                      placeholder="0"
                      className="flex-1 text-xl font-semibold text-zinc-900 focus:outline-none placeholder:text-zinc-300"
                    />
                  </div>
                  {/* Quick Amount Chips */}
                  <div className="flex items-center gap-2 mt-2 flex-wrap">
                    {['19', '199', '299', '666', '799'].map((amt) => (
                      <button
                        key={amt}
                        type="button"
                        onClick={() => setRechargeAmount(amt)}
                        className={`px-3.5 py-1.5 rounded-xl border text-xs font-semibold cursor-pointer transition-all ${
                          rechargeAmount === amt
                            ? 'border-indigo-600 bg-indigo-50 text-indigo-700'
                            : 'border-zinc-200 bg-white text-zinc-600 hover:border-zinc-300 hover:bg-zinc-50'
                        }`}
                      >
                        ₹{amt}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Duplicate Warning */}
                {rechargeDuplicateWarning && (
                  <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-xs space-y-2">
                    <div className="flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                      <div>
                        <p className="font-semibold">Duplicate Recharge Warning</p>
                        <p className="text-[11px] text-amber-700 mt-0.5">An identical order was placed within 10 minutes. Confirm to proceed.</p>
                      </div>
                    </div>
                    <label className="flex items-center gap-2 font-semibold cursor-pointer">
                      <input
                        type="checkbox"
                        checked={confirmDuplicate}
                        onChange={(e) => setConfirmDuplicate(e.target.checked)}
                        className="rounded border-amber-400 text-indigo-600 focus:ring-indigo-500 w-4 h-4 cursor-pointer"
                      />
                      <span>I confirm this is intentional</span>
                    </label>
                  </div>
                )}

                {/* Error Banner */}
                {rechargeError && !rechargeDuplicateWarning && (
                  <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-600 text-xs flex items-center gap-2">
                    <XCircle className="w-4 h-4 shrink-0" />
                    <span>{rechargeError}</span>
                  </div>
                )}

                {/* Success Banner */}
                {rechargeSuccess && (
                  <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-600 text-xs flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span>{rechargeSuccess}</span>
                  </div>
                )}
              </form>
            </div>

            {/* ───── RIGHT PANEL (dark navy) ───── */}
            <div className="w-full md:w-72 shrink-0 bg-[#1a1f3a] text-white flex flex-col p-5 sm:p-6 gap-5">

              {/* Wallet Balance Banner */}
              <div className="bg-[#252b4a] rounded-2xl p-4">
                <p className="text-xs text-slate-400 mb-1">
                  Wallet balance · {rechargePortal === 'egpayment' ? 'EG Payment' : 'SimpleWallet'}
                  {process.env.NODE_ENV !== 'production' && ' (demo)'}
                </p>
                <p className="text-3xl font-bold text-white tracking-tight">
                  {portalStats[rechargePortal].balancePaise !== null
                    ? `₹${(portalStats[rechargePortal].balancePaise! / 100).toLocaleString('en-IN')}`
                    : '—'}
                </p>
              </div>

              {/* Summary Card */}
              <div className="flex-1 space-y-1">
                <h4 className="text-base font-bold text-white mb-3">Summary</h4>
                {[
                  {
                    label: 'Number',
                    value: rechargeCustomerNo.length === 10
                      ? `+91 ${rechargeCustomerNo.slice(0,5)} ${rechargeCustomerNo.slice(5)}`
                      : '—',
                    bold: true,
                  },
                  {
                    label: 'Operator',
                    value: rechargeOperator
                      ? (rechargeOperator === 'JIO' ? 'Jio' : rechargeOperator === 'AIRTEL' ? 'Airtel' : rechargeOperator === 'VI' ? 'Vi' : 'BSNL')
                      : '—',
                    bold: true,
                  },
                  {
                    label: 'Portal',
                    value: rechargePortal === 'egpayment' ? 'EG Payment' : 'SimpleWallet',
                    bold: true,
                  },
                  {
                    label: 'Amount',
                    value: rechargeAmount ? `₹${parseFloat(rechargeAmount).toLocaleString('en-IN')}` : '₹0',
                    bold: false,
                  },
                ].map((row) => (
                  <div key={row.label} className="flex items-center justify-between py-2 border-b border-white/5">
                    <span className="text-sm text-slate-400">{row.label}</span>
                    <span className={`text-sm ${row.bold && (row.value !== '—' && row.value !== '₹0') ? 'text-white font-semibold' : 'text-slate-400'}`}>
                      {row.value}
                    </span>
                  </div>
                ))}
                {/* Balance after */}
                <div className="flex items-center justify-between py-2">
                  <span className="text-sm text-slate-400">Balance after</span>
                  <span className="text-sm text-white font-semibold">
                    {portalStats[rechargePortal].balancePaise !== null && rechargeAmount
                      ? `₹${((portalStats[rechargePortal].balancePaise! / 100) - parseFloat(rechargeAmount || '0')).toLocaleString('en-IN')}`
                      : portalStats[rechargePortal].balancePaise !== null
                        ? `₹${(portalStats[rechargePortal].balancePaise! / 100).toLocaleString('en-IN')}`
                        : '—'}
                  </span>
                </div>
              </div>

              {/* Validation hint */}
              <p className="text-xs text-slate-500">
                {rechargeCustomerNo.length < 10
                  ? 'Enter a 10-digit mobile number.'
                  : !rechargeOperator
                    ? 'Select an operator.'
                    : !rechargeAmount
                      ? 'Enter a valid amount.'
                      : 'Ready to recharge!'}
              </p>

              {/* Action Buttons */}
              <div className="space-y-2">
                <button
                  type="submit" form="recharge-form-left"
                  disabled={
                    isSubmittingRecharge ||
                    rechargeCustomerNo.length !== 10 ||
                    !rechargeAmount ||
                    !rechargeOperator ||
                    (rechargeDuplicateWarning && !confirmDuplicate)
                  }
                  className="w-full py-3 rounded-2xl bg-[#2d3561] hover:bg-[#3a4480] disabled:opacity-40 text-white font-semibold text-sm transition-colors cursor-pointer flex items-center justify-center gap-2 disabled:cursor-not-allowed"
                >
                  {isSubmittingRecharge ? (
                    <><RefreshCw className="w-4 h-4 animate-spin" /><span>Submitting...</span></>
                  ) : (
                    <span>Review recharge</span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setRechargeCustomerNo('');
                    setRechargeAmount('');
                    setRechargeOperator('');
                    setRechargeError(null);
                    setRechargeSuccess(null);
                    setRechargeDuplicateWarning(false);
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
                Operator : <span className="text-indigo-600 dark:text-indigo-400 font-extrabold">{rechargeOperator === 'VI' ? 'Vi' : rechargeOperator === 'JIO' ? 'Jio' : rechargeOperator === 'AIRTEL' ? 'Airtel' : 'BSNL'}</span>
              </div>
              <div className="text-sm font-semibold text-zinc-600 dark:text-zinc-400">
                Circle : <span className="text-zinc-900 dark:text-zinc-100 font-bold">{rechargeCircle}</span>
              </div>
              <div className="text-2xl font-extrabold tracking-wider text-zinc-900 dark:text-white font-mono">
                Number : {rechargeCustomerNo}
              </div>
              <div className="text-2xl font-black text-zinc-900 dark:text-white">
                Amount : ₹{rechargeAmount}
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
                disabled={egMPin.length !== 4 || isSubmittingRecharge}
                onClick={async () => {
                  await dispatchRechargeOrder(egMPin);
                  setShowEgReviewModal(false);
                }}
                className="py-3 px-4 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-bold transition-all uppercase tracking-wider cursor-pointer shadow-md shadow-blue-600/30 flex items-center justify-center gap-1.5"
              >
                {isSubmittingRecharge ? (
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

      {/* Live Sync Toast Banner */}
      {syncToastMessage && (
        <div className="fixed bottom-6 right-6 z-50 px-4 py-3 rounded-xl bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900 shadow-xl border border-zinc-800 dark:border-zinc-200 flex items-center gap-2.5 text-xs font-semibold animate-in fade-in slide-in-from-bottom-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-500" />
          <span>{syncToastMessage}</span>
        </div>
      )}
      <CacheSyncToast cacheHit={cacheHit} liveSynced={liveSynced} />
    </AppLayout>
  );
}
