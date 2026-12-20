import {
  collection,
  doc,
  getDocs,
  limit,
  query,
  runTransaction,
  serverTimestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { assertOnline } from './networkGuard';
import { db } from './firebase';
import { sanitizeText } from './validators';
import {
  Order,
  OrderStatusHistoryEntry,
  PaymentMethod,
  PaymentStatus,
  Product,
  Store,
} from '../types/domain';

export const PAYMENT_METHOD_LABELS_PT: Record<PaymentMethod, string> = {
  PIX_MANUAL: 'Pix (comprovante)',
  DINHEIRO: 'Dinheiro',
  CARTAO_NA_ENTREGA: 'Cartão na entrega',
};
export const PAYMENT_METHOD_LABELS = PAYMENT_METHOD_LABELS_PT;

export const PAYMENT_STATUS_LABELS_PT: Record<PaymentStatus, string> = {
  pending: 'Pagamento na entrega',
  aguardando_comprovante: 'Aguardando confirmação da loja',
  pago: 'Pagamento confirmado',
  nao_pago: 'Não pago / expirado',
  estornado: 'Estornado (manual)',
};
export const PAYMENT_STATUS_LABELS = PAYMENT_STATUS_LABELS_PT;

/**
 * Safely maps any legacy payment method string read from older Firestore docs to the 3 supported methods.
 */
export function normalizePaymentMethod(raw: string | undefined): PaymentMethod {
  if (raw === 'PIX_MANUAL' || raw === 'PIX') return 'PIX_MANUAL';
  if (raw === 'CARTAO_NA_ENTREGA' || raw === 'CARTAO_ENTREGA') return 'CARTAO_NA_ENTREGA';
  return 'DINHEIRO';
}

export function normalizePaymentStatus(raw: string | undefined): PaymentStatus {
  if (raw === 'pago' || raw === 'paid') return 'pago';
  if (raw === 'aguardando_comprovante') return 'aguardando_comprovante';
  if (raw === 'nao_pago') return 'nao_pago';
  if (raw === 'estornado') return 'estornado';
  return 'pending';
}

export function isStorePixActive(store: Store | null | undefined): boolean {
  const cfg = store?.paymentConfig;
  return Boolean(cfg?.pixEnabled && cfg.pixKey && cfg.pixKey.trim().length >= 5);
}

/**
 * Customer taps "Já enviei o comprovante": advisory signal ONLY.
 * Never changes paymentStatus or releases payment confirmation.
 */
export async function notifyCustomerPixProofSent(orderId: string): Promise<void> {
  assertOnline('avisar envio do comprovante Pix');
  const orderRef = doc(db, 'orders', orderId);
  await updateDoc(orderRef, {
    pixProofNotifiedAt: Date.now(),
    updatedAt: serverTimestamp(),
  });
}

/**
 * Store staff (with confirmPayments permission) confirms manual Pix receipt.
 * Runs in a Firestore transaction, updates paymentStatus -> 'pago', releases KDS,
 * records audit metadata inside financialSnapshot AND auditLogs.
 */
export async function confirmOrderPixPayment(params: {
  orderId: string;
  storeId: string;
  actorUid: string;
  actorName: string;
  transactionNote?: string;
}): Promise<void> {
  assertOnline('confirmar pagamento Pix');
  const note = params.transactionNote ? sanitizeText(params.transactionNote, 160) : '';
  const now = Date.now();
  const orderRef = doc(db, 'orders', params.orderId);

  await runTransaction(db, async (tx) => {
    const snap = await tx.get(orderRef);
    if (!snap.exists()) throw new Error('Pedido não encontrado.');
    const order = snap.data() as Order;
    if (order.storeId !== params.storeId) {
      throw new Error('Este pedido pertence a outro estabelecimento.');
    }
    if (order.status === 'CANCELADO') {
      throw new Error('Não é possível confirmar pagamento de um pedido cancelado.');
    }
    if (order.paymentStatus === 'pago') {
      throw new Error('O pagamento deste pedido já está confirmado.');
    }

    const updatedSnapshot = order.financialSnapshot
      ? {
          ...order.financialSnapshot,
          paymentMethod: order.paymentMethod,
          confirmedByUid: params.actorUid,
          confirmedByName: params.actorName,
          confirmedAt: now,
          ...(note ? { transactionNote: note } : {}),
        }
      : undefined;

    tx.update(orderRef, {
      paymentStatus: 'pago' as PaymentStatus,
      pixKitchenReleased: true,
      paymentConfirmedByUid: params.actorUid,
      paymentConfirmedByName: params.actorName,
      paymentConfirmedAt: now,
      ...(note ? { paymentConfirmationNote: note } : {}),
      ...(updatedSnapshot ? { financialSnapshot: updatedSnapshot } : {}),
      updatedAt: serverTimestamp(),
    });

    const auditRef = doc(collection(db, 'auditLogs'));
    tx.set(auditRef, {
      id: auditRef.id,
      actorUid: params.actorUid,
      actorName: params.actorName,
      action: 'PIX_PAYMENT_CONFIRMED',
      targetCollection: 'orders',
      targetId: params.orderId,
      storeId: params.storeId,
      details: `Pagamento Pix confirmado para pedido #${order.orderNumber}${note ? ` (Ref: ${note})` : ''}`,
      before: { paymentStatus: order.paymentStatus },
      after: { paymentStatus: 'pago', confirmedAt: now, transactionNote: note || null },
      reason: note || 'Confirmação manual no extrato bancário',
      createdAt: serverTimestamp(),
    });
  });
}

/**
 * Unmarking an already paid order requires explicit permission AND mandatory reason (fully audited).
 */
export async function unmarkOrderPixPayment(params: {
  orderId: string;
  storeId: string;
  actorUid: string;
  actorName: string;
  reason: string;
}): Promise<void> {
  assertOnline('reverter confirmação de pagamento Pix');
  const cleanReason = sanitizeText(params.reason, 240);
  if (cleanReason.length < 5) {
    throw new Error('Informe um motivo detalhado (mínimo 5 caracteres) para desmarcar um pagamento já confirmado.');
  }
  const orderRef = doc(db, 'orders', params.orderId);

  await runTransaction(db, async (tx) => {
    const snap = await tx.get(orderRef);
    if (!snap.exists()) throw new Error('Pedido não encontrado.');
    const order = snap.data() as Order;
    if (order.storeId !== params.storeId) throw new Error('Pedido de outra loja.');
    if (order.paymentStatus !== 'pago') {
      throw new Error('Este pedido não está marcado como pago.');
    }

    tx.update(orderRef, {
      paymentStatus: 'aguardando_comprovante' as PaymentStatus,
      paymentReconciled: false,
      updatedAt: serverTimestamp(),
    });

    const auditRef = doc(collection(db, 'auditLogs'));
    tx.set(auditRef, {
      id: auditRef.id,
      actorUid: params.actorUid,
      actorName: params.actorName,
      action: 'PIX_PAYMENT_UNMARKED',
      targetCollection: 'orders',
      targetId: params.orderId,
      storeId: params.storeId,
      details: `Confirmação de Pix revertida no pedido #${order.orderNumber}`,
      before: { paymentStatus: 'pago', confirmedByName: order.paymentConfirmedByName || '' },
      after: { paymentStatus: 'aguardando_comprovante' },
      reason: cleanReason,
      createdAt: serverTimestamp(),
    });
  });
}

/**
 * Marks a Pix order as unpaid and optionally cancels it (restoring stock and coupon usage atomically).
 */
export async function markOrderPixUnpaid(params: {
  orderId: string;
  storeId: string;
  actorUid: string;
  actorName: string;
  reason: string;
  cancelOrder: boolean;
}): Promise<void> {
  assertOnline('marcar pedido Pix como não pago');
  const cleanReason = sanitizeText(params.reason || 'Pagamento Pix não recebido dentro do prazo', 240);
  const now = Date.now();
  const orderRef = doc(db, 'orders', params.orderId);

  // Pre-fetch coupon usage doc if order used a coupon
  const usageSnap = await getDocs(
    query(
      collection(db, 'couponUsages'),
      where('orderId', '==', params.orderId),
      limit(1)
    )
  ).catch(() => null);
  const usageDoc = usageSnap && !usageSnap.empty ? usageSnap.docs[0] : null;

  await runTransaction(db, async (tx) => {
    const snap = await tx.get(orderRef);
    if (!snap.exists()) throw new Error('Pedido não encontrado.');
    const order = snap.data() as Order;
    if (order.storeId !== params.storeId) throw new Error('Pedido de outra loja.');
    if (order.paymentStatus === 'pago') {
      throw new Error('Este pedido já está confirmado como pago.');
    }

    // Read products to restore stock if cancelling
    const productRestores: { ref: ReturnType<typeof doc>; nextStock: number }[] = [];
    if (params.cancelOrder && order.status !== 'CANCELADO') {
      const qtyByProduct = new Map<string, number>();
      for (const item of order.items || []) {
        qtyByProduct.set(item.productId, (qtyByProduct.get(item.productId) || 0) + item.quantity);
      }
      for (const [productId, qty] of qtyByProduct.entries()) {
        const pRef = doc(db, 'stores', params.storeId, 'products', productId);
        const pSnap = await tx.get(pRef);
        if (pSnap.exists()) {
          const prod = pSnap.data() as Product;
          if (prod.stockEnabled) {
            productRestores.push({
              ref: pRef,
              nextStock: Math.max(0, Number(prod.stockCount ?? 0) + qty),
            });
          }
        }
      }
    }

    // Read coupon if restoring usage
    let couponRestoreRef: ReturnType<typeof doc> | null = null;
    let couponNextUsed = 0;
    let usageRestoreRef: ReturnType<typeof doc> | null = null;
    if (params.cancelOrder && usageDoc) {
      const usageData = usageDoc.data() as { couponId: string; status: string };
      if (usageData.status === 'applied') {
        const cRef = doc(db, 'coupons', usageData.couponId);
        const cSnap = await tx.get(cRef);
        if (cSnap.exists()) {
          const cData = cSnap.data() as { usedCount?: number; restoreUsageOnCancel?: boolean };
          if (cData.restoreUsageOnCancel !== false) {
            couponRestoreRef = cRef;
            couponNextUsed = Math.max(0, Number(cData.usedCount ?? 0) - 1);
            usageRestoreRef = usageDoc.ref;
          }
        }
      }
    }

    const nextHistory: OrderStatusHistoryEntry[] = params.cancelOrder
      ? [
          ...(order.statusHistory || []),
          {
            status: 'CANCELADO',
            at: now,
            byUid: params.actorUid,
            byName: params.actorName,
            reason: cleanReason,
          },
        ]
      : order.statusHistory || [];

    tx.update(orderRef, {
      paymentStatus: 'nao_pago' as PaymentStatus,
      ...(params.cancelOrder
        ? {
            status: 'CANCELADO',
            cancelReason: cleanReason,
            statusHistory: nextHistory,
          }
        : {}),
      updatedAt: serverTimestamp(),
    });

    for (const pr of productRestores) {
      tx.update(pr.ref, {
        stockCount: pr.nextStock,
        available: true,
        updatedAt: serverTimestamp(),
      });
    }

    if (couponRestoreRef && usageRestoreRef) {
      tx.update(couponRestoreRef, {
        usedCount: couponNextUsed,
        updatedAt: serverTimestamp(),
      });
      tx.update(usageRestoreRef, {
        status: 'restored',
        updatedAt: serverTimestamp(),
      });
    }

    const auditRef = doc(collection(db, 'auditLogs'));
    tx.set(auditRef, {
      id: auditRef.id,
      actorUid: params.actorUid,
      actorName: params.actorName,
      action: params.cancelOrder ? 'PIX_UNPAID_CANCELLED' : 'PIX_MARKED_UNPAID',
      targetCollection: 'orders',
      targetId: params.orderId,
      storeId: params.storeId,
      details: params.cancelOrder
        ? `Pedido #${order.orderNumber} cancelado por Pix não recebido (estoque/cupom restaurados).`
        : `Pedido #${order.orderNumber} sinalizado como Pix não pago/expirado.`,
      before: { status: order.status, paymentStatus: order.paymentStatus },
      after: {
        status: params.cancelOrder ? 'CANCELADO' : order.status,
        paymentStatus: 'nao_pago',
      },
      reason: cleanReason,
      createdAt: serverTimestamp(),
    });
  });
}

/**
 * Bank statement reconciliation toggle for Pix orders of the day.
 */
export async function toggleOrderPixReconciled(params: {
  orderId: string;
  storeId: string;
  reconciled: boolean;
  actorUid: string;
  actorName: string;
}): Promise<void> {
  const orderRef = doc(db, 'orders', params.orderId);
  const now = Date.now();
  await runTransaction(db, async (tx) => {
    const snap = await tx.get(orderRef);
    if (!snap.exists()) throw new Error('Pedido não encontrado.');
    const order = snap.data() as Order;
    if (order.storeId !== params.storeId) throw new Error('Pedido de outra loja.');

    tx.update(orderRef, {
      paymentReconciled: params.reconciled,
      paymentReconciledAt: params.reconciled ? now : 0,
      paymentReconciledByUid: params.actorUid,
      updatedAt: serverTimestamp(),
    });

    const auditRef = doc(collection(db, 'auditLogs'));
    tx.set(auditRef, {
      id: auditRef.id,
      actorUid: params.actorUid,
      actorName: params.actorName,
      action: params.reconciled ? 'PIX_RECONCILED' : 'PIX_UNRECONCILED',
      targetCollection: 'orders',
      targetId: params.orderId,
      storeId: params.storeId,
      details: `${params.reconciled ? 'Conciliado' : 'Desconciliado'} no extrato bancário (Pedido #${order.orderNumber})`,
      before: { paymentReconciled: Boolean(order.paymentReconciled) },
      after: { paymentReconciled: params.reconciled },
      createdAt: serverTimestamp(),
    });
  });
}

/**
 * Pure helper to determine which Pix orders have expired past pixExpiresAt.
 */
export function findExpiredPendingPixOrders(orders: Order[], nowMs = Date.now()): Order[] {
  return orders.filter(
    (o) =>
      o.paymentMethod === 'PIX_MANUAL' &&
      o.paymentStatus === 'aguardando_comprovante' &&
      o.status !== 'CANCELADO' &&
      typeof o.pixExpiresAt === 'number' &&
      o.pixExpiresAt > 0 &&
      o.pixExpiresAt <= nowMs
  );
}

/**
 * Client-side sweep companion to scheduled Cloud Function for immediate UI responsiveness.
 */
export async function processExpiredPixOrdersForStore(params: {
  store: Store;
  orders: Order[];
  actorUid: string;
  actorName: string;
}): Promise<number> {
  const expired = findExpiredPendingPixOrders(params.orders);
  if (expired.length === 0) return 0;

  const autoCancel = (params.store.paymentConfig?.pixTimeoutAction ?? 'auto_cancel') === 'auto_cancel';
  let processed = 0;
  for (const order of expired) {
    try {
      await markOrderPixUnpaid({
        orderId: order.id,
        storeId: params.store.id,
        actorUid: params.actorUid,
        actorName: params.actorName,
        reason: `Prazo de pagamento Pix (${params.store.paymentConfig?.pixExpirationMinutes ?? 30} min) expirado.`,
        cancelOrder: autoCancel,
      });
      processed++;
    } catch {
      // skip if concurrently updated
    }
  }
  return processed;
}
