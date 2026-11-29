import { NextRequest, NextResponse } from 'next/server';
import { checkRateLimit } from '@/lib/rate-limit';
import {
  verifyOpenWASignature,
  parseWhatsAppRechargeCommand,
  sendWhatsAppMessage,
  normalizeWhatsAppPhone,
} from '@/lib/whatsapp';

interface OpenWAWebhookPayload {
  event?: string;
  session?: string;
  timestamp?: number;
  data?: {
    from?: string;
    body?: string;
    notifyName?: string;
    id?: string;
  };
}

export async function GET() {
  return NextResponse.json(
    {
      ok: true,
      service: 'WalletSync OpenWA Webhook',
      configured: Boolean(process.env.OPENWA_API_KEY || process.env.WHATSAPP_API_KEY),
    },
    { status: 200 },
  );
}

export async function POST(req: NextRequest) {
  const clientIp =
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
  const ipLimit = await checkRateLimit(`openwa:webhook:ip:${clientIp}`, 60, 60);
  if (!ipLimit.success) {
    return NextResponse.json(
      { error: 'Too many requests' },
      { status: 429 },
    );
  }

  const webhookSecret = process.env.OPENWA_WEBHOOK_SECRET;
  if (!webhookSecret) {
    return NextResponse.json(
      { error: 'Webhook secret not configured' },
      { status: 503 },
    );
  }

  let rawBody = '';
  try {
    rawBody = await req.text();
  } catch {
    return NextResponse.json({ error: 'Invalid body' }, { status: 400 });
  }

  const signature = req.headers.get('x-openwa-signature');
  if (!verifyOpenWASignature(rawBody, signature, webhookSecret)) {
    return NextResponse.json(
      { error: 'Unauthorized: Invalid X-OpenWA-Signature' },
      { status: 401 },
    );
  }

  let payload: OpenWAWebhookPayload;
  try {
    payload = JSON.parse(rawBody) as OpenWAWebhookPayload;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON payload' }, { status: 400 });
  }

  if (payload.event !== 'message.received' || !payload.data?.from || !payload.data?.body) {
    return NextResponse.json({ ok: true, ignored: true }, { status: 200 });
  }

  const senderPhone = normalizeWhatsAppPhone(payload.data.from);
  const command = parseWhatsAppRechargeCommand(payload.data.body);

  if (!command) {
    return NextResponse.json({ ok: true, handled: false }, { status: 200 });
  }

  if (command.type === 'help') {
    await sendWhatsAppMessage({
      phone: senderPhone,
      text:
        'WalletSync Recharge Bot:\n' +
        'To request a recharge, reply with:\n' +
        '<10-digit mobile> <operator> <amount>\n' +
        'Example: 9876543210 Jio 299',
    });
    return NextResponse.json({ ok: true, handled: 'help' }, { status: 200 });
  }

  if (command.type === 'status') {
    await sendWhatsAppMessage({
      phone: senderPhone,
      text: 'WalletSync Gateway is active. Check live status on your web dashboard.',
    });
    return NextResponse.json({ ok: true, handled: 'status' }, { status: 200 });
  }

  // command.type === 'recharge'
  const maskedMobile = `${command.mobile.slice(0, 2)}******${command.mobile.slice(-2)}`;
  const opText = command.operator ? ` (${command.operator})` : '';
  await sendWhatsAppMessage({
    phone: senderPhone,
    text:
      `Recharge request received:\n` +
      `Mobile: ${command.mobile}${opText}\n` +
      `Amount: ₹${command.amountRupees}\n\n` +
      `Please confirm & dispatch from WalletSync Dashboard.`,
  });

  console.info(
    `[OpenWA Webhook] Parsed recharge request for ${maskedMobile}, ₹${command.amountRupees}`,
  );

  return NextResponse.json(
    {
      ok: true,
      handled: 'recharge_acknowledged',
      operator: command.operator || 'AUTO',
      amountRupees: command.amountRupees,
    },
    { status: 200 },
  );
}
