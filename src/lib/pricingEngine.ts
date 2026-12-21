import {
  AutoPromotion,
  Coupon,
  DayKey,
  DeliveryType,
  DiscountBreakdownItem,
  OrderFinancialSnapshot,
  PaymentMethod,
  Store,
} from '../types/domain';
import {
  applyPercentCents,
  clampCents,
  normalizeCouponCode,
  normalizePhoneDigits,
  reaisToCents,
  splitPercentCents,
} from './money';

export interface PricedLineItemInput {
  productId: string;
  categoryId?: string;
  name: string;
  quantity: number;
  unitPriceCents: number;
  isPromoPrice?: boolean;
}

export interface PricingContext {
  nowMs?: number;
  customerOrderCount?: number;
  customerPhone?: string;
  couponTotalUsed?: number;
  couponUserUsed?: number;
  distanceKm?: number;
}

export interface CouponValidationOutcome {
  valid: boolean;
  reason?: string;
  eligibleSubtotalCents: number;
  discountCents: number;
  target: 'subtotal' | 'shipping';
}

export interface OrderPricingEvaluation {
  snapshot: OrderFinancialSnapshot;
  couponOutcome?: CouponValidationOutcome;
}

const DAY_KEYS: DayKey[] = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

function getDayKeyAndHhmm(nowMs: number): { dayKey: DayKey; hhmm: string } {
  const d = new Date(nowMs);
  const dayKey = DAY_KEYS[d.getDay()];
  const hhmm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  return { dayKey, hhmm };
}

function isWithinTimeWindow(hhmm: string, start?: string, end?: string): boolean {
  if (!start || !end) return true;
  if (start <= end) {
    return hhmm >= start && hhmm <= end;
  }
  // Overnight window e.g. 22:00 -> 02:00
  return hhmm >= start || hhmm <= end;
}

function isWithinSchedule(
  nowMs: number,
  startsAt?: number,
  endsAt?: number,
  daysOfWeek?: DayKey[],
  timeStart?: string,
  timeEnd?: string
): { ok: boolean; reason?: string } {
  if (typeof startsAt === 'number' && startsAt > 0 && nowMs < startsAt) {
    return { ok: false, reason: 'Esta oferta ainda não iniciou o período de validade.' };
  }
  if (typeof endsAt === 'number' && endsAt > 0 && nowMs > endsAt) {
    return { ok: false, reason: 'Cupom expirado.' };
  }
  const { dayKey, hhmm } = getDayKeyAndHhmm(nowMs);
  if (daysOfWeek && daysOfWeek.length > 0 && !daysOfWeek.includes(dayKey)) {
    return { ok: false, reason: 'Cupom não válido para o dia de hoje.' };
  }
  if (!isWithinTimeWindow(hhmm, timeStart, timeEnd)) {
    return {
      ok: false,
      reason: `Cupom válido apenas entre ${timeStart || '00:00'} e ${timeEnd || '23:59'}.`,
    };
  }
  return { ok: true };
}

export function computeCourierPayoutCents(
  store: Pick<
    Store,
    | 'courierPayoutMode'
    | 'courierFixedFee'
    | 'courierBaseFee'
    | 'courierPerKmFee'
    | 'courierPayoutTiers'
    | 'rainModeActive'
    | 'courierRainBonusCents'
    | 'courierPeakBonusCents'
    | 'peakHoursStart'
    | 'peakHoursEnd'
  >,
  distanceKm: number,
  nowMs = Date.now()
): number {
  const mode = store.courierPayoutMode || 'fixed';
  let baseCents = 0;

  if (mode === 'per_km') {
    const base = reaisToCents(store.courierBaseFee ?? 4);
    const perKm = reaisToCents(store.courierPerKmFee ?? 1.5);
    baseCents = base + Math.round(Math.max(0, distanceKm) * perKm);
  } else if (mode === 'tiers' && Array.isArray(store.courierPayoutTiers) && store.courierPayoutTiers.length > 0) {
    const sorted = [...store.courierPayoutTiers].sort((a, b) => a.upToKm - b.upToKm);
    const found = sorted.find((t) => distanceKm <= t.upToKm) || sorted[sorted.length - 1];
    baseCents = reaisToCents(found?.fee ?? 6);
  } else {
    baseCents = reaisToCents(store.courierFixedFee ?? 6);
  }

  let bonusCents = 0;
  if (store.rainModeActive && (store.courierRainBonusCents ?? 0) > 0) {
    bonusCents += Math.round(store.courierRainBonusCents || 0);
  }
  if ((store.courierPeakBonusCents ?? 0) > 0 && store.peakHoursStart && store.peakHoursEnd) {
    const { hhmm } = getDayKeyAndHhmm(nowMs);
    if (isWithinTimeWindow(hhmm, store.peakHoursStart, store.peakHoursEnd)) {
      bonusCents += Math.round(store.courierPeakBonusCents || 0);
    }
  }

  return clampCents(baseCents + bonusCents);
}

export function validateCouponForOrder(params: {
  coupon: Coupon;
  storeId: string;
  items: PricedLineItemInput[];
  subtotalCents: number;
  deliveryFeeCents: number;
  deliveryType: DeliveryType;
  paymentMethod: PaymentMethod;
  context?: PricingContext;
}): CouponValidationOutcome {
  const {
    coupon,
    storeId,
    items,
    subtotalCents,
    deliveryFeeCents,
    deliveryType,
    paymentMethod,
    context,
  } = params;
  const nowMs = context?.nowMs ?? Date.now();

  if (coupon.deletedAt || !coupon.active) {
    return {
      valid: false,
      reason: 'Este cupom está pausado ou indisponível.',
      eligibleSubtotalCents: 0,
      discountCents: 0,
      target: 'subtotal',
    };
  }

  if (coupon.scope === 'store' && coupon.storeId !== storeId) {
    return {
      valid: false,
      reason: 'Cupom não válido para este estabelecimento.',
      eligibleSubtotalCents: 0,
      discountCents: 0,
      target: 'subtotal',
    };
  }

  if (
    coupon.scope === 'platform' &&
    coupon.participatingStoreIds &&
    coupon.participatingStoreIds.length > 0 &&
    !coupon.participatingStoreIds.includes(storeId)
  ) {
    return {
      valid: false,
      reason: 'Esta loja não participa desta campanha promocional.',
      eligibleSubtotalCents: 0,
      discountCents: 0,
      target: 'subtotal',
    };
  }

  const schedCheck = isWithinSchedule(
    nowMs,
    coupon.startsAt,
    coupon.endsAt,
    coupon.daysOfWeek,
    coupon.timeWindowStart,
    coupon.timeWindowEnd
  );
  if (!schedCheck.ok) {
    return {
      valid: false,
      reason: schedCheck.reason,
      eligibleSubtotalCents: 0,
      discountCents: 0,
      target: 'subtotal',
    };
  }

  const totalUsed = context?.couponTotalUsed ?? coupon.usedCount ?? 0;
  if (typeof coupon.usageLimitTotal === 'number' && coupon.usageLimitTotal > 0 && totalUsed >= coupon.usageLimitTotal) {
    return {
      valid: false,
      reason: 'Limite total de usos deste cupom foi esgotado.',
      eligibleSubtotalCents: 0,
      discountCents: 0,
      target: 'subtotal',
    };
  }

  const userUsed = context?.couponUserUsed ?? 0;
  if (
    typeof coupon.usageLimitPerCustomer === 'number' &&
    coupon.usageLimitPerCustomer > 0 &&
    userUsed >= coupon.usageLimitPerCustomer
  ) {
    return {
      valid: false,
      reason: 'Você já atingiu o limite de usos permitido para este cupom.',
      eligibleSubtotalCents: 0,
      discountCents: 0,
      target: 'subtotal',
    };
  }

  const priorOrders = context?.customerOrderCount ?? 0;
  if ((coupon.firstOrderOnly || coupon.newCustomersOnly) && priorOrders > 0) {
    return {
      valid: false,
      reason: 'Cupom exclusivo para o primeiro pedido do cliente.',
      eligibleSubtotalCents: 0,
      discountCents: 0,
      target: 'subtotal',
    };
  }

  if (coupon.allowedPhones && coupon.allowedPhones.length > 0) {
    const cleanPhone = normalizePhoneDigits(context?.customerPhone);
    const normalizedAllowed = coupon.allowedPhones.map((p) => normalizePhoneDigits(p)).filter(Boolean);
    if (!cleanPhone || !normalizedAllowed.includes(cleanPhone)) {
      return {
        valid: false,
        reason: 'Este cupom é restrito a clientes específicos cadastrados.',
        eligibleSubtotalCents: 0,
        discountCents: 0,
        target: 'subtotal',
      };
    }
  }

  if (coupon.deliveryTypes && coupon.deliveryTypes.length > 0 && !coupon.deliveryTypes.includes(deliveryType)) {
    const onlyPickup = coupon.deliveryTypes.length === 1 && coupon.deliveryTypes[0] === 'pickup';
    return {
      valid: false,
      reason: onlyPickup
        ? 'Cupom válido apenas para retirada no balcão.'
        : 'Cupom válido apenas para pedidos com entrega.',
      eligibleSubtotalCents: 0,
      discountCents: 0,
      target: 'subtotal',
    };
  }

  if (
    coupon.allowedPaymentMethods &&
    coupon.allowedPaymentMethods.length > 0 &&
    !coupon.allowedPaymentMethods.includes(paymentMethod)
  ) {
    return {
      valid: false,
      reason: 'Forma de pagamento selecionada não é elegível para este cupom.',
      eligibleSubtotalCents: 0,
      discountCents: 0,
      target: 'subtotal',
    };
  }

  if (typeof coupon.minOrderCents === 'number' && coupon.minOrderCents > 0 && subtotalCents < coupon.minOrderCents) {
    return {
      valid: false,
      reason: `Pedido mínimo de R$ ${(coupon.minOrderCents / 100).toFixed(2).replace('.', ',')} não atingido.`,
      eligibleSubtotalCents: 0,
      discountCents: 0,
      target: 'subtotal',
    };
  }

  // Filter eligible items
  const eligibleItems = items.filter((item) => {
    if (coupon.excludePromoItems && item.isPromoPrice) return false;
    const hasCatFilter = Boolean(coupon.eligibleCategoryIds && coupon.eligibleCategoryIds.length > 0);
    const hasProdFilter = Boolean(coupon.eligibleProductIds && coupon.eligibleProductIds.length > 0);
    if (!hasCatFilter && !hasProdFilter) return true;
    const inCat = hasCatFilter && item.categoryId ? coupon.eligibleCategoryIds!.includes(item.categoryId) : false;
    const inProd = hasProdFilter ? coupon.eligibleProductIds!.includes(item.productId) : false;
    return inCat || inProd;
  });

  const eligibleSubtotalCents = eligibleItems.reduce(
    (sum, item) => sum + Math.round(item.unitPriceCents) * Math.max(1, Math.round(item.quantity)),
    0
  );

  const isShippingCoupon = coupon.type === 'free_shipping' || coupon.type === 'shipping_discount';
  if (!isShippingCoupon && eligibleSubtotalCents <= 0) {
    return {
      valid: false,
      reason: coupon.excludePromoItems
        ? 'Cupom não cumulativo com itens que já estão em preço promocional.'
        : 'Nenhum item do carrinho é elegível para as categorias/produtos deste cupom.',
      eligibleSubtotalCents: 0,
      discountCents: 0,
      target: 'subtotal',
    };
  }

  if (isShippingCoupon) {
    if (deliveryType !== 'delivery' || deliveryFeeCents <= 0) {
      return {
        valid: false,
        reason: 'Frete grátis ou desconto no frete exige modalidade entrega com taxa > R$ 0,00.',
        eligibleSubtotalCents,
        discountCents: 0,
        target: 'shipping',
      };
    }
    const rawShippingDisc =
      coupon.type === 'free_shipping'
        ? deliveryFeeCents
        : clampCents(coupon.valueCents ?? 0, 0, deliveryFeeCents);
    return {
      valid: rawShippingDisc > 0,
      eligibleSubtotalCents,
      discountCents: rawShippingDisc,
      target: 'shipping',
    };
  }

  let rawDiscountCents = 0;
  if (coupon.type === 'percent') {
    rawDiscountCents = applyPercentCents(eligibleSubtotalCents, Number(coupon.percent ?? 0));
    if (typeof coupon.maxDiscountCents === 'number' && coupon.maxDiscountCents > 0) {
      rawDiscountCents = Math.min(rawDiscountCents, Math.round(coupon.maxDiscountCents));
    }
  } else {
    rawDiscountCents = Math.round(coupon.valueCents ?? 0);
  }

  const finalDiscountCents = clampCents(rawDiscountCents, 0, eligibleSubtotalCents);
  return {
    valid: finalDiscountCents > 0,
    reason: finalDiscountCents <= 0 ? 'Valor do desconto resultou em R$ 0,00.' : undefined,
    eligibleSubtotalCents,
    discountCents: finalDiscountCents,
    target: 'subtotal',
  };
}

function evaluateAutoPromotions(params: {
  promotions: AutoPromotion[];
  items: PricedLineItemInput[];
  subtotalCents: number;
  deliveryFeeCents: number;
  deliveryType: DeliveryType;
  customerOrderCount: number;
  nowMs: number;
}): DiscountBreakdownItem[] {
  const {
    promotions,
    items,
    subtotalCents,
    deliveryFeeCents,
    deliveryType,
    customerOrderCount,
    nowMs,
  } = params;

  const applied: DiscountBreakdownItem[] = [];
  let remainingSubtotal = subtotalCents;
  let remainingShipping = deliveryType === 'delivery' ? deliveryFeeCents : 0;

  for (const promo of promotions) {
    if (promo.deletedAt || !promo.active) continue;
    const sched = isWithinSchedule(
      nowMs,
      promo.startsAt,
      promo.endsAt,
      promo.daysOfWeek,
      promo.timeWindowStart,
      promo.timeWindowEnd
    );
    if (!sched.ok) continue;

    if (promo.type === 'day_time_percent' && remainingSubtotal > 0) {
      const disc = clampCents(applyPercentCents(remainingSubtotal, promo.percent || 0), 0, remainingSubtotal);
      if (disc > 0) {
        remainingSubtotal -= disc;
        applied.push({
          origin: 'auto_promo',
          id: promo.id,
          label: promo.title,
          amountCents: disc,
          target: 'subtotal',
          fundedBy: 'store',
          storeCostCents: disc,
          platformCostCents: 0,
        });
      }
    } else if (
      promo.type === 'min_cart_percent' &&
      remainingSubtotal > 0 &&
      subtotalCents >= (promo.minOrderCents || 0)
    ) {
      const disc = clampCents(applyPercentCents(remainingSubtotal, promo.percent || 0), 0, remainingSubtotal);
      if (disc > 0) {
        remainingSubtotal -= disc;
        applied.push({
          origin: 'auto_promo',
          id: promo.id,
          label: promo.title,
          amountCents: disc,
          target: 'subtotal',
          fundedBy: 'store',
          storeCostCents: disc,
          platformCostCents: 0,
        });
      }
    } else if (promo.type === 'first_order_percent' && customerOrderCount === 0 && remainingSubtotal > 0) {
      const disc = clampCents(applyPercentCents(remainingSubtotal, promo.percent || 0), 0, remainingSubtotal);
      if (disc > 0) {
        remainingSubtotal -= disc;
        applied.push({
          origin: 'auto_promo',
          id: promo.id,
          label: promo.title,
          amountCents: disc,
          target: 'subtotal',
          fundedBy: 'store',
          storeCostCents: disc,
          platformCostCents: 0,
        });
      }
    } else if (
      promo.type === 'free_shipping_over' &&
      deliveryType === 'delivery' &&
      remainingShipping > 0 &&
      subtotalCents >= (promo.minOrderCents || 0)
    ) {
      const disc = remainingShipping;
      remainingShipping = 0;
      applied.push({
        origin: 'auto_promo',
        id: promo.id,
        label: promo.title,
        amountCents: disc,
        target: 'shipping',
        fundedBy: 'store',
        storeCostCents: disc,
        platformCostCents: 0,
      });
    } else if (promo.type === 'bogo' && remainingSubtotal > 0) {
      // Collect every eligible unit price, sort ascending, and discount floor(N/2) cheapest units
      const eligibleUnitPrices: number[] = [];
      for (const item of items) {
        const matchesProd = promo.bogoProductId ? item.productId === promo.bogoProductId : true;
        const matchesCat = promo.bogoCategoryId ? item.categoryId === promo.bogoCategoryId : true;
        if (matchesProd && matchesCat) {
          for (let q = 0; q < item.quantity; q++) {
            eligibleUnitPrices.push(Math.round(item.unitPriceCents));
          }
        }
      }
      if (eligibleUnitPrices.length >= 2) {
        eligibleUnitPrices.sort((a, b) => a - b);
        const freeCount = Math.floor(eligibleUnitPrices.length / 2);
        const rawBogoDisc = eligibleUnitPrices.slice(0, freeCount).reduce((s, p) => s + p, 0);
        const disc = clampCents(rawBogoDisc, 0, remainingSubtotal);
        if (disc > 0) {
          remainingSubtotal -= disc;
          applied.push({
            origin: 'auto_promo',
            id: promo.id,
            label: `${promo.title} (${freeCount}x grátis)`,
            amountCents: disc,
            target: 'subtotal',
            fundedBy: 'store',
            storeCostCents: disc,
            platformCostCents: 0,
          });
        }
      }
    }
  }

  return applied;
}

export function evaluateOrderPricing(params: {
  store: Store;
  items: PricedLineItemInput[];
  deliveryFeeCents: number;
  deliveryType: DeliveryType;
  paymentMethod: PaymentMethod;
  coupon?: Coupon | null;
  autoPromotions?: AutoPromotion[];
  context?: PricingContext;
}): {
  snapshot: OrderFinancialSnapshot;
  couponOutcome?: CouponValidationOutcome;
} {
  const {
    store,
    items,
    deliveryFeeCents,
    deliveryType,
    paymentMethod,
    coupon,
    autoPromotions = [],
    context,
  } = params;
  const nowMs = context?.nowMs ?? Date.now();
  const customerOrderCount = context?.customerOrderCount ?? 0;

  const subtotalCents = items.reduce(
    (sum, item) => sum + Math.round(item.unitPriceCents) * Math.max(1, Math.round(item.quantity)),
    0
  );
  const deliveryFeeOriginalCents = deliveryType === 'delivery' ? clampCents(deliveryFeeCents) : 0;
  const serviceFeeCents = clampCents(store.serviceFeeCents ?? 0);

  // 1. Apply automatic promotions first
  const autoDiscounts = evaluateAutoPromotions({
    promotions: autoPromotions,
    items,
    subtotalCents,
    deliveryFeeCents: deliveryFeeOriginalCents,
    deliveryType,
    customerOrderCount,
    nowMs,
  });

  const autoSubtotalDisc = autoDiscounts
    .filter((d) => d.target === 'subtotal')
    .reduce((s, d) => s + d.amountCents, 0);
  const autoShippingDisc = autoDiscounts
    .filter((d) => d.target === 'shipping')
    .reduce((s, d) => s + d.amountCents, 0);

  const remainingSubtotalAfterAuto = clampCents(subtotalCents - autoSubtotalDisc);
  const remainingShippingAfterAuto = clampCents(deliveryFeeOriginalCents - autoShippingDisc);

  // 2. Apply single coupon (cannot exceed remaining subtotal/shipping, total never < 0)
  const discounts: DiscountBreakdownItem[] = [...autoDiscounts];
  let couponOutcome: CouponValidationOutcome | undefined;

  if (coupon) {
    couponOutcome = validateCouponForOrder({
      coupon,
      storeId: store.id,
      items,
      subtotalCents,
      deliveryFeeCents: remainingShippingAfterAuto,
      deliveryType,
      paymentMethod,
      context,
    });

    if (couponOutcome.valid && couponOutcome.discountCents > 0) {
      const cap =
        couponOutcome.target === 'shipping' ? remainingShippingAfterAuto : remainingSubtotalAfterAuto;
      const actualCents = clampCents(couponOutcome.discountCents, 0, cap);

      if (actualCents > 0) {
        let storeCostCents = actualCents;
        let platformCostCents = 0;

        if (coupon.funding === 'platform') {
          storeCostCents = 0;
          platformCostCents = actualCents;
        } else if (coupon.funding === 'split') {
          const split = splitPercentCents(actualCents, coupon.platformSplitPercent ?? 50);
          platformCostCents = split.firstCents;
          storeCostCents = split.secondCents;
        }

        discounts.push({
          origin: 'coupon',
          id: coupon.id,
          label: coupon.title || `Cupom ${coupon.code}`,
          code: normalizeCouponCode(coupon.code),
          amountCents: actualCents,
          target: couponOutcome.target,
          fundedBy: coupon.funding || 'store',
          storeCostCents,
          platformCostCents,
        });
      }
      couponOutcome = { ...couponOutcome, discountCents: actualCents };
    }
  }

  const subtotalDiscountCents = clampCents(
    discounts.filter((d) => d.target === 'subtotal').reduce((s, d) => s + d.amountCents, 0),
    0,
    subtotalCents
  );
  const shippingDiscountCents = clampCents(
    discounts.filter((d) => d.target === 'shipping').reduce((s, d) => s + d.amountCents, 0),
    0,
    deliveryFeeOriginalCents
  );
  const totalDiscountCents = subtotalDiscountCents + shippingDiscountCents;
  const deliveryFeeChargedCents = clampCents(deliveryFeeOriginalCents - shippingDiscountCents);
  const totalCents = clampCents(
    subtotalCents - subtotalDiscountCents + deliveryFeeChargedCents + serviceFeeCents
  );

  const platformCouponSubsidyCents = discounts.reduce((s, d) => s + d.platformCostCents, 0);
  const storeCouponCostCents = discounts.reduce((s, d) => s + d.storeCostCents, 0);

  // Modelo de cobrança única mensal: sem comissão por pedido e sem taxa fixa por pedido.
  // Campos mantidos como 0 no snapshot financeiro para compatibilidade retroativa (Fase 5).
  const platformCommissionPercent = 0;
  const platformFixedFeeCents = 0;
  const platformCommissionCents = 0;

  const courierPayoutCents =
    deliveryType === 'delivery'
      ? computeCourierPayoutCents(store, context?.distanceKm ?? 2.5, nowMs)
      : 0;

  // Store net = customer paid + platform coupon subsidy - courier payout (zero commission)
  const storeNetCents =
    totalCents + platformCouponSubsidyCents - platformCommissionCents - courierPayoutCents;

  return {
    snapshot: {
      subtotalCents,
      discounts,
      totalDiscountCents,
      subtotalDiscountCents,
      shippingDiscountCents,
      deliveryFeeOriginalCents,
      deliveryFeeChargedCents,
      serviceFeeCents,
      totalCents,
      platformCommissionPercent,
      platformFixedFeeCents,
      platformCommissionCents,
      platformCouponSubsidyCents,
      storeCouponCostCents,
      courierPayoutCents,
      storeNetCents,
      refundedCents: 0,
      calculatedAt: nowMs,
    },
    couponOutcome,
  };
}
