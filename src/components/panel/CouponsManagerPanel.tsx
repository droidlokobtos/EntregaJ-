import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { collection, getDocs, limit, query, where } from 'firebase/firestore';
import {
  BarChart3,
  Copy,
  Pause,
  Play,
  Plus,
  Sparkles,
  Tag,
  Trash2,
  Wand2,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import {
  listCouponUsagesForStore,
  listStoreAutoPromotions,
  listStoreCoupons,
  saveAutoPromotion,
  saveCoupon,
  softDeleteAutoPromotion,
  softDeleteCoupon,
  toggleAutoPromotionActive,
  toggleCouponActive,
} from '../../lib/couponService';
import { db } from '../../lib/firebase';
import { listStoreOrdersForFinance } from '../../lib/financialService';
import {
  centsToReais,
  formatCentsBRL,
  generateCouponCode,
  normalizeCouponCode,
  reaisToCents,
} from '../../lib/money';
import { DAY_LABELS_PT } from '../../lib/deliveryCalc';
import {
  AutoPromotion,
  AutoPromotionType,
  Category,
  Coupon,
  CouponType,
  CouponUsageRecord,
  DayKey,
  DeliveryType,
  Order,
  PaymentMethod,
  Product,
  Store,
} from '../../types/domain';

interface CouponsManagerPanelProps {
  store: Store;
}

const ALL_DAYS: DayKey[] = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const PAYMENT_OPTIONS: { id: PaymentMethod; label: string }[] = [
  { id: 'PIX_MANUAL', label: 'Pix (manual)' },
  { id: 'DINHEIRO', label: 'Dinheiro' },
  { id: 'CARTAO_NA_ENTREGA', label: 'Cartão na entrega' },
];

export function CouponsManagerPanel({ store }: CouponsManagerPanelProps) {
  const { firebaseUser } = useAuth();
  const [tab, setTab] = useState<'coupons' | 'auto_promos' | 'report'>('coupons');
  const [loading, setLoading] = useState(true);
  const [coupons, setCoupons] = useState<Coupon[]>([]);
  const [autoPromos, setAutoPromos] = useState<AutoPromotion[]>([]);
  const [usages, setUsages] = useState<CouponUsageRecord[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);

  // Coupon form modal
  const [editingCoupon, setEditingCoupon] = useState<Partial<Coupon> | null>(null);
  const [savingCoupon, setSavingCoupon] = useState(false);

  // Coupon form string states for smooth editing
  const [cCode, setCCode] = useState('');
  const [cTitle, setCTitle] = useState('');
  const [cDesc, setCDesc] = useState('');
  const [cType, setCType] = useState<CouponType>('percent');
  const [cPercent, setCPercent] = useState('15');
  const [cValueReais, setCValueReais] = useState('10,00');
  const [cMaxDiscReais, setCMaxDiscReais] = useState('');
  const [cMinOrderReais, setCMinOrderReais] = useState('');
  const [cStartsAt, setCStartsAt] = useState('');
  const [cEndsAt, setCEndsAt] = useState('');
  const [cDays, setCDays] = useState<DayKey[]>([]);
  const [cTimeStart, setCTimeStart] = useState('');
  const [cTimeEnd, setCTimeEnd] = useState('');
  const [cLimitTotal, setCLimitTotal] = useState('');
  const [cLimitUser, setCLimitUser] = useState('1');
  const [cFirstOrder, setCFirstOrder] = useState(false);
  const [cNewCustomers, setCNewCustomers] = useState(false);
  const [cPhonesRaw, setCPhonesRaw] = useState('');
  const [cDeliveryTypes, setCDeliveryTypes] = useState<DeliveryType[]>([]);
  const [cPayments, setCPayments] = useState<PaymentMethod[]>([]);
  const [cCatIds, setCCatIds] = useState<string[]>([]);
  const [cProdIds, setCProdIds] = useState<string[]>([]);
  const [cExcludePromo, setCExcludePromo] = useState(false);
  const [cRestoreCancel, setCRestoreCancel] = useState(true);

  // Auto promotion modal
  const [editingPromo, setEditingPromo] = useState<Partial<AutoPromotion> | null>(null);
  const [savingPromo, setSavingPromo] = useState(false);
  const [pTitle, setPTitle] = useState('');
  const [pDesc, setPDesc] = useState('');
  const [pType, setPType] = useState<AutoPromotionType>('free_shipping_over');
  const [pPercent, setPPercent] = useState('10');
  const [pMinOrderReais, setPMinOrderReais] = useState('80');
  const [pBogoProdId, setPBogoProdId] = useState('');
  const [pBogoCatId, setPBogoCatId] = useState('');
  const [pDays, setPDays] = useState<DayKey[]>([]);
  const [pTimeStart, setPTimeStart] = useState('');
  const [pTimeEnd, setPTimeEnd] = useState('');

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [cList, pList, uList, oList, catSnap, prodSnap] = await Promise.all([
        listStoreCoupons(store.id),
        listStoreAutoPromotions(store.id, false),
        listCouponUsagesForStore(store.id).catch(() => []),
        listStoreOrdersForFinance(store.id, 300).catch(() => []),
        getDocs(query(collection(db, 'stores', store.id, 'categories'), limit(50))),
        getDocs(query(collection(db, 'stores', store.id, 'products'), limit(150))),
      ]);
      setCoupons(cList);
      setAutoPromos(pList);
      setUsages(uList);
      setOrders(oList);
      setCategories(catSnap.docs.map((d) => d.data() as Category));
      setProducts(prodSnap.docs.map((d) => d.data() as Product));
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Erro ao carregar cupons e promoções.',
      });
    } finally {
      setLoading(false);
    }
  }, [store.id]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const openCouponForm = (coupon?: Coupon, duplicate = false) => {
    setFeedback(null);
    if (!coupon) {
      setEditingCoupon({ active: true });
      setCCode(generateCouponCode('LOJA'));
      setCTitle('');
      setCDesc('');
      setCType('percent');
      setCPercent('15');
      setCValueReais('10');
      setCMaxDiscReais('');
      setCMinOrderReais('');
      setCStartsAt('');
      setCEndsAt('');
      setCDays([]);
      setCTimeStart('');
      setCTimeEnd('');
      setCLimitTotal('');
      setCLimitUser('1');
      setCFirstOrder(false);
      setCNewCustomers(false);
      setCPhonesRaw('');
      setCDeliveryTypes([]);
      setCPayments([]);
      setCCatIds([]);
      setCProdIds([]);
      setCExcludePromo(false);
      setCRestoreCancel(true);
      return;
    }

    setEditingCoupon(duplicate ? { ...coupon, id: undefined, usedCount: 0 } : coupon);
    setCCode(duplicate ? `${coupon.code}_2`.slice(0, 28) : coupon.code);
    setCTitle(duplicate ? `${coupon.title} (Cópia)` : coupon.title);
    setCDesc(coupon.description || '');
    setCType(coupon.type);
    setCPercent(String(coupon.percent ?? 10));
    setCValueReais(coupon.valueCents ? String(centsToReais(coupon.valueCents)) : '10');
    setCMaxDiscReais(coupon.maxDiscountCents ? String(centsToReais(coupon.maxDiscountCents)) : '');
    setCMinOrderReais(coupon.minOrderCents ? String(centsToReais(coupon.minOrderCents)) : '');
    setCStartsAt(coupon.startsAt ? new Date(coupon.startsAt).toISOString().slice(0, 16) : '');
    setCEndsAt(coupon.endsAt ? new Date(coupon.endsAt).toISOString().slice(0, 16) : '');
    setCDays(coupon.daysOfWeek || []);
    setCTimeStart(coupon.timeWindowStart || '');
    setCTimeEnd(coupon.timeWindowEnd || '');
    setCLimitTotal(coupon.usageLimitTotal ? String(coupon.usageLimitTotal) : '');
    setCLimitUser(coupon.usageLimitPerCustomer ? String(coupon.usageLimitPerCustomer) : '');
    setCFirstOrder(Boolean(coupon.firstOrderOnly));
    setCNewCustomers(Boolean(coupon.newCustomersOnly));
    setCPhonesRaw((coupon.allowedPhones || []).join(', '));
    setCDeliveryTypes(coupon.deliveryTypes || []);
    setCPayments(coupon.allowedPaymentMethods || []);
    setCCatIds(coupon.eligibleCategoryIds || []);
    setCProdIds(coupon.eligibleProductIds || []);
    setCExcludePromo(Boolean(coupon.excludePromoItems));
    setCRestoreCancel(coupon.restoreUsageOnCancel !== false);
  };

  const handleSaveCoupon = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser) return;
    setSavingCoupon(true);
    setFeedback(null);
    try {
      const parseNum = (s: string) => Number(s.replace(',', '.')) || 0;
      const phones = cPhonesRaw
        .split(/[\n,;]+/)
        .map((p) => p.replace(/\D/g, ''))
        .filter((p) => p.length >= 10);

      await saveCoupon(
        {
          id: editingCoupon?.id,
          usedCount: editingCoupon?.usedCount ?? 0,
          scope: 'store',
          storeId: store.id,
          code: normalizeCouponCode(cCode),
          title: cTitle.trim() || `Cupom ${normalizeCouponCode(cCode)}`,
          description: cDesc.trim() || undefined,
          type: cType,
          percent: cType === 'percent' ? Math.max(1, Math.min(100, parseNum(cPercent))) : undefined,
          valueCents:
            cType === 'fixed' || cType === 'shipping_discount'
              ? reaisToCents(parseNum(cValueReais))
              : undefined,
          maxDiscountCents:
            cType === 'percent' && parseNum(cMaxDiscReais) > 0
              ? reaisToCents(parseNum(cMaxDiscReais))
              : undefined,
          minOrderCents:
            parseNum(cMinOrderReais) > 0 ? reaisToCents(parseNum(cMinOrderReais)) : undefined,
          startsAt: cStartsAt ? new Date(cStartsAt).getTime() : undefined,
          endsAt: cEndsAt ? new Date(cEndsAt).getTime() : undefined,
          daysOfWeek: cDays.length > 0 ? cDays : undefined,
          timeWindowStart: cTimeStart || undefined,
          timeWindowEnd: cTimeEnd || undefined,
          usageLimitTotal: Number(cLimitTotal) > 0 ? Math.round(Number(cLimitTotal)) : undefined,
          usageLimitPerCustomer: Number(cLimitUser) > 0 ? Math.round(Number(cLimitUser)) : undefined,
          firstOrderOnly: cFirstOrder,
          newCustomersOnly: cNewCustomers,
          allowedPhones: phones.length > 0 ? phones : undefined,
          deliveryTypes: cDeliveryTypes.length > 0 ? cDeliveryTypes : undefined,
          allowedPaymentMethods: cPayments.length > 0 ? cPayments : undefined,
          eligibleCategoryIds: cCatIds.length > 0 ? cCatIds : undefined,
          eligibleProductIds: cProdIds.length > 0 ? cProdIds : undefined,
          excludePromoItems: cExcludePromo,
          restoreUsageOnCancel: cRestoreCancel,
          funding: 'store',
          active: editingCoupon?.active ?? true,
          createdByUid: editingCoupon?.createdByUid || firebaseUser.uid,
        },
        firebaseUser.uid
      );
      setEditingCoupon(null);
      setFeedback({ type: 'ok', text: 'Cupom salvo com sucesso!' });
      await loadAll();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Erro ao salvar cupom.',
      });
    } finally {
      setSavingCoupon(false);
    }
  };

  const openPromoForm = (promo?: AutoPromotion) => {
    setFeedback(null);
    if (!promo) {
      setEditingPromo({ active: true });
      setPTitle('');
      setPDesc('');
      setPType('free_shipping_over');
      setPPercent('10');
      setPMinOrderReais('80');
      setPBogoProdId('');
      setPBogoCatId('');
      setPDays([]);
      setPTimeStart('');
      setPTimeEnd('');
      return;
    }
    setEditingPromo(promo);
    setPTitle(promo.title);
    setPDesc(promo.description || '');
    setPType(promo.type);
    setPPercent(String(promo.percent ?? 10));
    setPMinOrderReais(promo.minOrderCents ? String(centsToReais(promo.minOrderCents)) : '80');
    setPBogoProdId(promo.bogoProductId || '');
    setPBogoCatId(promo.bogoCategoryId || '');
    setPDays(promo.daysOfWeek || []);
    setPTimeStart(promo.timeWindowStart || '');
    setPTimeEnd(promo.timeWindowEnd || '');
  };

  const handleSavePromo = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingPromo(true);
    setFeedback(null);
    try {
      const parseNum = (s: string) => Number(s.replace(',', '.')) || 0;
      await saveAutoPromotion({
        id: editingPromo?.id,
        storeId: store.id,
        title: pTitle.trim(),
        description: pDesc.trim() || undefined,
        type: pType,
        percent:
          pType === 'day_time_percent' || pType === 'min_cart_percent' || pType === 'first_order_percent'
            ? Math.max(1, Math.min(90, parseNum(pPercent)))
            : undefined,
        minOrderCents:
          pType === 'min_cart_percent' || pType === 'free_shipping_over'
            ? reaisToCents(parseNum(pMinOrderReais))
            : undefined,
        bogoProductId: pType === 'bogo' && pBogoProdId ? pBogoProdId : undefined,
        bogoCategoryId: pType === 'bogo' && pBogoCatId ? pBogoCatId : undefined,
        daysOfWeek: pDays.length > 0 ? pDays : undefined,
        timeWindowStart: pTimeStart || undefined,
        timeWindowEnd: pTimeEnd || undefined,
        active: editingPromo?.active ?? true,
      });
      setEditingPromo(null);
      setFeedback({ type: 'ok', text: 'Promoção automática salva!' });
      await loadAll();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Erro ao salvar promoção automática.',
      });
    } finally {
      setSavingPromo(false);
    }
  };

  // Coupon analytics report
  const reportStats = useMemo(() => {
    const validOrders = orders.filter((o) => o.status !== 'CANCELADO');
    const ordersWithCoupon = validOrders.filter((o) => Boolean(o.couponCode));
    const ordersWithoutCoupon = validOrders.filter((o) => !o.couponCode);

    const avgWithCouponCents = ordersWithCoupon.length
      ? Math.round(
          ordersWithCoupon.reduce(
            (s, o) => s + (o.financialSnapshot?.totalCents ?? reaisToCents(o.total)),
            0
          ) / ordersWithCoupon.length
        )
      : 0;
    const avgWithoutCouponCents = ordersWithoutCoupon.length
      ? Math.round(
          ordersWithoutCoupon.reduce(
            (s, o) => s + (o.financialSnapshot?.totalCents ?? reaisToCents(o.total)),
            0
          ) / ordersWithoutCoupon.length
        )
      : 0;

    // Customer order frequency to estimate new customers acquired with coupon
    const customerTotalCount = new Map<string, number>();
    validOrders.forEach((o) => {
      customerTotalCount.set(o.customerId, (customerTotalCount.get(o.customerId) || 0) + 1);
    });

    const perCoupon = coupons.map((c) => {
      const cOrders = validOrders.filter((o) => o.couponCode === c.code);
      const cUsages = usages.filter((u) => u.couponId === c.id && u.status === 'applied');
      const revenueCents = cOrders.reduce(
        (s, o) => s + (o.financialSnapshot?.totalCents ?? reaisToCents(o.total)),
        0
      );
      const discountCents =
        cOrders.reduce(
          (s, o) => s + (o.financialSnapshot?.totalDiscountCents ?? reaisToCents(o.discount)),
          0
        ) || cUsages.reduce((s, u) => s + u.discountCents, 0);
      const newCustomers = cOrders.filter((o) => (customerTotalCount.get(o.customerId) || 1) === 1).length;

      return {
        coupon: c,
        ordersCount: Math.max(c.usedCount, cOrders.length),
        revenueCents,
        discountCents,
        newCustomers,
      };
    });

    return { avgWithCouponCents, avgWithoutCouponCents, perCoupon };
  }, [coupons, orders, usages]);

  const formatCouponRuleSummary = (c: Coupon) => {
    const parts: string[] = [];
    if (c.type === 'percent') parts.push(`${c.percent}% OFF`);
    else if (c.type === 'fixed') parts.push(`${formatCentsBRL(c.valueCents ?? 0)} OFF`);
    else if (c.type === 'free_shipping') parts.push('Frete grátis');
    else parts.push(`${formatCentsBRL(c.valueCents ?? 0)} no frete`);

    if (c.maxDiscountCents) parts.push(`teto ${formatCentsBRL(c.maxDiscountCents)}`);
    if (c.minOrderCents) parts.push(`mín. ${formatCentsBRL(c.minOrderCents)}`);
    if (c.firstOrderOnly) parts.push('1º pedido');
    if (c.scope === 'platform') parts.push('Plataforma');
    return parts.join(' · ');
  };

  return (
    <div className="space-y-6">
      <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-xs text-stone-500 dark:text-stone-400">Marketing e Conversão</p>
          <h2 className="font-display text-xl font-bold">Cupons e Promoções Automáticas</h2>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => openCouponForm()}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 min-h-[44px] rounded-xl bg-[#EA1D2C] text-white text-xs font-bold hover:bg-red-700"
          >
            <Plus className="w-4 h-4" />
            Novo cupom
          </button>
          <button
            type="button"
            onClick={() => openPromoForm()}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 text-xs font-semibold hover:bg-stone-50 dark:hover:bg-stone-800"
          >
            <Sparkles className="w-4 h-4 text-amber-600" />
            Nova promoção automática
          </button>
        </div>
      </div>

      {/* Sub-navigation */}
      <div className="flex gap-2 border-b border-stone-200 dark:border-stone-800 pb-2 overflow-x-auto">
        {[
          { id: 'coupons', label: `Cupons (${coupons.length})`, icon: <Tag className="w-3.5 h-3.5" /> },
          {
            id: 'auto_promos',
            label: `Promoções Automáticas (${autoPromos.length})`,
            icon: <Sparkles className="w-3.5 h-3.5" />,
          },
          {
            id: 'report',
            label: 'Desempenho e Ticket',
            icon: <BarChart3 className="w-3.5 h-3.5" />,
          },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id as typeof tab)}
            className={`inline-flex items-center gap-2 px-4 py-2 min-h-[40px] rounded-xl text-xs font-semibold whitespace-nowrap ${
              tab === t.id
                ? 'bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900'
                : 'text-stone-600 dark:text-stone-400 hover:bg-stone-100 dark:hover:bg-stone-800'
            }`}
          >
            {t.icon}
            {t.label}
          </button>
        ))}
      </div>

      {feedback && (
        <div
          className={`p-3.5 rounded-xl border text-xs font-semibold ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-900 text-emerald-800 dark:text-emerald-200'
              : 'bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-900 text-red-700 dark:text-red-300'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {loading ? (
        <div className="h-40 rounded-2xl bg-stone-200 dark:bg-stone-800 animate-pulse" />
      ) : tab === 'coupons' ? (
        <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-2xl overflow-hidden">
          {coupons.length === 0 ? (
            <p className="p-8 text-center text-sm text-stone-500">
              Nenhum cupom cadastrado ainda. Clique em &quot;Novo cupom&quot; para criar o primeiro.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs tabular-nums">
                <thead className="bg-stone-50 dark:bg-stone-950/60 border-b border-stone-200 dark:border-stone-800 text-stone-500 uppercase">
                  <tr>
                    <th className="py-3 px-4 font-semibold">Código</th>
                    <th className="py-3 px-4 font-semibold">Regra</th>
                    <th className="py-3 px-4 font-semibold">Usos</th>
                    <th className="py-3 px-4 font-semibold">Validade</th>
                    <th className="py-3 px-4 font-semibold">Status</th>
                    <th className="py-3 px-4 font-semibold text-right">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100 dark:divide-stone-800">
                  {coupons.map((c) => {
                    const expired = Boolean(c.endsAt && c.endsAt < Date.now());
                    const exhausted = Boolean(
                      c.usageLimitTotal && c.usedCount >= c.usageLimitTotal
                    );
                    const isPlatform = c.scope === 'platform';
                    return (
                      <tr key={c.id} className="hover:bg-stone-50/70 dark:hover:bg-stone-800/30">
                        <td className="py-3 px-4">
                          <span className="font-mono font-bold text-sm">{c.code}</span>
                          <p className="text-[11px] text-stone-500 truncate max-w-[200px]">
                            {c.title}
                          </p>
                        </td>
                        <td className="py-3 px-4 text-stone-700 dark:text-stone-300">
                          {formatCouponRuleSummary(c)}
                        </td>
                        <td className="py-3 px-4 font-mono">
                          {c.usedCount}
                          {c.usageLimitTotal ? ` / ${c.usageLimitTotal}` : ''}
                        </td>
                        <td className="py-3 px-4 font-mono text-[11px] text-stone-500">
                          {c.endsAt ? new Date(c.endsAt).toLocaleDateString('pt-BR') : 'Contínuo'}
                        </td>
                        <td className="py-3 px-4">
                          <span
                            className={`font-semibold ${
                              expired || exhausted || !c.active
                                ? 'text-stone-400'
                                : 'text-emerald-700 dark:text-emerald-400'
                            }`}
                          >
                            {expired
                              ? 'Expirado'
                              : exhausted
                                ? 'Esgotado'
                                : c.active
                                  ? 'Ativo'
                                  : 'Pausado'}
                          </span>
                        </td>
                        <td className="py-3 px-4">
                          <div className="flex items-center justify-end gap-1.5">
                            {!isPlatform && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => openCouponForm(c, false)}
                                  className="px-2.5 py-1.5 rounded-lg border border-stone-200 dark:border-stone-700 hover:bg-stone-100 dark:hover:bg-stone-800 font-semibold"
                                >
                                  Editar
                                </button>
                                <button
                                  type="button"
                                  title={c.active ? 'Pausar' : 'Ativar'}
                                  onClick={async () => {
                                    await toggleCouponActive(c.id, !c.active);
                                    await loadAll();
                                  }}
                                  className="p-1.5 rounded-lg border border-stone-200 dark:border-stone-700 hover:bg-stone-100 dark:hover:bg-stone-800"
                                >
                                  {c.active ? (
                                    <Pause className="w-3.5 h-3.5" />
                                  ) : (
                                    <Play className="w-3.5 h-3.5" />
                                  )}
                                </button>
                                <button
                                  type="button"
                                  title="Duplicar"
                                  onClick={() => openCouponForm(c, true)}
                                  className="p-1.5 rounded-lg border border-stone-200 dark:border-stone-700 hover:bg-stone-100 dark:hover:bg-stone-800"
                                >
                                  <Copy className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  title="Excluir"
                                  onClick={async () => {
                                    await softDeleteCoupon(c.id);
                                    await loadAll();
                                  }}
                                  className="p-1.5 rounded-lg border border-red-200 dark:border-red-900 text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </>
                            )}
                            {isPlatform && (
                              <span className="text-[11px] text-stone-400">Gerido pelo Master</span>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : tab === 'auto_promos' ? (
        <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-2xl divide-y divide-stone-100 dark:divide-stone-800">
          {autoPromos.length === 0 ? (
            <p className="p-8 text-center text-sm text-stone-500">
              Nenhuma promoção automática configurada (frete grátis progressivo, Leve 2 Pague 1, happy hour).
            </p>
          ) : (
            autoPromos.map((p) => (
              <div key={p.id} className="p-4 flex flex-wrap items-center justify-between gap-4">
                <div className="space-y-1">
                  <p className="text-sm font-bold">{p.title}</p>
                  <p className="text-xs text-stone-500">
                    {p.type === 'free_shipping_over' &&
                      `Frete grátis acima de ${formatCentsBRL(p.minOrderCents ?? 0)}`}
                    {p.type === 'min_cart_percent' &&
                      `${p.percent}% OFF acima de ${formatCentsBRL(p.minOrderCents ?? 0)}`}
                    {p.type === 'day_time_percent' && `${p.percent}% OFF automático por horário/dia`}
                    {p.type === 'first_order_percent' && `${p.percent}% OFF no 1º pedido`}
                    {p.type === 'bogo' && 'Leve 2, Pague 1 (item de menor valor grátis)'}
                    {p.description ? ` · ${p.description}` : ''}
                  </p>
                </div>
                <div className="flex items-center gap-2 text-xs">
                  <span
                    className={`font-semibold ${
                      p.active ? 'text-emerald-700 dark:text-emerald-400' : 'text-stone-400'
                    }`}
                  >
                    {p.active ? 'Ativa' : 'Pausada'}
                  </span>
                  <button
                    type="button"
                    onClick={() => openPromoForm(p)}
                    className="px-3 py-1.5 rounded-lg border border-stone-200 dark:border-stone-700 font-semibold"
                  >
                    Editar
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await toggleAutoPromotionActive(p.id, !p.active);
                      await loadAll();
                    }}
                    className="px-3 py-1.5 rounded-lg border border-stone-200 dark:border-stone-700"
                  >
                    {p.active ? 'Pausar' : 'Ativar'}
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await softDeleteAutoPromotion(p.id);
                      await loadAll();
                    }}
                    className="p-1.5 rounded-lg border border-red-200 text-red-600"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      ) : (
        <div className="space-y-4">
          <div className="grid sm:grid-cols-2 gap-4 tabular-nums">
            <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-2xl p-4">
              <p className="text-xs text-stone-500">Ticket médio COM cupom</p>
              <p className="font-mono text-2xl font-extrabold mt-1">
                {formatCentsBRL(reportStats.avgWithCouponCents)}
              </p>
            </div>
            <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-2xl p-4">
              <p className="text-xs text-stone-500">Ticket médio SEM cupom</p>
              <p className="font-mono text-2xl font-extrabold mt-1">
                {formatCentsBRL(reportStats.avgWithoutCouponCents)}
              </p>
            </div>
          </div>

          <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-2xl overflow-x-auto mobile-table-scroll">
            <table className="w-full text-left text-xs tabular-nums min-w-[560px]">
              <thead className="bg-stone-50 dark:bg-stone-950/60 border-b border-stone-200 dark:border-stone-800 text-stone-500 uppercase">
                <tr>
                  <th className="py-3 px-4">Cupom</th>
                  <th className="py-3 px-4">Usos</th>
                  <th className="py-3 px-4">Receita gerada</th>
                  <th className="py-3 px-4">Total em descontos</th>
                  <th className="py-3 px-4">Clientes novos</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100 dark:divide-stone-800">
                {reportStats.perCoupon.map((row) => (
                  <tr key={row.coupon.id}>
                    <td className="py-3 px-4 font-mono font-bold">{row.coupon.code}</td>
                    <td className="py-3 px-4 font-mono">{row.ordersCount}</td>
                    <td className="py-3 px-4 font-mono">{formatCentsBRL(row.revenueCents)}</td>
                    <td className="py-3 px-4 font-mono text-amber-700 dark:text-amber-400">
                      -{formatCentsBRL(row.discountCents)}
                    </td>
                    <td className="py-3 px-4 font-mono">{row.newCustomers}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* COUPON EDITOR MODAL */}
      {editingCoupon && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center max-md:items-end justify-center p-4 max-md:p-0"
        >
          <form
            onSubmit={handleSaveCoupon}
            className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl max-md:rounded-b-none p-6 max-md:p-4 max-md:pb-[calc(1.5rem+env(safe-area-inset-bottom,0px))] w-full max-w-2xl max-h-[90vh] max-md:max-h-[92dvh] overflow-y-auto overscroll-contain space-y-4"
          >
            <h3 className="font-display text-lg font-bold">
              {editingCoupon.id ? 'Editar cupom' : 'Novo cupom'}
            </h3>

            <div className="grid sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Código único</label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    required
                    value={cCode}
                    onChange={(e) => setCCode(normalizeCouponCode(e.target.value))}
                    placeholder="EX: BEMVINDO15"
                    className="flex-1 px-3 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 font-mono text-sm uppercase"
                  />
                  <button
                    type="button"
                    onClick={() => setCCode(generateCouponCode('DESC'))}
                    className="px-3 rounded-xl border border-stone-200 dark:border-stone-700 text-xs font-semibold inline-flex items-center gap-1"
                    title="Gerar código automático"
                  >
                    <Wand2 className="w-3.5 h-3.5" />
                    Gerar
                  </button>
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Título para o cliente</label>
                <input
                  type="text"
                  required
                  value={cTitle}
                  onChange={(e) => setCTitle(e.target.value)}
                  placeholder="15% OFF no primeiro pedido"
                  className="w-full px-3 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-sm"
                />
              </div>
            </div>

            <div className="grid sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Tipo</label>
                <select
                  value={cType}
                  onChange={(e) => setCType(e.target.value as CouponType)}
                  className="w-full px-3 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-xs font-semibold"
                >
                  <option value="percent">Percentual (%)</option>
                  <option value="fixed">Valor fixo (R$)</option>
                  <option value="free_shipping">Frete grátis</option>
                  <option value="shipping_discount">Desconto no frete (R$)</option>
                </select>
              </div>
              {cType === 'percent' ? (
                <>
                  <div>
                    <label className="block text-xs font-semibold mb-1">Percentual (%)</label>
                    <input
                      type="number"
                      min={1}
                      max={100}
                      required
                      value={cPercent}
                      onChange={(e) => setCPercent(e.target.value)}
                      className="w-full px-3 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 font-mono text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">Teto máximo (R$, opcional)</label>
                    <input
                      type="text"
                      value={cMaxDiscReais}
                      onChange={(e) => setCMaxDiscReais(e.target.value)}
                      placeholder="Ex: 20,00"
                      className="w-full px-3 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 font-mono text-sm"
                    />
                  </div>
                </>
              ) : cType !== 'free_shipping' ? (
                <div>
                  <label className="block text-xs font-semibold mb-1">Valor do desconto (R$)</label>
                  <input
                    type="text"
                    required
                    value={cValueReais}
                    onChange={(e) => setCValueReais(e.target.value)}
                    placeholder="10,00"
                    className="w-full px-3 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 font-mono text-sm"
                  />
                </div>
              ) : null}
              <div>
                <label className="block text-xs font-semibold mb-1">Pedido mínimo (R$)</label>
                <input
                  type="text"
                  value={cMinOrderReais}
                  onChange={(e) => setCMinOrderReais(e.target.value)}
                  placeholder="Opcional"
                  className="w-full px-3 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 font-mono text-sm"
                />
              </div>
            </div>

            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Início (opcional)</label>
                <input
                  type="datetime-local"
                  value={cStartsAt}
                  onChange={(e) => setCStartsAt(e.target.value)}
                  className="w-full px-2.5 py-2 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Fim (opcional)</label>
                <input
                  type="datetime-local"
                  value={cEndsAt}
                  onChange={(e) => setCEndsAt(e.target.value)}
                  className="w-full px-2.5 py-2 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Limite total de usos</label>
                <input
                  type="number"
                  min={1}
                  value={cLimitTotal}
                  onChange={(e) => setCLimitTotal(e.target.value)}
                  placeholder="Ilimitado"
                  className="w-full px-3 py-2 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 font-mono text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Limite por cliente</label>
                <input
                  type="number"
                  min={1}
                  value={cLimitUser}
                  onChange={(e) => setCLimitUser(e.target.value)}
                  placeholder="Ilimitado"
                  className="w-full px-3 py-2 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 font-mono text-xs"
                />
              </div>
            </div>

            <div className="grid sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Dias da semana (vazio = todos)</label>
                <div className="flex flex-wrap gap-1.5">
                  {ALL_DAYS.map((d) => {
                    const active = cDays.includes(d);
                    return (
                      <button
                        key={d}
                        type="button"
                        onClick={() =>
                          setCDays((prev) =>
                            prev.includes(d) ? prev.filter((x) => x !== d) : [...prev, d]
                          )
                        }
                        className={`px-2 py-1 rounded-lg border text-[11px] font-semibold ${
                          active
                            ? 'bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900'
                            : 'border-stone-200 dark:border-stone-700'
                        }`}
                      >
                        {DAY_LABELS_PT[d].slice(0, 3)}
                      </button>
                    );
                  })}
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-xs font-semibold mb-1">Hora início</label>
                  <input
                    type="time"
                    value={cTimeStart}
                    onChange={(e) => setCTimeStart(e.target.value)}
                    className="w-full px-3 py-2 min-h-[40px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Hora fim</label>
                  <input
                    type="time"
                    value={cTimeEnd}
                    onChange={(e) => setCTimeEnd(e.target.value)}
                    className="w-full px-3 py-2 min-h-[40px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-xs"
                  />
                </div>
              </div>
            </div>

            <div className="grid sm:grid-cols-2 gap-3 text-xs">
              <div className="space-y-1.5">
                <span className="font-semibold block">Modalidades aceitas (vazio = todas)</span>
                <div className="flex gap-2">
                  {(
                    [
                      { id: 'delivery', label: 'Entrega' },
                      { id: 'pickup', label: 'Retirada' },
                    ] as const
                  ).map((dt) => (
                    <label key={dt.id} className="inline-flex items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={cDeliveryTypes.includes(dt.id)}
                        onChange={() =>
                          setCDeliveryTypes((prev) =>
                            prev.includes(dt.id)
                              ? prev.filter((x) => x !== dt.id)
                              : [...prev, dt.id]
                          )
                        }
                        className="accent-[#EA1D2C]"
                      />
                      {dt.label}
                    </label>
                  ))}
                </div>
              </div>
              <div className="space-y-1.5">
                <span className="font-semibold block">Formas de pagamento (vazio = todas)</span>
                <div className="flex flex-wrap gap-2">
                  {PAYMENT_OPTIONS.map((pm) => (
                    <label key={pm.id} className="inline-flex items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={cPayments.includes(pm.id)}
                        onChange={() =>
                          setCPayments((prev) =>
                            prev.includes(pm.id)
                              ? prev.filter((x) => x !== pm.id)
                              : [...prev, pm.id]
                          )
                        }
                        className="accent-[#EA1D2C]"
                      />
                      {pm.label}
                    </label>
                  ))}
                </div>
              </div>
            </div>

            <div className="grid sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-semibold mb-1">Categorias elegíveis (opcional)</label>
                <select
                  multiple
                  value={cCatIds}
                  onChange={(e) =>
                    setCCatIds(Array.from(e.target.selectedOptions).map((o) => o.value))
                  }
                  className="w-full p-2 rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 h-24"
                >
                  {categories.map((cat) => (
                    <option key={cat.id} value={cat.id}>
                      {cat.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">Produtos elegíveis (opcional)</label>
                <select
                  multiple
                  value={cProdIds}
                  onChange={(e) =>
                    setCProdIds(Array.from(e.target.selectedOptions).map((o) => o.value))
                  }
                  className="w-full p-2 rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 h-24"
                >
                  {products.map((pr) => (
                    <option key={pr.id} value={pr.id}>
                      {pr.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">
                Restringir a telefones específicos (opcional, separados por vírgula)
              </label>
              <input
                type="text"
                value={cPhonesRaw}
                onChange={(e) => setCPhonesRaw(e.target.value)}
                placeholder="11999990000, 11988887777"
                className="w-full px-3 py-2 min-h-[40px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-xs font-mono"
              />
            </div>

            <div className="grid sm:grid-cols-2 gap-2 text-xs pt-1">
              <label className="inline-flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={cFirstOrder}
                  onChange={(e) => setCFirstOrder(e.target.checked)}
                  className="accent-[#EA1D2C]"
                />
                Apenas primeiro pedido na loja
              </label>
              <label className="inline-flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={cNewCustomers}
                  onChange={(e) => setCNewCustomers(e.target.checked)}
                  className="accent-[#EA1D2C]"
                />
                Apenas clientes novos
              </label>
              <label className="inline-flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={cExcludePromo}
                  onChange={(e) => setCExcludePromo(e.target.checked)}
                  className="accent-[#EA1D2C]"
                />
                Não acumular em itens já em promoção
              </label>
              <label className="inline-flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={cRestoreCancel}
                  onChange={(e) => setCRestoreCancel(e.target.checked)}
                  className="accent-[#EA1D2C]"
                />
                Devolver uso se pedido for cancelado
              </label>
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-stone-200 dark:border-stone-800">
              <button
                type="button"
                onClick={() => setEditingCoupon(null)}
                className="px-4 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 text-xs font-semibold"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={savingCoupon}
                className="px-5 py-2.5 min-h-[44px] rounded-xl bg-[#EA1D2C] text-white text-xs font-bold hover:bg-red-700 disabled:opacity-60"
              >
                {savingCoupon ? 'Salvando...' : 'Salvar cupom'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* AUTO PROMOTION MODAL */}
      {editingPromo && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <form
            onSubmit={handleSavePromo}
            className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-6 w-full max-w-lg space-y-4"
          >
            <h3 className="font-display text-lg font-bold">
              {editingPromo.id ? 'Editar promoção automática' : 'Nova promoção automática'}
            </h3>
            <div>
              <label className="block text-xs font-semibold mb-1">Título exibido na loja</label>
              <input
                type="text"
                required
                value={pTitle}
                onChange={(e) => setPTitle(e.target.value)}
                placeholder="Ex: Frete grátis acima de R$ 80"
                className="w-full px-3 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Regra</label>
              <select
                value={pType}
                onChange={(e) => setPType(e.target.value as AutoPromotionType)}
                className="w-full px-3 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-xs font-semibold"
              >
                <option value="free_shipping_over">Frete grátis acima de X reais</option>
                <option value="min_cart_percent">% OFF acima de X reais no carrinho</option>
                <option value="day_time_percent">% OFF em dia/horário específico</option>
                <option value="first_order_percent">% OFF automático no 1º pedido</option>
                <option value="bogo">Leve 2, Pague 1 (BOGO)</option>
              </select>
            </div>
            {(pType === 'day_time_percent' ||
              pType === 'min_cart_percent' ||
              pType === 'first_order_percent') && (
              <div>
                <label className="block text-xs font-semibold mb-1">Desconto (%)</label>
                <input
                  type="number"
                  min={1}
                  max={90}
                  value={pPercent}
                  onChange={(e) => setPPercent(e.target.value)}
                  className="w-full px-3 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 font-mono text-sm"
                />
              </div>
            )}
            {(pType === 'free_shipping_over' || pType === 'min_cart_percent') && (
              <div>
                <label className="block text-xs font-semibold mb-1">Valor mínimo (R$)</label>
                <input
                  type="text"
                  value={pMinOrderReais}
                  onChange={(e) => setPMinOrderReais(e.target.value)}
                  className="w-full px-3 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 font-mono text-sm"
                />
              </div>
            )}
            {pType === 'bogo' && (
              <div className="grid sm:grid-cols-2 gap-3 text-xs">
                <div>
                  <label className="block font-semibold mb-1">Categoria (opcional)</label>
                  <select
                    value={pBogoCatId}
                    onChange={(e) => setPBogoCatId(e.target.value)}
                    className="w-full px-3 py-2 min-h-[40px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950"
                  >
                    <option value="">Qualquer categoria</option>
                    {categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold mb-1">Produto específico (opcional)</label>
                  <select
                    value={pBogoProdId}
                    onChange={(e) => setPBogoProdId(e.target.value)}
                    className="w-full px-3 py-2 min-h-[40px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950"
                  >
                    <option value="">Qualquer produto</option>
                    {products.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingPromo(null)}
                className="px-4 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 text-xs font-semibold"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={savingPromo}
                className="px-5 py-2.5 min-h-[44px] rounded-xl bg-[#EA1D2C] text-white text-xs font-bold hover:bg-red-700"
              >
                {savingPromo ? 'Salvando...' : 'Salvar promoção'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
