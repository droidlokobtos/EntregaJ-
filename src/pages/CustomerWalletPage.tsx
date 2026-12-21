import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { collection, getDocs, limit, orderBy, query, where } from 'firebase/firestore';
import { ArrowRight, Check, Copy, MapPin, Sparkles, Tag, Ticket, Wallet } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useCity } from '../contexts/CityContext';
import { isCityActiveInPlatform, isStoreMissingCity } from '../lib/cities';
import { listAvailableActiveCoupons, listCustomerCouponUsages } from '../lib/couponService';
import { getDevE2EData } from '../lib/e2eHarness';
import { db } from '../lib/firebase';
import { formatCentsBRL, reaisToCents } from '../lib/money';
import { getPlatformGlobalConfig } from '../lib/platformMasterService';
import { Coupon, CouponUsageRecord, Order, Store } from '../types/domain';

function describeCouponBenefit(c: Coupon): string {
  if (c.type === 'percent') {
    const cap = c.maxDiscountCents ? ` (máx. ${formatCentsBRL(c.maxDiscountCents)})` : '';
    return `${c.percent ?? 0}% OFF${cap}`;
  }
  if (c.type === 'fixed') {
    return `${formatCentsBRL(c.valueCents ?? 0)} de desconto`;
  }
  if (c.type === 'free_shipping') {
    return 'Frete Grátis';
  }
  return `${formatCentsBRL(c.valueCents ?? 0)} OFF no frete`;
}

export function CustomerWalletPage() {
  const { firebaseUser, guestSession } = useAuth();
  const { selectedCity, setSelectorOpen } = useCity();
  const [coupons, setCoupons] = useState<Coupon[]>([]);
  const [stores, setStores] = useState<Store[]>([]);
  const [usages, setUsages] = useState<CouponUsageRecord[]>([]);
  const [customerOrders, setCustomerOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [storeFilter, setStoreFilter] = useState<string>('all');

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      try {
        const devFixture = getDevE2EData();
        const gCfg = devFixture?.platformConfig || (await getPlatformGlobalConfig());
        const cityReleased = isCityActiveInPlatform(selectedCity.cityId, gCfg);

        let cityStores: Store[] = [];
        if (cityReleased) {
          if (devFixture?.stores) {
            cityStores = devFixture.stores.filter(
              (s) =>
                s.status === 'active' &&
                s.subscriptionStatus !== 'blocked' &&
                !isStoreMissingCity(s) &&
                Array.isArray(s.servedCityIds) &&
                s.servedCityIds.includes(selectedCity.cityId)
            );
          } else {
            const storesSnap = await getDocs(
              query(
                collection(db, 'stores'),
                where('status', '==', 'active'),
                where('servedCityIds', 'array-contains', selectedCity.cityId),
                limit(50)
              )
            );
            cityStores = storesSnap.docs
              .map((d) => d.data() as Store)
              .filter((s) => s.subscriptionStatus !== 'blocked' && !isStoreMissingCity(s));
          }
        }

        const activeCoupons =
          cityStores.length > 0 ? await listAvailableActiveCoupons().catch(() => []) : [];
        const cityStoreIds = new Set(cityStores.map((s) => s.id));
        const cityScopedCoupons = activeCoupons.filter((c) => {
          if (c.scope === 'store') {
            return Boolean(c.storeId && cityStoreIds.has(c.storeId));
          }
          if (Array.isArray(c.participatingStoreIds) && c.participatingStoreIds.length > 0) {
            return c.participatingStoreIds.some((id) => cityStoreIds.has(id));
          }
          return cityStores.length > 0;
        });

        if (active) {
          setCoupons(cityScopedCoupons);
          setStores(cityStores);
          setStoreFilter('all');
        }

        if (firebaseUser) {
          const [usageList, ordersSnap] = await Promise.all([
            listCustomerCouponUsages(firebaseUser.uid).catch(() => []),
            getDocs(
              query(
                collection(db, 'orders'),
                where('customerId', '==', firebaseUser.uid),
                orderBy('createdAt', 'desc'),
                limit(50)
              )
            ).catch(() => null),
          ]);
          if (active) {
            setUsages(usageList);
            if (ordersSnap) {
              setCustomerOrders(ordersSnap.docs.map((d) => d.data() as Order));
            }
          }
        }
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [firebaseUser, selectedCity.cityId]);

  const storeById = useMemo(() => {
    const map = new Map<string, Store>();
    stores.forEach((s) => map.set(s.id, s));
    return map;
  }, [stores]);

  const totalSavedCents = useMemo(() => {
    const orderSaved = customerOrders
      .filter((o) => o.status !== 'CANCELADO')
      .reduce(
        (sum, o) =>
          sum + (o.financialSnapshot?.totalDiscountCents ?? reaisToCents(o.discount || 0)),
        0
      );
    if (orderSaved > 0) return orderSaved;
    return usages
      .filter((u) => u.status === 'applied')
      .reduce((sum, u) => sum + (u.discountCents || 0), 0);
  }, [customerOrders, usages]);

  const filteredCoupons = useMemo(() => {
    if (storeFilter === 'all') return coupons;
    if (storeFilter === 'platform') return coupons.filter((c) => c.scope === 'platform');
    return coupons.filter((c) => c.scope === 'platform' || c.storeId === storeFilter);
  }, [coupons, storeFilter]);

  const handleCopy = async (coupon: Coupon) => {
    await navigator.clipboard.writeText(coupon.code).catch(() => {});
    setCopiedId(coupon.id);
    setTimeout(() => setCopiedId((cur) => (cur === coupon.id ? null : cur)), 2000);
  };

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-8 space-y-8">
      {/* Header + Savings Summary */}
      <div className="grid sm:grid-cols-3 gap-4 items-stretch">
        <div className="sm:col-span-2 bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-6 flex flex-col justify-between gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 text-[#EA1D2C]">
              <Wallet className="w-5 h-5" />
              <span className="text-xs font-bold uppercase tracking-wider">Carteira do Cliente</span>
            </div>
            <button
              type="button"
              onClick={() => setSelectorOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] rounded-xl border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-800 text-xs font-semibold hover:border-[#EA1D2C]"
            >
              <MapPin className="w-3.5 h-3.5 text-[#EA1D2C]" />
              {selectedCity.city} - {selectedCity.state}
              <span className="text-[#EA1D2C] font-bold">· Trocar</span>
            </button>
          </div>
          <div>
            <h1 className="font-display text-2xl sm:text-3xl font-extrabold">
              Seus Cupons & Economia
            </h1>
            <p className="text-sm text-stone-600 dark:text-stone-400 mt-1">
              Mostrando cupons ativos para lojas que atendem <strong>{selectedCity.city} - {selectedCity.state}</strong>.
            </p>
          </div>
        </div>

        <div className="bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 rounded-3xl p-6 flex flex-col justify-between">
          <span className="text-xs font-bold text-emerald-800 dark:text-emerald-300 flex items-center gap-1.5">
            <Sparkles className="w-4 h-4" />
            Total Economizado
          </span>
          <div>
            <p className="font-display text-3xl font-extrabold tabular-nums text-emerald-700 dark:text-emerald-300">
              {formatCentsBRL(totalSavedCents)}
            </p>
            <p className="text-[11px] text-emerald-800/80 dark:text-emerald-300/80 mt-1">
              {firebaseUser && !firebaseUser.isAnonymous
                ? `${customerOrders.filter((o) => o.status !== 'CANCELADO' && (o.discount > 0 || (o.financialSnapshot?.totalDiscountCents ?? 0) > 0)).length} pedido(s) com desconto`
                : guestSession || firebaseUser?.isAnonymous
                  ? 'Entre com Google/SMS para consolidar seu histórico'
                  : 'Faça login para acompanhar todo seu histórico'}
            </p>
          </div>
        </div>
      </div>

      {/* Store Filter */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-display text-lg font-bold flex items-center gap-2">
          <Ticket className="w-5 h-5 text-[#EA1D2C]" />
          Cupons Disponíveis em {selectedCity.city} ({filteredCoupons.length})
        </h2>
        <select
          value={storeFilter}
          onChange={(e) => setStoreFilter(e.target.value)}
          className="max-md:w-full px-3.5 py-2 min-h-[40px] max-md:min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 text-xs font-semibold"
        >
          <option value="all">Todas as lojas da cidade e plataforma</option>
          <option value="platform">Somente campanhas da plataforma</option>
          {stores.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </div>

      {loading ? (
        <div className="grid sm:grid-cols-2 gap-4">
          <div className="h-32 rounded-3xl bg-stone-200 dark:bg-stone-800 animate-pulse" />
          <div className="h-32 rounded-3xl bg-stone-200 dark:bg-stone-800 animate-pulse" />
        </div>
      ) : filteredCoupons.length === 0 ? (
        <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-8 text-center space-y-2">
          <Tag className="w-8 h-8 text-stone-400 mx-auto" />
          <p className="font-bold text-sm">Nenhum cupom ativo encontrado para este filtro</p>
          <p className="text-xs text-stone-500">
            Visite os estabelecimentos no marketplace para conferir promoções automáticas no cardápio.
          </p>
        </div>
      ) : (
        <div className="grid sm:grid-cols-2 gap-4">
          {filteredCoupons.map((c) => {
            const targetStore = c.scope === 'store' ? storeById.get(c.storeId) : undefined;
            return (
              <div
                key={c.id}
                className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-5 flex flex-col justify-between gap-4"
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-base font-extrabold text-[#EA1D2C]">
                      {c.code}
                    </span>
                    <span className="text-xs font-bold text-emerald-600 tabular-nums">
                      {describeCouponBenefit(c)}
                    </span>
                  </div>
                  <p className="text-sm font-bold">{c.title}</p>
                  {c.description && (
                    <p className="text-xs text-stone-500 dark:text-stone-400">{c.description}</p>
                  )}
                  <p className="text-[11px] text-stone-500">
                    {c.scope === 'platform'
                      ? 'Válido na plataforma'
                      : `Exclusivo: ${targetStore?.name || 'Loja participante'}`}
                    {c.minOrderCents ? ` · Mín. ${formatCentsBRL(c.minOrderCents)}` : ''}
                    {c.firstOrderOnly ? ' · 1º pedido' : ''}
                    {c.deliveryTypes?.length === 1 && c.deliveryTypes[0] === 'pickup'
                      ? ' · Retirada'
                      : ''}
                  </p>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-stone-100 dark:border-stone-800">
                  <button
                    type="button"
                    onClick={() => void handleCopy(c)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[38px] max-md:min-h-[44px] rounded-xl bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 text-xs font-bold"
                  >
                    {copiedId === c.id ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                        Copiado!
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        Copiar código
                      </>
                    )}
                  </button>

                  {targetStore ? (
                    <Link
                      to={`/r/${targetStore.slug}`}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-[#EA1D2C] hover:underline"
                    >
                      Ir para {targetStore.name}
                      <ArrowRight className="w-3.5 h-3.5" />
                    </Link>
                  ) : (
                    <Link
                      to="/"
                      className="inline-flex items-center gap-1 text-xs font-semibold text-[#EA1D2C] hover:underline"
                    >
                      Escolher loja
                      <ArrowRight className="w-3.5 h-3.5" />
                    </Link>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Savings History */}
      {firebaseUser && usages.length > 0 && (
        <section className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-6 space-y-3">
          <h2 className="font-display text-base font-bold">Histórico de Cupons Aplicados</h2>
          <div className="divide-y divide-stone-100 dark:divide-stone-800 text-xs">
            {usages.map((u) => (
              <div key={u.id} className="py-2.5 flex items-center justify-between gap-3">
                <div>
                  <span className="font-mono font-bold text-[#EA1D2C]">{u.code}</span>
                  <span className="text-stone-500 ml-2">
                    {u.status === 'restored' ? '(Estornado/Restaurado)' : 'Aplicado no pedido'}
                  </span>
                </div>
                <span className="font-mono font-bold text-emerald-600 tabular-nums">
                  {u.status === 'restored' ? 'R$ 0,00' : `-${formatCentsBRL(u.discountCents)}`}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
