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
} from 'firebase/firestore';
import { getFunctions, httpsCallable } from 'firebase/functions';
import { app, db } from './firebase';
import { normalizeCouponCode, normalizePhoneDigits } from './money';
import { evaluateOrderPricing, PricedLineItemInput } from './pricingEngine';
import {
  AutoPromotion,
  Coupon,
  CouponUsageRecord,
  DeliveryType,
  OrderFinancialSnapshot,
  PaymentMethod,
  Store,
} from '../types/domain';

export async function listStoreCoupons(storeId: string): Promise<Coupon[]> {
  const [storeSnap, platSnap] = await Promise.all([
    getDocs(
      query(
        collection(db, 'coupons'),
        where('storeId', '==', storeId),
        orderBy('createdAt', 'desc'),
        limit(100)
      )
    ),
    getDocs(
      query(
        collection(db, 'coupons'),
        where('storeId', '==', 'platform'),
        where('active', '==', true),
        limit(30)
      )
    ).catch(() => null),
  ]);

  const storeCoupons = storeSnap.docs
    .map((d) => d.data() as Coupon)
    .filter((c) => !c.deletedAt);

  const platCoupons = platSnap
    ? platSnap.docs
        .map((d) => d.data() as Coupon)
        .filter(
          (c) =>
            !c.deletedAt &&
            (!c.participatingStoreIds ||
              c.participatingStoreIds.length === 0 ||
              c.participatingStoreIds.includes(storeId))
        )
    : [];

  return [...storeCoupons, ...platCoupons];
}

export async function listPlatformCoupons(): Promise<Coupon[]> {
  const snap = await getDocs(
    query(
      collection(db, 'coupons'),
      where('storeId', '==', 'platform'),
      orderBy('createdAt', 'desc'),
      limit(100)
    )
  );
  return snap.docs.map((d) => d.data() as Coupon).filter((c) => !c.deletedAt);
}

export async function saveCoupon(
  input: Omit<Coupon, 'id' | 'usedCount' | 'createdAt' | 'updatedAt'> & { id?: string; usedCount?: number },
  actorUid: string
): Promise<Coupon> {
  const code = normalizeCouponCode(input.code);
  if (code.length < 2) {
    throw new Error('Código do cupom deve ter ao menos 2 caracteres alfanuméricos.');
  }

  // Enforce unique code within store/platform scope
  const dupQ = query(
    collection(db, 'coupons'),
    where('active', '==', true),
    where('code', '==', code),
    limit(10)
  );
  const dupSnap = await getDocs(dupQ);
  const conflict = dupSnap.docs
    .map((d) => d.data() as Coupon)
    .find(
      (c) =>
        !c.deletedAt &&
        c.id !== input.id &&
        (c.storeId === input.storeId || c.scope === 'platform' || input.scope === 'platform')
    );
  if (conflict) {
    throw new Error(`Já existe um cupom ativo com o código "${code}".`);
  }

  const ref = input.id ? doc(db, 'coupons', input.id) : doc(collection(db, 'coupons'));
  const cleanPayload: Record<string, unknown> = {
    id: ref.id,
    scope: input.scope,
    storeId: input.storeId,
    code,
    title: input.title.trim().slice(0, 120),
    type: input.type,
    usedCount: input.id ? Number(input.usedCount ?? 0) : 0,
    funding: input.funding,
    active: input.active,
    createdByUid: input.createdByUid || actorUid,
    updatedAt: serverTimestamp(),
  };

  if (input.description?.trim()) cleanPayload.description = input.description.trim().slice(0, 300);
  if (typeof input.valueCents === 'number' && input.valueCents > 0) cleanPayload.valueCents = Math.round(input.valueCents);
  if (typeof input.percent === 'number' && input.percent > 0) cleanPayload.percent = Number(input.percent);
  if (typeof input.maxDiscountCents === 'number' && input.maxDiscountCents > 0) cleanPayload.maxDiscountCents = Math.round(input.maxDiscountCents);
  if (typeof input.minOrderCents === 'number' && input.minOrderCents > 0) cleanPayload.minOrderCents = Math.round(input.minOrderCents);
  if (typeof input.startsAt === 'number' && input.startsAt > 0) cleanPayload.startsAt = input.startsAt;
  if (typeof input.endsAt === 'number' && input.endsAt > 0) cleanPayload.endsAt = input.endsAt;
  if (input.daysOfWeek && input.daysOfWeek.length > 0) cleanPayload.daysOfWeek = input.daysOfWeek;
  if (input.timeWindowStart) cleanPayload.timeWindowStart = input.timeWindowStart.slice(0, 8);
  if (input.timeWindowEnd) cleanPayload.timeWindowEnd = input.timeWindowEnd.slice(0, 8);
  if (typeof input.usageLimitTotal === 'number' && input.usageLimitTotal > 0) cleanPayload.usageLimitTotal = Math.round(input.usageLimitTotal);
  if (typeof input.usageLimitPerCustomer === 'number' && input.usageLimitPerCustomer > 0) cleanPayload.usageLimitPerCustomer = Math.round(input.usageLimitPerCustomer);
  if (input.firstOrderOnly) cleanPayload.firstOrderOnly = true;
  if (input.newCustomersOnly) cleanPayload.newCustomersOnly = true;
  if (input.allowedPhones && input.allowedPhones.length > 0) cleanPayload.allowedPhones = input.allowedPhones;
  if (input.deliveryTypes && input.deliveryTypes.length > 0) cleanPayload.deliveryTypes = input.deliveryTypes;
  if (input.allowedPaymentMethods && input.allowedPaymentMethods.length > 0) cleanPayload.allowedPaymentMethods = input.allowedPaymentMethods;
  if (input.eligibleCategoryIds && input.eligibleCategoryIds.length > 0) cleanPayload.eligibleCategoryIds = input.eligibleCategoryIds;
  if (input.eligibleProductIds && input.eligibleProductIds.length > 0) cleanPayload.eligibleProductIds = input.eligibleProductIds;
  if (input.excludePromoItems) cleanPayload.excludePromoItems = true;
  if (input.participatingStoreIds && input.participatingStoreIds.length > 0) cleanPayload.participatingStoreIds = input.participatingStoreIds;
  if (typeof input.platformSplitPercent === 'number') cleanPayload.platformSplitPercent = input.platformSplitPercent;
  if (typeof input.restoreUsageOnCancel === 'boolean') cleanPayload.restoreUsageOnCancel = input.restoreUsageOnCancel;

  if (!input.id) {
    cleanPayload.createdAt = serverTimestamp();
    await setDoc(ref, cleanPayload);
  } else {
    const existingSnap = await getDoc(ref);
    cleanPayload.createdAt = existingSnap.exists() ? existingSnap.data().createdAt : serverTimestamp();
    await setDoc(ref, cleanPayload);
  }

  return cleanPayload as unknown as Coupon;
}

export async function toggleCouponActive(couponId: string, active: boolean): Promise<void> {
  await updateDoc(doc(db, 'coupons', couponId), {
    active,
    updatedAt: serverTimestamp(),
  });
}

export async function softDeleteCoupon(couponId: string): Promise<void> {
  await updateDoc(doc(db, 'coupons', couponId), {
    active: false,
    deletedAt: Date.now(),
    updatedAt: serverTimestamp(),
  });
}

export async function listStoreAutoPromotions(storeId: string, activeOnly = false): Promise<AutoPromotion[]> {
  const q = activeOnly
    ? query(collection(db, 'promotions'), where('storeId', '==', storeId), where('active', '==', true), limit(40))
    : query(collection(db, 'promotions'), where('storeId', '==', storeId), limit(60));
  const snap = await getDocs(q);
  return snap.docs.map((d) => d.data() as AutoPromotion).filter((p) => !p.deletedAt);
}

export async function saveAutoPromotion(
  input: Omit<AutoPromotion, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }
): Promise<AutoPromotion> {
  const ref = input.id ? doc(db, 'promotions', input.id) : doc(collection(db, 'promotions'));
  const payload: Record<string, unknown> = {
    id: ref.id,
    storeId: input.storeId,
    title: input.title.trim().slice(0, 120),
    type: input.type,
    active: input.active,
    updatedAt: serverTimestamp(),
  };
  if (input.description?.trim()) payload.description = input.description.trim().slice(0, 300);
  if (typeof input.percent === 'number' && input.percent > 0) payload.percent = input.percent;
  if (typeof input.minOrderCents === 'number' && input.minOrderCents > 0) payload.minOrderCents = Math.round(input.minOrderCents);
  if (input.bogoProductId) payload.bogoProductId = input.bogoProductId;
  if (input.bogoCategoryId) payload.bogoCategoryId = input.bogoCategoryId;
  if (input.daysOfWeek && input.daysOfWeek.length > 0) payload.daysOfWeek = input.daysOfWeek;
  if (input.timeWindowStart) payload.timeWindowStart = input.timeWindowStart.slice(0, 8);
  if (input.timeWindowEnd) payload.timeWindowEnd = input.timeWindowEnd.slice(0, 8);
  if (typeof input.startsAt === 'number' && input.startsAt > 0) payload.startsAt = input.startsAt;
  if (typeof input.endsAt === 'number' && input.endsAt > 0) payload.endsAt = input.endsAt;

  if (!input.id) {
    payload.createdAt = serverTimestamp();
    await setDoc(ref, payload);
  } else {
    const snap = await getDoc(ref);
    payload.createdAt = snap.exists() ? snap.data().createdAt : serverTimestamp();
    await setDoc(ref, payload);
  }
  return payload as unknown as AutoPromotion;
}

export async function toggleAutoPromotionActive(promoId: string, active: boolean): Promise<void> {
  await updateDoc(doc(db, 'promotions', promoId), {
    active,
    updatedAt: serverTimestamp(),
  });
}

export async function softDeleteAutoPromotion(promoId: string): Promise<void> {
  await updateDoc(doc(db, 'promotions', promoId), {
    active: false,
    deletedAt: Date.now(),
    updatedAt: serverTimestamp(),
  });
}

export async function findCouponByCodeForStore(storeId: string, rawCode: string): Promise<Coupon | null> {
  const code = normalizeCouponCode(rawCode);
  if (!code) return null;
  const snap = await getDocs(
    query(collection(db, 'coupons'), where('active', '==', true), where('code', '==', code), limit(10))
  );
  const candidates = snap.docs.map((d) => d.data() as Coupon).filter((c) => !c.deletedAt);
  const storeMatch = candidates.find((c) => c.scope === 'store' && c.storeId === storeId);
  if (storeMatch) return storeMatch;
  const platformMatch = candidates.find(
    (c) =>
      c.scope === 'platform' &&
      (!c.participatingStoreIds ||
        c.participatingStoreIds.length === 0 ||
        c.participatingStoreIds.includes(storeId))
  );
  return platformMatch || null;
}

export async function countCustomerOrdersForStore(
  storeId: string,
  customerId: string | undefined,
  customerPhone: string | undefined
): Promise<number> {
  let count = 0;
  if (customerId && !customerId.startsWith('manual_')) {
    try {
      const snap = await getDocs(
        query(collection(db, 'orders'), where('customerId', '==', customerId), limit(30))
      );
      count = snap.docs.filter(
        (d) => d.data().storeId === storeId && d.data().status !== 'CANCELADO'
      ).length;
    } catch {
      count = 0;
    }
  }
  const cleanPhone = normalizePhoneDigits(customerPhone);
  if (
    count === 0 &&
    cleanPhone.length >= 10 &&
    customerId &&
    !customerId.startsWith('manual_')
  ) {
    // Also detect prior usage in couponUsages for authenticated customers
    try {
      const uSnap = await getDocs(
        query(collection(db, 'couponUsages'), where('customerId', '==', customerId), limit(10))
      );
      if (!uSnap.empty) count = Math.max(count, uSnap.docs.filter((d) => d.data().status === 'applied').length);
    } catch {
      // ignore
    }
  }
  return count;
}

async function checkAndRecordCouponRateLimit(limitKey: string, isFailure: boolean): Promise<void> {
  const safeKey = limitKey.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 100);
  const ref = doc(db, 'couponRateLimits', safeKey);
  const now = Date.now();
  await runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    const data = snap.exists() ? snap.data() : { attempts: 0, blockedUntil: 0 };
    if (Number(data.blockedUntil || 0) > now) {
      const secs = Math.ceil((Number(data.blockedUntil) - now) / 1000);
      throw new Error(`Muitas tentativas inválidas de cupom. Aguarde ${secs}s para tentar novamente.`);
    }
    if (!isFailure) {
      if (snap.exists() && Number(data.attempts || 0) > 0) {
        tx.set(ref, { id: safeKey, attempts: 0, blockedUntil: 0, updatedAt: serverTimestamp() });
      }
      return;
    }
    const nextAttempts = Number(data.attempts || 0) + 1;
    const blockedUntil = nextAttempts >= 5 ? now + 180_000 : 0;
    tx.set(ref, {
      id: safeKey,
      attempts: blockedUntil > 0 ? 0 : nextAttempts,
      blockedUntil,
      updatedAt: serverTimestamp(),
    });
  });
}

export interface ValidateCouponRealtimeResult {
  valid: boolean;
  reason?: string;
  coupon?: Coupon;
  snapshot: OrderFinancialSnapshot;
}

export async function validateCouponRealtime(params: {
  store: Store;
  code: string;
  items: PricedLineItemInput[];
  deliveryFeeCents: number;
  deliveryType: DeliveryType;
  paymentMethod: PaymentMethod;
  customerId?: string;
  customerPhone?: string;
  rateLimitSubject: string;
}): Promise<ValidateCouponRealtimeResult> {
  const {
    store,
    code,
    items,
    deliveryFeeCents,
    deliveryType,
    paymentMethod,
    customerId,
    customerPhone,
    rateLimitSubject,
  } = params;

  const normalizedCode = normalizeCouponCode(code);
  const limitKey = `rl_${store.id}_${rateLimitSubject}`;
  if (normalizedCode) {
    await checkAndRecordCouponRateLimit(limitKey, false);
  }

  const autoPromotions = await listStoreAutoPromotions(store.id, true).catch(() => []);
  const customerOrderCount = await countCustomerOrdersForStore(store.id, customerId, customerPhone);

  if (!normalizedCode) {
    const basePricing = evaluateOrderPricing({
      store,
      items,
      deliveryFeeCents,
      deliveryType,
      paymentMethod,
      autoPromotions,
      context: { customerOrderCount, customerPhone },
    });
    return { valid: true, snapshot: basePricing.snapshot };
  }

  if (import.meta.env.VITE_USE_CLOUD_FUNCTIONS === 'true') {
    const functions = getFunctions(app);
    const fn = httpsCallable<unknown, ValidateCouponRealtimeResult>(functions, 'validateCoupon');
    const res = await fn({
      storeId: store.id,
      code: normalizedCode,
      items,
      deliveryFeeCents,
      deliveryType,
      paymentMethod,
      customerPhone,
    });
    return res.data;
  }

  const coupon = await findCouponByCodeForStore(store.id, normalizedCode);
  if (!coupon) {
    await checkAndRecordCouponRateLimit(limitKey, true).catch(() => {});
    const fallback = evaluateOrderPricing({
      store,
      items,
      deliveryFeeCents,
      deliveryType,
      paymentMethod,
      autoPromotions,
      context: { customerOrderCount, customerPhone },
    });
    return {
      valid: false,
      reason: `Cupom "${normalizedCode}" não encontrado ou inativo.`,
      snapshot: fallback.snapshot,
    };
  }

  let couponUserUsed = 0;
  if (customerId && !customerId.startsWith('manual_')) {
    try {
      const uSnap = await getDocs(
        query(
          collection(db, 'couponUsages'),
          where('couponId', '==', coupon.id),
          where('customerId', '==', customerId),
          limit(30)
        )
      );
      couponUserUsed = uSnap.docs.filter((d) => d.data().status === 'applied').length;
    } catch {
      couponUserUsed = 0;
    }
  }

  const evaluated = evaluateOrderPricing({
    store,
    items,
    deliveryFeeCents,
    deliveryType,
    paymentMethod,
    coupon,
    autoPromotions,
    context: {
      customerOrderCount,
      customerPhone,
      couponTotalUsed: coupon.usedCount,
      couponUserUsed,
    },
  });

  if (!evaluated.couponOutcome?.valid) {
    await checkAndRecordCouponRateLimit(limitKey, true).catch(() => {});
    return {
      valid: false,
      reason: evaluated.couponOutcome?.reason || 'Cupom inválido para este pedido.',
      coupon,
      snapshot: evaluated.snapshot,
    };
  }

  return {
    valid: true,
    coupon,
    snapshot: evaluated.snapshot,
  };
}

export async function listAvailableActiveCoupons(storeId?: string): Promise<Coupon[]> {
  const snap = await getDocs(
    query(collection(db, 'coupons'), where('active', '==', true), limit(80))
  );
  const now = Date.now();
  return snap.docs
    .map((d) => d.data() as Coupon)
    .filter((c) => {
      if (c.deletedAt) return false;
      if (c.endsAt && c.endsAt < now) return false;
      if (typeof c.usageLimitTotal === 'number' && c.usageLimitTotal > 0 && c.usedCount >= c.usageLimitTotal) {
        return false;
      }
      if (!storeId) return true;
      if (c.scope === 'store') return c.storeId === storeId;
      return !c.participatingStoreIds || c.participatingStoreIds.length === 0 || c.participatingStoreIds.includes(storeId);
    });
}

export async function listCouponUsagesForStore(storeId: string): Promise<CouponUsageRecord[]> {
  const snap = await getDocs(
    query(collection(db, 'couponUsages'), where('storeId', '==', storeId), limit(250))
  );
  return snap.docs.map((d) => d.data() as CouponUsageRecord);
}

export async function listCustomerCouponUsages(customerId: string): Promise<CouponUsageRecord[]> {
  const snap = await getDocs(
    query(collection(db, 'couponUsages'), where('customerId', '==', customerId), limit(100))
  );
  return snap.docs.map((d) => d.data() as CouponUsageRecord);
}
