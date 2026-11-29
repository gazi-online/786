import { and, desc, eq } from 'drizzle-orm';
import { withTenantContext, type AppTransaction } from '@/lib/db';
import { auditLog } from '@/drizzle/schema';
import type { SendWhatsAppResult } from '@/lib/whatsapp';

export const CUSTOMER_RECEIPT_AUDIT_ACTION = 'customer_whatsapp_receipt';

export interface ReceiptStatusInfo {
  status: 'sent' | 'failed';
  error: string | null;
  sentAt: string;
}

export interface RecordCustomerReceiptParams {
  targetType: 'recharge_order' | 'transaction';
  targetId: string;
  orderId?: string;
  transactionId?: string;
  txnId?: string;
  customerLast4: string;
  amountPaise: number;
  source: string;
  result: SendWhatsAppResult;
}

/**
 * Persists whether a customer WhatsApp receipt was delivered or failed.
 * Uses the existing audit_log table so no schema migration is required.
 */
export async function recordCustomerReceiptStatus(
  tenantId: string,
  params: RecordCustomerReceiptParams,
): Promise<void> {
  try {
    const now = new Date();
    await withTenantContext(tenantId, async (tx) => {
      await tx.insert(auditLog).values({
        tenantId,
        actorId: null,
        action: CUSTOMER_RECEIPT_AUDIT_ACTION,
        targetType: params.targetType,
        targetId: params.targetId,
        meta: {
          status: params.result.ok ? 'sent' : 'failed',
          error: params.result.error || null,
          messageId: params.result.messageId || null,
          customerLast4: params.customerLast4,
          amountPaise: params.amountPaise,
          source: params.source,
          ...(params.orderId ? { orderId: params.orderId } : {}),
          ...(params.transactionId ? { transactionId: params.transactionId } : {}),
          ...(params.txnId ? { txnId: params.txnId } : {}),
        },
        createdAt: now,
      });
    });
  } catch (err) {
    console.error('[Receipt Audit] Failed to record customer receipt status:', err);
  }
}

/**
 * Loads a lookup map of recent customer receipt delivery statuses for a tenant.
 * Keys include targetId, meta.orderId, meta.transactionId, and meta.txnId.
 */
export async function getReceiptStatusMap(
  tx: AppTransaction,
  tenantId: string,
): Promise<Map<string, ReceiptStatusInfo>> {
  const map = new Map<string, ReceiptStatusInfo>();
  try {
    const logs = await tx
      .select({
        targetId: auditLog.targetId,
        meta: auditLog.meta,
        createdAt: auditLog.createdAt,
      })
      .from(auditLog)
      .where(
        and(
          eq(auditLog.tenantId, tenantId),
          eq(auditLog.action, CUSTOMER_RECEIPT_AUDIT_ACTION),
        ),
      )
      .orderBy(desc(auditLog.createdAt))
      .limit(300);

    for (const row of logs) {
      const meta = (row.meta || {}) as {
        status?: string;
        error?: string | null;
        orderId?: string;
        transactionId?: string;
        txnId?: string;
      };
      if (meta.status !== 'sent' && meta.status !== 'failed') continue;

      const info: ReceiptStatusInfo = {
        status: meta.status,
        error: meta.error || null,
        sentAt: row.createdAt.toISOString(),
      };

      const keys = [row.targetId, meta.orderId, meta.transactionId, meta.txnId].filter(
        (k): k is string => Boolean(k),
      );

      for (const k of keys) {
        const existing = map.get(k);
        // Keep newest entry, or prefer 'sent' if already sent
        if (!existing || (existing.status !== 'sent' && info.status === 'sent')) {
          map.set(k, info);
        }
      }
    }
  } catch {
    // Non-fatal: return empty map if audit lookup fails
  }
  return map;
}
