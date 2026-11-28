import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getTenantSession, canPerformAction } from '@/lib/auth';
import { sendWhatsAppMessage } from '@/lib/whatsapp';

const SendWhatsAppSchema = z.object({
  phone: z.string().trim().min(10, 'Valid phone number required').max(20),
  text: z.string().trim().min(1, 'Message text required').max(1000),
});

export async function POST(req: NextRequest) {
  const session = await getTenantSession(req);
  if (!session) {
    return NextResponse.json(
      { error: 'Unauthorized: Authentication required' },
      { status: 401 },
    );
  }

  if (!canPerformAction(session.role, 'dashboard:view')) {
    return NextResponse.json(
      { error: 'Forbidden: Insufficient permissions' },
      { status: 403 },
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const parsed = SendWhatsAppSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Validation failed', issues: parsed.error.issues },
      { status: 400 },
    );
  }

  const result = await sendWhatsAppMessage({
    phone: parsed.data.phone,
    text: parsed.data.text,
  });

  if (!result.ok) {
    return NextResponse.json(
      { error: result.error || 'Failed to send WhatsApp message' },
      { status: 502 },
    );
  }

  return NextResponse.json(
    {
      ok: true,
      ...(result.messageId ? { messageId: result.messageId } : {}),
    },
    { status: 200 },
  );
}
