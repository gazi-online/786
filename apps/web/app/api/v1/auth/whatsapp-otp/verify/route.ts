import { NextRequest, NextResponse } from 'next/server';
import crypto from 'node:crypto';
import { z } from 'zod';
import { getAuthConfig } from '@/lib/auth';
import { signSessionJwt } from '@/lib/jwt';
import { checkRateLimit } from '@/lib/rate-limit';
import { normalizeWhatsAppPhone, notifyLoginWhatsApp } from '@/lib/whatsapp';

const VerifyOtpSchema = z.object({
  phone: z.string().trim().min(10).max(20),
  otp: z.string().trim().regex(/^\d{6}$/, 'OTP must be 6 digits'),
  challengeToken: z.string().trim().min(10),
  clientLocation: z
    .object({
      lat: z.number().min(-90).max(90).nullable().optional(),
      lon: z.number().min(-180).max(180).nullable().optional(),
      accuracy: z.number().nonnegative().nullable().optional(),
    })
    .nullable()
    .optional(),
});

export async function POST(req: NextRequest) {
  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || '127.0.0.1';
  const ipRate = await checkRateLimit(`auth:wa-otp:verify:ip:${ip}`, 20, 60);
  if (!ipRate.success) {
    return NextResponse.json(
      { error: 'Too many verification attempts. Try again later.' },
      { status: 429 },
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const parsed = VerifyOtpSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid OTP payload' },
      { status: 400 },
    );
  }

  const normalizedPhone = normalizeWhatsAppPhone(parsed.data.phone);
  const phoneRate = await checkRateLimit(`auth:wa-otp:verify:phone:${normalizedPhone}`, 5, 60);
  if (!phoneRate.success) {
    return NextResponse.json(
      { error: 'Too many failed OTP attempts. Please request a new OTP.' },
      { status: 429 },
    );
  }

  const parts = parsed.data.challengeToken.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return NextResponse.json(
      { error: 'Invalid OTP challenge token' },
      { status: 401 },
    );
  }

  const [payloadB64, sig] = parts;
  const authConfig = getAuthConfig();
  const expectedSig = crypto
    .createHmac('sha256', authConfig.jwtSecret)
    .update(payloadB64)
    .digest('base64url');

  const sigBuf = Buffer.from(sig, 'utf8');
  const expSigBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expSigBuf.length || !crypto.timingSafeEqual(sigBuf, expSigBuf)) {
    return NextResponse.json(
      { error: 'Invalid or tampered OTP session' },
      { status: 401 },
    );
  }

  let challenge: { phone?: string; otpHash?: string; exp?: number };
  try {
    challenge = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
      phone?: string;
      otpHash?: string;
      exp?: number;
    };
  } catch {
    return NextResponse.json({ error: 'Malformed OTP challenge' }, { status: 401 });
  }

  if (!challenge.exp || Date.now() > challenge.exp) {
    return NextResponse.json(
      { error: 'OTP has expired. Please request a new OTP.' },
      { status: 401 },
    );
  }

  if (challenge.phone !== normalizedPhone || !challenge.otpHash) {
    return NextResponse.json(
      { error: 'Phone number does not match OTP request' },
      { status: 401 },
    );
  }

  const providedHash = crypto
    .createHash('sha256')
    .update(`${normalizedPhone}:${parsed.data.otp}`)
    .digest('hex');

  const hashBuf = Buffer.from(providedHash, 'utf8');
  const expectedHashBuf = Buffer.from(challenge.otpHash, 'utf8');
  if (hashBuf.length !== expectedHashBuf.length || !crypto.timingSafeEqual(hashBuf, expectedHashBuf)) {
    return NextResponse.json(
      { error: 'Incorrect OTP. Please check and try again.' },
      { status: 401 },
    );
  }

  // Deterministic userId & email for the WhatsApp-authenticated owner
  const userId = crypto
    .createHash('sha256')
    .update(`wa-user:${normalizedPhone}`)
    .digest('hex')
    .slice(0, 32);
  const formattedUuid = `${userId.slice(0, 8)}-${userId.slice(8, 12)}-4${userId.slice(13, 16)}-8${userId.slice(17, 20)}-${userId.slice(20, 32)}`;
  const email = `${normalizedPhone}@whatsapp.walletsync.local`;

  const sessionToken = signSessionJwt(
    { sub: formattedUuid, email },
    authConfig.jwtSecret,
    authConfig.issuer,
    authConfig.audience,
  );

  const response = NextResponse.json({
    ok: true,
    user: { id: formattedUuid, email },
    tenant: {
      id: '00000000-0000-0000-0000-000000000001',
      name: process.env.SHOP_NAME || 'Gazi Online',
      plan: 'pro',
    },
    role: 'owner',
    token: sessionToken,
  });

  response.cookies.set('sb-auth-token', sessionToken, {
    path: '/',
    httpOnly: false,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: 60 * 60 * 24 * 7,
  });

  await notifyLoginWhatsApp({
    method: 'WhatsApp OTP',
    identifier: normalizedPhone,
    headers: req.headers,
    clientLocation: parsed.data.clientLocation ?? null,
  });

  return response;
}
