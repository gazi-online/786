import { describe, it, expect, vi, afterEach } from 'vitest';
import crypto from 'node:crypto';
import {
  normalizeWhatsAppPhone,
  verifyOpenWASignature,
  parseWhatsAppRechargeCommand,
  sendWhatsAppMessage,
} from '@/lib/whatsapp';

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
      'https://openwa-integration-service.vercel.app/api/send',
      expect.objectContaining({
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-API-Key': 'test_api_key',
        },
        body: JSON.stringify({
          phone: '919733671094',
          text: 'Recharge ₹299 confirmed!',
        }),
      }),
    );
  });
});
