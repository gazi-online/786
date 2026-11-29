import { describe, it, expect, vi, afterEach } from 'vitest';
import crypto from 'node:crypto';
import { NextRequest } from 'next/server';
import {
  normalizeWhatsAppPhone,
  verifyOpenWASignature,
  parseWhatsAppRechargeCommand,
  sendWhatsAppMessage,
} from '@/lib/whatsapp';
import { POST as sendOtpRoute } from '../app/api/v1/auth/whatsapp-otp/send/route';
import { POST as verifyOtpRoute } from '../app/api/v1/auth/whatsapp-otp/verify/route';
import * as rateLimitModule from '@/lib/rate-limit';

describe('OpenWA WhatsApp Gateway Integration', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    delete process.env.OPENWA_API_KEY;
  });

  it('normalizes 10-digit Indian numbers and @c.us JIDs', () => {
    expect(normalizeWhatsAppPhone('9733671094')).toBe('919733671094');
    expect(normalizeWhatsAppPhone('919733671094@c.us')).toBe('919733671094');
    expect(normalizeWhatsAppPhone('+91 97336-71094')).toBe('919733671094');
  });

  it('verifies valid HMAC-SHA256 X-OpenWA-Signature and rejects invalid ones', () => {
    const secret = 'test_webhook_secret_123';
    const body = JSON.stringify({ event: 'message.received', data: { body: 'hi' } });
    const sig =
      'sha256=' + crypto.createHmac('sha256', secret).update(body, 'utf8').digest('hex');

    expect(verifyOpenWASignature(body, sig, secret)).toBe(true);
    expect(verifyOpenWASignature(body, 'sha256=deadbeef', secret)).toBe(false);
    expect(verifyOpenWASignature(body, null, secret)).toBe(false);
  });

  it('parses recharge commands, help, and status messages', () => {
    expect(parseWhatsAppRechargeCommand('9733671094 Jio 299')).toEqual({
      type: 'recharge',
      mobile: '9733671094',
      operator: 'JIO',
      amountRupees: 299,
    });

    expect(parseWhatsAppRechargeCommand('RECHARGE 9733671094 349')).toEqual({
      type: 'recharge',
      mobile: '9733671094',
      amountRupees: 349,
    });

    expect(parseWhatsAppRechargeCommand('HELP')).toEqual({ type: 'help' });
    expect(parseWhatsAppRechargeCommand('status')).toEqual({ type: 'status' });
    expect(parseWhatsAppRechargeCommand('random chat message')).toBeNull();
  });

  it('sends message through OpenWA Gateway with X-API-Key header', async () => {
    process.env.OPENWA_API_KEY = 'test_api_key';
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({ success: true, result: { messageId: 'msg_123' } }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const res = await sendWhatsAppMessage({
      phone: '9733671094',
      text: 'Recharge ₹299 confirmed!',
    });

    expect(res).toEqual({ ok: true, messageId: 'msg_123' });
    expect(fetchSpy).toHaveBeenCalledWith(
      'https://openwa-whatsapp-ae5x.onrender.com/api/sessions/7f83e966-556b-447b-8694-9a2959968bc5/messages/send-text',
      expect.objectContaining({
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-API-Key': 'test_api_key',
        },
        body: JSON.stringify({
          chatId: '919733671094@c.us',
          text: 'Recharge ₹299 confirmed!',
        }),
      }),
    );
  });

  it('sends and verifies WhatsApp OTP for authorized shop phone', async () => {
    process.env.OPENWA_API_KEY = 'test_api_key';
    process.env.WHATSAPP_NOTIFY_PHONE = '916295051584';
    process.env.SUPABASE_JWT_SECRET = 'test_jwt_secret_for_otp_signing_123456';

    vi.spyOn(rateLimitModule, 'checkRateLimit').mockResolvedValue({
      success: true,
      limit: 10,
      remaining: 9,
      reset: Math.floor(Date.now() / 1000) + 60,
    });

    let sentOtp = '';
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      const parsed = JSON.parse(String(init?.body || '{}')) as { text?: string };
      const match = parsed.text?.match(/\*(\d{6})\*/);
      if (match && match[1]) sentOtp = match[1];
      return new Response(
        JSON.stringify({ success: true, result: { messageId: 'otp_msg_1' } }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });

    const sendReq = new NextRequest('http://localhost:3000/api/v1/auth/whatsapp-otp/send', {
      method: 'POST',
      body: JSON.stringify({ phone: '6295051584' }),
    });
    const sendRes = await sendOtpRoute(sendReq);
    expect(sendRes.status).toBe(200);
    const sendJson = (await sendRes.json()) as { ok: boolean; challengeToken: string };
    expect(sendJson.ok).toBe(true);
    expect(sentOtp).toMatch(/^\d{6}$/);

    const verifyReq = new NextRequest('http://localhost:3000/api/v1/auth/whatsapp-otp/verify', {
      method: 'POST',
      body: JSON.stringify({
        phone: '6295051584',
        otp: sentOtp,
        challengeToken: sendJson.challengeToken,
      }),
    });
    const verifyRes = await verifyOtpRoute(verifyReq);
    expect(verifyRes.status).toBe(200);
    const verifyJson = (await verifyRes.json()) as { ok: boolean; role: string; token: string };
    expect(verifyJson.ok).toBe(true);
    expect(verifyJson.role).toBe('owner');
    expect(verifyJson.token).toBeTruthy();

    // Unauthorized phone is rejected with 403
    const badReq = new NextRequest('http://localhost:3000/api/v1/auth/whatsapp-otp/send', {
      method: 'POST',
      body: JSON.stringify({ phone: '9999999999' }),
    });
    const badRes = await sendOtpRoute(badReq);
    expect(badRes.status).toBe(403);
  });
});
