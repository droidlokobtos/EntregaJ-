import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  Award,
  BellRing,
  CheckCircle2,
  CreditCard,
  Gift,
  Pause,
  Play,
  Plus,
  Receipt,
  RefreshCw,
  Save,
  SlidersHorizontal,
  Store as StoreIcon,
  Tag,
  Trash2,
  TrendingDown,
  TrendingUp,
  X,
} from 'lucide-react';
import {
  listPlatformCoupons,
  saveCoupon,
  softDeleteCoupon,
  toggleCouponActive,
} from '../../lib/couponService';
import { listAllOrdersForMasterFinance } from '../../lib/financialService';
import {
  centsToReais,
  formatCentsBRL,
  generateCouponCode,
  normalizeCouponCode,
  reaisToCents,
} from '../../lib/money';
import {
  applyDelinquencyRulerToStores,
  confirmPlatformInvoicePayment,
  generateStoreManualInvoice,
  getPlatformGlobalConfig,
  listPlatformInvoices,
  savePlatformGlobalConfig,
  updateStoreSubscriptionConditions,
} from '../../lib/platformMasterService';
import {
  computeMasterSubscriptionMetrics,
  DAY_MS,
  DEFAULT_PLATFORM_GLOBAL_CONFIG,
  DEFAULT_TRIAL_DAYS,
  resolveStoreMonthlyCharge,
} from '../../lib/subscriptionEngine';
import {
  Coupon,
  CouponFunding,
  CouponType,
  Order,
  PlatformGlobalConfig,
  PlatformInvoice,
  Store,
  StoreSubscriptionConditions,
} from '../../types/domain';

interface MasterFinancialPanelProps {
  stores: Store[];
  actorUid: string;
  actorName: string;
  onStoresChanged?: () => void;
}

function getDefaultPeriodKey(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

const SUB_STATUS_LABELS: Record<string, { label: string; cls: string }> = {
  active: { label: 'Ativa', cls: 'text-emerald-700 dark:text-emerald-400' },
  trial: { label: 'Em teste', cls: 'text-sky-700 dark:text-sky-400' },
  grace_period: { label: 'Carência', cls: 'text-amber-700 dark:text-amber-400' },
  blocked: { label: 'Bloqueada', cls: 'text-red-600 dark:text-red-400' },
  exempt: { label: 'Isenta', cls: 'text-violet-700 dark:text-violet-400' },
};

export function MasterFinancialPanel({
  stores,
  actorUid,
  actorName,
  onStoresChanged,
}: MasterFinancialPanelProps) {
  const [orders, setOrders] = useState<Order[]>([]);
  const [invoices, setInvoices] = useState<PlatformInvoice[]>([]);
  const [globalConfig, setGlobalConfig] = useState<PlatformGlobalConfig>(
    DEFAULT_PLATFORM_GLOBAL_CONFIG
  );
  const [platformCoupons, setPlatformCoupons] = useState<Coupon[]>([]);
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  // Editable global flat monthly fee & delinquency ruler
  const [mensalidadeReais, setMensalidadeReais] = useState('59.90');
  const [defaultTrialDays, setDefaultTrialDays] = useState('30');
  const [notifyBeforeDays, setNotifyBeforeDays] = useState('3');
  const [graceDays, setGraceDays] = useState('5');
  const [blockDays, setBlockDays] = useState('10');
  const [savingGlobalFee, setSavingGlobalFee] = useState(false);

  // Invoices generator & filters
  const [periodKey, setPeriodKey] = useState(getDefaultPeriodKey);
  const [invoiceDueDate, setInvoiceDueDate] = useState('');
  const [invoiceFilter, setInvoiceFilter] = useState<
    'all' | 'a_confirmar' | 'aberta' | 'vencida' | 'paga' | 'isenta'
  >('all');
  const [generatingInvoices, setGeneratingInvoices] = useState(false);
  const [runningRuler, setRunningRuler] = useState(false);
  const [confirmingInvId, setConfirmingInvId] = useState<string | null>(null);
  const [invNote, setInvNote] = useState('');

  // Per-store subscription conditions editor modal
  const [editingStore, setEditingStore] = useState<Store | null>(null);
  const [condTrialDays, setCondTrialDays] = useState('30');
  const [condTrialEndDate, setCondTrialEndDate] = useState('');
  const [condCustomPriceReais, setCondCustomPriceReais] = useState('');
  const [condCustomPriceLabel, setCondCustomPriceLabel] = useState('');
  const [condCustomPriceMonths, setCondCustomPriceMonths] = useState('');
  const [condIsExempt, setCondIsExempt] = useState(false);
  const [condExemptReason, setCondExemptReason] = useState('');
  const [condBillingDay, setCondBillingDay] = useState('10');
  const [condBillingStartDate, setCondBillingStartDate] = useState('');
  const [condAuditReason, setCondAuditReason] = useState('');
  const [savingCond, setSavingCond] = useState(false);

  // Platform coupon form
  const [cpOpen, setCpOpen] = useState(false);
  const [cpCode, setCpCode] = useState(() => generateCouponCode('ENTREGAVIP'));
  const [cpTitle, setCpTitle] = useState('');
  const [cpType, setCpType] = useState<CouponType>('percent');
  const [cpPercent, setCpPercent] = useState('15');
  const [cpMaxReais, setCpMaxReais] = useState('20');
  const [cpValueReais, setCpValueReais] = useState('10');
  const [cpMinReais, setCpMinReais] = useState('40');
  const [cpFunding, setCpFunding] = useState<CouponFunding>('platform');
  const [cpSplitPct, setCpSplitPct] = useState('50');
  const [cpSelectedStores, setCpSelectedStores] = useState<string[]>([]);
  const [savingCp, setSavingCp] = useState(false);

  const loadFinanceData = useCallback(async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const [ordersList, platCoupons, invList, gCfg] = await Promise.all([
        listAllOrdersForMasterFinance(500),
        listPlatformCoupons(),
        listPlatformInvoices().catch(() => [] as PlatformInvoice[]),
        getPlatformGlobalConfig(),
      ]);
      setOrders(ordersList);
      setPlatformCoupons(platCoupons);
      setInvoices(invList);
      setGlobalConfig(gCfg);
      setMensalidadeReais(centsToReais(gCfg.mensalidadeCentavos).toFixed(2));
      setDefaultTrialDays(String(gCfg.defaultTrialDays ?? DEFAULT_TRIAL_DAYS));
      setNotifyBeforeDays(String(gCfg.delinquencyNotifyBeforeDays ?? 3));
      setGraceDays(String(gCfg.delinquencyGraceDays ?? 5));
      setBlockDays(String(gCfg.delinquencyBlockDays ?? 10));
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Não foi possível carregar o painel de assinaturas da plataforma.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadFinanceData();
  }, [loadFinanceData]);

  const storeMap = useMemo(() => {
    const map = new Map<string, Store>();
    stores.forEach((s) => map.set(s.id, s));
    return map;
  }, [stores]);

  const subscriptionMetrics = useMemo(
    () => computeMasterSubscriptionMetrics(stores, invoices, globalConfig),
    [stores, invoices, globalConfig]
  );

  // Informative GMV only (zero per-order commission)
  const informativeGmv = useMemo(() => {
    const nonCancelled = orders.filter((o) => o.status !== 'CANCELADO');
    let gmvCents = 0;

    const byStore = new Map<
      string,
      {
        storeId: string;
        storeName: string;
        slug: string;
        subscriptionStatus: string;
        ordersCount: number;
        gmvCents: number;
      }
    >();

    for (const o of nonCancelled) {
      const st = storeMap.get(o.storeId);
      const snap = o.financialSnapshot;
      const totCents = snap ? snap.totalCents : reaisToCents(o.total);
      const refCents = snap?.refundedCents ?? 0;
      const netGmv = Math.max(0, totCents - refCents);

      gmvCents += netGmv;

      const cur = byStore.get(o.storeId) || {
        storeId: o.storeId,
        storeName: st?.name || o.storeName,
        slug: st?.slug || o.storeSlug,
        subscriptionStatus: st?.subscriptionStatus || 'active',
        ordersCount: 0,
        gmvCents: 0,
      };
      cur.ordersCount += 1;
      cur.gmvCents += netGmv;
      byStore.set(o.storeId, cur);
    }

    const storeRanking = Array.from(byStore.values()).sort((a, b) => b.gmvCents - a.gmvCents);
    return {
      ordersCount: nonCancelled.length,
      gmvCents,
      storeRanking,
    };
  }, [orders, storeMap]);

  const filteredInvoices = useMemo(() => {
    if (invoiceFilter === 'all') return invoices;
    if (invoiceFilter === 'a_confirmar') {
      return invoices.filter(
        (inv) => Boolean(inv.proofNotifiedAt) && (inv.status === 'aberta' || inv.status === 'vencida')
      );
    }
    return invoices.filter((inv) => inv.status === invoiceFilter);
  }, [invoices, invoiceFilter]);

  const handleSaveGlobalFlatFee = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingGlobalFee(true);
    setErrorMsg('');
    setFeedback('');
    try {
      const nextMensalidade = reaisToCents(mensalidadeReais.replace(',', '.'));
      if (nextMensalidade < 0) {
        setErrorMsg('Informe uma mensalidade válida (>= R$ 0,00).');
        return;
      }
      const nextTrial = Math.max(0, Math.min(365, Math.round(Number(defaultTrialDays) || 30)));
      const nextNotify = Math.max(0, Math.min(15, Math.round(Number(notifyBeforeDays) || 3)));
      const nextGrace = Math.max(1, Math.min(30, Math.round(Number(graceDays) || 5)));
      const nextBlock = Math.max(nextGrace + 1, Math.min(60, Math.round(Number(blockDays) || 10)));

      const updated: PlatformGlobalConfig = {
        ...globalConfig,
        mensalidadeCentavos: nextMensalidade,
        defaultTrialDays: nextTrial,
        defaultCommissionPercent: 0,
        defaultOrderFixedFeeCents: 0,
        delinquencyNotifyBeforeDays: nextNotify,
        delinquencyGraceDays: nextGrace,
        delinquencyBlockDays: nextBlock,
      };
      await savePlatformGlobalConfig(updated, actorUid, actorName);
      setGlobalConfig(updated);
      setFeedback(
        `Mensalidade global atualizada para ${formatCentsBRL(nextMensalidade)} (${nextMensalidade} centavos), teste de ${nextTrial} dias e régua (${nextNotify}d aviso / ${nextGrace}d carência / ${nextBlock}d bloqueio).`
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Erro ao salvar configuração global de assinatura.'
      );
    } finally {
      setSavingGlobalFee(false);
    }
  };

  const openEditConditions = (store: Store) => {
    const sub = store.subscription || {};
    setEditingStore(store);
    setCondTrialDays(String(sub.trialDays ?? globalConfig.defaultTrialDays ?? 30));
    const trialMs = sub.trialEndsAt ?? store.trialEndsAt;
    setCondTrialEndDate(trialMs ? new Date(trialMs).toISOString().slice(0, 10) : '');
    setCondCustomPriceReais(
      typeof sub.customPriceCents === 'number' ? centsToReais(sub.customPriceCents).toFixed(2) : ''
    );
    setCondCustomPriceLabel(sub.customPriceLabel || '');
    setCondCustomPriceMonths(
      typeof sub.customPriceMonths === 'number' ? String(sub.customPriceMonths) : ''
    );
    setCondIsExempt(Boolean(sub.isExempt || store.subscriptionStatus === 'exempt'));
    setCondExemptReason(sub.exemptReason || '');
    setCondBillingDay(String(sub.billingDay ?? 10));
    setCondBillingStartDate(sub.billingStartDate || '');
    setCondAuditReason('');
  };

  const handleSaveStoreConditions = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingStore) return;
    if (condIsExempt && condExemptReason.trim().length < 3) {
      setErrorMsg('Informe o motivo obrigatório para conceder isenção/cortesia à loja.');
      return;
    }
    setSavingCond(true);
    setErrorMsg('');
    setFeedback('');
    try {
      const trialDaysNum = Math.max(0, Math.round(Number(condTrialDays) || 0));
      const trialEndsAt = condTrialEndDate
        ? new Date(`${condTrialEndDate}T23:59:59`).getTime()
        : trialDaysNum > 0 && editingStore.subscriptionStatus === 'trial'
          ? Date.now() + trialDaysNum * DAY_MS
          : undefined;

      const hasCustomPrice = condCustomPriceReais.trim() !== '';
      const customPriceCents = hasCustomPrice
        ? reaisToCents(condCustomPriceReais.replace(',', '.'))
        : undefined;
      const customMonthsNum = condCustomPriceMonths.trim()
        ? Math.max(1, Math.round(Number(condCustomPriceMonths)))
        : undefined;
      const customPriceEndsAt =
        hasCustomPrice && customMonthsNum
          ? Date.now() + customMonthsNum * 30 * DAY_MS
          : undefined;

      const billingDay = Math.min(28, Math.max(1, Math.round(Number(condBillingDay) || 10)));

      const conditions: StoreSubscriptionConditions = {
        trialDays: trialDaysNum,
        ...(trialEndsAt ? { trialEndsAt } : {}),
        ...(hasCustomPrice ? { customPriceCents } : {}),
        ...(hasCustomPrice && condCustomPriceLabel.trim()
          ? { customPriceLabel: condCustomPriceLabel.trim() }
          : {}),
        ...(customMonthsNum ? { customPriceMonths: customMonthsNum } : {}),
        ...(customPriceEndsAt ? { customPriceEndsAt } : {}),
        isExempt: condIsExempt,
        ...(condIsExempt ? { exemptReason: condExemptReason.trim() } : {}),
        billingDay,
        ...(condBillingStartDate ? { billingStartDate: condBillingStartDate } : {}),
      };

      await updateStoreSubscriptionConditions({
        store: editingStore,
        conditions,
        actorUid,
        actorName,
        reason: condAuditReason.trim() || undefined,
      });
      setEditingStore(null);
      await loadFinanceData();
      onStoresChanged?.();
      setFeedback(`Condições de assinatura de ${editingStore.name} atualizadas e auditadas.`);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Erro ao atualizar condições de assinatura da loja.'
      );
    } finally {
      setSavingCond(false);
    }
  };

  const handleGenerateManualInvoices = async () => {
    if (!periodKey.trim()) return;
    setGeneratingInvoices(true);
    setErrorMsg('');
    setFeedback('');
    try {
      for (const st of stores) {
        await generateStoreManualInvoice({
          store: st,
          periodKey: periodKey.trim(),
          dueDate: invoiceDueDate || undefined,
          orders,
          globalConfig,
          actorUid,
          actorName,
        });
      }
      await loadFinanceData();
      setFeedback(
        `Faturas mensais (${periodKey}) emitidas para ${stores.length} estabelecimento(s) respeitando teste, preço personalizado e isenções.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao emitir faturas mensais.');
    } finally {
      setGeneratingInvoices(false);
    }
  };

  const handleConfirmManualInvoice = async (invoiceId: string) => {
    setErrorMsg('');
    setFeedback('');
    try {
      await confirmPlatformInvoicePayment({
        invoiceId,
        actorUid,
        actorName,
        note: invNote,
      });
      setConfirmingInvId(null);
      setInvNote('');
      await loadFinanceData();
      onStoresChanged?.();
      setFeedback(
        'Fatura confirmada como paga! Loja desbloqueada imediatamente (caso estivesse em carência/bloqueada) e evento gravado em auditoria.'
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao confirmar pagamento da fatura.');
    }
  };

  const handleRunDelinquencyRuler = async () => {
    setRunningRuler(true);
    setErrorMsg('');
    setFeedback('');
    try {
      const updated = await applyDelinquencyRulerToStores({
        stores,
        invoices,
        config: globalConfig,
        actorUid,
        actorName,
      });
      await loadFinanceData();
      onStoresChanged?.();
      setFeedback(
        updated === 0
          ? 'Régua de inadimplência executada: nenhuma loja mudou de faixa.'
          : `Régua de inadimplência aplicada: ${updated} loja(s) atualizada(s) conforme dias de atraso.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao aplicar régua de inadimplência.');
    } finally {
      setRunningRuler(false);
    }
  };

  const handleCreatePlatformCoupon = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingCp(true);
    setErrorMsg('');
    setFeedback('');
    try {
      await saveCoupon(
        {
          scope: 'platform',
          storeId: 'platform',
          code: normalizeCouponCode(cpCode),
          title: cpTitle.trim() || `Cupom Plataforma ${normalizeCouponCode(cpCode)}`,
          type: cpType,
          percent: cpType === 'percent' ? Number(cpPercent) || 10 : undefined,
          maxDiscountCents:
            cpType === 'percent' && cpMaxReais ? reaisToCents(cpMaxReais) : undefined,
          valueCents:
            cpType === 'fixed' || cpType === 'shipping_discount'
              ? reaisToCents(cpValueReais)
              : undefined,
          minOrderCents: cpMinReais ? reaisToCents(cpMinReais) : undefined,
          funding: cpFunding,
          platformSplitPercent: cpFunding === 'split' ? Number(cpSplitPct) || 50 : undefined,
          participatingStoreIds: cpSelectedStores.length > 0 ? cpSelectedStores : undefined,
          restoreUsageOnCancel: true,
          active: true,
          createdByUid: actorUid,
        },
        actorUid
      );
      setCpOpen(false);
      setCpTitle('');
      setCpCode(generateCouponCode('ENTREGAVIP'));
      setCpSelectedStores([]);
      await loadFinanceData();
      setFeedback('Cupom da plataforma criado com sucesso.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao salvar cupom global.');
    } finally {
      setSavingCp(false);
    }
  };

  return (
    <div className="space-y-8">
      {/* Header Notice */}
      <div className="p-4 rounded-2xl border border-stone-200 dark:border-stone-800 bg-stone-50 dark:bg-stone-900/60 flex flex-wrap items-center justify-between gap-3 text-xs text-stone-600 dark:text-stone-400">
        <span>
          <strong>Painel de Assinaturas (Cobrança Única Mensal)</strong> · Mensalidade padrão{' '}
          <span className="font-mono font-bold text-stone-900 dark:text-white">
            {formatCentsBRL(globalConfig.mensalidadeCentavos)}
          </span>{' '}
          · Sem comissão por pedido · Recebimento via Pix manual auditado.
        </span>
        <button
          type="button"
          onClick={() => void loadFinanceData()}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 font-semibold text-stone-800 dark:text-stone-200"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Atualizar
        </button>
      </div>

      {feedback && (
        <div className="p-3.5 rounded-2xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/30 text-xs font-semibold text-emerald-800 dark:text-emerald-300">
          {feedback}
        </div>
      )}
      {errorMsg && (
        <div className="p-3.5 rounded-2xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/30 text-xs font-semibold text-red-700 dark:text-red-300">
          {errorMsg}
        </div>
      )}

      {/* Subscriptions KPI Strip (MRR, Status Counts, Pending Proofs, Churn, Informative GMV) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 tabular-nums">
        <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-2xl p-5">
          <p className="text-xs text-stone-500 flex items-center gap-1.5">
            <CreditCard className="w-3.5 h-3.5 text-emerald-600" />
            MRR (Receita Mensal Recorrente)
          </p>
          <p className="font-display text-2xl font-extrabold mt-1 text-emerald-600">
            {formatCentsBRL(subscriptionMetrics.mrrCents)}
          </p>
          <p className="text-[11px] text-stone-500 mt-0.5">
            {subscriptionMetrics.activeCount} loja(s) pagantes ativas
          </p>
        </div>

        <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-2xl p-5">
          <p className="text-xs text-stone-500 flex items-center gap-1.5">
            <StoreIcon className="w-3.5 h-3.5 text-sky-600" />
            Base de Lojas ({subscriptionMetrics.totalStores})
          </p>
          <p className="font-display text-2xl font-extrabold mt-1">
            {subscriptionMetrics.activeCount} ativas · {subscriptionMetrics.trialCount} teste
          </p>
          <p className="text-[11px] text-stone-500 mt-0.5">
            {subscriptionMetrics.exemptCount} isenta(s) · {subscriptionMetrics.delinquentCount}{' '}
            inadimplente(s)
          </p>
        </div>

        <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-2xl p-5">
          <p className="text-xs text-stone-500 flex items-center gap-1.5">
            <BellRing className="w-3.5 h-3.5 text-amber-600" />
            Faturas a Confirmar (Comprovante)
          </p>
          <p className="font-display text-2xl font-extrabold mt-1 text-amber-600">
            {subscriptionMetrics.pendingProofCount}
          </p>
          <p className="text-[11px] text-stone-500 mt-0.5">
            Em aberto: {formatCentsBRL(subscriptionMetrics.openReceivableCents)}
          </p>
        </div>

        <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-2xl p-5">
          <p className="text-xs text-stone-500 flex items-center gap-1.5">
            <TrendingDown className="w-3.5 h-3.5 text-red-600" />
            Churn do Mês
          </p>
          <p className="font-display text-2xl font-extrabold mt-1 text-red-600">
            {subscriptionMetrics.churnThisMonthCount} ({subscriptionMetrics.monthlyChurnRatePercent}%)
          </p>
          <p className="text-[11px] text-stone-500 mt-0.5">
            GMV informativo: {formatCentsBRL(informativeGmv.gmvCents)} ({informativeGmv.ordersCount}{' '}
            ped.)
          </p>
        </div>
      </div>

      {/* Global Flat Monthly Fee & Delinquency Ruler Config */}
      <section className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-lg font-bold flex items-center gap-2">
              <SlidersHorizontal className="w-5 h-5 text-[#EA1D2C]" />
              Mensalidade Única Global & Régua de Inadimplência
            </h2>
            <p className="text-xs text-stone-500">
              Valor padrão em centavos aplicado a todas as lojas sem preço personalizado nem isenção. Comissão por pedido é sempre R$ 0,00.
            </p>
          </div>
          <span className="font-mono text-xs px-2.5 py-1 rounded-lg bg-stone-100 dark:bg-stone-800 text-stone-600 dark:text-stone-300">
            mensalidadeCentavos = {reaisToCents(mensalidadeReais.replace(',', '.'))}
          </span>
        </div>

        <form onSubmit={handleSaveGlobalFlatFee} className="grid sm:grid-cols-2 lg:grid-cols-6 gap-3 items-end text-xs">
          <div>
            <label className="block font-semibold mb-1">Mensalidade padrão (R$)</label>
            <input
              type="number"
              step="0.01"
              min={0}
              required
              value={mensalidadeReais}
              onChange={(e) => setMensalidadeReais(e.target.value)}
              className="w-full px-3 py-2.5 min-h-[42px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 font-mono font-bold"
            />
          </div>
          <div>
            <label className="block font-semibold mb-1">Teste padrão (dias)</label>
            <input
              type="number"
              min={0}
              max={365}
              value={defaultTrialDays}
              onChange={(e) => setDefaultTrialDays(e.target.value)}
              className="w-full px-3 py-2.5 min-h-[42px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 font-mono"
            />
          </div>
          <div>
            <label className="block font-semibold mb-1">Aviso antes venc. (d)</label>
            <input
              type="number"
              min={0}
              max={15}
              value={notifyBeforeDays}
              onChange={(e) => setNotifyBeforeDays(e.target.value)}
              className="w-full px-3 py-2.5 min-h-[42px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 font-mono"
            />
          </div>
          <div>
            <label className="block font-semibold mb-1">Carência (dias)</label>
            <input
              type="number"
              min={1}
              max={30}
              value={graceDays}
              onChange={(e) => setGraceDays(e.target.value)}
              className="w-full px-3 py-2.5 min-h-[42px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 font-mono"
            />
          </div>
          <div>
            <label className="block font-semibold mb-1">Bloqueio após (dias)</label>
            <input
              type="number"
              min={2}
              max={60}
              value={blockDays}
              onChange={(e) => setBlockDays(e.target.value)}
              className="w-full px-3 py-2.5 min-h-[42px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 font-mono"
            />
          </div>
          <button
            type="submit"
            disabled={savingGlobalFee}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 min-h-[42px] rounded-xl bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 font-bold disabled:opacity-50"
          >
            <Save className="w-3.5 h-3.5" />
            {savingGlobalFee ? 'Salvando...' : 'Salvar global'}
          </button>
        </form>
      </section>

      {/* Per-Store Subscription Conditions (Trial, Custom Price, Exempt, Billing Day) */}
      <section className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-6 space-y-4">
        <div>
          <h2 className="font-display text-lg font-bold">
            Condições por Loja ({stores.length})
          </h2>
          <p className="text-xs text-stone-500">
            Configure período de teste, preço personalizado (ex.: preço de fundador por N meses), isenção/cortesia com motivo, dia de vencimento e início da cobrança. Todas as alterações são auditadas.
          </p>
        </div>

        {stores.length === 0 ? (
          <p className="text-xs text-stone-500">Nenhuma loja cadastrada.</p>
        ) : (
          <div className="overflow-x-auto mobile-table-scroll">
            <table className="w-full text-left text-xs tabular-nums min-w-[640px]">
              <thead>
                <tr className="border-b border-stone-200 dark:border-stone-800 text-stone-500">
                  <th className="py-2.5 pr-3">Estabelecimento</th>
                  <th className="py-2.5 pr-3">Status</th>
                  <th className="py-2.5 pr-3">Valor Mensal</th>
                  <th className="py-2.5 pr-3">Condição</th>
                  <th className="py-2.5 pr-3">Dia Venc.</th>
                  <th className="py-2.5 text-right">Ação</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100 dark:divide-stone-800">
                {stores.map((s) => {
                  const charge = resolveStoreMonthlyCharge(s, globalConfig);
                  const stMeta = SUB_STATUS_LABELS[s.subscriptionStatus || 'active'] || SUB_STATUS_LABELS.active;
                  return (
                    <tr key={s.id}>
                      <td className="py-3 pr-3">
                        <Link to={`/r/${s.slug}`} className="font-bold hover:underline">
                          {s.name}
                        </Link>
                        <span className="block font-mono text-[11px] text-stone-500">/r/{s.slug}</span>
                      </td>
                      <td className="py-3 pr-3">
                        <span className={`font-mono font-bold uppercase ${stMeta.cls}`}>
                          {stMeta.label}
                        </span>
                        {s.overdueDays && s.overdueDays > 0 ? (
                          <span className="block text-[10px] text-red-600 font-semibold">
                            {s.overdueDays} dia(s) atraso
                          </span>
                        ) : null}
                      </td>
                      <td className="py-3 pr-3 font-mono font-bold">
                        {formatCentsBRL(charge.amountCents)}
                      </td>
                      <td className="py-3 pr-3 text-stone-600 dark:text-stone-400">
                        {charge.priceLabel}
                        {s.subscription?.exemptReason ? (
                          <span className="block text-[10px] text-violet-600">
                            {s.subscription.exemptReason}
                          </span>
                        ) : null}
                        {charge.source === 'trial' && (s.subscription?.trialEndsAt ?? s.trialEndsAt) ? (
                          <span className="block text-[10px] text-sky-600">
                            Até{' '}
                            {new Date(
                              (s.subscription?.trialEndsAt ?? s.trialEndsAt)!
                            ).toLocaleDateString('pt-BR')}
                          </span>
                        ) : null}
                      </td>
                      <td className="py-3 pr-3 font-mono">
                        Dia {s.subscription?.billingDay ?? 10}
                      </td>
                      <td className="py-3 text-right">
                        <button
                          type="button"
                          onClick={() => openEditConditions(s)}
                          className="px-3 py-1.5 rounded-lg border border-stone-200 dark:border-stone-700 font-semibold hover:bg-stone-50 dark:hover:bg-stone-800"
                        >
                          Editar condições
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Monthly Invoices & Delinquency Ruler */}
      <section className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-bold flex items-center gap-2">
              <Receipt className="w-5 h-5 text-[#EA1D2C]" />
              Faturas Mensais (Pix Manual) & Régua de Inadimplência
            </h2>
            <p className="text-xs text-stone-500">
              Faturas são geradas automaticamente pela Cloud Function agendada (ou sob demanda aqui). Ao confirmar o Pix no extrato, o desbloqueio da loja é imediato.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="month"
              value={periodKey}
              onChange={(e) => setPeriodKey(e.target.value)}
              className="px-3 py-2 min-h-[40px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-xs font-mono"
            />
            <input
              type="date"
              aria-label="Data de vencimento opcional"
              title="Deixe vazio para usar o dia de vencimento individual de cada loja"
              value={invoiceDueDate}
              onChange={(e) => setInvoiceDueDate(e.target.value)}
              className="px-3 py-2 min-h-[40px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-xs font-mono"
            />
            <button
              type="button"
              disabled={generatingInvoices || stores.length === 0}
              onClick={() => void handleGenerateManualInvoices()}
              className="px-4 py-2 min-h-[40px] rounded-xl bg-[#EA1D2C] text-white text-xs font-bold disabled:opacity-50"
            >
              {generatingInvoices ? 'Emitindo...' : 'Gerar faturas do mês'}
            </button>
            <button
              type="button"
              disabled={runningRuler || stores.length === 0}
              onClick={() => void handleRunDelinquencyRuler()}
              className="px-4 py-2 min-h-[40px] rounded-xl border border-amber-400 text-amber-700 dark:text-amber-300 text-xs font-bold disabled:opacity-50"
            >
              {runningRuler ? 'Aplicando...' : 'Executar régua'}
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          {(
            [
              { id: 'all', label: `Todas (${invoices.length})` },
              {
                id: 'a_confirmar',
                label: `A confirmar (${subscriptionMetrics.pendingProofCount})`,
              },
              { id: 'aberta', label: 'Abertas' },
              { id: 'vencida', label: 'Vencidas' },
              { id: 'paga', label: 'Pagas' },
              { id: 'isenta', label: 'Isentas' },
            ] as const
          ).map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setInvoiceFilter(f.id)}
              className={`px-3 py-1.5 rounded-xl font-semibold border ${
                invoiceFilter === f.id
                  ? 'border-[#EA1D2C] bg-red-50/70 dark:bg-red-950/30 text-[#EA1D2C]'
                  : 'border-stone-200 dark:border-stone-700 text-stone-500'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        {filteredInvoices.length === 0 ? (
          <p className="text-xs text-stone-500 py-4">Nenhuma fatura encontrada para este filtro.</p>
        ) : (
          <div className="overflow-x-auto mobile-table-scroll">
            <table className="w-full text-left text-xs tabular-nums min-w-[680px]">
              <thead>
                <tr className="border-b border-stone-200 dark:border-stone-800 text-stone-500">
                  <th className="py-2.5 pr-3">Competência</th>
                  <th className="py-2.5 pr-3">Loja</th>
                  <th className="py-2.5 pr-3">Condição</th>
                  <th className="py-2.5 pr-3">Vencimento</th>
                  <th className="py-2.5 pr-3">Valor</th>
                  <th className="py-2.5 pr-3">Status</th>
                  <th className="py-2.5 text-right">Ação</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100 dark:divide-stone-800">
                {filteredInvoices.map((inv) => {
                  const amountCents = inv.amountCents ?? inv.totalDueCents;
                  return (
                    <tr key={inv.id}>
                      <td className="py-3 pr-3 font-mono font-bold">{inv.periodKey}</td>
                      <td className="py-3 pr-3">
                        <span className="font-semibold">{inv.storeName}</span>
                        {inv.proofNotifiedAt &&
                          (inv.status === 'aberta' || inv.status === 'vencida') && (
                            <span className="block text-[10px] font-bold text-amber-600">
                              Comprovante avisado via WhatsApp
                            </span>
                          )}
                      </td>
                      <td className="py-3 pr-3 text-stone-500">
                        {inv.priceLabel || 'Mensalidade padrão'}
                      </td>
                      <td className="py-3 pr-3 font-mono">{inv.dueDate}</td>
                      <td className="py-3 pr-3 font-mono font-bold">
                        {formatCentsBRL(amountCents)}
                      </td>
                      <td className="py-3 pr-3">
                        <span
                          className={`font-mono font-bold uppercase ${
                            inv.status === 'paga'
                              ? 'text-emerald-600'
                              : inv.status === 'vencida'
                                ? 'text-red-600'
                                : inv.status === 'isenta'
                                  ? 'text-violet-600'
                                  : 'text-amber-600'
                          }`}
                        >
                          {inv.status}
                        </span>
                      </td>
                      <td className="py-3 text-right">
                        {inv.status === 'aberta' || inv.status === 'vencida' ? (
                          confirmingInvId === inv.id ? (
                            <div className="inline-flex items-center gap-1.5">
                              <input
                                type="text"
                                value={invNote}
                                onChange={(e) => setInvNote(e.target.value)}
                                placeholder="Observação / ID Pix"
                                className="px-2 py-1 rounded-lg border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-950 text-xs"
                              />
                              <button
                                type="button"
                                onClick={() => void handleConfirmManualInvoice(inv.id)}
                                className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-semibold"
                              >
                                Confirmar
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmingInvId(null)}
                                className="px-2 py-1 rounded-lg border border-stone-300 text-stone-500"
                              >
                                ×
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmingInvId(inv.id)}
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 text-white font-semibold"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              Confirmar pagamento
                            </button>
                          )
                        ) : inv.status === 'isenta' ? (
                          <span className="inline-flex items-center gap-1 text-violet-600 font-semibold">
                            <Gift className="w-3.5 h-3.5" />
                            Isenta
                          </span>
                        ) : (
                          <span className="text-stone-400">
                            {inv.paidAt ? new Date(inv.paidAt).toLocaleDateString('pt-BR') : 'Paga'}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Informative GMV Ranking by Store (no commission charged) */}
      <section className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-display text-lg font-bold flex items-center gap-2">
            <Award className="w-5 h-5 text-[#EA1D2C]" />
            Volume de Pedidos por Estabelecimento (GMV Informativo)
          </h2>
          <span className="text-xs font-mono text-stone-500">
            Total GMV: {formatCentsBRL(informativeGmv.gmvCents)} · 0% comissão
          </span>
        </div>
        {informativeGmv.storeRanking.length === 0 ? (
          <p className="text-xs text-stone-500">Sem pedidos contabilizados até o momento.</p>
        ) : (
          <div className="overflow-x-auto mobile-table-scroll">
            <table className="w-full text-left text-xs sm:text-sm tabular-nums min-w-[540px]">
              <thead>
                <tr className="border-b border-stone-200 dark:border-stone-800 text-stone-500">
                  <th className="py-2.5 pr-4 font-semibold">#</th>
                  <th className="py-2.5 pr-4 font-semibold">Estabelecimento</th>
                  <th className="py-2.5 pr-4 font-semibold">Assinatura</th>
                  <th className="py-2.5 pr-4 font-semibold">Pedidos</th>
                  <th className="py-2.5 font-semibold">GMV Informativo</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100 dark:divide-stone-800">
                {informativeGmv.storeRanking.map((row, idx) => (
                  <tr key={row.storeId}>
                    <td className="py-3 pr-4 font-mono text-stone-500">{idx + 1}</td>
                    <td className="py-3 pr-4">
                      <Link to={`/r/${row.slug}`} className="font-bold hover:underline">
                        {row.storeName}
                      </Link>
                    </td>
                    <td className="py-3 pr-4 uppercase font-mono text-xs">
                      {SUB_STATUS_LABELS[row.subscriptionStatus]?.label || row.subscriptionStatus}
                    </td>
                    <td className="py-3 pr-4 font-mono">{row.ordersCount}</td>
                    <td className="py-3 font-mono font-bold">{formatCentsBRL(row.gmvCents)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Platform-wide Coupons */}
      <section className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-bold flex items-center gap-2">
              <Tag className="w-5 h-5 text-[#EA1D2C]" />
              Cupons Globais da Plataforma
            </h2>
            <p className="text-xs text-stone-500">
              Campanhas válidas em todas as lojas ou em estabelecimentos participantes.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setCpOpen((o) => !o)}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 min-h-[42px] rounded-xl bg-[#EA1D2C] text-white text-xs font-bold"
          >
            <Plus className="w-4 h-4" />
            {cpOpen ? 'Fechar formulário' : 'Novo cupom da plataforma'}
          </button>
        </div>

        {cpOpen && (
          <form
            onSubmit={handleCreatePlatformCoupon}
            className="p-5 rounded-2xl border border-stone-200 dark:border-stone-800 bg-stone-50/70 dark:bg-stone-950/50 space-y-4"
          >
            <div className="grid sm:grid-cols-3 gap-3 text-xs">
              <div>
                <label className="block font-semibold mb-1">Código *</label>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    required
                    value={cpCode}
                    onChange={(e) => setCpCode(normalizeCouponCode(e.target.value))}
                    className="flex-1 px-3 py-2 rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 font-mono uppercase font-bold"
                  />
                  <button
                    type="button"
                    onClick={() => setCpCode(generateCouponCode('VIP'))}
                    className="px-2.5 py-2 rounded-xl border border-stone-200 dark:border-stone-700 font-semibold"
                  >
                    Gerar
                  </button>
                </div>
              </div>
              <div className="sm:col-span-2">
                <label className="block font-semibold mb-1">Título da campanha *</label>
                <input
                  type="text"
                  required
                  value={cpTitle}
                  onChange={(e) => setCpTitle(e.target.value)}
                  placeholder="Ex.: Semana do Delivery · 15% OFF"
                  className="w-full px-3 py-2 rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900"
                />
              </div>
            </div>

            <div className="grid sm:grid-cols-4 gap-3 text-xs">
              <div>
                <label className="block font-semibold mb-1">Tipo</label>
                <select
                  value={cpType}
                  onChange={(e) => setCpType(e.target.value as CouponType)}
                  className="w-full px-3 py-2 rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900"
                >
                  <option value="percent">Percentual (%)</option>
                  <option value="fixed">Valor fixo (R$)</option>
                  <option value="free_shipping">Frete grátis</option>
                  <option value="shipping_discount">Desconto no frete (R$)</option>
                </select>
              </div>
              {cpType === 'percent' ? (
                <>
                  <div>
                    <label className="block font-semibold mb-1">Percentual (%)</label>
                    <input
                      type="number"
                      min={1}
                      max={100}
                      value={cpPercent}
                      onChange={(e) => setCpPercent(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Teto desconto (R$)</label>
                    <input
                      type="number"
                      step="0.01"
                      value={cpMaxReais}
                      onChange={(e) => setCpMaxReais(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 font-mono"
                    />
                  </div>
                </>
              ) : cpType !== 'free_shipping' ? (
                <div>
                  <label className="block font-semibold mb-1">Valor desconto (R$)</label>
                  <input
                    type="number"
                    step="0.01"
                    value={cpValueReais}
                    onChange={(e) => setCpValueReais(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 font-mono"
                  />
                </div>
              ) : null}
              <div>
                <label className="block font-semibold mb-1">Pedido mínimo (R$)</label>
                <input
                  type="number"
                  step="0.01"
                  value={cpMinReais}
                  onChange={(e) => setCpMinReais(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 font-mono"
                />
              </div>
            </div>

            <div className="grid sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-semibold mb-1">Quem custeia o desconto</label>
                <select
                  value={cpFunding}
                  onChange={(e) => setCpFunding(e.target.value as CouponFunding)}
                  className="w-full px-3 py-2 rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900"
                >
                  <option value="platform">100% Plataforma</option>
                  <option value="split">Rateado (Plataforma + Loja)</option>
                  <option value="store">100% Loja participante</option>
                </select>
              </div>
              {cpFunding === 'split' && (
                <div>
                  <label className="block font-semibold mb-1">% custeado pela plataforma</label>
                  <input
                    type="number"
                    min={1}
                    max={99}
                    value={cpSplitPct}
                    onChange={(e) => setCpSplitPct(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 font-mono"
                  />
                </div>
              )}
            </div>

            {stores.length > 0 && (
              <div className="text-xs space-y-1.5">
                <p className="font-semibold">
                  Lojas participantes (deixe todas desmarcadas para valer em todo o marketplace)
                </p>
                <div className="flex flex-wrap gap-2">
                  {stores.map((s) => {
                    const checked = cpSelectedStores.includes(s.id);
                    return (
                      <label
                        key={s.id}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border cursor-pointer ${
                          checked
                            ? 'border-[#EA1D2C] bg-red-50/70 dark:bg-red-950/30 font-semibold'
                            : 'border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) =>
                            setCpSelectedStores((prev) =>
                              e.target.checked
                                ? [...prev, s.id]
                                : prev.filter((id) => id !== s.id)
                            )
                          }
                          className="accent-[#EA1D2C]"
                        />
                        {s.name}
                      </label>
                    );
                  })}
                </div>
              </div>
            )}

            <button
              type="submit"
              disabled={savingCp}
              className="px-5 py-2.5 min-h-[42px] rounded-xl bg-[#EA1D2C] text-white text-xs font-bold disabled:opacity-50"
            >
              {savingCp ? 'Salvando...' : 'Publicar cupom global'}
            </button>
          </form>
        )}

        {platformCoupons.length === 0 ? (
          <p className="text-xs text-stone-500">Nenhum cupom global cadastrado.</p>
        ) : (
          <div className="grid sm:grid-cols-2 gap-3">
            {platformCoupons.map((c) => (
              <div
                key={c.id}
                className="p-4 rounded-2xl border border-stone-200 dark:border-stone-800 flex items-start justify-between gap-3"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-sm font-extrabold text-[#EA1D2C]">
                      {c.code}
                    </span>
                    <span
                      className={`text-[10px] font-mono font-bold ${
                        c.active ? 'text-emerald-600' : 'text-stone-400'
                      }`}
                    >
                      {c.active ? 'ATIVO' : 'PAUSADO'}
                    </span>
                  </div>
                  <p className="text-xs font-semibold truncate">{c.title}</p>
                  <p className="text-[11px] text-stone-500 tabular-nums">
                    Custeio:{' '}
                    {c.funding === 'platform'
                      ? 'Plataforma'
                      : c.funding === 'split'
                        ? `Rateio ${c.platformSplitPercent ?? 50}% plat.`
                        : 'Lojas'}{' '}
                    · Usos: {c.usedCount}
                    {c.usageLimitTotal ? `/${c.usageLimitTotal}` : ''}
                  </p>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    aria-label={c.active ? 'Pausar cupom' : 'Ativar cupom'}
                    onClick={() => void toggleCouponActive(c.id, !c.active).then(loadFinanceData)}
                    className="p-2 rounded-xl border border-stone-200 dark:border-stone-700 hover:bg-stone-50 dark:hover:bg-stone-800"
                  >
                    {c.active ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                  </button>
                  <button
                    type="button"
                    aria-label="Excluir cupom"
                    onClick={() => void softDeleteCoupon(c.id).then(loadFinanceData)}
                    className="p-2 rounded-xl border border-stone-200 dark:border-stone-700 text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Per-Store Subscription Conditions Modal */}
      {editingStore && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-black/50 flex items-center max-md:items-end justify-center p-4 max-md:p-0"
        >
          <form
            onSubmit={handleSaveStoreConditions}
            className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl max-md:rounded-b-none p-6 max-md:p-4 max-md:pb-[calc(1.5rem+env(safe-area-inset-bottom,0px))] w-full max-w-xl max-h-[90vh] max-md:max-h-[92dvh] overflow-y-auto overscroll-contain space-y-4 text-xs"
          >
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="font-display text-lg font-bold">
                  Condições de Assinatura · {editingStore.name}
                </h3>
                <p className="text-stone-500">
                  Mensalidade padrão global: {formatCentsBRL(globalConfig.mensalidadeCentavos)}/mês
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingStore(null)}
                aria-label="Fechar"
                className="p-2 min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-xl hover:bg-stone-100 dark:hover:bg-stone-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold mb-1">Período de teste (dias)</label>
                <input
                  type="number"
                  min={0}
                  max={365}
                  value={condTrialDays}
                  onChange={(e) => setCondTrialDays(e.target.value)}
                  className="w-full px-3 py-2 min-h-[40px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 font-mono"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Fim do teste (data opcional)</label>
                <input
                  type="date"
                  value={condTrialEndDate}
                  onChange={(e) => setCondTrialEndDate(e.target.value)}
                  className="w-full px-3 py-2 min-h-[40px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 font-mono"
                />
              </div>
            </div>

            <div className="p-4 rounded-2xl border border-stone-200 dark:border-stone-800 bg-stone-50/70 dark:bg-stone-950/50 space-y-3">
              <p className="font-bold">Preço personalizado da loja (opcional)</p>
              <div className="grid sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold mb-1">Valor mensal (R$)</label>
                  <input
                    type="number"
                    step="0.01"
                    min={0}
                    value={condCustomPriceReais}
                    onChange={(e) => setCondCustomPriceReais(e.target.value)}
                    placeholder="Ex.: 39.90"
                    className="w-full px-3 py-2 min-h-[40px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Rótulo</label>
                  <input
                    type="text"
                    value={condCustomPriceLabel}
                    onChange={(e) => setCondCustomPriceLabel(e.target.value)}
                    placeholder="Ex.: Preço de fundador"
                    className="w-full px-3 py-2 min-h-[40px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Por quantos meses</label>
                  <input
                    type="number"
                    min={1}
                    max={60}
                    value={condCustomPriceMonths}
                    onChange={(e) => setCondCustomPriceMonths(e.target.value)}
                    placeholder="Vazio = fixo"
                    className="w-full px-3 py-2 min-h-[40px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 font-mono"
                  />
                </div>
              </div>
            </div>

            <div className="p-4 rounded-2xl border border-violet-200 dark:border-violet-900 bg-violet-50/40 dark:bg-violet-950/20 space-y-3">
              <label className="flex items-center gap-2 font-bold cursor-pointer">
                <input
                  type="checkbox"
                  checked={condIsExempt}
                  onChange={(e) => setCondIsExempt(e.target.checked)}
                  className="w-4 h-4 accent-[#EA1D2C]"
                />
                Conceder isenção / cortesia (R$ 0,00)
              </label>
              {condIsExempt && (
                <div>
                  <label className="block font-semibold mb-1">Motivo da isenção *</label>
                  <input
                    type="text"
                    required
                    value={condExemptReason}
                    onChange={(e) => setCondExemptReason(e.target.value)}
                    placeholder="Ex.: Parceiro piloto inaugural / ação comercial"
                    className="w-full px-3 py-2 min-h-[40px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900"
                  />
                </div>
              )}
            </div>

            <div className="grid sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold mb-1">Dia de vencimento (1 a 28)</label>
                <input
                  type="number"
                  min={1}
                  max={28}
                  value={condBillingDay}
                  onChange={(e) => setCondBillingDay(e.target.value)}
                  className="w-full px-3 py-2 min-h-[40px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 font-mono"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Início da cobrança (opcional)</label>
                <input
                  type="date"
                  value={condBillingStartDate}
                  onChange={(e) => setCondBillingStartDate(e.target.value)}
                  className="w-full px-3 py-2 min-h-[40px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 font-mono"
                />
              </div>
            </div>

            <div>
              <label className="block font-semibold mb-1">Justificativa para auditoria (opcional)</label>
              <input
                type="text"
                value={condAuditReason}
                onChange={(e) => setCondAuditReason(e.target.value)}
                placeholder="Ex.: Acordo comercial de lançamento"
                className="w-full px-3 py-2 min-h-[40px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingStore(null)}
                className="px-4 py-2.5 min-h-[42px] rounded-xl border border-stone-200 dark:border-stone-700 font-semibold"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={savingCond}
                className="px-5 py-2.5 min-h-[42px] rounded-xl bg-[#EA1D2C] text-white font-bold disabled:opacity-50"
              >
                {savingCond ? 'Salvando...' : 'Salvar condições'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
