import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db } from './firebase';
import { centsToReais, reaisToCents } from './money';
import { getTimestampMillis } from './orderStateMachine';
import {
  CashMovement,
  CashRegisterSession,
  CommissionClosing,
  CourierPayoutBatch,
  ExpenseCategory,
  FinancialEntry,
  FinancialEntryType,
  Order,
  OrderFinancialSnapshot,
  OrderRefund,
  Store,
} from '../types/domain';

export function getOrderEffectiveMillis(order: Order): number {
  if (order.financialSnapshot?.calculatedAt && order.financialSnapshot.calculatedAt > 0) {
    return order.financialSnapshot.calculatedAt;
  }
  if (order.statusHistory?.[0]?.at) {
    return order.statusHistory[0].at;
  }
  return getTimestampMillis(order.createdAt) || Date.now();
}

export function getOrderFinancialSnapshotCents(
  order: Order,
  _store?: Store
): OrderFinancialSnapshot {
  if (order.financialSnapshot) {
    return order.financialSnapshot;
  }
  const subtotalCents = reaisToCents(order.subtotal);
  const deliveryFeeOriginalCents = reaisToCents(order.deliveryFee);
  const totalDiscountCents = reaisToCents(order.discount);
  const totalCents = reaisToCents(order.total);
  const commPct = 0;
  const fixedFeeCents = 0;
  const platformCommissionCents = 0;
  const courierPayoutCents = reaisToCents(order.courierPayout ?? 0);
  const storeNetCents = totalCents - courierPayoutCents;

  return {
    subtotalCents,
    discounts: [],
    totalDiscountCents,
    subtotalDiscountCents: totalDiscountCents,
    shippingDiscountCents: 0,
    deliveryFeeOriginalCents,
    deliveryFeeChargedCents: deliveryFeeOriginalCents,
    serviceFeeCents: 0,
    totalCents,
    platformCommissionPercent: commPct,
    platformFixedFeeCents: fixedFeeCents,
    platformCommissionCents,
    platformCouponSubsidyCents: 0,
    storeCouponCostCents: totalDiscountCents,
    courierPayoutCents,
    storeNetCents,
    refundedCents: 0,
    calculatedAt: getOrderEffectiveMillis(order),
  };
}

export async function listStoreOrdersForFinance(storeId: string, maxRows = 300): Promise<Order[]> {
  const snap = await getDocs(
    query(
      collection(db, 'orders'),
      where('storeId', '==', storeId),
      orderBy('createdAt', 'desc'),
      limit(maxRows)
    )
  );
  return snap.docs.map((d) => d.data() as Order);
}

export async function listAllOrdersForMasterFinance(maxRows = 500): Promise<Order[]> {
  const snap = await getDocs(
    query(collection(db, 'orders'), orderBy('createdAt', 'desc'), limit(maxRows))
  );
  return snap.docs.map((d) => d.data() as Order);
}

export async function listFinancialEntries(storeId: string): Promise<FinancialEntry[]> {
  const snap = await getDocs(
    query(
      collection(db, 'financialEntries'),
      where('storeId', '==', storeId),
      orderBy('dueDate', 'desc'),
      limit(250)
    )
  );
  return snap.docs.map((d) => d.data() as FinancialEntry);
}

export async function listExpenseCategories(storeId: string): Promise<ExpenseCategory[]> {
  const snap = await getDocs(
    query(collection(db, 'expenseCategories'), where('storeId', '==', storeId), limit(60))
  );
  return snap.docs.map((d) => d.data() as ExpenseCategory).filter((c) => c.active);
}

export async function createExpenseCategory(
  storeId: string,
  name: string,
  type: FinancialEntryType
): Promise<ExpenseCategory> {
  const ref = doc(collection(db, 'expenseCategories'));
  const payload = {
    id: ref.id,
    storeId,
    name: name.trim().slice(0, 80),
    type,
    active: true,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  await setDoc(ref, payload);
  return payload as unknown as ExpenseCategory;
}

export async function createFinancialEntry(
  input: Omit<FinancialEntry, 'id' | 'createdAt' | 'updatedAt'>,
  actorUid: string,
  actorName: string
): Promise<FinancialEntry> {
  const ref = doc(collection(db, 'financialEntries'));
  const payload: Record<string, unknown> = {
    ...input,
    id: ref.id,
    amountCents: Math.max(0, Math.round(input.amountCents)),
    createdByUid: actorUid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  const batch = writeBatch(db);
  batch.set(ref, payload);

  const logRef = doc(collection(db, 'auditLogs'));
  batch.set(logRef, {
    id: logRef.id,
    actorUid,
    actorName: actorName.slice(0, 100),
    action: 'CREATE_FINANCIAL_ENTRY',
    targetCollection: 'financialEntries',
    targetId: ref.id,
    storeId: input.storeId,
    details: `${input.type === 'payable' ? 'Despesa' : 'Receita'}: ${input.description} (${centsToReais(input.amountCents).toFixed(2)})`,
    after: {
      type: input.type,
      amountCents: Math.round(input.amountCents),
      status: input.status,
    },
    createdAt: serverTimestamp(),
  });

  await batch.commit();
  return payload as unknown as FinancialEntry;
}

export async function markFinancialEntryPaid(
  entry: FinancialEntry,
  actorUid: string,
  actorName: string
): Promise<void> {
  const now = Date.now();
  const batch = writeBatch(db);
  batch.update(doc(db, 'financialEntries', entry.id), {
    status: 'paid',
    paidAt: now,
    updatedAt: serverTimestamp(),
  });

  const logRef = doc(collection(db, 'auditLogs'));
  batch.set(logRef, {
    id: logRef.id,
    actorUid,
    actorName: actorName.slice(0, 100),
    action: 'SETTLE_FINANCIAL_ENTRY',
    targetCollection: 'financialEntries',
    targetId: entry.id,
    storeId: entry.storeId,
    details: `Baixa em "${entry.description}"`,
    before: { status: entry.status },
    after: { status: 'paid', paidAt: now },
    createdAt: serverTimestamp(),
  });
  await batch.commit();
}

export async function cancelFinancialEntry(
  entry: FinancialEntry,
  reason: string,
  actorUid: string,
  actorName: string
): Promise<void> {
  const cleanReason = reason.trim().slice(0, 300);
  if (cleanReason.length < 3) throw new Error('Informe o motivo do cancelamento.');
  const batch = writeBatch(db);
  batch.update(doc(db, 'financialEntries', entry.id), {
    status: 'cancelled',
    notes: cleanReason,
    updatedAt: serverTimestamp(),
  });
  const logRef = doc(collection(db, 'auditLogs'));
  batch.set(logRef, {
    id: logRef.id,
    actorUid,
    actorName: actorName.slice(0, 100),
    action: 'CANCEL_FINANCIAL_ENTRY',
    targetCollection: 'financialEntries',
    targetId: entry.id,
    storeId: entry.storeId,
    reason: cleanReason,
    before: { status: entry.status },
    after: { status: 'cancelled' },
    createdAt: serverTimestamp(),
  });
  await batch.commit();
}

// =========================================================================
// CAIXA / CASH REGISTER (MAX 1 OPEN PER OPERATOR PER STORE VIA LOCK DOC)
// =========================================================================
export async function listCashRegisters(storeId: string): Promise<CashRegisterSession[]> {
  const snap = await getDocs(
    query(
      collection(db, 'cashRegisters'),
      where('storeId', '==', storeId),
      orderBy('openedAt', 'desc'),
      limit(30)
    )
  );
  return snap.docs.map((d) => d.data() as CashRegisterSession);
}

export async function openCashRegister(params: {
  storeId: string;
  operatorUid: string;
  operatorName: string;
  openingBalanceCents: number;
}): Promise<CashRegisterSession> {
  const { storeId, operatorUid, operatorName, openingBalanceCents } = params;
  const lockId = `${storeId}_${operatorUid}`;
  const lockRef = doc(db, 'cashRegisterLocks', lockId);
  const sessionRef = doc(collection(db, 'cashRegisters'));
  const now = Date.now();

  return runTransaction(db, async (tx) => {
    const lockSnap = await tx.get(lockRef);
    if (lockSnap.exists()) {
      throw new Error('Você já possui um caixa aberto nesta loja. Feche-o antes de abrir outro.');
    }

    const sessionPayload: CashRegisterSession = {
      id: sessionRef.id,
      storeId,
      operatorUid,
      operatorName: operatorName.slice(0, 100),
      status: 'open',
      openedAt: now,
      openingBalanceCents: Math.max(0, Math.round(openingBalanceCents)),
      movements: [],
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    tx.set(sessionRef, sessionPayload);
    tx.set(lockRef, {
      id: lockId,
      storeId,
      operatorUid,
      sessionId: sessionRef.id,
      createdAt: serverTimestamp(),
    });

    const logRef = doc(collection(db, 'auditLogs'));
    tx.set(logRef, {
      id: logRef.id,
      actorUid: operatorUid,
      actorName: operatorName.slice(0, 100),
      action: 'OPEN_CASH_REGISTER',
      targetCollection: 'cashRegisters',
      targetId: sessionRef.id,
      storeId,
      details: `Abertura de caixa com fundo de R$ ${(openingBalanceCents / 100).toFixed(2)}`,
      after: { openingBalanceCents: Math.round(openingBalanceCents) },
      createdAt: serverTimestamp(),
    });

    return sessionPayload;
  });
}

export async function addCashMovement(params: {
  sessionId: string;
  type: 'sangria' | 'suprimento';
  amountCents: number;
  reason: string;
  actorUid: string;
  actorName: string;
}): Promise<void> {
  const { sessionId, type, amountCents, reason, actorUid, actorName } = params;
  const cleanAmount = Math.round(amountCents);
  if (cleanAmount <= 0) throw new Error('Informe um valor positivo.');
  const cleanReason = reason.trim().slice(0, 200);
  if (cleanReason.length < 3) throw new Error('Informe o motivo da movimentação.');

  const ref = doc(db, 'cashRegisters', sessionId);
  await runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists()) throw new Error('Sessão de caixa não encontrada.');
    const session = snap.data() as CashRegisterSession;
    if (session.status !== 'open') throw new Error('Este caixa já foi fechado.');

    const movement: CashMovement = {
      id: `mov_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      type,
      amountCents: cleanAmount,
      reason: cleanReason,
      actorUid,
      actorName: actorName.slice(0, 100),
      at: Date.now(),
    };

    tx.update(ref, {
      movements: [...(session.movements || []), movement],
      updatedAt: serverTimestamp(),
    });

    const logRef = doc(collection(db, 'auditLogs'));
    tx.set(logRef, {
      id: logRef.id,
      actorUid,
      actorName: actorName.slice(0, 100),
      action: type === 'sangria' ? 'CASH_SANGRIA' : 'CASH_SUPRIMENTO',
      targetCollection: 'cashRegisters',
      targetId: sessionId,
      storeId: session.storeId,
      reason: cleanReason,
      after: { type, amountCents: cleanAmount },
      createdAt: serverTimestamp(),
    });
  });
}

export async function closeCashRegister(params: {
  session: CashRegisterSession;
  expectedByMethodCents: Record<string, number>;
  countedByMethodCents: Record<string, number>;
  closingNotes: string;
  actorUid: string;
  actorName: string;
}): Promise<void> {
  const {
    session,
    expectedByMethodCents,
    countedByMethodCents,
    closingNotes,
    actorUid,
    actorName,
  } = params;

  const expectedTotalCents = Object.values(expectedByMethodCents).reduce((s, v) => s + Math.round(v), 0);
  const countedTotalCents = Object.values(countedByMethodCents).reduce((s, v) => s + Math.round(v), 0);
  const differenceCents = countedTotalCents - expectedTotalCents;

  const sessionRef = doc(db, 'cashRegisters', session.id);
  const lockRef = doc(db, 'cashRegisterLocks', `${session.storeId}_${session.operatorUid}`);
  const now = Date.now();

  await runTransaction(db, async (tx) => {
    const snap = await tx.get(sessionRef);
    if (!snap.exists()) throw new Error('Sessão de caixa não encontrada.');
    const current = snap.data() as CashRegisterSession;
    if (current.status !== 'open') throw new Error('Este caixa já foi fechado.');

    tx.update(sessionRef, {
      status: 'closed',
      closedAt: now,
      expectedByMethodCents,
      countedByMethodCents,
      expectedTotalCents,
      countedTotalCents,
      differenceCents,
      closingNotes: closingNotes.trim().slice(0, 400),
      closedByUid: actorUid,
      closedByName: actorName.slice(0, 100),
      updatedAt: serverTimestamp(),
    });
    tx.delete(lockRef);

    const logRef = doc(collection(db, 'auditLogs'));
    tx.set(logRef, {
      id: logRef.id,
      actorUid,
      actorName: actorName.slice(0, 100),
      action: 'CLOSE_CASH_REGISTER',
      targetCollection: 'cashRegisters',
      targetId: session.id,
      storeId: session.storeId,
      details: `Fechamento de caixa · Esperado ${(expectedTotalCents / 100).toFixed(2)} · Conferido ${(countedTotalCents / 100).toFixed(2)}`,
      reason: closingNotes.trim().slice(0, 300) || undefined,
      before: { status: 'open' },
      after: { status: 'closed', expectedTotalCents, countedTotalCents, differenceCents },
      createdAt: serverTimestamp(),
    });
  });
}

// =========================================================================
// REFUNDS (TOTAL / PARTIAL) + COUPON USAGE RESTORE + AUDIT LOG
// =========================================================================
export async function refundOrderTransaction(params: {
  orderId: string;
  type: 'total' | 'partial';
  amountCents: number;
  reason: string;
  restoreCouponUsage: boolean;
  actorUid: string;
  actorName: string;
}): Promise<void> {
  const { orderId, type, amountCents, reason, restoreCouponUsage, actorUid, actorName } = params;
  const cleanReason = reason.trim().slice(0, 300);
  if (cleanReason.length < 3) throw new Error('Informe o motivo do estorno (mínimo 3 caracteres).');

  // Lookup coupon usages outside tx if restore requested
  const usageSnap = restoreCouponUsage
    ? await getDocs(
        query(collection(db, 'couponUsages'), where('orderId', '==', orderId), limit(5))
      ).catch(() => null)
    : null;

  await runTransaction(db, async (tx) => {
    const orderRef = doc(db, 'orders', orderId);
    const orderSnap = await tx.get(orderRef);
    if (!orderSnap.exists()) throw new Error('Pedido não encontrado.');
    const order = orderSnap.data() as Order;
    const snap = getOrderFinancialSnapshotCents(order);

    const maxRefundable = Math.max(0, snap.totalCents - (snap.refundedCents || 0));
    const refundCents = type === 'total' ? maxRefundable : Math.min(maxRefundable, Math.round(amountCents));
    if (refundCents <= 0) {
      throw new Error('Este pedido não possui saldo disponível para estorno.');
    }

    const refundRecord: OrderRefund = {
      id: `ref_${Date.now()}`,
      orderId,
      type,
      amountCents: refundCents,
      reason: cleanReason,
      restoreCouponUsage,
      actorUid,
      actorName: actorName.slice(0, 100),
      createdAt: Date.now(),
    };

    const nextSnapshot: OrderFinancialSnapshot = {
      ...snap,
      refundedCents: (snap.refundedCents || 0) + refundCents,
    };

    const orderPatch: Record<string, unknown> = {
      refunds: [...(order.refunds || []), refundRecord],
      financialSnapshot: nextSnapshot,
      updatedAt: serverTimestamp(),
    };

    if (type === 'total') {
      orderPatch.paymentStatus = 'estornado';
      if (order.status !== 'CANCELADO') {
        orderPatch.status = 'CANCELADO';
        orderPatch.cancelReason = cleanReason;
        orderPatch.statusHistory = [
          ...(order.statusHistory || []),
          {
            status: 'CANCELADO',
            at: Date.now(),
            by: actorUid,
            byUid: actorUid,
            byName: actorName.slice(0, 80),
            reason: cleanReason,
          },
        ];
      }
    }

    // Restore coupon usage if applicable
    if (restoreCouponUsage && usageSnap && !usageSnap.empty) {
      for (const uDoc of usageSnap.docs) {
        const uData = uDoc.data();
        if (uData.status === 'applied') {
          const couponRef = doc(db, 'coupons', String(uData.couponId));
          const cSnap = await tx.get(couponRef);
          if (cSnap.exists() && Number(cSnap.data().usedCount || 0) > 0) {
            tx.update(couponRef, {
              usedCount: Number(cSnap.data().usedCount) - 1,
              updatedAt: serverTimestamp(),
            });
          }
          tx.update(uDoc.ref, { status: 'restored', updatedAt: serverTimestamp() });
        }
      }
    }

    tx.update(orderRef, orderPatch);

    // Record refund financial entry
    const entryRef = doc(collection(db, 'financialEntries'));
    const todayStr = new Date().toISOString().slice(0, 10);
    tx.set(entryRef, {
      id: entryRef.id,
      storeId: order.storeId,
      type: 'payable',
      source: 'refund',
      categoryId: 'cat_refund',
      categoryName: 'Estornos e Cancelamentos',
      description: `Estorno ${type === 'total' ? 'total' : 'parcial'} pedido #${order.orderNumber}`,
      amountCents: refundCents,
      dueDate: todayStr,
      paidAt: Date.now(),
      status: 'paid',
      orderId,
      notes: cleanReason,
      createdByUid: actorUid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    // Immutable financial audit log
    const logRef = doc(collection(db, 'auditLogs'));
    tx.set(logRef, {
      id: logRef.id,
      actorUid,
      actorName: actorName.slice(0, 100),
      action: type === 'total' ? 'ORDER_REFUND_TOTAL' : 'ORDER_REFUND_PARTIAL',
      targetCollection: 'orders',
      targetId: orderId,
      storeId: order.storeId,
      reason: cleanReason,
      before: { refundedCents: snap.refundedCents || 0, status: order.status },
      after: { refundedCents: nextSnapshot.refundedCents, status: orderPatch.status || order.status },
      createdAt: serverTimestamp(),
    });
  });
}

// =========================================================================
// COURIER PAYOUTS & CASH-COLLECTED DEBT RECONCILIATION
// =========================================================================
export async function listCourierPayoutBatches(storeId: string): Promise<CourierPayoutBatch[]> {
  const snap = await getDocs(
    query(
      collection(db, 'courierPayoutBatches'),
      where('storeId', '==', storeId),
      orderBy('paidAt', 'desc'),
      limit(100)
    )
  );
  return snap.docs.map((d) => d.data() as CourierPayoutBatch);
}

export async function listCourierOwnPayoutBatches(courierId: string): Promise<CourierPayoutBatch[]> {
  const snap = await getDocs(
    query(
      collection(db, 'courierPayoutBatches'),
      where('courierId', '==', courierId),
      orderBy('paidAt', 'desc'),
      limit(50)
    )
  );
  return snap.docs.map((d) => d.data() as CourierPayoutBatch);
}

export async function settleCourierPayoutBatch(params: {
  storeId: string;
  courierId: string;
  courierName: string;
  ordersToSettle: Order[];
  cashCollectedOffsetCents: number;
  paymentMethod: string;
  receiptNote?: string;
  actorUid: string;
  actorName: string;
}): Promise<CourierPayoutBatch> {
  const {
    storeId,
    courierId,
    courierName,
    ordersToSettle,
    cashCollectedOffsetCents,
    paymentMethod,
    receiptNote,
    actorUid,
    actorName,
  } = params;

  if (ordersToSettle.length === 0) {
    throw new Error('Selecione ao menos uma entrega pendente para fechar o repasse.');
  }

  const grossPayoutCents = ordersToSettle.reduce((sum, o) => {
    const snap = getOrderFinancialSnapshotCents(o);
    return sum + (snap.courierPayoutCents || reaisToCents(o.courierPayout || 0));
  }, 0);
  const offset = Math.max(0, Math.round(cashCollectedOffsetCents));
  const netPaidCents = grossPayoutCents - offset;
  const now = Date.now();
  const batchRef = doc(collection(db, 'courierPayoutBatches'));

  const batchPayload: CourierPayoutBatch = {
    id: batchRef.id,
    storeId,
    courierId,
    courierName: courierName.slice(0, 100),
    orderIds: ordersToSettle.map((o) => o.id),
    grossPayoutCents,
    cashCollectedOffsetCents: offset,
    netPaidCents,
    paymentMethod: paymentMethod.slice(0, 40),
    ...(receiptNote?.trim() ? { receiptNote: receiptNote.trim().slice(0, 300) } : {}),
    paidAt: now,
    actorUid,
    actorName: actorName.slice(0, 100),
    createdAt: serverTimestamp(),
  };

  const wb = writeBatch(db);
  wb.set(batchRef, batchPayload);

  for (const o of ordersToSettle) {
    wb.update(doc(db, 'orders', o.id), {
      courierPayoutStatus: 'paid',
      courierPayoutBatchId: batchRef.id,
      ...(o.paymentMethod === 'DINHEIRO' ? { cashCollectedReconciled: true } : {}),
      updatedAt: serverTimestamp(),
    });
  }

  if (netPaidCents > 0) {
    const entryRef = doc(collection(db, 'financialEntries'));
    wb.set(entryRef, {
      id: entryRef.id,
      storeId,
      type: 'payable',
      source: 'courier_payout',
      categoryId: 'cat_courier_payout',
      categoryName: 'Repasse de Entregadores',
      description: `Repasse ${courierName} (${ordersToSettle.length} entregas)`,
      amountCents: netPaidCents,
      dueDate: new Date().toISOString().slice(0, 10),
      paidAt: now,
      status: 'paid',
      paymentMethod,
      courierId,
      notes: receiptNote?.trim() || undefined,
      createdByUid: actorUid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  const logRef = doc(collection(db, 'auditLogs'));
  wb.set(logRef, {
    id: logRef.id,
    actorUid,
    actorName: actorName.slice(0, 100),
    action: 'SETTLE_COURIER_PAYOUT',
    targetCollection: 'courierPayoutBatches',
    targetId: batchRef.id,
    storeId,
    details: `Repasse ${courierName}: bruto R$ ${(grossPayoutCents / 100).toFixed(2)}, acerto dinheiro R$ ${(offset / 100).toFixed(2)}, líquido R$ ${(netPaidCents / 100).toFixed(2)}`,
    after: { grossPayoutCents, cashCollectedOffsetCents: offset, netPaidCents },
    createdAt: serverTimestamp(),
  });

  await wb.commit();
  return batchPayload;
}

// =========================================================================
// MASTER: COMMISSION CLOSINGS & PLANS
// =========================================================================
export async function listCommissionClosings(storeId?: string): Promise<CommissionClosing[]> {
  const q = storeId
    ? query(
        collection(db, 'commissionClosings'),
        where('storeId', '==', storeId),
        orderBy('periodKey', 'desc'),
        limit(36)
      )
    : query(collection(db, 'commissionClosings'), orderBy('periodKey', 'desc'), limit(100));
  const snap = await getDocs(q);
  return snap.docs.map((d) => d.data() as CommissionClosing);
}

export async function generateCommissionClosing(params: {
  store: Store;
  orders: Order[];
  periodKey: string; // YYYY-MM
  actorUid: string;
}): Promise<CommissionClosing> {
  const { store, orders, periodKey, actorUid } = params;
  const periodOrders = orders.filter((o) => {
    if (o.storeId !== store.id || o.status === 'CANCELADO') return false;
    const d = new Date(getOrderEffectiveMillis(o));
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    return key === periodKey;
  });

  let grossGmvCents = 0;
  let commissionCents = 0;
  let platformSubsidyCents = 0;

  for (const o of periodOrders) {
    const snap = getOrderFinancialSnapshotCents(o, store);
    grossGmvCents += Math.max(0, snap.totalCents - (snap.refundedCents || 0));
    commissionCents += snap.platformCommissionCents;
    platformSubsidyCents += snap.platformCouponSubsidyCents;
  }

  const netDueCents = commissionCents - platformSubsidyCents;
  const docId = `${store.id}_${periodKey}`;
  const ref = doc(db, 'commissionClosings', docId);
  const existing = await getDoc(ref);

  const payload: CommissionClosing = {
    id: docId,
    storeId: store.id,
    storeName: store.name,
    periodKey,
    grossGmvCents,
    commissionCents,
    platformSubsidyCents,
    netDueCents,
    orderCount: periodOrders.length,
    status: existing.exists() ? (existing.data().status as 'pending' | 'paid') : 'pending',
    ...(existing.exists() && existing.data().paidAt ? { paidAt: existing.data().paidAt } : {}),
    createdByUid: actorUid,
    createdAt: existing.exists() ? existing.data().createdAt : serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  await setDoc(ref, payload);
  return payload;
}

export async function markCommissionClosingPaid(
  closingId: string,
  notes: string,
  actorUid: string,
  actorName: string
): Promise<void> {
  const now = Date.now();
  await updateDoc(doc(db, 'commissionClosings', closingId), {
    status: 'paid',
    paidAt: now,
    notes: notes.trim().slice(0, 400),
    updatedAt: serverTimestamp(),
  });
  const logRef = doc(collection(db, 'auditLogs'));
  await setDoc(logRef, {
    id: logRef.id,
    actorUid,
    actorName: actorName.slice(0, 100),
    action: 'MARK_COMMISSION_PAID',
    targetCollection: 'commissionClosings',
    targetId: closingId,
    details: `Fechamento legado ${closingId} baixado como pago.`,
    reason: notes.trim().slice(0, 300) || undefined,
    createdAt: serverTimestamp(),
  });
}
