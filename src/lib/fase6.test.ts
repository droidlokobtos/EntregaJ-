import assert from 'node:assert/strict';
import {
  computePixCrc16,
  generateStaticPixBrCode,
  verifyPixBrCodeCrc,
} from './pixEmv';
import { findExpiredPendingPixOrders } from './pixPaymentService';
import {
  buildMonthlySubscriptionInvoice,
  computeMasterSubscriptionMetrics,
  DAY_MS,
  DEFAULT_MENSALIDADE_CENTAVOS,
  DEFAULT_PLATFORM_GLOBAL_CONFIG,
  evaluateDelinquencyRuler,
  resolveStoreMonthlyCharge,
} from './subscriptionEngine';
import {
  auditThemeContrast,
  calculateContrastRatio,
  DEFAULT_STORE_THEME,
  resolveSafeStoreTheme,
  sanitizeStoreCustomCss,
} from './themeEngine';
import { DEFAULT_ROLE_PERMISSIONS, Order, PlatformInvoice, Store } from '../types/domain';

function runFase6Tests() {
  // 1. Static EMV BR Code generation + CRC16-CCITT-FALSE verification + tamper detection
  const brCode = generateStaticPixBrCode({
    pixKey: '12345678000199',
    beneficiaryName: 'Brava Burger Artesanal Ltda',
    city: 'São Paulo',
    amountCents: 4280,
    txid: 'PED601',
    description: 'Pedido #601',
  });
  assert.ok(brCode.startsWith('000201'), 'BR Code must begin with Payload Format Indicator 000201');
  assert.ok(brCode.toUpperCase().includes('BR.GOV.BCB.PIX'), 'BR Code must include BCB Pix GUI');
  assert.ok(brCode.includes('540542.80'), 'BR Code must format 4280 cents as 42.80');
  assert.ok(brCode.includes('5802BR'), 'BR Code must specify country BR');
  assert.equal(verifyPixBrCodeCrc(brCode), true, 'Generated BR Code must pass CRC16 verification');

  // Known standard CRC16-CCITT-FALSE test vector: "123456789" -> 29B1
  assert.equal(computePixCrc16('123456789'), '29B1', 'CRC16-CCITT-FALSE vector must equal 29B1');

  // Tampering a single digit in the amount must fail CRC verification
  const tampered = brCode.replace('42.80', '02.80');
  assert.equal(verifyPixBrCodeCrc(tampered), false, 'Tampered BR Code must fail CRC check');

  // 2. Pix expiration detection
  const now = 1_760_000_000_000;
  const mockOrders: Order[] = [
    {
      id: 'o1',
      orderNumber: '1',
      storeId: 's1',
      storeName: 'Loja 1',
      storeSlug: 'loja-1',
      storeWhatsapp: '5511999999999',
      customerId: 'c1',
      customerDisplayName: 'Cliente 1',
      status: 'RECEBIDO',
      statusHistory: [],
      items: [],
      deliveryType: 'delivery',
      subtotal: 30,
      deliveryFee: 5,
      discount: 0,
      total: 35,
      paymentMethod: 'PIX_MANUAL',
      paymentStatus: 'aguardando_comprovante',
      pixExpiresAt: now - 60_000, // expired
      idempotencyKey: 'k1',
    },
    {
      id: 'o2',
      orderNumber: '2',
      storeId: 's1',
      storeName: 'Loja 1',
      storeSlug: 'loja-1',
      storeWhatsapp: '5511999999999',
      customerId: 'c2',
      customerDisplayName: 'Cliente 2',
      status: 'RECEBIDO',
      statusHistory: [],
      items: [],
      deliveryType: 'delivery',
      subtotal: 30,
      deliveryFee: 5,
      discount: 0,
      total: 35,
      paymentMethod: 'PIX_MANUAL',
      paymentStatus: 'aguardando_comprovante',
      pixExpiresAt: now + 600_000, // still valid
      idempotencyKey: 'k2',
    },
    {
      id: 'o3',
      orderNumber: '3',
      storeId: 's1',
      storeName: 'Loja 1',
      storeSlug: 'loja-1',
      storeWhatsapp: '5511999999999',
      customerId: 'c3',
      customerDisplayName: 'Cliente 3',
      status: 'EM_PREPARO',
      statusHistory: [],
      items: [],
      deliveryType: 'delivery',
      subtotal: 30,
      deliveryFee: 5,
      discount: 0,
      total: 35,
      paymentMethod: 'PIX_MANUAL',
      paymentStatus: 'pago', // already paid -> never expires
      pixExpiresAt: now - 120_000,
      idempotencyKey: 'k3',
    },
  ];
  const expired = findExpiredPendingPixOrders(mockOrders, now);
  assert.equal(expired.length, 1);
  assert.equal(expired[0].id, 'o1', 'Only unpaid awaiting Pix order past pixExpiresAt should expire');

  // 3. RBAC confirmPayments guard verification
  assert.equal(DEFAULT_ROLE_PERMISSIONS.DONO.confirmPayments, true);
  assert.equal(DEFAULT_ROLE_PERMISSIONS.GERENTE.confirmPayments, true);
  assert.equal(DEFAULT_ROLE_PERMISSIONS.COZINHA.confirmPayments, false);
  assert.equal(DEFAULT_ROLE_PERMISSIONS.ATENDENTE.confirmPayments, false);

  // 4. Theme safe fallback, WCAG contrast audit & CSS sanitizer
  const safeThemeRes = resolveSafeStoreTheme({
    primaryColor: 'javascript:alert(1)' as unknown as string,
    backgroundColor: 'not-a-color',
    fontFamily: 'EvilFont' as unknown as 'Inter',
    customCss: 'body { background: url(https://evil.com/x.png); } .checkout-btn { display: none; } @import "evil.css"; .store-title { letter-spacing: 0.02em; }',
  });
  const safeTheme = safeThemeRes.theme;
  assert.equal(safeThemeRes.usedFallback, true);
  assert.equal(safeTheme.primaryColor, DEFAULT_STORE_THEME.primaryColor);
  assert.equal(safeTheme.backgroundColor, DEFAULT_STORE_THEME.backgroundColor);
  assert.equal(safeTheme.fontFamily, DEFAULT_STORE_THEME.fontFamily);

  const sanitizedCssRes = sanitizeStoreCustomCss(
    '@import url(x); .checkout-bar { opacity: 0; } <script>alert(1)</script> .menu-card { border-width: 2px; }'
  );
  assert.ok(!sanitizedCssRes.safeCss.includes('@import'), 'CSS sanitizer must block @import');
  assert.ok(!sanitizedCssRes.safeCss.includes('url('), 'CSS sanitizer must block url()');
  assert.ok(!sanitizedCssRes.safeCss.includes('<script'), 'CSS sanitizer must block HTML tags');
  assert.ok(!sanitizedCssRes.safeCss.toLowerCase().includes('.checkout'), 'CSS sanitizer must block checkout overrides');
  assert.ok(sanitizedCssRes.safeCss.includes('.menu-card'), 'CSS sanitizer should preserve safe selectors');
  assert.ok(sanitizedCssRes.blockedPatterns.length >= 3);

  assert.ok(calculateContrastRatio('#000000', '#FFFFFF') >= 20, 'Black on white must be 21:1');
  const poorAudit = auditThemeContrast({
    ...DEFAULT_STORE_THEME,
    primaryColor: '#F5F5F4',
    backgroundColor: '#FFFFFF',
    textColor: '#D6D3D1',
  });
  const failedChecks = poorAudit.filter((item) => !item.passesAA);
  assert.ok(failedChecks.length >= 1, 'Low contrast palette must fail WCAG AA audit');

  // 5. Flat Monthly Subscription: default fee, custom founder price (active & expired), exemption, and 30d trial
  const standardStore: Pick<Store, 'id' | 'name' | 'subscriptionStatus' | 'trialEndsAt' | 'billingDay' | 'subscription'> = {
    id: 'st-standard',
    name: 'Loja Padrão',
    subscriptionStatus: 'active',
    billingDay: 10,
  };
  const stdCharge = resolveStoreMonthlyCharge(standardStore, DEFAULT_PLATFORM_GLOBAL_CONFIG, now);
  assert.equal(stdCharge.amountCents, DEFAULT_MENSALIDADE_CENTAVOS, 'Default monthly charge must be 5990 cents');
  assert.equal(stdCharge.source, 'global');

  const stdInvoice = buildMonthlySubscriptionInvoice({
    store: standardStore,
    periodKey: '2026-12',
    globalConfig: DEFAULT_PLATFORM_GLOBAL_CONFIG,
    actorUid: 'master-1',
    nowMs: now,
  });
  assert.equal(stdInvoice.status, 'aberta');
  assert.equal(stdInvoice.amountCents, 5990);
  assert.equal(stdInvoice.totalDueCents, 5990);
  assert.equal(stdInvoice.commissionCents, 0, 'Commission must always be 0');
  assert.equal(stdInvoice.fixedFeesCents, 0, 'Per-order fixed fee must always be 0');

  // Custom price ("Preço de fundador" 3990 for N months) active vs expired
  const founderStore: Pick<Store, 'id' | 'name' | 'subscriptionStatus' | 'trialEndsAt' | 'billingDay' | 'subscription'> = {
    id: 'st-founder',
    name: 'Loja Fundadora',
    subscriptionStatus: 'active',
    billingDay: 10,
    subscription: {
      customPriceCents: 3990,
      customPriceLabel: 'Preço de fundador',
      customPriceMonths: 6,
      customPriceEndsAt: now + 30 * DAY_MS,
      billingDay: 10,
    },
  };
  const founderActiveInv = buildMonthlySubscriptionInvoice({
    store: founderStore,
    periodKey: '2026-12',
    globalConfig: DEFAULT_PLATFORM_GLOBAL_CONFIG,
    actorUid: 'master-1',
    nowMs: now,
  });
  assert.equal(founderActiveInv.amountCents, 3990, 'Active custom price must charge 3990 cents');
  assert.equal(founderActiveInv.priceLabel, 'Preço de fundador');

  const founderExpiredCharge = resolveStoreMonthlyCharge(
    founderStore,
    DEFAULT_PLATFORM_GLOBAL_CONFIG,
    now + 60 * DAY_MS
  );
  assert.equal(
    founderExpiredCharge.amountCents,
    DEFAULT_MENSALIDADE_CENTAVOS,
    'Expired custom price must fall back to global mensalidadeCentavos'
  );
  assert.equal(founderExpiredCharge.source, 'global');

  // Exemption / courtesy store
  const exemptStore: Pick<Store, 'id' | 'name' | 'subscriptionStatus' | 'trialEndsAt' | 'billingDay' | 'subscription'> = {
    id: 'st-exempt',
    name: 'Loja Cortesia',
    subscriptionStatus: 'exempt',
    subscription: {
      isExempt: true,
      exemptReason: 'Parceiro piloto inaugural',
      billingDay: 10,
    },
  };
  const exemptInv = buildMonthlySubscriptionInvoice({
    store: exemptStore,
    periodKey: '2026-12',
    globalConfig: DEFAULT_PLATFORM_GLOBAL_CONFIG,
    actorUid: 'master-1',
    nowMs: now,
  });
  assert.equal(exemptInv.status, 'isenta');
  assert.equal(exemptInv.amountCents, 0);
  assert.equal(exemptInv.exemptReason, 'Parceiro piloto inaugural');

  // 30-day free trial store
  const trialStore: Pick<Store, 'id' | 'name' | 'subscriptionStatus' | 'trialEndsAt' | 'billingDay' | 'subscription'> = {
    id: 'st-trial',
    name: 'Loja Teste',
    subscriptionStatus: 'trial',
    trialEndsAt: now + 15 * DAY_MS,
  };
  const trialInv = buildMonthlySubscriptionInvoice({
    store: trialStore,
    periodKey: '2026-12',
    globalConfig: DEFAULT_PLATFORM_GLOBAL_CONFIG,
    actorUid: 'master-1',
    nowMs: now,
  });
  assert.equal(trialInv.status, 'isenta');
  assert.equal(trialInv.amountCents, 0);

  // 6. Delinquency ruler progression: before-due reminder -> due today -> grace_period -> pre-block -> blocked -> immediate unblock on payment
  const rBeforeDue = evaluateDelinquencyRuler({
    oldestOpenDueAt: now + 2 * DAY_MS,
    nowMs: now,
    notifyBeforeDays: DEFAULT_PLATFORM_GLOBAL_CONFIG.delinquencyNotifyBeforeDays,
    graceDays: DEFAULT_PLATFORM_GLOBAL_CONFIG.delinquencyGraceDays,
    blockDays: DEFAULT_PLATFORM_GLOBAL_CONFIG.delinquencyBlockDays,
  });
  assert.equal(rBeforeDue.recommendedStatus, 'active');
  assert.equal(rBeforeDue.shouldNotifyBeforeDue, true, '2 days before due should trigger reminder (notifyBeforeDays=3)');

  const rGrace = evaluateDelinquencyRuler({
    oldestOpenDueAt: now - 3 * DAY_MS,
    nowMs: now,
    notifyBeforeDays: DEFAULT_PLATFORM_GLOBAL_CONFIG.delinquencyNotifyBeforeDays,
    graceDays: DEFAULT_PLATFORM_GLOBAL_CONFIG.delinquencyGraceDays,
    blockDays: DEFAULT_PLATFORM_GLOBAL_CONFIG.delinquencyBlockDays,
  });
  assert.equal(rGrace.recommendedStatus, 'grace_period');
  assert.equal(rGrace.shouldBlockPublicStore, false);
  assert.equal(rGrace.restrictPanelToSubscriptionOnly, false);

  const rPreBlock = evaluateDelinquencyRuler({
    oldestOpenDueAt: now - 9 * DAY_MS,
    nowMs: now,
    notifyBeforeDays: DEFAULT_PLATFORM_GLOBAL_CONFIG.delinquencyNotifyBeforeDays,
    graceDays: DEFAULT_PLATFORM_GLOBAL_CONFIG.delinquencyGraceDays,
    blockDays: DEFAULT_PLATFORM_GLOBAL_CONFIG.delinquencyBlockDays,
  });
  assert.equal(rPreBlock.recommendedStatus, 'grace_period');
  assert.equal(rPreBlock.shouldWarnBeforeBlock, true, 'Past graceDays before blockDays should warn pre-block');

  const rBlocked = evaluateDelinquencyRuler({
    oldestOpenDueAt: now - 11 * DAY_MS,
    nowMs: now,
    notifyBeforeDays: DEFAULT_PLATFORM_GLOBAL_CONFIG.delinquencyNotifyBeforeDays,
    graceDays: DEFAULT_PLATFORM_GLOBAL_CONFIG.delinquencyGraceDays,
    blockDays: DEFAULT_PLATFORM_GLOBAL_CONFIG.delinquencyBlockDays,
  });
  assert.equal(rBlocked.recommendedStatus, 'blocked');
  assert.equal(rBlocked.shouldBlockPublicStore, true, 'Past blockDays (10) must block public store');
  assert.equal(rBlocked.restrictPanelToSubscriptionOnly, true, 'Blocked store panel must be restricted to /painel/assinatura');

  // Payment confirmation removes open/overdue invoices -> immediate unblock
  const rUnblockedAfterPayment = evaluateDelinquencyRuler({
    oldestOpenDueAt: undefined,
    nowMs: now,
    notifyBeforeDays: DEFAULT_PLATFORM_GLOBAL_CONFIG.delinquencyNotifyBeforeDays,
    graceDays: DEFAULT_PLATFORM_GLOBAL_CONFIG.delinquencyGraceDays,
    blockDays: DEFAULT_PLATFORM_GLOBAL_CONFIG.delinquencyBlockDays,
  });
  assert.equal(rUnblockedAfterPayment.recommendedStatus, 'active');
  assert.equal(rUnblockedAfterPayment.shouldBlockPublicStore, false);
  assert.equal(rUnblockedAfterPayment.restrictPanelToSubscriptionOnly, false);

  // 7. Master Subscriptions & MRR metrics
  const mockStoresForMetrics = [
    { ...standardStore, status: 'active' as const },
    { ...founderStore, status: 'active' as const },
    { ...trialStore, status: 'active' as const },
    { ...exemptStore, status: 'active' as const },
    {
      id: 'st-blocked',
      name: 'Loja Bloqueada',
      status: 'blocked' as const,
      subscriptionStatus: 'blocked' as const,
      delinquentSince: now - 12 * DAY_MS,
    },
  ] as Store[];
  const mockInvoicesForMetrics: PlatformInvoice[] = [
    { ...stdInvoice, status: 'aberta', proofNotifiedAt: now - 1000 },
    { ...founderActiveInv, status: 'paga', paidAt: now - 5000 },
  ];
  const metrics = computeMasterSubscriptionMetrics(
    mockStoresForMetrics,
    mockInvoicesForMetrics,
    DEFAULT_PLATFORM_GLOBAL_CONFIG,
    now
  );
  assert.equal(metrics.activeCount, 2);
  assert.equal(metrics.trialCount, 1);
  assert.equal(metrics.exemptCount, 1);
  assert.equal(metrics.delinquentCount, 1);
  assert.equal(metrics.pendingProofCount, 1);
  assert.equal(metrics.mrrCents, 5990 + 3990, 'MRR must sum effective monthly charge of paying active stores');

  console.log('ALL FASE 6 PIX EMV, THEME SANITIZER, FLAT SUBSCRIPTION, INVOICE & DELINQUENCY TESTS PASSED');
}

runFase6Tests();
