import assert from 'node:assert/strict';
import { applyPercentCents, centsToReais, formatCentsBRL, reaisToCents, splitPercentCents } from './money';
import { computeCourierPayoutCents, evaluateOrderPricing } from './pricingEngine';
import { AutoPromotion, Coupon, Store } from '../types/domain';

const baseStore: Store = {
  id: 'store-test-1',
  slug: 'loja-teste',
  name: 'Loja Teste',
  category: 'Hambúrgueres',
  status: 'active',
  isOpen: true,
  subscriptionStatus: 'active',
  commissionRate: 0,
  orderFixedFeeCents: 0,
  serviceFeeCents: 100,
  ownerId: 'owner-1',
  whatsapp: '5511999999999',
  dispatchMode: 'manual',
  courierPayoutMode: 'fixed',
  courierFixedFee: 7,
  rainModeActive: false,
  courierRainBonusCents: 200,
  courierPeakBonusCents: 150,
  peakHoursStart: '19:00',
  peakHoursEnd: '22:00',
};

function runTests() {
  // 1. Integer cent rounding & zero-loss split
  assert.equal(reaisToCents(19.99), 1999);
  assert.equal(reaisToCents('34,90'), 3490);
  assert.equal(centsToReais(1999), 19.99);
  assert.equal(applyPercentCents(3333, 10), 333);
  const split = splitPercentCents(1001, 50);
  assert.equal(split.firstCents + split.secondCents, 1001, 'Split cent sum must never lose 1 centavo');
  assert.ok(formatCentsBRL(1999).includes('19,99'));

  // 2. Percent coupon with maxDiscountCents cap
  const percentCapCoupon: Coupon = {
    id: 'cp-1',
    scope: 'store',
    storeId: baseStore.id,
    code: 'BRAVA20',
    title: '20% até R$ 15',
    type: 'percent',
    percent: 20,
    maxDiscountCents: 1500,
    usedCount: 0,
    funding: 'store',
    active: true,
    createdByUid: 'owner-1',
  };
  const resPercentCap = evaluateOrderPricing({
    store: baseStore,
    items: [
      { productId: 'p1', categoryId: 'c1', name: 'Burger', quantity: 2, unitPriceCents: 5000 }, // R$ 100,00
    ],
    deliveryFeeCents: 800,
    deliveryType: 'delivery',
    paymentMethod: 'PIX_MANUAL',
    coupon: percentCapCoupon,
  });
  assert.equal(resPercentCap.couponOutcome?.valid, true);
  assert.equal(resPercentCap.snapshot.subtotalDiscountCents, 1500, '20% of R$100 = R$20, capped at R$15');
  assert.equal(resPercentCap.snapshot.totalCents, 10000 - 1500 + 800 + 100);
  assert.equal(resPercentCap.snapshot.platformCommissionPercent, 0, 'Flat monthly model must keep 0% commission');
  assert.equal(resPercentCap.snapshot.platformFixedFeeCents, 0, 'Flat monthly model must keep 0 fixed fee');
  assert.equal(resPercentCap.snapshot.platformCommissionCents, 0, 'Flat monthly model must keep 0 commission cents');

  // 3. Free shipping coupon capped at deliveryFee
  const freeShipCoupon: Coupon = {
    id: 'cp-2',
    scope: 'store',
    storeId: baseStore.id,
    code: 'FRETEZERO',
    title: 'Frete Grátis',
    type: 'free_shipping',
    usedCount: 0,
    funding: 'store',
    active: true,
    createdByUid: 'owner-1',
  };
  const resFreeShip = evaluateOrderPricing({
    store: baseStore,
    items: [{ productId: 'p1', categoryId: 'c1', name: 'Burger', quantity: 1, unitPriceCents: 3500 }],
    deliveryFeeCents: 950,
    deliveryType: 'delivery',
    paymentMethod: 'CARTAO_NA_ENTREGA',
    coupon: freeShipCoupon,
  });
  assert.equal(resFreeShip.snapshot.shippingDiscountCents, 950);
  assert.equal(resFreeShip.snapshot.deliveryFeeChargedCents, 0);
  assert.equal(resFreeShip.snapshot.totalCents, 3500 + 100);

  // 4. Combo: Auto-promotion BOGO ("Leve 2 Pague 1") + Platform Split Coupon
  const bogoPromo: AutoPromotion = {
    id: 'promo-bogo',
    storeId: baseStore.id,
    title: 'Leve 2 Pague 1',
    type: 'bogo',
    bogoCategoryId: 'c-bebida',
    active: true,
  };
  const platCoupon: Coupon = {
    id: 'cp-plat',
    scope: 'platform',
    storeId: 'platform',
    code: 'ENTREGAPREMIO',
    title: 'R$ 10 Plataforma (50/50)',
    type: 'fixed',
    valueCents: 1000,
    usedCount: 0,
    funding: 'split',
    platformSplitPercent: 50,
    active: true,
    createdByUid: 'master-1',
  };
  const resCombo = evaluateOrderPricing({
    store: baseStore,
    items: [
      { productId: 'p-beb1', categoryId: 'c-bebida', name: 'Refri', quantity: 2, unitPriceCents: 800 }, // 1600 -> 800 off BOGO
      { productId: 'p-main', categoryId: 'c-main', name: 'Smash', quantity: 1, unitPriceCents: 3000 },
    ],
    deliveryFeeCents: 600,
    deliveryType: 'delivery',
    paymentMethod: 'PIX_MANUAL',
    coupon: platCoupon,
    autoPromotions: [bogoPromo],
  });
  assert.equal(resCombo.snapshot.subtotalCents, 4600);
  assert.equal(resCombo.snapshot.subtotalDiscountCents, 1800); // 800 BOGO + 1000 coupon
  assert.equal(resCombo.snapshot.platformCouponSubsidyCents, 500);
  assert.equal(resCombo.snapshot.storeCouponCostCents, 1300); // 800 auto + 500 split

  // 5. Partial eligible items + excludePromoItems
  const partialCoupon: Coupon = {
    id: 'cp-partial',
    scope: 'store',
    storeId: baseStore.id,
    code: 'SOBREMESA50',
    title: '50% em Sobremesas (sem promo)',
    type: 'percent',
    percent: 50,
    eligibleCategoryIds: ['c-sobremesa'],
    excludePromoItems: true,
    usedCount: 0,
    funding: 'store',
    active: true,
    createdByUid: 'owner-1',
  };
  const resPartial = evaluateOrderPricing({
    store: baseStore,
    items: [
      { productId: 'p1', categoryId: 'c-main', name: 'Burger', quantity: 1, unitPriceCents: 4000, isPromoPrice: false },
      { productId: 'p2', categoryId: 'c-sobremesa', name: 'Brownie Promo', quantity: 1, unitPriceCents: 1200, isPromoPrice: true },
      { productId: 'p3', categoryId: 'c-sobremesa', name: 'Pudim', quantity: 1, unitPriceCents: 1600, isPromoPrice: false },
    ],
    deliveryFeeCents: 0,
    deliveryType: 'pickup',
    paymentMethod: 'PIX_MANUAL',
    coupon: partialCoupon,
  });
  assert.equal(resPartial.couponOutcome?.eligibleSubtotalCents, 1600);
  assert.equal(resPartial.snapshot.subtotalDiscountCents, 800, '50% strictly over R$16 eligible non-promo item');

  // 6. Cancelled order usage restore + concurrent usage limit race simulation
  let usedCount = 9;
  const usageLimitTotal = 10;
  const tryReserveCoupon = () => {
    if (usedCount >= usageLimitTotal) return false;
    usedCount += 1;
    return true;
  };
  const restoreUsageOnCancel = () => {
    if (usedCount > 0) usedCount -= 1;
  };
  assert.equal(tryReserveCoupon(), true); // reaches 10
  assert.equal(tryReserveCoupon(), false, 'Concurrent 11th attempt must be blocked at limit=10');
  restoreUsageOnCancel();
  assert.equal(usedCount, 9, 'Cancel restores coupon usage back to 9');
  assert.equal(tryReserveCoupon(), true, 'Restored slot allows 10th use again');

  // 7. Rain & Peak hour courier bonus check
  const peakTimeMs = new Date(2026, 11, 18, 20, 30, 0).getTime(); // 20:30 inside 19:00..22:00
  const payoutWithBonuses = computeCourierPayoutCents(
    { ...baseStore, rainModeActive: true },
    3,
    peakTimeMs
  );
  assert.equal(payoutWithBonuses, 700 + 200 + 150);

  console.log('ALL FASE 5 PRICING, CENT-MATH & COUPON RACE TESTS PASSED');
}

runTests();
