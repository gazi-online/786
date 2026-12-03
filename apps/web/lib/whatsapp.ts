import crypto from 'node:crypto';
import { decryptCustomerNo } from '@/lib/crypto';
import { formatKolkataDate } from '@/lib/i18n';
import { checkRateLimit } from '@/lib/rate-limit';

const DEFAULT_GATEWAY_URL =
  'https://openwa-whatsapp-ae5x.onrender.com/api/sessions/7f83e966-556b-447b-8694-9a2959968bc5/messages/send-text';

export interface SendWhatsAppParams {
  phone: string;
  text: string;
  apiKey?: string;
  gatewayUrl?: string;
}

export interface SendWhatsAppResult {
  ok: boolean;
  messageId?: string;
  error?: string;
}

/**
 * Normalizes a phone number for OpenWA WhatsApp delivery.
 * Strips '@c.us' and non-digits; prepends '91' for 10-digit Indian numbers.
 */
export function normalizeWhatsAppPhone(raw: string): string {
  const digits = raw.replace(/@c\.us$/i, '').replace(/\D/g, '');
  if (digits.length === 10) {
    return `91${digits}`;
  }
  return digits;
}

/**
 * Verifies the HMAC-SHA256 X-OpenWA-Signature header against the raw request body.
 * Header format: "sha256=<hex>"
 */
export function verifyOpenWASignature(
  rawBody: string,
  signatureHeader: string | null,
  secret: string,
): boolean {
  if (!signatureHeader || !secret) return false;
  const expectedHash = crypto
    .createHmac('sha256', secret)
    .update(rawBody, 'utf8')
    .digest('hex');
  const expectedSignature = `sha256=${expectedHash}`;

  const sigBuf = Buffer.from(signatureHeader, 'utf8');
  const expBuf = Buffer.from(expectedSignature, 'utf8');
  if (sigBuf.length !== expBuf.length) return false;

  return crypto.timingSafeEqual(sigBuf, expBuf);
}

/**
 * Sends a WhatsApp text message through the configured OpenWA Gateway.
 */
export async function sendWhatsAppMessage(
  params: SendWhatsAppParams,
): Promise<SendWhatsAppResult> {
  const apiKey =
    params.apiKey || process.env.OPENWA_API_KEY || process.env.WHATSAPP_API_KEY;
  const gatewayUrl =
    params.gatewayUrl ||
    process.env.OPENWA_GATEWAY_URL ||
    DEFAULT_GATEWAY_URL;

  if (!apiKey) {
    return {
      ok: false,
      error: 'OPENWA_API_KEY is not configured',
    };
  }

  const normalizedPhone = normalizeWhatsAppPhone(params.phone);
  if (normalizedPhone.length < 10) {
    return {
      ok: false,
      error: 'Invalid recipient phone number',
    };
  }

  const isDirectCloudGateway = gatewayUrl.includes('/messages/send-text');
  const payload = isDirectCloudGateway
    ? { chatId: `${normalizedPhone}@c.us`, text: params.text }
    : { phone: normalizedPhone, text: params.text };

  try {
    const res = await fetch(gatewayUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-API-Key': apiKey,
      },
      body: JSON.stringify(payload),
    });

    const data = (await res.json().catch(() => null)) as {
      success?: boolean;
      error?: string;
      id?: string;
      messageId?: string;
      result?: { messageId?: string; id?: string };
    } | null;

    if (!res.ok || data?.success === false) {
      return {
        ok: false,
        error: data?.error || `OpenWA Gateway returned HTTP ${res.status}`,
      };
    }

    const msgId = data?.result?.messageId || data?.result?.id || data?.messageId || data?.id;
    return {
      ok: true,
      ...(msgId ? { messageId: msgId } : {}),
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Network error sending WhatsApp message',
    };
  }
}

/**
 * Sends a non-blocking merchant notification to the configured WHATSAPP_NOTIFY_PHONE / WHATSAPP_NOTIFY_NUMBER.
 */
export function notifyMerchantWhatsApp(text: string): void {
  if (process.env.WHATSAPP_NOTIFY_ENABLED === 'false') return;
  const notifyPhone =
    process.env.WHATSAPP_NOTIFY_PHONE || process.env.WHATSAPP_NOTIFY_NUMBER;
  const apiKey = process.env.OPENWA_API_KEY || process.env.WHATSAPP_API_KEY;
  if (!notifyPhone || !apiKey) return;

  void sendWhatsAppMessage({
    phone: notifyPhone,
    text,
    apiKey,
  }).catch((err) => {
    console.error('[WhatsApp Notify] Failed to send merchant alert:', err);
  });
}

/**
 * Sends an exactly-once merchant WhatsApp notification for a successful recharge/transaction,
 * deduplicated by orderId or txn key so ingest + status routes never double-notify.
 */
export function notifyMerchantSuccessWhatsApp(dedupeKey: string, text: string): void {
  if (process.env.WHATSAPP_NOTIFY_ENABLED === 'false') return;
  const notifyPhone =
    process.env.WHATSAPP_NOTIFY_PHONE || process.env.WHATSAPP_NOTIFY_NUMBER;
  const apiKey = process.env.OPENWA_API_KEY || process.env.WHATSAPP_API_KEY;
  if (!notifyPhone || !apiKey) return;

  void (async () => {
    try {
      const dedupe = await checkRateLimit(`wa:merchant-success:${dedupeKey}`, 1, 86400);
      if (!dedupe.success) return;
      await sendWhatsAppMessage({
        phone: notifyPhone,
        text,
        apiKey,
      });
    } catch {
      console.error('[WhatsApp Notify] Failed to deliver merchant success notification');
    }
  })();
}

function summarizeUserAgent(ua: string | null): string {
  if (!ua) return 'Unknown Device';
  const browser = ua.includes('Edg/')
    ? 'Edge'
    : ua.includes('Chrome/')
      ? 'Chrome'
      : ua.includes('Firefox/')
        ? 'Firefox'
        : ua.includes('Safari/')
          ? 'Safari'
          : 'Browser';
  const os = ua.includes('Windows')
    ? 'Windows'
    : ua.includes('Android')
      ? 'Android'
      : ua.includes('iPhone') || ua.includes('iPad')
        ? 'iOS'
        : ua.includes('Mac OS')
          ? 'macOS'
          : ua.includes('Linux')
            ? 'Linux'
            : 'Unknown OS';
  return `${browser} (${os})`;
}

export interface ClientGeoLocation {
  lat?: number | null | undefined;
  lon?: number | null | undefined;
  accuracy?: number | null | undefined;
}

export interface LoginAlertParams {
  method: 'WhatsApp OTP' | 'Email & Password';
  identifier: string;
  headers: Headers;
  clientLocation?: ClientGeoLocation | null | undefined;
}

async function reverseGeocodePlace(lat: number, lon: number): Promise<string | null> {
  try {
    const res = await fetch(
      `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}&zoom=14`,
      {
        headers: { 'User-Agent': 'WalletSync/1.0' },
        signal: AbortSignal.timeout(1800),
      },
    );
    if (!res.ok) return null;
    const data = (await res.json()) as {
      address?: {
        suburb?: string;
        village?: string;
        town?: string;
        city?: string;
        county?: string;
        state_district?: string;
        state?: string;
        country_code?: string;
      };
    };
    const addr = data?.address;
    if (!addr) return null;
    const locality = addr.suburb || addr.village || addr.town || addr.city || addr.county;
    const state = addr.state_district || addr.state;
    const country = addr.country_code ? addr.country_code.toUpperCase() : '';
    const parts = [locality, state, country].filter(Boolean);
    return parts.length > 0 ? parts.join(', ') : null;
  } catch {
    return null;
  }
}

/**
 * Sends a login alert with precise browser GPS location (when permitted)
 * or Vercel IP Geo fallback, IP address, device info, and timestamp.
 */
export async function notifyLoginWhatsApp(params: LoginAlertParams): Promise<void> {
  if (process.env.WHATSAPP_NOTIFY_ENABLED === 'false') return;
  const notifyPhone =
    process.env.WHATSAPP_NOTIFY_PHONE || process.env.WHATSAPP_NOTIFY_NUMBER;
  const apiKey = process.env.OPENWA_API_KEY || process.env.WHATSAPP_API_KEY;
  if (!notifyPhone || !apiKey) return;

  const ip =
    params.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    params.headers.get('x-real-ip') ||
    'Unknown';

  let city = '';
  try {
    const rawCity = params.headers.get('x-vercel-ip-city');
    city = rawCity ? decodeURIComponent(rawCity) : '';
  } catch {
    city = '';
  }
  const region = params.headers.get('x-vercel-ip-country-region') || '';
  const country = params.headers.get('x-vercel-ip-country') || '';
  const ipLat = params.headers.get('x-vercel-ip-latitude') || '';
  const ipLon = params.headers.get('x-vercel-ip-longitude') || '';

  const gpsLat = params.clientLocation?.lat;
  const gpsLon = params.clientLocation?.lon;
  const hasValidGps =
    typeof gpsLat === 'number' &&
    typeof gpsLon === 'number' &&
    Number.isFinite(gpsLat) &&
    Number.isFinite(gpsLon) &&
    gpsLat >= -90 &&
    gpsLat <= 90 &&
    gpsLon >= -180 &&
    gpsLon <= 180;

  const lat = hasValidGps ? gpsLat.toFixed(6) : ipLat;
  const lon = hasValidGps ? gpsLon.toFixed(6) : ipLon;
  const accuracyText =
    hasValidGps && typeof params.clientLocation?.accuracy === 'number' && Number.isFinite(params.clientLocation.accuracy)
      ? ` (GPS ±${Math.round(params.clientLocation.accuracy)}m)`
      : hasValidGps
        ? ' (GPS)'
        : ' (IP Approx)';

  const ipLocationParts = [city, region, country].filter(Boolean);
  const fallbackLocationText =
    ipLocationParts.length > 0 ? ipLocationParts.join(', ') : 'Unknown Location';
  const deviceText = summarizeUserAgent(params.headers.get('user-agent'));
  const timeText = formatKolkataDate(new Date().toISOString());

  const gpsPlace = hasValidGps ? await reverseGeocodePlace(gpsLat, gpsLon) : null;
  const locationText = `${gpsPlace || fallbackLocationText}${accuracyText}`;

  const lines = [
    '🔐 নতুন লগইন অ্যালার্ট (WalletSync)',
    '',
    `👤 ইউজার: ${params.identifier}`,
    `🔑 মেথড: ${params.method}`,
    `📍 লোকেশন: ${locationText}`,
    ...(lat && lon ? [`🗺️ ম্যাপ: https://maps.google.com/?q=${lat},${lon}`] : []),
    `🌐 IP: ${ip}`,
    `💻 ডিভাইস: ${deviceText}`,
    `📅 সময়: ${timeText}`,
  ];

  await sendWhatsAppMessage({
    phone: notifyPhone,
    text: lines.join('\n'),
    apiKey,
  }).catch((err) => {
    console.error('[WhatsApp Notify] Failed to send login alert:', err);
  });
}

function formatOperatorDisplay(operator: string): string {
  const upper = operator.trim().toUpperCase();
  if (upper === 'JIO') return 'Jio';
  if (upper === 'AIRTEL') return 'Airtel';
  if (upper === 'VI' || upper === 'VODAFONE' || upper === 'IDEA') return 'Vi';
  if (upper === 'BSNL') return 'BSNL';
  return operator.trim();
}

export interface CustomerRechargeReceiptParams {
  orderId?: string;
  dedupeKey?: string;
  customerNoEnc: string;
  tenantId: string;
  operator: string;
  amountPaise: number;
  occurredAt?: Date;
  shopName?: string;
  shopPhone?: string;
  onDeliveryResult?: (result: SendWhatsAppResult) => void | Promise<void>;
}

/**
 * Sends the Bengali recharge receipt WhatsApp message to the customer's mobile number.
 * Decrypts customerNoEnc safely in-memory and never logs plain phone numbers.
 */
export function notifyCustomerWhatsAppReceipt(
  params: CustomerRechargeReceiptParams,
): void {
  if (
    process.env.WHATSAPP_NOTIFY_ENABLED === 'false' ||
    process.env.WHATSAPP_CUSTOMER_NOTIFY_ENABLED === 'false'
  ) {
    return;
  }
  const apiKey = process.env.OPENWA_API_KEY || process.env.WHATSAPP_API_KEY;
  if (!apiKey || !params.customerNoEnc) return;

  try {
    const full = decryptCustomerNo(params.customerNoEnc, params.tenantId);
    let mobile = full;
    if (full.startsWith('{')) {
      const parsed = JSON.parse(full) as { customerNo?: string };
      mobile = parsed.customerNo || '';
    }
    const digits = mobile.replace(/\D/g, '');
    if (!/^[6-9]\d{9}$/.test(digits)) return;

    const amountRupees = Math.round(params.amountPaise / 100);
    const dateStr = formatKolkataDate((params.occurredAt || new Date()).toISOString());
    const operatorLabel = formatOperatorDisplay(params.operator);
    const shopName = params.shopName || process.env.SHOP_NAME || 'Gazi Online';
    const rawShopPhone =
      params.shopPhone ||
      process.env.SHOP_PHONE ||
      process.env.WHATSAPP_NOTIFY_PHONE ||
      process.env.WHATSAPP_NOTIFY_NUMBER ||
      '';
    const shopPhoneClean = rawShopPhone.replace(/\D/g, '').replace(/^91(?=\d{10}$)/, '');

    const lines = [
      '✅ আপনার মোবাইল রিচার্জ সফল হয়েছে।',
      '',
      `📱 নম্বর: ${digits}`,
      `📶 অপারেটর: ${operatorLabel}`,
      `💰 টাকা: ₹${amountRupees}`,
      `📅 তারিখ: ${dateStr}`,
      '',
      'আমাদের দোকানে রিচার্জ করার জন্য আপনাকে অনেক ধন্যবাদ! 😊',
      'আবার আসবেন।',
      '',
      `🏪 *${shopName}*`,
      ...(shopPhoneClean ? [`📞 ${shopPhoneClean}`] : []),
    ];

    void (async () => {
      try {
        const dedupeKey =
          params.dedupeKey ||
          (params.orderId ? `wa:customer-receipt:${params.orderId}` : undefined);
        if (dedupeKey) {
          const dedupe = await checkRateLimit(dedupeKey, 1, 86400);
          if (!dedupe.success) return;
        }
        const custDedupe = await checkRateLimit(
          `wa:customer-receipt:cust:${params.tenantId}:${digits}:${params.amountPaise}`,
          1,
          120,
        );
        if (!custDedupe.success) return;

        const result = await sendWhatsAppMessage({
          phone: digits,
          text: lines.join('\n'),
          apiKey,
        });
        if (!result.ok) {
          console.error('[WhatsApp Customer Notify] Failed to deliver customer receipt:', result.error);
        }
        if (params.onDeliveryResult) {
          await Promise.resolve(params.onDeliveryResult(result)).catch(() => {});
        }
      } catch (err) {
        console.error('[WhatsApp Customer Notify] Failed to deliver customer receipt');
        if (params.onDeliveryResult) {
          await Promise.resolve(
            params.onDeliveryResult({
              ok: false,
              error: err instanceof Error ? err.message : 'Unexpected delivery error',
            }),
          ).catch(() => {});
        }
      }
    })();
  } catch {
    // Ignore decryption errors silently without exposing PII
  }
}

export type ParsedWhatsAppCommand =
  | { type: 'help' }
  | { type: 'status' }
  | { type: 'recharge'; mobile: string; operator?: string; amountRupees: number };

const KNOWN_OPERATORS = ['JIO', 'AIRTEL', 'VI', 'VODAFONE', 'IDEA', 'BSNL'];

/**
 * Parses incoming WhatsApp commands:
 * - "HELP" / "MENU"
 * - "STATUS"
 * - "9733671094 299" or "9733671094 Jio 299" or "RECHARGE 9733671094 JIO 299"
 */
export function parseWhatsAppRechargeCommand(
  rawText: string,
): ParsedWhatsAppCommand | null {
  const text = rawText.trim();
  if (!text) return null;

  const upper = text.toUpperCase();
  if (upper === 'HELP' || upper === 'MENU' || upper === 'HI' || upper === 'HELLO') {
    return { type: 'help' };
  }
  if (upper === 'STATUS') {
    return { type: 'status' };
  }

  // Strip optional leading "RECHARGE" keyword
  const cleaned = text.replace(/^recharge\s+/i, '').trim();
  const tokens = cleaned.split(/[\s,]+/).filter(Boolean);

  if (tokens.length < 2 || tokens.length > 3) {
    return null;
  }

  let mobile: string | undefined;
  let operator: string | undefined;
  let amountRupees: number | undefined;

  for (const tok of tokens) {
    const digitsOnly = tok.replace(/\D/g, '');
    if (!mobile && /^[6-9]\d{9}$/.test(digitsOnly)) {
      mobile = digitsOnly;
      continue;
    }

    const tokUpper = tok.toUpperCase();
    if (!operator && KNOWN_OPERATORS.includes(tokUpper)) {
      operator = tokUpper === 'VODAFONE' || tokUpper === 'IDEA' ? 'VI' : tokUpper;
      continue;
    }

    if (amountRupees === undefined && /^\d{1,5}$/.test(tok)) {
      const amt = parseInt(tok, 10);
      if (amt >= 10 && amt <= 25000) {
        amountRupees = amt;
        continue;
      }
    }
  }

  if (mobile && amountRupees !== undefined) {
    return {
      type: 'recharge',
      mobile,
      ...(operator ? { operator } : {}),
      amountRupees,
    };
  }

  return null;
}
