import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { collection, doc, getDocs, limit, query, serverTimestamp, updateDoc, where } from 'firebase/firestore';
import {
  AlertTriangle,
  ArrowDownCircle,
  ArrowUpCircle,
  Bike,
  CheckCircle2,
  CloudRain,
  Download,
  Lock,
  Plus,
  Printer,
  Receipt,
  RefreshCw,
  Unlock,
  Wallet,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { db } from '../../lib/firebase';
import {
  addCashMovement,
  cancelFinancialEntry,
  closeCashRegister,
  createExpenseCategory,
  createFinancialEntry,
  getOrderEffectiveMillis,
  getOrderFinancialSnapshotCents,
  listCashRegisters,
  listCourierPayoutBatches,
  listExpenseCategories,
  listFinancialEntries,
  listStoreOrdersForFinance,
  markFinancialEntryPaid,
  openCashRegister,
  settleCourierPayoutBatch,
} from '../../lib/financialService';
import {
  centsToReais,
  exportRowsToCsv,
  formatCentsBRL,
  reaisToCents,
} from '../../lib/money';
import {
  CashRegisterSession,
  Courier,
  CourierPayoutBatch,
  ExpenseCategory,
  FinancialEntry,
  FinancialEntryType,
  Order,
  PaymentMethod,
  Store,
} from '../../types/domain';

interface FinancialDashboardPanelProps {
  store: Store;
  onStoreUpdated?: () => Promise<void>;
}

type PeriodPreset = 'today' | '7d' | '30d' | 'month' | 'custom';
type FinanceTab = 'overview' | 'entries' | 'cash' | 'couriers' | 'statement';

const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  PIX_MANUAL: 'Pix (manual)',
  DINHEIRO: 'Dinheiro',
  CARTAO_NA_ENTREGA: 'Cartão na entrega',
};

function deltaBadge(current: number, prev: number): string | null {
  if (prev === 0 && current === 0) return null;
  if (prev === 0) return '+100%';
  const pct = Math.round(((current - prev) / Math.abs(prev)) * 100);
  return `${pct >= 0 ? '+' : ''}${pct}%`;
}

export function FinancialDashboardPanel({ store, onStoreUpdated }: FinancialDashboardPanelProps) {
  const { firebaseUser, profile, hasPermission } = useAuth();

  const canViewRevenue = hasPermission('viewRevenue');
  const canViewCosts = hasPermission('viewCosts');
  const canManageExpenses = hasPermission('manageExpenses');
  const canCloseCash = hasPermission('closeCashRegister');
  const canManagePayouts = hasPermission('managePayouts');
  const canExport = hasPermission('exportFinancial');

  const [tab, setTab] = useState<FinanceTab>('overview');
  const [period, setPeriod] = useState<PeriodPreset>('30d');
  const [customStart, setCustomStart] = useState(() =>
    new Date(Date.now() - 14 * 86_400_000).toISOString().slice(0, 10)
  );
  const [customEnd, setCustomEnd] = useState(() => new Date().toISOString().slice(0, 10));

  const [loading, setLoading] = useState(true);
  const [orders, setOrders] = useState<Order[]>([]);
  const [entries, setEntries] = useState<FinancialEntry[]>([]);
  const [categories, setCategories] = useState<ExpenseCategory[]>([]);
  const [cashSessions, setCashSessions] = useState<CashRegisterSession[]>([]);
  const [payoutBatches, setPayoutBatches] = useState<CourierPayoutBatch[]>([]);
  const [couriers, setCouriers] = useState<Courier[]>([]);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);

  // Entry form
  const [showEntryModal, setShowEntryModal] = useState(false);
  const [entryType, setEntryType] = useState<FinancialEntryType>('payable');
  const [entryCatId, setEntryCatId] = useState('');
  const [entryDesc, setEntryDesc] = useState('');
  const [entryAmount, setEntryAmount] = useState('');
  const [entryDueDate, setEntryDueDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [entryPaidNow, setEntryPaidNow] = useState(false);
  const [entryRecurrence, setEntryRecurrence] = useState<'none' | 'weekly' | 'monthly'>('none');
  const [newCategoryName, setNewCategoryName] = useState('');

  // Cash register modals
  const [openingReais, setOpeningReais] = useState('150,00');
  const [movType, setMovType] = useState<'sangria' | 'suprimento'>('sangria');
  const [movReais, setMovReais] = useState('');
  const [movReason, setMovReason] = useState('');
  const [closingModal, setClosingModal] = useState(false);
  const [countedByMethodReais, setCountedByMethodReais] = useState<Record<string, string>>({
    DINHEIRO: '0',
    PIX_MANUAL: '0',
    CARTAO_NA_ENTREGA: '0',
  });
  const [closingNotes, setClosingNotes] = useState('');

  // Courier bonus config
  const [rainActive, setRainActive] = useState(Boolean(store.rainModeActive));
  const [rainBonusReais, setRainBonusReais] = useState(
    store.courierRainBonusCents ? String(centsToReais(store.courierRainBonusCents)) : '2'
  );
  const [peakBonusReais, setPeakBonusReais] = useState(
    store.courierPeakBonusCents ? String(centsToReais(store.courierPeakBonusCents)) : '1.5'
  );
  const [peakStart, setPeakStart] = useState(store.peakHoursStart || '19:00');
  const [peakEnd, setPeakEnd] = useState(store.peakHoursEnd || '22:00');
  const [savingBonus, setSavingBonus] = useState(false);

  const actorUid = firebaseUser?.uid || 'staff';
  const actorName = profile?.displayName || firebaseUser?.email || 'Equipe';

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [oList, eList, catList, cashList, batchList, cSnap] = await Promise.all([
        listStoreOrdersForFinance(store.id, 350),
        listFinancialEntries(store.id).catch(() => []),
        listExpenseCategories(store.id).catch(() => []),
        listCashRegisters(store.id).catch(() => []),
        listCourierPayoutBatches(store.id).catch(() => []),
        getDocs(query(collection(db, 'couriers'), limit(80))).catch(() => null),
      ]);
      setOrders(oList);
      setEntries(eList);
      setCategories(catList);
      setCashSessions(cashList);
      setPayoutBatches(batchList);
      setCouriers(cSnap ? cSnap.docs.map((d) => d.data() as Courier) : []);
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Erro ao carregar dados financeiros.',
      });
    } finally {
      setLoading(false);
    }
  }, [store.id]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  // Period bounds + previous period bounds
  const bounds = useMemo(() => {
    const now = new Date();
    const endOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999).getTime();
    let startMs = 0;
    let endMs = endOfToday;

    if (period === 'today') {
      startMs = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0).getTime();
    } else if (period === '7d') {
      startMs = endOfToday - 7 * 86_400_000 + 1;
    } else if (period === '30d') {
      startMs = endOfToday - 30 * 86_400_000 + 1;
    } else if (period === 'month') {
      startMs = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0).getTime();
    } else {
      startMs = new Date(`${customStart}T00:00:00`).getTime() || endOfToday - 14 * 86_400_000;
      endMs = new Date(`${customEnd}T23:59:59`).getTime() || endOfToday;
    }

    const span = Math.max(86_400_000, endMs - startMs + 1);
    return { startMs, endMs, prevStartMs: startMs - span, prevEndMs: startMs - 1 };
  }, [period, customStart, customEnd]);

  const periodOrders = useMemo(
    () =>
      orders.filter((o) => {
        const ms = getOrderEffectiveMillis(o);
        return ms >= bounds.startMs && ms <= bounds.endMs;
      }),
    [orders, bounds]
  );

  const prevPeriodOrders = useMemo(
    () =>
      orders.filter((o) => {
        const ms = getOrderEffectiveMillis(o);
        return ms >= bounds.prevStartMs && ms <= bounds.prevEndMs;
      }),
    [orders, bounds]
  );

  const kpis = useMemo(() => {
    const compute = (list: Order[]) => {
      const valid = list.filter((o) => o.status !== 'CANCELADO');
      const cancelled = list.filter((o) => o.status === 'CANCELADO');
      let grossCents = 0;
      let discountCents = 0;
      let deliveryFeeCents = 0;
      let netAfterDiscCents = 0;
      let commissionCents = 0;
      let courierPayoutCents = 0;
      let refundedCents = 0;
      let storeNetCents = 0;

      for (const o of valid) {
        const s = getOrderFinancialSnapshotCents(o, store);
        grossCents += s.subtotalCents + s.deliveryFeeOriginalCents + s.serviceFeeCents;
        discountCents += s.totalDiscountCents;
        deliveryFeeCents += s.deliveryFeeChargedCents;
        netAfterDiscCents += s.totalCents;
        commissionCents += s.platformCommissionCents;
        courierPayoutCents += s.courierPayoutCents;
        refundedCents += s.refundedCents || 0;
        storeNetCents += s.storeNetCents - (s.refundedCents || 0);
      }
      const cancelledCents = cancelled.reduce(
        (sum, o) => sum + getOrderFinancialSnapshotCents(o, store).totalCents,
        0
      );
      const avgTicketCents = valid.length > 0 ? Math.round(netAfterDiscCents / valid.length) : 0;

      return {
        validCount: valid.length,
        cancelledCount: cancelled.length,
        grossCents,
        discountCents,
        deliveryFeeCents,
        netAfterDiscCents,
        avgTicketCents,
        commissionCents,
        courierPayoutCents,
        refundedCents,
        cancelledCents,
        storeNetCents,
      };
    };

    const current = compute(periodOrders);
    const prev = compute(prevPeriodOrders);

    // Period manual expenses (payables not already counted as courier_payout/refund)
    const manualExpensesCents = entries
      .filter((e) => {
        if (e.type !== 'payable' || e.status === 'cancelled') return false;
        if (e.source === 'courier_payout' || e.source === 'refund') return false;
        const dMs = new Date(`${e.dueDate}T12:00:00`).getTime();
        return dMs >= bounds.startMs && dMs <= bounds.endMs;
      })
      .reduce((s, e) => s + e.amountCents, 0);

    const estimatedProfitCents = current.storeNetCents - manualExpensesCents;

    return { current, prev, manualExpensesCents, estimatedProfitCents };
  }, [periodOrders, prevPeriodOrders, store, entries, bounds]);

  // Charts datasets
  const charts = useMemo(() => {
    const valid = periodOrders.filter((o) => o.status !== 'CANCELADO');

    // 1. Daily revenue (last 14 buckets or span days capped at 30)
    const dailyMap = new Map<string, { label: string; cents: number; count: number }>();
    for (const o of valid) {
      const d = new Date(getOrderEffectiveMillis(o));
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
        d.getDate()
      ).padStart(2, '0')}`;
      const label = `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`;
      const snap = getOrderFinancialSnapshotCents(o, store);
      const cur = dailyMap.get(key) || { label, cents: 0, count: 0 };
      cur.cents += snap.totalCents;
      cur.count += 1;
      dailyMap.set(key, cur);
    }
    const dailySeries = Array.from(dailyMap.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(-15)
      .map(([key, v]) => ({ key, ...v, avgCents: v.count > 0 ? Math.round(v.cents / v.count) : 0 }));

    // 2. Orders by hour (0..23 grouped into 2h slots for crisp mobile readability)
    const hourBuckets = Array.from({ length: 12 }, (_, idx) => ({
      label: `${String(idx * 2).padStart(2, '0')}h`,
      count: 0,
    }));
    const weekdayCounts = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'].map((label) => ({
      label,
      count: 0,
    }));
    for (const o of valid) {
      const d = new Date(getOrderEffectiveMillis(o));
      hourBuckets[Math.floor(d.getHours() / 2)].count += 1;
      weekdayCounts[d.getDay()].count += 1;
    }

    // 3. Payment methods
    const pmMap = new Map<PaymentMethod, { count: number; cents: number }>();
    for (const o of valid) {
      const cur = pmMap.get(o.paymentMethod) || { count: 0, cents: 0 };
      cur.count += 1;
      cur.cents += getOrderFinancialSnapshotCents(o, store).totalCents;
      pmMap.set(o.paymentMethod, cur);
    }
    const totalValidCents = Math.max(1, kpis.current.netAfterDiscCents);
    const paymentBreakdown = (['PIX_MANUAL', 'DINHEIRO', 'CARTAO_NA_ENTREGA'] as PaymentMethod[]).map(
      (pm) => {
        const v = pmMap.get(pm) || { count: 0, cents: 0 };
        return {
          method: pm,
          label: PAYMENT_METHOD_LABELS[pm],
          count: v.count,
          cents: v.cents,
          pct: Math.round((v.cents / totalValidCents) * 100),
        };
      }
    );

    // 4. Delivery vs Pickup
    const deliveryOrders = valid.filter((o) => o.deliveryType === 'delivery').length;
    const pickupOrders = valid.filter((o) => o.deliveryType === 'pickup').length;

    // 5. Top 10 Products & Top Categories
    const prodMap = new Map<string, { name: string; qty: number; cents: number }>();
    const catMap = new Map<string, { name: string; qty: number; cents: number }>();
    for (const o of valid) {
      for (const it of o.items) {
        const pCur = prodMap.get(it.name) || { name: it.name, qty: 0, cents: 0 };
        pCur.qty += it.quantity;
        pCur.cents += reaisToCents(it.lineTotal);
        prodMap.set(it.name, pCur);

        const cKey = it.categoryId || 'geral';
        const cCur = catMap.get(cKey) || { name: cKey, qty: 0, cents: 0 };
        cCur.qty += it.quantity;
        cCur.cents += reaisToCents(it.lineTotal);
        catMap.set(cKey, cCur);
      }
    }
    const topProducts = Array.from(prodMap.values())
      .sort((a, b) => b.cents - a.cents)
      .slice(0, 10);
    const topCategories = Array.from(catMap.values())
      .sort((a, b) => b.cents - a.cents)
      .slice(0, 6);

    return {
      dailySeries,
      hourBuckets,
      weekdayCounts,
      paymentBreakdown,
      deliveryOrders,
      pickupOrders,
      topProducts,
      topCategories,
    };
  }, [periodOrders, store, kpis.current.netAfterDiscCents]);

  // Active cash register for this operator
  const myOpenSession = useMemo(
    () => cashSessions.find((s) => s.status === 'open' && s.operatorUid === actorUid) || null,
    [cashSessions, actorUid]
  );

  // Expected cash session totals since openedAt
  const openSessionExpected = useMemo(() => {
    if (!myOpenSession) return null;
    const sessionOrders = orders.filter(
      (o) => o.status !== 'CANCELADO' && getOrderEffectiveMillis(o) >= myOpenSession.openedAt
    );
    const byMethod: Record<string, number> = {
      DINHEIRO: myOpenSession.openingBalanceCents,
      PIX_MANUAL: 0,
      CARTAO_NA_ENTREGA: 0,
    };
    for (const o of sessionOrders) {
      const s = getOrderFinancialSnapshotCents(o, store);
      byMethod[o.paymentMethod] = (byMethod[o.paymentMethod] || 0) + s.totalCents;
    }
    for (const mov of myOpenSession.movements || []) {
      if (mov.type === 'suprimento') byMethod.DINHEIRO += mov.amountCents;
      else byMethod.DINHEIRO = Math.max(0, byMethod.DINHEIRO - mov.amountCents);
    }
    return byMethod;
  }, [myOpenSession, orders, store]);

  // Courier pending payouts & cash debt offset
  const courierSettlementRows = useMemo(() => {
    const map = new Map<
      string,
      {
        courierId: string;
        courierName: string;
        pixKey?: string;
        pendingOrders: Order[];
        grossPayoutCents: number;
        cashCollectedCents: number;
      }
    >();

    for (const o of orders) {
      if (o.status !== 'ENTREGUE' || !o.courierId || o.courierPayoutStatus === 'paid') continue;
      const snap = getOrderFinancialSnapshotCents(o, store);
      const payoutCents = snap.courierPayoutCents || reaisToCents(o.courierPayout || 0);
      const cur = map.get(o.courierId) || {
        courierId: o.courierId,
        courierName: o.courierName || 'Entregador',
        pendingOrders: [],
        grossPayoutCents: 0,
        cashCollectedCents: 0,
      };
      cur.pendingOrders.push(o);
      cur.grossPayoutCents += payoutCents;
      if (o.paymentMethod === 'DINHEIRO' && !o.cashCollectedReconciled) {
        cur.cashCollectedCents += snap.totalCents;
      }
      map.set(o.courierId, cur);
    }
    return Array.from(map.values());
  }, [orders, store]);

  const handleSaveEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    const amountCents = reaisToCents(Number(entryAmount.replace(',', '.')));
    if (amountCents <= 0) {
      setFeedback({ type: 'error', text: 'Informe um valor positivo.' });
      return;
    }
    const cat = categories.find((c) => c.id === entryCatId);
    try {
      await createFinancialEntry(
        {
          storeId: store.id,
          type: entryType,
          source: 'manual',
          categoryId: cat?.id || 'cat_general',
          categoryName: cat?.name || (entryType === 'payable' ? 'Despesas Gerais' : 'Outras Receitas'),
          description: entryDesc.trim(),
          amountCents,
          dueDate: entryDueDate,
          status: entryPaidNow ? 'paid' : 'pending',
          ...(entryPaidNow ? { paidAt: Date.now() } : {}),
          recurrence: entryRecurrence,
          createdByUid: actorUid,
        },
        actorUid,
        actorName
      );
      setShowEntryModal(false);
      setEntryDesc('');
      setEntryAmount('');
      setFeedback({ type: 'ok', text: 'Lançamento financeiro registrado.' });
      await loadAll();
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'Erro ao salvar lançamento.' });
    }
  };

  const handleAddCategory = async () => {
    if (newCategoryName.trim().length < 2) return;
    await createExpenseCategory(store.id, newCategoryName.trim(), entryType);
    setNewCategoryName('');
    await loadAll();
  };

  const handleSaveBonusConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingBonus(true);
    setFeedback(null);
    try {
      await updateDoc(doc(db, 'stores', store.id), {
        rainModeActive: rainActive,
        courierRainBonusCents: reaisToCents(Number(rainBonusReais.replace(',', '.')) || 0),
        courierPeakBonusCents: reaisToCents(Number(peakBonusReais.replace(',', '.')) || 0),
        peakHoursStart: peakStart,
        peakHoursEnd: peakEnd,
        updatedAt: serverTimestamp(),
      });
      await onStoreUpdated?.();
      setFeedback({ type: 'ok', text: 'Regras de adicional chuva/pico atualizadas!' });
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'Erro ao salvar bônus.' });
    } finally {
      setSavingBonus(false);
    }
  };

  const handleExportCsv = () => {
    const headers = [
      'Pedido',
      'Data',
      'Status',
      'Modalidade',
      'Pagamento',
      'Subtotal',
      'Descontos',
      'TaxaEntrega',
      'TotalCliente',
      'SubsidioCupomPlataforma',
      'RepasseEntregador',
      'Estornado',
      'LiquidoLoja',
    ];
    const rows = periodOrders.map((o) => {
      const s = getOrderFinancialSnapshotCents(o, store);
      return [
        `#${o.orderNumber}`,
        new Date(getOrderEffectiveMillis(o)).toLocaleString('pt-BR'),
        o.status,
        o.deliveryType === 'delivery' ? 'Entrega' : 'Retirada',
        PAYMENT_METHOD_LABELS[o.paymentMethod],
        centsToReais(s.subtotalCents).toFixed(2).replace('.', ','),
        centsToReais(s.totalDiscountCents).toFixed(2).replace('.', ','),
        centsToReais(s.deliveryFeeChargedCents).toFixed(2).replace('.', ','),
        centsToReais(s.totalCents).toFixed(2).replace('.', ','),
        centsToReais(s.platformCouponSubsidyCents).toFixed(2).replace('.', ','),
        centsToReais(s.courierPayoutCents).toFixed(2).replace('.', ','),
        centsToReais(s.refundedCents || 0).toFixed(2).replace('.', ','),
        centsToReais(s.storeNetCents - (s.refundedCents || 0)).toFixed(2).replace('.', ','),
      ];
    });
    exportRowsToCsv(`financeiro-${store.slug}-${period}.csv`, headers, rows);
  };

  return (
    <div className="space-y-5">
      {/* Legal Non-Fiscal Disclaimer */}
      <div className="p-3.5 rounded-2xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 flex items-center gap-2.5 text-xs text-amber-900 dark:text-amber-200">
        <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600" />
        <span>
          <strong>Aviso legal:</strong> Relatórios meramente gerenciais — não substituem contabilidade oficial nem emissão fiscal (NFC-e / NF-e).
        </span>
      </div>

      {/* Header & Period Filter */}
      <div className="no-print bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-xs text-stone-500">Módulo Financeiro · Centavos exatos</p>
            <h2 className="font-display text-xl font-bold">Gestão Financeira e Fluxo de Caixa</h2>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {canExport && (
              <>
                <button
                  type="button"
                  onClick={handleExportCsv}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-xl border border-stone-200 dark:border-stone-700 text-xs font-semibold hover:bg-stone-50 dark:hover:bg-stone-800"
                >
                  <Download className="w-3.5 h-3.5" />
                  Exportar CSV
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-xl border border-stone-200 dark:border-stone-700 text-xs font-semibold hover:bg-stone-50 dark:hover:bg-stone-800"
                >
                  <Printer className="w-3.5 h-3.5" />
                  Imprimir PDF
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => void loadAll()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-xl border border-stone-200 dark:border-stone-700 text-xs font-semibold"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Atualizar
            </button>
          </div>
        </div>

        <div className="flex flex-wrap max-md:flex-nowrap max-md:overflow-x-auto max-md:no-scrollbar items-center gap-2 pt-2 border-t border-stone-200 dark:border-stone-800">
          {(
            [
              { id: 'today', label: 'Hoje' },
              { id: '7d', label: '7 dias' },
              { id: '30d', label: '30 dias' },
              { id: 'month', label: 'Este mês' },
              { id: 'custom', label: 'Personalizado' },
            ] as const
          ).map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => setPeriod(p.id)}
              className={`px-3 py-1.5 min-h-[36px] max-md:min-h-[44px] rounded-xl text-xs font-semibold border whitespace-nowrap shrink-0 ${
                period === p.id
                  ? 'bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 border-stone-900'
                  : 'border-stone-200 dark:border-stone-700'
              }`}
            >
              {p.label}
            </button>
          ))}
          {period === 'custom' && (
            <div className="flex items-center gap-2 text-xs shrink-0">
              <input
                type="date"
                value={customStart}
                onChange={(e) => setCustomStart(e.target.value)}
                className="px-2.5 py-1.5 max-md:min-h-[44px] rounded-lg border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950"
              />
              <span>até</span>
              <input
                type="date"
                value={customEnd}
                onChange={(e) => setCustomEnd(e.target.value)}
                className="px-2.5 py-1.5 max-md:min-h-[44px] rounded-lg border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950"
              />
            </div>
          )}
        </div>
      </div>

      {/* Finance Tabs */}
      <div className="no-print flex gap-2 overflow-x-auto no-scrollbar pb-1">
        {[
          { id: 'overview', label: 'Visão Geral & Gráficos', show: canViewRevenue || canViewCosts },
          { id: 'entries', label: 'Contas Pagar/Receber', show: canViewRevenue || canViewCosts || canManageExpenses },
          { id: 'cash', label: 'Caixa', show: canCloseCash || canViewRevenue },
          { id: 'couriers', label: 'Entregadores & Bônus', show: canManagePayouts || canViewCosts },
          { id: 'statement', label: 'Extrato de Pedidos', show: canViewRevenue || canViewCosts },
        ]
          .filter((t) => t.show)
          .map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id as FinanceTab)}
              className={`px-4 py-2.5 min-h-[42px] max-md:min-h-[44px] rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 border ${
                tab === t.id
                  ? 'bg-[#EA1D2C] border-[#EA1D2C] text-white'
                  : 'bg-white dark:bg-stone-900 border-stone-200 dark:border-stone-800'
              }`}
            >
              {t.label}
            </button>
          ))}
      </div>

      {feedback && (
        <div
          className={`p-3.5 rounded-xl border text-xs font-semibold ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 text-emerald-800 dark:text-emerald-200'
              : 'bg-red-50 dark:bg-red-950/30 border-red-200 text-red-700 dark:text-red-300'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {loading ? (
        <div className="h-56 rounded-2xl bg-stone-200 dark:bg-stone-800 animate-pulse" />
      ) : tab === 'overview' ? (
        <div className="space-y-6">
          {/* KPI Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 tabular-nums">
            {canViewRevenue && (
              <>
                <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-2xl p-4">
                  <div className="flex items-center justify-between text-xs text-stone-500">
                    <span>Faturamento Bruto</span>
                    {deltaBadge(kpis.current.grossCents, kpis.prev.grossCents) && (
                      <span className="font-mono font-bold text-emerald-700 dark:text-emerald-400">
                        {deltaBadge(kpis.current.grossCents, kpis.prev.grossCents)}
                      </span>
                    )}
                  </div>
                  <p className="font-mono text-xl font-extrabold mt-1">
                    {formatCentsBRL(kpis.current.grossCents)}
                  </p>
                  <p className="text-[11px] text-stone-500 mt-1">
                    {kpis.current.validCount} pedidos concluídos/ativos
                  </p>
                </div>

                <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-2xl p-4">
                  <p className="text-xs text-stone-500">Receita após descontos</p>
                  <p className="font-mono text-xl font-extrabold mt-1">
                    {formatCentsBRL(kpis.current.netAfterDiscCents)}
                  </p>
                  <p className="text-[11px] text-stone-500 mt-1">
                    Descontos: -{formatCentsBRL(kpis.current.discountCents)}
                  </p>
                </div>

                <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-2xl p-4">
                  <div className="flex items-center justify-between text-xs text-stone-500">
                    <span>Ticket Médio</span>
                    {deltaBadge(kpis.current.avgTicketCents, kpis.prev.avgTicketCents) && (
                      <span className="font-mono font-bold text-stone-700 dark:text-stone-300">
                        {deltaBadge(kpis.current.avgTicketCents, kpis.prev.avgTicketCents)}
                      </span>
                    )}
                  </div>
                  <p className="font-mono text-xl font-extrabold mt-1">
                    {formatCentsBRL(kpis.current.avgTicketCents)}
                  </p>
                  <p className="text-[11px] text-stone-500 mt-1">
                    Taxas entrega: {formatCentsBRL(kpis.current.deliveryFeeCents)}
                  </p>
                </div>
              </>
            )}

            {canViewCosts && (
              <>
                <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-2xl p-4">
                  <p className="text-xs text-stone-500">Repasse Entregadores</p>
                  <p className="font-mono text-xl font-extrabold mt-1 text-amber-700 dark:text-amber-400">
                    -{formatCentsBRL(kpis.current.courierPayoutCents)}
                  </p>
                  <p className="text-[11px] text-stone-500 mt-1">
                    Sem comissão por pedido
                  </p>
                </div>

                <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-2xl p-4">
                  <p className="text-xs text-stone-500">Lucro Estimado</p>
                  <p
                    className={`font-mono text-xl font-extrabold mt-1 ${
                      kpis.estimatedProfitCents >= 0
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-red-600'
                    }`}
                  >
                    {formatCentsBRL(kpis.estimatedProfitCents)}
                  </p>
                  <p className="text-[11px] text-stone-500 mt-1">
                    Despesas: -{formatCentsBRL(kpis.manualExpensesCents)} · Cancel: {kpis.current.cancelledCount}
                  </p>
                </div>
              </>
            )}
          </div>

          {/* Charts Grid */}
          {canViewRevenue && (
            <div className="grid lg:grid-cols-2 gap-4">
              {/* Chart 1: Daily Revenue SVG Bar Chart */}
              <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-2xl p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="font-display text-sm font-bold">Faturamento diário</h3>
                  <span className="text-xs text-stone-500 font-mono">Últimos dias do período</span>
                </div>
                {charts.dailySeries.length === 0 ? (
                  <p className="text-xs text-stone-500 py-10 text-center">Sem vendas no período.</p>
                ) : (
                  <svg
                    role="img"
                    aria-label="Gráfico de faturamento diário"
                    viewBox="0 0 600 180"
                    className="w-full h-44"
                  >
                    <title>Faturamento diário no período</title>
                    {(() => {
                      const maxVal = Math.max(...charts.dailySeries.map((d) => d.cents), 100);
                      const colW = 600 / charts.dailySeries.length;
                      return charts.dailySeries.map((d, i) => {
                        const barH = Math.max(4, Math.round((d.cents / maxVal) * 130));
                        const x = i * colW + colW * 0.18;
                        const w = Math.max(8, colW * 0.64);
                        const y = 148 - barH;
                        return (
                          <g key={d.key}>
                            <rect
                              x={x}
                              y={y}
                              width={w}
                              height={barH}
                              rx={4}
                              className="fill-[#EA1D2C]/85"
                            />
                            <text
                              x={x + w / 2}
                              y={166}
                              textAnchor="middle"
                              className="fill-stone-500 text-[10px] font-mono"
                            >
                              {d.label}
                            </text>
                          </g>
                        );
                      });
                    })()}
                  </svg>
                )}
              </div>

              {/* Chart 2: Payment Methods + Delivery vs Pickup */}
              <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-2xl p-5 space-y-4">
                <h3 className="font-display text-sm font-bold">Formas de pagamento e Modalidade</h3>
                <div className="space-y-2.5 text-xs tabular-nums">
                  {charts.paymentBreakdown.map((pm) => (
                    <div key={pm.method} className="space-y-1">
                      <div className="flex justify-between">
                        <span className="font-semibold">
                          {pm.label} ({pm.count})
                        </span>
                        <span className="font-mono">
                          {formatCentsBRL(pm.cents)} · {pm.pct}%
                        </span>
                      </div>
                      <div className="h-2 rounded-full bg-stone-100 dark:bg-stone-800 overflow-hidden">
                        <div
                          className="h-full bg-[#EA1D2C] rounded-full"
                          style={{ width: `${pm.pct}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
                <div className="pt-3 border-t border-stone-200 dark:border-stone-800 grid grid-cols-2 gap-3 text-xs tabular-nums">
                  <div>
                    <span className="text-stone-500">Entrega (Delivery)</span>
                    <p className="font-mono text-base font-bold">{charts.deliveryOrders} pedidos</p>
                  </div>
                  <div>
                    <span className="text-stone-500">Retirada no balcão</span>
                    <p className="font-mono text-base font-bold">{charts.pickupOrders} pedidos</p>
                  </div>
                </div>
              </div>

              {/* Chart 3: Orders by Hour & Weekday */}
              <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-2xl p-5 space-y-4">
                <h3 className="font-display text-sm font-bold">Horários e Dias de Pico</h3>
                <div className="space-y-2">
                  <p className="text-[11px] text-stone-500">Por faixa horária (2h)</p>
                  <div className="grid grid-cols-12 gap-1 items-end h-20 pt-2">
                    {(() => {
                      const maxH = Math.max(...charts.hourBuckets.map((b) => b.count), 1);
                      return charts.hourBuckets.map((b) => (
                        <div key={b.label} className="flex flex-col items-center gap-1 h-full justify-end">
                          <div
                            className="w-full rounded-t bg-amber-500/85"
                            style={{ height: `${Math.max(6, Math.round((b.count / maxH) * 54))}px` }}
                            title={`${b.label}: ${b.count} pedidos`}
                          />
                          <span className="text-[9px] font-mono text-stone-500">{b.label}</span>
                        </div>
                      ));
                    })()}
                  </div>
                </div>
                <div className="grid grid-cols-7 gap-1.5 pt-2 border-t border-stone-100 dark:border-stone-800 text-center text-xs tabular-nums">
                  {charts.weekdayCounts.map((w) => (
                    <div key={w.label} className="p-1.5 rounded-lg bg-stone-50 dark:bg-stone-950">
                      <span className="block text-[10px] text-stone-500">{w.label}</span>
                      <strong className="font-mono">{w.count}</strong>
                    </div>
                  ))}
                </div>
              </div>

              {/* Chart 4: Top 10 Products & Avg Ticket Evolution */}
              <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-2xl p-5 space-y-3">
                <h3 className="font-display text-sm font-bold">Top produtos vendidos (receita)</h3>
                {charts.topProducts.length === 0 ? (
                  <p className="text-xs text-stone-500 py-8 text-center">Nenhum item vendido no período.</p>
                ) : (
                  <div className="space-y-1.5 text-xs tabular-nums max-h-56 overflow-y-auto pr-1">
                    {charts.topProducts.map((p, idx) => (
                      <div
                        key={p.name}
                        className="flex items-center justify-between py-1 border-b border-stone-100 dark:border-stone-800 last:border-0"
                      >
                        <span className="truncate pr-2">
                          <span className="font-mono text-stone-400 mr-1.5">{idx + 1}.</span>
                          {p.name} ({p.qty}x)
                        </span>
                        <strong className="font-mono shrink-0">{formatCentsBRL(p.cents)}</strong>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      ) : tab === 'entries' ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="font-display text-lg font-bold">Contas a Pagar e Receber</h3>
            {canManageExpenses && (
              <button
                type="button"
                onClick={() => setShowEntryModal(true)}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 min-h-[44px] rounded-xl bg-[#EA1D2C] text-white text-xs font-bold"
              >
                <Plus className="w-4 h-4" />
                Novo lançamento
              </button>
            )}
          </div>

          <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-2xl overflow-x-auto mobile-table-scroll">
            <table className="w-full text-left text-xs tabular-nums min-w-[640px]">
              <thead className="bg-stone-50 dark:bg-stone-950/60 border-b border-stone-200 dark:border-stone-800 text-stone-500 uppercase">
                <tr>
                  <th className="py-3 px-4">Vencimento</th>
                  <th className="py-3 px-4">Descrição</th>
                  <th className="py-3 px-4">Categoria</th>
                  <th className="py-3 px-4">Tipo</th>
                  <th className="py-3 px-4">Valor</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100 dark:divide-stone-800">
                {entries.map((e) => (
                  <tr key={e.id}>
                    <td className="py-3 px-4 font-mono">{e.dueDate}</td>
                    <td className="py-3 px-4 font-semibold">{e.description}</td>
                    <td className="py-3 px-4 text-stone-500">{e.categoryName}</td>
                    <td className="py-3 px-4">
                      <span
                        className={`inline-flex items-center gap-1 font-semibold ${
                          e.type === 'receivable'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-red-600 dark:text-red-400'
                        }`}
                      >
                        {e.type === 'receivable' ? (
                          <ArrowUpCircle className="w-3.5 h-3.5" />
                        ) : (
                          <ArrowDownCircle className="w-3.5 h-3.5" />
                        )}
                        {e.type === 'receivable' ? 'A receber' : 'A pagar'}
                      </span>
                    </td>
                    <td className="py-3 px-4 font-mono font-bold">
                      {formatCentsBRL(e.amountCents)}
                    </td>
                    <td className="py-3 px-4">
                      {e.status === 'paid'
                        ? 'Liquidado'
                        : e.status === 'cancelled'
                          ? 'Cancelado'
                          : e.status === 'reconcile'
                            ? 'A conciliar'
                            : 'Pendente'}
                    </td>
                    <td className="py-3 px-4 text-right space-x-2">
                      {canManageExpenses && (e.status === 'pending' || e.status === 'reconcile') && (
                        <>
                          <button
                            type="button"
                            onClick={async () => {
                              await markFinancialEntryPaid(e, actorUid, actorName);
                              await loadAll();
                            }}
                            className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-semibold"
                          >
                            Baixar
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              await cancelFinancialEntry(e, 'Cancelado no painel financeiro', actorUid, actorName);
                              await loadAll();
                            }}
                            className="px-2.5 py-1 rounded-lg border border-stone-200 dark:border-stone-700 text-stone-500"
                          >
                            Cancelar
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : tab === 'cash' ? (
        <div className="space-y-5">
          {!myOpenSession ? (
            <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-2xl p-6 space-y-4 max-w-lg">
              <div className="flex items-center gap-2">
                <Unlock className="w-5 h-5 text-emerald-600" />
                <h3 className="font-display text-lg font-bold">Abrir turno de caixa</h3>
              </div>
              <p className="text-xs text-stone-500">
                Cada operador pode manter apenas 1 caixa aberto por vez nesta loja.
              </p>
              <div className="flex flex-wrap gap-3 items-end">
                <div className="flex-1 min-w-[160px]">
                  <label className="block text-xs font-semibold mb-1">Fundo de troco inicial (R$)</label>
                  <input
                    type="text"
                    value={openingReais}
                    onChange={(e) => setOpeningReais(e.target.value)}
                    className="w-full px-3 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 font-mono text-sm"
                  />
                </div>
                {canCloseCash && (
                  <button
                    type="button"
                    onClick={async () => {
                      setFeedback(null);
                      try {
                        await openCashRegister({
                          storeId: store.id,
                          operatorUid: actorUid,
                          operatorName: actorName,
                          openingBalanceCents: reaisToCents(
                            Number(openingReais.replace(',', '.')) || 0
                          ),
                        });
                        await loadAll();
                      } catch (err) {
                        setFeedback({
                          type: 'error',
                          text: err instanceof Error ? err.message : 'Erro ao abrir caixa.',
                        });
                      }
                    }}
                    className="px-5 py-2.5 min-h-[44px] rounded-xl bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700"
                  >
                    Abrir caixa agora
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-2xl p-6 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                    Caixa aberto · {myOpenSession.operatorName}
                  </span>
                  <h3 className="font-display text-lg font-bold">
                    Aberto em {new Date(myOpenSession.openedAt).toLocaleString('pt-BR')}
                  </h3>
                </div>
                {canCloseCash && (
                  <button
                    type="button"
                    onClick={() => {
                      if (openSessionExpected) {
                        setCountedByMethodReais({
                          DINHEIRO: String(centsToReais(openSessionExpected.DINHEIRO || 0)),
                          PIX_MANUAL: String(centsToReais(openSessionExpected.PIX_MANUAL || 0)),
                          CARTAO_NA_ENTREGA: String(centsToReais(openSessionExpected.CARTAO_NA_ENTREGA || 0)),
                        });
                      }
                      setClosingModal(true);
                    }}
                    className="inline-flex items-center gap-1.5 px-4 py-2.5 min-h-[44px] rounded-xl bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 text-xs font-bold"
                  >
                    <Lock className="w-4 h-4" />
                    Fechar caixa e conferir
                  </button>
                )}
              </div>

              {openSessionExpected && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 tabular-nums">
                  {Object.entries(openSessionExpected).map(([m, cents]) => (
                    <div key={m} className="p-3 rounded-xl bg-stone-50 dark:bg-stone-950 border border-stone-200 dark:border-stone-800">
                      <span className="text-[11px] text-stone-500">
                        Esperado ({PAYMENT_METHOD_LABELS[m as PaymentMethod] || m})
                      </span>
                      <p className="font-mono text-base font-bold mt-0.5">{formatCentsBRL(cents)}</p>
                    </div>
                  ))}
                </div>
              )}

              {canCloseCash && (
                <div className="pt-3 border-t border-stone-200 dark:border-stone-800 grid sm:grid-cols-4 gap-2.5 items-end">
                  <div>
                    <label className="block text-xs font-semibold mb-1">Movimentação</label>
                    <select
                      value={movType}
                      onChange={(e) => setMovType(e.target.value as 'sangria' | 'suprimento')}
                      className="w-full px-3 py-2 min-h-[40px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-xs font-semibold"
                    >
                      <option value="sangria">Sangria (Retirada)</option>
                      <option value="suprimento">Suprimento (Entrada)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">Valor (R$)</label>
                    <input
                      type="text"
                      value={movReais}
                      onChange={(e) => setMovReais(e.target.value)}
                      placeholder="50,00"
                      className="w-full px-3 py-2 min-h-[40px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 font-mono text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">Motivo</label>
                    <input
                      type="text"
                      value={movReason}
                      onChange={(e) => setMovReason(e.target.value)}
                      placeholder="Ex: Compra de gelo"
                      className="w-full px-3 py-2 min-h-[40px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-xs"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await addCashMovement({
                          sessionId: myOpenSession.id,
                          type: movType,
                          amountCents: reaisToCents(Number(movReais.replace(',', '.')) || 0),
                          reason: movReason,
                          actorUid,
                          actorName,
                        });
                        setMovReais('');
                        setMovReason('');
                        await loadAll();
                      } catch (err) {
                        setFeedback({
                          type: 'error',
                          text: err instanceof Error ? err.message : 'Erro na movimentação.',
                        });
                      }
                    }}
                    className="px-4 py-2 min-h-[40px] rounded-xl border border-stone-200 dark:border-stone-700 font-bold text-xs"
                  >
                    Registrar
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Cash History */}
          <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-2xl overflow-x-auto">
            <table className="w-full text-left text-xs tabular-nums">
              <thead className="bg-stone-50 dark:bg-stone-950/60 border-b border-stone-200 dark:border-stone-800 text-stone-500 uppercase">
                <tr>
                  <th className="py-3 px-4">Operador</th>
                  <th className="py-3 px-4">Abertura</th>
                  <th className="py-3 px-4">Fundo inicial</th>
                  <th className="py-3 px-4">Esperado</th>
                  <th className="py-3 px-4">Conferido</th>
                  <th className="py-3 px-4">Diferença</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100 dark:divide-stone-800">
                {cashSessions.map((s) => (
                  <tr key={s.id}>
                    <td className="py-3 px-4 font-semibold">{s.operatorName}</td>
                    <td className="py-3 px-4 font-mono">
                      {new Date(s.openedAt).toLocaleString('pt-BR')}
                    </td>
                    <td className="py-3 px-4 font-mono">{formatCentsBRL(s.openingBalanceCents)}</td>
                    <td className="py-3 px-4 font-mono">
                      {s.status === 'closed' ? formatCentsBRL(s.expectedTotalCents ?? 0) : 'Em aberto'}
                    </td>
                    <td className="py-3 px-4 font-mono">
                      {s.status === 'closed' ? formatCentsBRL(s.countedTotalCents ?? 0) : '-'}
                    </td>
                    <td
                      className={`py-3 px-4 font-mono font-bold ${
                        (s.differenceCents || 0) < 0 ? 'text-red-600' : 'text-emerald-700'
                      }`}
                    >
                      {s.status === 'closed' ? formatCentsBRL(s.differenceCents ?? 0) : '-'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : tab === 'couriers' ? (
        <div className="space-y-5">
          {/* Rain & Peak Bonus Rules */}
          <form
            onSubmit={handleSaveBonusConfig}
            className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-2xl p-5 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <CloudRain className="w-5 h-5 text-sky-600" />
                <div>
                  <h3 className="font-display text-sm font-bold">Adicionais de Chuva e Horário de Pico</h3>
                  <p className="text-xs text-stone-500">
                    Aplicados automaticamente ao cálculo de ganho do entregador no pedido.
                  </p>
                </div>
              </div>
              <label className="inline-flex items-center gap-2 text-xs font-bold cursor-pointer">
                <input
                  type="checkbox"
                  checked={rainActive}
                  onChange={(e) => setRainActive(e.target.checked)}
                  className="w-4 h-4 accent-[#EA1D2C]"
                />
                Modo Chuva ativo agora
              </label>
            </div>

            <div className="grid sm:grid-cols-4 gap-3 text-xs">
              <div>
                <label className="block font-semibold mb-1">Adicional Chuva (R$)</label>
                <input
                  type="text"
                  value={rainBonusReais}
                  onChange={(e) => setRainBonusReais(e.target.value)}
                  className="w-full px-3 py-2 min-h-[40px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 font-mono"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Adicional Pico (R$)</label>
                <input
                  type="text"
                  value={peakBonusReais}
                  onChange={(e) => setPeakBonusReais(e.target.value)}
                  className="w-full px-3 py-2 min-h-[40px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 font-mono"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Início Pico</label>
                <input
                  type="time"
                  value={peakStart}
                  onChange={(e) => setPeakStart(e.target.value)}
                  className="w-full px-3 py-2 min-h-[40px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Fim Pico</label>
                <input
                  type="time"
                  value={peakEnd}
                  onChange={(e) => setPeakEnd(e.target.value)}
                  className="w-full px-3 py-2 min-h-[40px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950"
                />
              </div>
            </div>
            {canManagePayouts && (
              <button
                type="submit"
                disabled={savingBonus}
                className="px-4 py-2 min-h-[40px] rounded-xl bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 text-xs font-bold"
              >
                {savingBonus ? 'Salvando...' : 'Salvar regras de bônus'}
              </button>
            )}
          </form>

          {/* Pending settlements */}
          <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-2xl p-5 space-y-4">
            <h3 className="font-display text-base font-bold flex items-center gap-2">
              <Bike className="w-4 h-4 text-[#EA1D2C]" />
              Repasses pendentes e Acerto de Dinheiro ({courierSettlementRows.length})
            </h3>
            {courierSettlementRows.length === 0 ? (
              <p className="text-xs text-stone-500">Todos os repasses de entregas concluídas já estão quitados.</p>
            ) : (
              <div className="space-y-3">
                {courierSettlementRows.map((row) => {
                  const courierObj = couriers.find((c) => c.uid === row.courierId);
                  const netCents = row.grossPayoutCents - row.cashCollectedCents;
                  return (
                    <div
                      key={row.courierId}
                      className="p-4 rounded-xl border border-stone-200 dark:border-stone-800 flex flex-wrap items-center justify-between gap-4 tabular-nums"
                    >
                      <div className="space-y-1 text-xs">
                        <p className="font-bold text-sm">
                          {row.courierName} · {row.pendingOrders.length} entrega(s)
                        </p>
                        <p className="text-stone-500">
                          Ganhos acumulados: <strong className="font-mono">{formatCentsBRL(row.grossPayoutCents)}</strong>{' '}
                          · Dinheiro recebido na rota:{' '}
                          <strong className="font-mono text-amber-700">
                            {formatCentsBRL(row.cashCollectedCents)}
                          </strong>{' '}
                          · {courierObj?.vehicleType || 'moto'}
                        </p>
                        <p className="font-mono font-bold">
                          {netCents >= 0
                            ? `Líquido a pagar ao entregador: ${formatCentsBRL(netCents)}`
                            : `Entregador deve devolver à loja: ${formatCentsBRL(Math.abs(netCents))}`}
                        </p>
                      </div>
                      {canManagePayouts && (
                        <button
                          type="button"
                          onClick={async () => {
                            await settleCourierPayoutBatch({
                              storeId: store.id,
                              courierId: row.courierId,
                              courierName: row.courierName,
                              ordersToSettle: row.pendingOrders,
                              cashCollectedOffsetCents: row.cashCollectedCents,
                              paymentMethod: 'PIX',
                              receiptNote: 'Acerto de lote pelo painel financeiro',
                              actorUid,
                              actorName,
                            });
                            setFeedback({
                              type: 'ok',
                              text: `Repasse de ${row.courierName} fechado com sucesso!`,
                            });
                            await loadAll();
                          }}
                          className="inline-flex items-center gap-1.5 px-4 py-2.5 min-h-[42px] rounded-xl bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700"
                        >
                          <CheckCircle2 className="w-4 h-4" />
                          Fechar acerto / Marcar pago
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Payout Batch History */}
          {payoutBatches.length > 0 && (
            <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-2xl overflow-x-auto mobile-table-scroll">
              <table className="w-full text-left text-xs tabular-nums min-w-[580px]">
                <thead className="bg-stone-50 dark:bg-stone-950/60 border-b border-stone-200 dark:border-stone-800 text-stone-500 uppercase">
                  <tr>
                    <th className="py-3 px-4">Data</th>
                    <th className="py-3 px-4">Entregador</th>
                    <th className="py-3 px-4">Entregas</th>
                    <th className="py-3 px-4">Bruto</th>
                    <th className="py-3 px-4">Acerto Dinheiro</th>
                    <th className="py-3 px-4">Líquido</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100 dark:divide-stone-800">
                  {payoutBatches.map((b) => (
                    <tr key={b.id}>
                      <td className="py-3 px-4 font-mono">
                        {new Date(b.paidAt).toLocaleDateString('pt-BR')}
                      </td>
                      <td className="py-3 px-4 font-semibold">{b.courierName}</td>
                      <td className="py-3 px-4 font-mono">{b.orderIds.length}</td>
                      <td className="py-3 px-4 font-mono">{formatCentsBRL(b.grossPayoutCents)}</td>
                      <td className="py-3 px-4 font-mono text-amber-700">
                        -{formatCentsBRL(b.cashCollectedOffsetCents)}
                      </td>
                      <td className="py-3 px-4 font-mono font-bold">
                        {formatCentsBRL(b.netPaidCents)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : (
        /* TAB: EXTRATO DE PEDIDOS */
        <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-2xl overflow-x-auto mobile-table-scroll">
          <table className="w-full text-left text-xs tabular-nums min-w-[640px]">
            <thead className="bg-stone-50 dark:bg-stone-950/60 border-b border-stone-200 dark:border-stone-800 text-stone-500 uppercase">
              <tr>
                <th className="py-3 px-4">Pedido</th>
                <th className="py-3 px-4">Data</th>
                <th className="py-3 px-4">Bruto</th>
                <th className="py-3 px-4">Descontos</th>
                <th className="py-3 px-4">Total</th>
                <th className="py-3 px-4">Entregador</th>
                <th className="py-3 px-4">Líquido Loja</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100 dark:divide-stone-800">
              {periodOrders.slice(0, 100).map((o) => {
                const s = getOrderFinancialSnapshotCents(o, store);
                return (
                  <tr key={o.id}>
                    <td className="py-3 px-4 font-mono font-bold">
                      #{o.orderNumber}
                      {o.status === 'CANCELADO' && (
                        <span className="block text-[10px] text-red-600">CANCELADO</span>
                      )}
                    </td>
                    <td className="py-3 px-4 font-mono">
                      {new Date(getOrderEffectiveMillis(o)).toLocaleDateString('pt-BR')}
                    </td>
                    <td className="py-3 px-4 font-mono">
                      {formatCentsBRL(s.subtotalCents + s.deliveryFeeOriginalCents)}
                    </td>
                    <td className="py-3 px-4 font-mono text-amber-700">
                      {s.totalDiscountCents > 0 ? `-${formatCentsBRL(s.totalDiscountCents)}` : '-'}
                    </td>
                    <td className="py-3 px-4 font-mono font-bold">{formatCentsBRL(s.totalCents)}</td>
                    <td className="py-3 px-4 font-mono">
                      {s.courierPayoutCents > 0 ? `-${formatCentsBRL(s.courierPayoutCents)}` : '-'}
                    </td>
                    <td className="py-3 px-4 font-mono font-bold text-emerald-700 dark:text-emerald-400">
                      {formatCentsBRL(s.storeNetCents - (s.refundedCents || 0))}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* NEW ENTRY MODAL */}
      {showEntryModal && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 bg-black/50 flex items-center max-md:items-end justify-center p-4 max-md:p-0">
          <form
            onSubmit={handleSaveEntry}
            className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl max-md:rounded-b-none max-md:max-h-[92dvh] max-md:overflow-y-auto max-md:pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))] p-6 max-md:p-4 w-full max-w-lg space-y-4"
          >
            <h3 className="font-display text-lg font-bold">Novo lançamento financeiro</h3>
            <div className="grid grid-cols-2 gap-3 text-xs">
              <button
                type="button"
                onClick={() => setEntryType('payable')}
                className={`py-2.5 rounded-xl border font-bold ${
                  entryType === 'payable' ? 'bg-red-600 text-white border-red-600' : 'border-stone-200 dark:border-stone-700'
                }`}
              >
                Despesa (A pagar)
              </button>
              <button
                type="button"
                onClick={() => setEntryType('receivable')}
                className={`py-2.5 rounded-xl border font-bold ${
                  entryType === 'receivable' ? 'bg-emerald-600 text-white border-emerald-600' : 'border-stone-200 dark:border-stone-700'
                }`}
              >
                Receita (A receber)
              </button>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">Descrição</label>
              <input
                type="text"
                required
                value={entryDesc}
                onChange={(e) => setEntryDesc(e.target.value)}
                placeholder="Ex: Compra de insumos / Aluguel"
                className="w-full px-3 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-sm"
              />
            </div>

            <div className="grid sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Valor (R$)</label>
                <input
                  type="text"
                  required
                  value={entryAmount}
                  onChange={(e) => setEntryAmount(e.target.value)}
                  placeholder="250,00"
                  className="w-full px-3 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 font-mono text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Vencimento</label>
                <input
                  type="date"
                  required
                  value={entryDueDate}
                  onChange={(e) => setEntryDueDate(e.target.value)}
                  className="w-full px-3 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-sm"
                />
              </div>
            </div>

            <div className="grid sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Categoria</label>
                <select
                  value={entryCatId}
                  onChange={(e) => setEntryCatId(e.target.value)}
                  className="w-full px-3 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-xs"
                >
                  <option value="">Geral</option>
                  {categories
                    .filter((c) => c.type === entryType)
                    .map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Recorrência</label>
                <select
                  value={entryRecurrence}
                  onChange={(e) => setEntryRecurrence(e.target.value as 'none' | 'weekly' | 'monthly')}
                  className="w-full px-3 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-xs"
                >
                  <option value="none">Única</option>
                  <option value="weekly">Semanal</option>
                  <option value="monthly">Mensal</option>
                </select>
              </div>
            </div>

            <div className="flex gap-2">
              <input
                type="text"
                value={newCategoryName}
                onChange={(e) => setNewCategoryName(e.target.value)}
                placeholder="Nova categoria personalizada..."
                className="flex-1 px-3 py-2 rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-xs"
              />
              <button
                type="button"
                onClick={handleAddCategory}
                className="px-3 py-2 rounded-xl border border-stone-200 dark:border-stone-700 text-xs font-semibold"
              >
                Criar categoria
              </button>
            </div>

            <label className="inline-flex items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={entryPaidNow}
                onChange={(e) => setEntryPaidNow(e.target.checked)}
                className="accent-[#EA1D2C]"
              />
              Marcar como já pago/recebido hoje
            </label>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowEntryModal(false)}
                className="px-4 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 text-xs font-semibold"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="px-5 py-2.5 min-h-[44px] rounded-xl bg-[#EA1D2C] text-white text-xs font-bold"
              >
                Salvar lançamento
              </button>
            </div>
          </form>
        </div>
      )}

      {/* CLOSE CASH REGISTER MODAL */}
      {closingModal && myOpenSession && openSessionExpected && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 bg-black/50 flex items-center max-md:items-end justify-center p-4 max-md:p-0">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const countedCents: Record<string, number> = {};
              for (const k of Object.keys(countedByMethodReais)) {
                countedCents[k] = reaisToCents(Number(countedByMethodReais[k].replace(',', '.')) || 0);
              }
              await closeCashRegister({
                session: myOpenSession,
                expectedByMethodCents: openSessionExpected,
                countedByMethodCents: countedCents,
                closingNotes,
                actorUid,
                actorName,
              });
              setClosingModal(false);
              setClosingNotes('');
              setFeedback({ type: 'ok', text: 'Caixa fechado e auditado com sucesso.' });
              await loadAll();
            }}
            className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-6 w-full max-w-lg space-y-4"
          >
            <h3 className="font-display text-lg font-bold">Fechamento e Conferência de Caixa</h3>
            <div className="space-y-3 text-xs tabular-nums">
              {Object.entries(openSessionExpected).map(([m, expectedCents]) => (
                <div key={m} className="grid grid-cols-2 gap-3 items-center">
                  <div>
                    <span className="font-semibold block">
                      {PAYMENT_METHOD_LABELS[m as PaymentMethod] || m}
                    </span>
                    <span className="text-stone-500 font-mono">
                      Esperado: {formatCentsBRL(expectedCents)}
                    </span>
                  </div>
                  <input
                    type="text"
                    value={countedByMethodReais[m] || '0'}
                    onChange={(e) =>
                      setCountedByMethodReais((prev) => ({ ...prev, [m]: e.target.value }))
                    }
                    className="px-3 py-2 min-h-[40px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 font-mono"
                  />
                </div>
              ))}
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Observações do fechamento</label>
              <textarea
                rows={2}
                value={closingNotes}
                onChange={(e) => setClosingNotes(e.target.value)}
                placeholder="Justificativa para eventual sobra ou quebra..."
                className="w-full p-2.5 rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-xs"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setClosingModal(false)}
                className="px-4 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 text-xs font-semibold"
              >
                Voltar
              </button>
              <button
                type="submit"
                className="px-5 py-2.5 min-h-[44px] rounded-xl bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 text-xs font-bold"
              >
                Confirmar fechamento
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
