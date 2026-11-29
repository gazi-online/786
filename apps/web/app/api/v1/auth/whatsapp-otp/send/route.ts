import { NextRequest, NextResponse } from 'next/server';
import crypto from 'node:crypto';
import { z } from 'zod';
import { getAuthConfig } from '@/lib/auth';
import { checkRateLimit } from '@/lib/rate-limit';
import { normalizeWhatsAppPhone, sendWhatsAppMessage } from '@/lib/whatsapp';

const SendOtpSchema = z.object({
  phone: z.string().trim().min(10, 'Enter a valid 10-digit mobile number').max(20),
});

function getAuthorizedLoginPhones(): Set<string> {
  const rawList = [
    process.env.WHATSAPP_LOGIN_PHONES,
    process.env.WHATSAPP_NOTIFY_PHONE,
    process.env.WHATSAPP_NOTIFY_NUMBER,
    process.env.SHOP_PHONE,
  ]
    .filter(Boolean)
    .join(',');

  const phones = new Set<string>();
  for (const item of rawList.split(',')) {
    const trimmed = item.trim();
    if (!trimmed) continue;
    const norm = normalizeWhatsAppPhone(trimmed);
    if (norm.length >= 10) {
      phones.add(norm);
    }
  }
  return phones;
}

export async function POST(req: NextRequest) {
  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || '127.0.0.1';
  const ipRate = await checkRateLimit(`auth:wa-otp:send:ip:${ip}`, 10, 60);
  if (!ipRate.success) {
    return NextResponse.json(
      { error: 'Too many OTP requests. Please wait a minute and try again.' },
      { status: 429 },
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const parsed = SendOtpSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid phone number' },
      { status: 400 },
    );
  }

  const normalizedPhone = normalizeWhatsAppPhone(parsed.data.phone);
  if (!/^91[6-9]\d{9}$/.test(normalizedPhone)) {
    return NextResponse.json(
      { error: 'Please enter a valid 10-digit Indian WhatsApp number' },
      { status: 400 },
    );
  }

  const authorizedPhones = getAuthorizedLoginPhones();
  if (authorizedPhones.size === 0 || !authorizedPhones.has(normalizedPhone)) {
    return NextResponse.json(
      { error: 'This WhatsApp number is not authorized for portal login.' },
      { status: 403 },
    );
  }

  const phoneRate = await checkRateLimit(`auth:wa-otp:send:phone:${normalizedPhone}`, 3, 60);
  if (!phoneRate.success) {
    return NextResponse.json(
      { error: 'OTP already sent recently. Please wait 60 seconds before retrying.' },
      { status: 429 },
    );
  }

  const otp = String(crypto.randomInt(100000, 999999));
  const exp = Date.now() + 5 * 60 * 1000; // 5 minutes
  const otpHash = crypto
    .createHash('sha256')
    .update(`${normalizedPhone}:${otp}`)
    .digest('hex');

  const payloadB64 = Buffer.from(
    JSON.stringify({ phone: normalizedPhone, otpHash, exp }),
    'utf8',
  ).toString('base64url');

  const { jwtSecret } = getAuthConfig();
  const sig = crypto
    .createHmac('sha256', jwtSecret)
    .update(payloadB64)
    .digest('base64url');
  const challengeToken = `${payloadB64}.${sig}`;

  const waResult = await sendWhatsAppMessage({
    phone: normalizedPhone,
    text: `🔐 WalletSync Login OTP: *${otp}*\n\nValid for 5 minutes. Do not share this code with anyone.`,
  });

  if (!waResult.ok) {
    return NextResponse.json(
      { error: waResult.error || 'Failed to send OTP via WhatsApp' },
      { status: 502 },
    );
  }

  return NextResponse.json(
    {
      ok: true,
      challengeToken,
      expiresInSeconds: 300,
    },
    { status: 200 },
  );
}
