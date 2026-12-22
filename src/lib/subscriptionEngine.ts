import {
  PlatformGlobalConfig,
  PlatformInvoice,
  PlatformInvoiceStatus,
  Store,
  StoreSubscriptionStatus,
} from '../types/domain';

export const DEFAULT_MENSALIDADE_CENTAVOS = 5990; // R$ 59,90
export const DEFAULT_TRIAL_DAYS = 30;
export const DAY_MS = 24 * 60 * 60 * 1000;

export const DEFAULT_PLATFORM_GLOBAL_CONFIG: PlatformGlobalConfig = {
  id: 'global',
  mensalidadeCentavos: DEFAULT_MENSALIDADE_CENTAVOS,
  defaultTrialDays: DEFAULT_TRIAL_DAYS,
  platformPixKeyType: 'cpf_cnpj',
  platformPixKey: '12345678000199',
  platformPixBeneficiary: 'ENTREGAJA TECNOLOGIA LTDA',
  platformPixCity: 'SAO PAULO',
  platformWhatsapp: '5511999990000',
  defaultCommissionPercent: 0,
  defaultOrderFixedFeeCents: 0,
  defaultOfferTimeoutSeconds: 45,
  maxDispatchLoops: 3,
  heartbeatTimeoutSeconds: 90,
  delinquencyNotifyBeforeDays: 3,
  delinquencyGraceDays: 5,
  delinquencyBlockDays: 10,
  maintenanceMode: false,
  maintenanceMessage: 'Estamos realizando uma manutenção rápida. Voltamos em alguns instantes.',
  featureFlags: {
    enableMarketplaceBanners: true,
    enableAutoPromotions: true,
    enableCustomerWallet: true,
    enableSupportDisputes: true,
    enableAppCheckEnforcement: false,
  },
  legalTermsVersion: '2026-06-v2',
  termsOfUseText:
    'Ao utilizar o EntregaJá, você concorda que a plataforma conecta clientes, estabelecimentos e entregadores independentes sob o modelo de mensalidade única sem comissão por pedido. Os pagamentos via Pix manual, dinheiro e cartão na entrega ocorrem diretamente entre cliente e estabelecimento, sem intermediação financeira da plataforma.',
  privacyPolicyText:
    'Coletamos apenas os dados necessários para processar e entregar seus pedidos (nome, telefone e endereço), em conformidade com a LGPD (Lei 13.709/2018). Você pode exportar ou solicitar a exclusão dos seus dados a qualquer momento em /privacidade.',
  marketplaceBanners: [
    {
      id: 'banner_pix',
      title: 'Pix Direto na Loja · Sem Comissão por Pedido',
      subtitle: 'Pague via Pix copia e cola direto para a loja e acompanhe em tempo real.',
      imageUrl: 'https://images.unsplash.com/photo-1504674900247-0877df9cc836?w=1200&q=80',
      linkUrl: '/carteira',
      active: true,
      sortOrder: 1,
    },
  ],
  featuredStoreIds: ['store_brasa_burger'],
  marketplaceCategories: ['Hambúrguer', 'Pizza', 'Açaí', 'Japonês', 'Marmita', 'Bebidas', 'Doces'],
  marketplaceDefaultSort: 'featured',
  servedCities: ['São Paulo', 'Campinas', 'Belo Horizonte', 'Guarulhos', 'Osasco'],
  activeCityIds: ['3550308', '3509502', '3106200', '3518800', '3534401'],
  defaultStoreRadiusKm: 15,
  absoluteMaxRadiusKm: 30,
  allowRadiusBeyondCityLimits: true,
};

export interface ResolvedStoreMonthlyCharge {
  amountCents: number;
  invoiceStatus: 'aberta' | 'isenta';
  priceLabel: string;
  source: 'exempt' | 'trial' | 'custom' | 'global';
  exemptReason?: string;
  isTrial: boolean;
  isExempt: boolean;
  isCustomPrice: boolean;
}

export function isStoreInActiveTrial(
  store: Pick<Store, 'subscriptionStatus' | 'trialEndsAt' | 'subscription'>,
  nowMs = Date.now()
): boolean {
  const trialEndsAt = store.subscription?.trialEndsAt ?? store.trialEndsAt;
  if (typeof trialEndsAt === 'number' && trialEndsAt > nowMs) {
    return store.subscriptionStatus === 'trial' || !store.subscriptionStatus;
  }
  return false;
}

export function isStoreExempt(
  store: Pick<Store, 'subscriptionStatus' | 'subscription'>,
  nowMs = Date.now()
): boolean {
  const sub = store.subscription;
  if (sub?.isExempt) {
    if (typeof sub.exemptUntil === 'number' && sub.exemptUntil > 0 && sub.exemptUntil <= nowMs) {
      return false;
    }
    return true;
  }
  return store.subscriptionStatus === 'exempt';
}

export function isStoreBlockedByDelinquency(
  store: Pick<Store, 'status' | 'subscriptionStatus'> | null | undefined
): boolean {
  if (!store) return false;
  return store.subscriptionStatus === 'blocked';
}

/**
 * Resolves the exact monthly fee in cents for a store on a given reference timestamp:
 * 1) Active exemption/courtesy -> 0 cents (isenta)
 * 2) Active free trial or before billingStartDate -> 0 cents (isenta)
 * 3) Active custom price (e.g. R$ 39,90 founder price for N months) -> customPriceCents
 * 4) Global mensalidadeCentavos (default 5990 = R$ 59,90)
 */
export function resolveStoreMonthlyCharge(
  store: Pick<Store, 'subscriptionStatus' | 'trialEndsAt' | 'subscription'>,
  globalConfig: Pick<PlatformGlobalConfig, 'mensalidadeCentavos'> = DEFAULT_PLATFORM_GLOBAL_CONFIG,
  nowMs = Date.now()
): ResolvedStoreMonthlyCharge {
  const sub = store.subscription;

  if (isStoreExempt(store, nowMs)) {
    const reason = sub?.exemptReason?.trim() || 'Isenção / Cortesia concedida pelo Master';
    return {
      amountCents: 0,
      invoiceStatus: 'isenta',
      priceLabel: 'Isenta / Cortesia',
      source: 'exempt',
      exemptReason: reason,
      isTrial: false,
      isExempt: true,
      isCustomPrice: false,
    };
  }

  if (isStoreInActiveTrial(store, nowMs)) {
    return {
      amountCents: 0,
      invoiceStatus: 'isenta',
      priceLabel: 'Período de teste gratuito',
      source: 'trial',
      exemptReason: 'Período de teste gratuito ativo',
      isTrial: true,
      isExempt: false,
      isCustomPrice: false,
    };
  }

  if (sub?.billingStartDate) {
    const startMs = new Date(`${sub.billingStartDate}T00:00:00`).getTime();
    if (!Number.isNaN(startMs) && startMs > nowMs) {
      return {
        amountCents: 0,
        invoiceStatus: 'isenta',
        priceLabel: 'Aguardando início da cobrança',
        source: 'trial',
        exemptReason: `Cobrança programada a partir de ${sub.billingStartDate}`,
        isTrial: true,
        isExempt: false,
        isCustomPrice: false,
      };
    }
  }

  if (
    typeof sub?.customPriceCents === 'number' &&
    sub.customPriceCents >= 0 &&
    (!sub.customPriceEndsAt || sub.customPriceEndsAt > nowMs)
  ) {
    return {
      amountCents: Math.round(sub.customPriceCents),
      invoiceStatus: sub.customPriceCents === 0 ? 'isenta' : 'aberta',
      priceLabel: sub.customPriceLabel?.trim() || 'Preço personalizado',
      source: 'custom',
      ...(sub.customPriceCents === 0 ? { exemptReason: sub.customPriceLabel || 'Mensalidade zerada' } : {}),
      isTrial: false,
      isExempt: sub.customPriceCents === 0,
      isCustomPrice: true,
    };
  }

  const baseCents = Math.max(
    0,
    Math.round(globalConfig.mensalidadeCentavos ?? DEFAULT_MENSALIDADE_CENTAVOS)
  );
  return {
    amountCents: baseCents,
    invoiceStatus: baseCents === 0 ? 'isenta' : 'aberta',
    priceLabel: 'Mensalidade única EntregaJá',
    source: 'global',
    isTrial: false,
    isExempt: baseCents === 0,
    isCustomPrice: false,
  };
}

export function resolveStoreDueDateForPeriod(
  periodKey: string, // YYYY-MM
  billingDay?: number,
  explicitDueDate?: string
): { dueDate: string; dueAt: number } {
  if (explicitDueDate && /^\d{4}-\d{2}-\d{2}$/.test(explicitDueDate)) {
    return {
      dueDate: explicitDueDate,
      dueAt: new Date(`${explicitDueDate}T23:59:59`).getTime(),
    };
  }
  const [yStr, mStr] = periodKey.split('-');
  const year = Number(yStr) || new Date().getFullYear();
  const month = Number(mStr) || new Date().getMonth() + 1;
  const clampedDay = Math.min(28, Math.max(1, Math.round(billingDay || 10)));
  const dueDate = `${year}-${String(month).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`;
  return {
    dueDate,
    dueAt: new Date(`${dueDate}T23:59:59`).getTime(),
  };
}

export function buildMonthlySubscriptionInvoice(params: {
  store: Pick<Store, 'id' | 'name' | 'subscriptionStatus' | 'trialEndsAt' | 'billingDay' | 'subscription'>;
  periodKey: string; // YYYY-MM
  dueDate?: string; // optional override YYYY-MM-DD
  globalConfig: Pick<PlatformGlobalConfig, 'mensalidadeCentavos'>;
  orderCount?: number;
  actorUid: string;
  nowMs?: number;
}): PlatformInvoice {
  const now = params.nowMs ?? Date.now();
  const charge = resolveStoreMonthlyCharge(params.store, params.globalConfig, now);
  const { dueDate, dueAt } = resolveStoreDueDateForPeriod(
    params.periodKey,
    params.store.subscription?.billingDay ?? params.store.billingDay,
    params.dueDate
  );

  let status: PlatformInvoiceStatus = charge.invoiceStatus;
  if (status === 'aberta' && dueAt < now) {
    status = 'vencida';
  }

  const invoiceId = `inv_${params.store.id}_${params.periodKey.replace('-', '')}`;

  return {
    id: invoiceId,
    storeId: params.store.id,
    storeName: params.store.name,
    periodKey: params.periodKey,
    amountCents: charge.amountCents,
    monthlyFeeCents: charge.amountCents,
    commissionCents: 0,
    fixedFeesCents: 0,
    platformSubsidyCents: 0,
    totalDueCents: charge.amountCents,
    orderCount: params.orderCount ?? 0,
    priceLabel: charge.priceLabel,
    ...(charge.exemptReason ? { exemptReason: charge.exemptReason } : {}),
    dueDate,
    dueAt,
    status,
    createdByUid: params.actorUid,
  };
}

export interface DelinquencyEvaluation {
  overdueDays: number;
  daysUntilDue: number;
  recommendedStatus: StoreSubscriptionStatus;
  shouldBlockPublicStore: boolean;
  restrictPanelToSubscriptionOnly: boolean;
  shouldNotifyBeforeDue: boolean;
  shouldNotifyDueDay: boolean;
  shouldWarnBeforeBlock: boolean;
  bannerMessage?: string;
}

/**
 * Evaluates configurable delinquency ruler for flat monthly subscriptions:
 * - Exempt store -> 'exempt' (never blocked)
 * - Active trial -> 'trial' (never blocked)
 * - Before due date (<= notifyBeforeDays) -> 'active' + warning before due
 * - Due day (0 days) -> 'active' + due day warning
 * - 1..graceDays overdue -> 'grace_period' (panel warning, public store remains open; pre-block warning on last grace day)
 * - >= blockDays overdue -> 'blocked' (public store blocked with friendly message; panel locked ONLY to /painel/assinatura)
 */
export function evaluateDelinquencyRuler(params: {
  oldestOpenDueAt?: number;
  isExempt?: boolean;
  isTrial?: boolean;
  nowMs?: number;
  notifyBeforeDays?: number;
  graceDays?: number;
  blockDays?: number;
}): DelinquencyEvaluation {
  const now = params.nowMs ?? Date.now();
  const notifyBeforeDays = params.notifyBeforeDays ?? 3;
  const graceDays = params.graceDays ?? 5;
  const blockDays = Math.max(graceDays + 1, params.blockDays ?? 10);

  if (params.isExempt) {
    return {
      overdueDays: 0,
      daysUntilDue: 999,
      recommendedStatus: 'exempt',
      shouldBlockPublicStore: false,
      restrictPanelToSubscriptionOnly: false,
      shouldNotifyBeforeDue: false,
      shouldNotifyDueDay: false,
      shouldWarnBeforeBlock: false,
    };
  }

  if (params.isTrial) {
    return {
      overdueDays: 0,
      daysUntilDue: 999,
      recommendedStatus: 'trial',
      shouldBlockPublicStore: false,
      restrictPanelToSubscriptionOnly: false,
      shouldNotifyBeforeDue: false,
      shouldNotifyDueDay: false,
      shouldWarnBeforeBlock: false,
    };
  }

  if (!params.oldestOpenDueAt) {
    return {
      overdueDays: 0,
      daysUntilDue: 999,
      recommendedStatus: 'active',
      shouldBlockPublicStore: false,
      restrictPanelToSubscriptionOnly: false,
      shouldNotifyBeforeDue: false,
      shouldNotifyDueDay: false,
      shouldWarnBeforeBlock: false,
    };
  }

  if (params.oldestOpenDueAt >= now) {
    const daysUntilDue = Math.ceil((params.oldestOpenDueAt - now) / DAY_MS);
    const shouldNotifyDueDay = daysUntilDue <= 0;
    const shouldNotifyBeforeDue = daysUntilDue > 0 && daysUntilDue <= notifyBeforeDays;
    return {
      overdueDays: 0,
      daysUntilDue,
      recommendedStatus: 'active',
      shouldBlockPublicStore: false,
      restrictPanelToSubscriptionOnly: false,
      shouldNotifyBeforeDue,
      shouldNotifyDueDay,
      shouldWarnBeforeBlock: false,
      ...(shouldNotifyDueDay
        ? {
            bannerMessage:
              'Sua mensalidade vence hoje! Pague via Pix em /painel/assinatura e envie o comprovante para manter a loja em dia.',
          }
        : shouldNotifyBeforeDue
          ? {
              bannerMessage: `Sua mensalidade vence em ${daysUntilDue} dia(s). Você já pode pagar via Pix em /painel/assinatura.`,
            }
          : {}),
    };
  }

  const overdueDays = Math.floor((now - params.oldestOpenDueAt) / DAY_MS);
  if (overdueDays <= 0) {
    return {
      overdueDays: 0,
      daysUntilDue: 0,
      recommendedStatus: 'active',
      shouldBlockPublicStore: false,
      restrictPanelToSubscriptionOnly: false,
      shouldNotifyBeforeDue: false,
      shouldNotifyDueDay: true,
      shouldWarnBeforeBlock: false,
      bannerMessage:
        'Sua mensalidade vence hoje! Pague via Pix em /painel/assinatura e envie o comprovante.',
    };
  }

  if (overdueDays < blockDays) {
    const daysRemainingToBlock = blockDays - overdueDays;
    const shouldWarnBeforeBlock = overdueDays >= graceDays;
    return {
      overdueDays,
      daysUntilDue: -overdueDays,
      recommendedStatus: 'grace_period',
      shouldBlockPublicStore: false,
      restrictPanelToSubscriptionOnly: false,
      shouldNotifyBeforeDue: false,
      shouldNotifyDueDay: false,
      shouldWarnBeforeBlock,
      bannerMessage: shouldWarnBeforeBlock
        ? `Aviso de bloqueio: fatura vencida há ${overdueDays} dia(s). A loja pública será bloqueada em ${daysRemainingToBlock} dia(s). Pague via Pix para evitar interrupção.`
        : `Fatura vencida há ${overdueDays} dia(s) (carência de ${graceDays} dias). Regularize via Pix em /painel/assinatura.`,
    };
  }

  return {
    overdueDays,
    daysUntilDue: -overdueDays,
    recommendedStatus: 'blocked',
    shouldBlockPublicStore: true,
    restrictPanelToSubscriptionOnly: true,
    shouldNotifyBeforeDue: false,
    shouldNotifyDueDay: false,
    shouldWarnBeforeBlock: false,
    bannerMessage: `Loja bloqueada por inadimplência (${overdueDays} dias de atraso). Pague a fatura via Pix abaixo — a liberação acontece imediatamente após confirmação do Master.`,
  };
}

export interface MasterSubscriptionMetrics {
  totalStores: number;
  activeCount: number;
  trialCount: number;
  delinquentCount: number;
  blockedCount: number;
  exemptCount: number;
  mrrCents: number;
  pendingProofCount: number;
  openInvoicesCount: number;
  overdueInvoicesCount: number;
  openReceivableCents: number;
  churnThisMonthCount: number;
  monthlyChurnRatePercent: number;
}

export function computeMasterSubscriptionMetrics(
  stores: Store[],
  invoices: PlatformInvoice[],
  globalConfig: Pick<PlatformGlobalConfig, 'mensalidadeCentavos'>,
  nowMs = Date.now()
): MasterSubscriptionMetrics {
  let activeCount = 0;
  let trialCount = 0;
  let delinquentCount = 0;
  let blockedCount = 0;
  let exemptCount = 0;
  let mrrCents = 0;
  let churnThisMonthCount = 0;

  const nowDate = new Date(nowMs);
  const startOfMonthMs = new Date(nowDate.getFullYear(), nowDate.getMonth(), 1).getTime();

  for (const s of stores) {
    const status = s.subscriptionStatus || 'active';
    const charge = resolveStoreMonthlyCharge(s, globalConfig, nowMs);

    if (charge.isExempt || status === 'exempt') {
      exemptCount += 1;
    } else if (charge.isTrial || status === 'trial') {
      trialCount += 1;
    } else if (status === 'blocked') {
      delinquentCount += 1;
      blockedCount += 1;
    } else if (status === 'grace_period') {
      delinquentCount += 1;
      activeCount += 1;
      mrrCents += charge.amountCents;
    } else if (s.status === 'active') {
      activeCount += 1;
      mrrCents += charge.amountCents;
    }

    if (
      (s.subscription?.churnedAt && s.subscription.churnedAt >= startOfMonthMs) ||
      (s.status === 'suspended' &&
        typeof s.delinquentSince === 'number' &&
        s.delinquentSince >= startOfMonthMs)
    ) {
      churnThisMonthCount += 1;
    }
  }

  const openInvoices = invoices.filter((i) => i.status === 'aberta' || i.status === 'vencida');
  const overdueInvoices = invoices.filter((i) => i.status === 'vencida');
  const pendingProofCount = openInvoices.filter((i) => Boolean(i.proofNotifiedAt)).length;
  const openReceivableCents = openInvoices.reduce(
    (sum, i) => sum + (i.amountCents ?? i.totalDueCents ?? 0),
    0
  );

  const monthlyChurnRatePercent =
    stores.length > 0 ? Math.round((churnThisMonthCount / stores.length) * 1000) / 10 : 0;

  return {
    totalStores: stores.length,
    activeCount,
    trialCount,
    delinquentCount,
    blockedCount,
    exemptCount,
    mrrCents,
    pendingProofCount,
    openInvoicesCount: openInvoices.length,
    overdueInvoicesCount: overdueInvoices.length,
    openReceivableCents,
    churnThisMonthCount,
    monthlyChurnRatePercent,
  };
}
