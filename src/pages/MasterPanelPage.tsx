import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Bike,
  CheckCircle2,
  Clock,
  Download,
  Globe2,
  LifeBuoy,
  MapPin,
  Search,
  Settings,
  ShieldAlert,
  Sparkles,
  Store as StoreIcon,
  XCircle,
} from 'lucide-react';
import { MasterCitiesPanel } from '../components/master/MasterCitiesPanel';
import { MasterFinancialPanel } from '../components/master/MasterFinancialPanel';
import { MasterMarketplacePanel } from '../components/master/MasterMarketplacePanel';
import { MasterSettingsAndProdPanel } from '../components/master/MasterSettingsAndProdPanel';
import { MasterSupportPanel } from '../components/master/MasterSupportPanel';
import { MobileBottomNav } from '../components/mobile/MobileBottomNav';
import { useAuth } from '../contexts/AuthContext';
import { useCity } from '../contexts/CityContext';
import { findCityById, formatCityLabel, isStoreMissingCity } from '../lib/cities';
import { listPlatformCities } from '../lib/cityService';
import {
  DEFAULT_PLATFORM_DISPATCH_CONFIG,
  getCourierRegistrationStatus,
} from '../lib/dispatchService';
import { getDevE2EData } from '../lib/e2eHarness';
import { listAllOrdersForMasterFinance } from '../lib/financialService';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { formatCentsBRL } from '../lib/money';
import {
  getPlatformGlobalConfig,
  migrateStoresMissingCity,
} from '../lib/platformMasterService';
import {
  DEFAULT_PLATFORM_GLOBAL_CONFIG,
  resolveStoreMonthlyCharge,
} from '../lib/subscriptionEngine';
import { seedDemoPlatformData } from '../lib/seedData';
import {
  AuditLog,
  CityInterestLead,
  Courier,
  CourierRegistrationStatus,
  Order,
  PlatformCity,
  PlatformDispatchConfig,
  PlatformGlobalConfig,
  Store,
} from '../types/domain';

type MasterTab =
  | 'overview'
  | 'cities'
  | 'stores'
  | 'marketplace'
  | 'finance'
  | 'support'
  | 'config';

export function MasterPanelPage({
  initialTab = 'overview',
}: {
  initialTab?: 'overview' | 'finance' | 'cities';
}) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { firebaseUser, profile, isMaster, refreshSessionData } = useAuth();
  const { refreshPlatformCities } = useCity();
  const [selectedTab, setSelectedTab] = useState<MasterTab>(
    pathname === '/master/financeiro' || initialTab === 'finance'
      ? 'finance'
      : pathname === '/master/cidades' || initialTab === 'cities'
        ? 'cities'
        : 'overview'
  );

  useEffect(() => {
    if (pathname === '/master/financeiro') {
      setSelectedTab('finance');
    } else if (pathname === '/master/cidades') {
      setSelectedTab('cities');
    }
  }, [pathname]);

  const [stores, setStores] = useState<Store[]>([]);
  const [cities, setCities] = useState<PlatformCity[]>([]);
  const [cityLeads, setCityLeads] = useState<CityInterestLead[]>([]);
  const [couriers, setCouriers] = useState<Courier[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [auditSearch, setAuditSearch] = useState('');
  const [dispatchCfg, setDispatchCfg] = useState<PlatformDispatchConfig>(
    DEFAULT_PLATFORM_DISPATCH_CONFIG
  );
  const [globalCfg, setGlobalCfg] = useState<PlatformGlobalConfig>(
    DEFAULT_PLATFORM_GLOBAL_CONFIG
  );
  const [savingCfg, setSavingCfg] = useState(false);
  const [loading, setLoading] = useState(true);
  const [seeding, setSeeding] = useState(false);
  const [migratingCities, setMigratingCities] = useState(false);
  const [cityFilterId, setCityFilterId] = useState<string>('all');
  const [rejectionReasons, setRejectionReasons] = useState<Record<string, string>>({});
  const [actionToast, setActionToast] = useState('');

  const actorUid = firebaseUser?.uid || '';
  const actorName = profile?.displayName || 'Administrador Master';

  const loadMasterData = useCallback(async () => {
    if (!isMaster) return;
    setLoading(true);
    try {
      const devFixture = getDevE2EData();
      if (devFixture?.cities || devFixture?.stores) {
        if (devFixture.stores) setStores(devFixture.stores);
        if (devFixture.cities) setCities(devFixture.cities);
        if (devFixture.cityInterestLeads) setCityLeads(devFixture.cityInterestLeads);
        if (devFixture.platformConfig) setGlobalCfg(devFixture.platformConfig);
        setLoading(false);
        return;
      }

      const [
        storesSnap,
        couriersSnap,
        logsSnap,
        cfgSnap,
        gCfg,
        recentOrders,
        platformCitiesList,
        leadsSnap,
      ] = await Promise.all([
        getDocs(query(collection(db, 'stores'), limit(80))),
        getDocs(query(collection(db, 'couriers'), limit(100))),
        getDocs(
          query(collection(db, 'auditLogs'), orderBy('createdAt', 'desc'), limit(80))
        ),
        getDoc(doc(db, 'platformConfig', 'dispatch')).catch(() => null),
        getPlatformGlobalConfig(),
        listAllOrdersForMasterFinance(300).catch(() => [] as Order[]),
        listPlatformCities(true),
        getDocs(query(collection(db, 'cityInterestLeads'), limit(300))).catch(() => null),
      ]);
      setStores(storesSnap.docs.map((d) => d.data() as Store));
      setCouriers(couriersSnap.docs.map((d) => d.data() as Courier));
      setLogs(logsSnap.docs.map((d) => d.data() as AuditLog));
      setOrders(recentOrders);
      setGlobalCfg(gCfg);
      setCities(platformCitiesList);
      setCityLeads(
        leadsSnap ? leadsSnap.docs.map((d) => d.data() as CityInterestLead) : []
      );
      if (cfgSnap && cfgSnap.exists()) {
        setDispatchCfg(cfgSnap.data() as PlatformDispatchConfig);
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, 'master/overview');
    } finally {
      setLoading(false);
    }
  }, [isMaster]);

  useEffect(() => {
    void loadMasterData();
  }, [loadMasterData]);

  const globalFifoOnline = useMemo(() => {
    return couriers
      .filter((c) => c.approved && c.status === 'ONLINE_LIVRE')
      .sort((a, b) => (a.queueSince ?? a.onlineSince ?? 0) - (b.queueSince ?? b.onlineSince ?? 0));
  }, [couriers]);

  const missingCityStores = useMemo(
    () => stores.filter((s) => isStoreMissingCity(s)),
    [stores]
  );

  const cityFilterOptions = useMemo(() => {
    const map = new Map<string, string>();
    stores.forEach((s) => {
      if (s.cityId) {
        const c = findCityById(s.cityId);
        map.set(s.cityId, c ? formatCityLabel(c) : `${s.city || s.cityId}${s.state ? ` - ${s.state}` : ''}`);
      }
    });
    return Array.from(map.entries()).sort((a, b) => a[1].localeCompare(b[1], 'pt-BR'));
  }, [stores]);

  const filteredStoresByCity = useMemo(() => {
    if (cityFilterId === 'all') return stores;
    if (cityFilterId === 'missing') return stores.filter((s) => isStoreMissingCity(s));
    return stores.filter(
      (s) =>
        s.cityId === cityFilterId ||
        (Array.isArray(s.servedCityIds) && s.servedCityIds.includes(cityFilterId))
    );
  }, [stores, cityFilterId]);

  const filteredOrdersByCity = useMemo(() => {
    if (cityFilterId === 'all') return orders;
    const allowedIds = new Set(filteredStoresByCity.map((s) => s.id));
    return orders.filter((o) => allowedIds.has(o.storeId));
  }, [orders, filteredStoresByCity, cityFilterId]);

  const productMetrics = useMemo(() => {
    const activeStores = filteredStoresByCity.filter(
      (s) => s.status === 'active' && s.subscriptionStatus !== 'blocked'
    ).length;
    const blockedStores = filteredStoresByCity.filter(
      (s) => s.status === 'blocked' || s.status === 'suspended' || s.subscriptionStatus === 'blocked'
    ).length;

    const now = Date.now();
    const dayAgo = now - 24 * 60 * 60 * 1000;
    const ordersLast24h = filteredOrdersByCity.filter((o) => {
      const ts = o.statusHistory?.[0]?.at ?? 0;
      return ts >= dayAgo;
    }).length;

    const delivered = filteredOrdersByCity.filter((o) => o.status === 'ENTREGUE');
    const cancelled = filteredOrdersByCity.filter((o) => o.status === 'CANCELADO');
    const completionRate =
      filteredOrdersByCity.length > 0
        ? Math.round((delivered.length / filteredOrdersByCity.length) * 100)
        : 0;

    // Average delivery time in minutes for orders with timestamps
    const deliveryDurations: number[] = [];
    for (const o of delivered) {
      const start = o.statusHistory?.[0]?.at;
      const end = o.statusHistory?.find((h) => h.status === 'ENTREGUE')?.at;
      if (start && end && end > start) {
        deliveryDurations.push((end - start) / 60_000);
      }
    }
    const avgDeliveryMin =
      deliveryDurations.length > 0
        ? Math.round(
            deliveryDurations.reduce((a, b) => a + b, 0) / deliveryDurations.length
          )
        : 32;

    const cancelReasonsMap = new Map<string, number>();
    for (const o of cancelled) {
      const reason = (o.cancelReason || 'Motivo não informado').trim();
      cancelReasonsMap.set(reason, (cancelReasonsMap.get(reason) || 0) + 1);
    }
    const topCancelReasons = Array.from(cancelReasonsMap.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5);

    return {
      activeStores,
      blockedStores,
      ordersLast24h,
      completionRate,
      avgDeliveryMin,
      cancelledCount: cancelled.length,
      topCancelReasons,
    };
  }, [filteredStoresByCity, filteredOrdersByCity]);

  const filteredLogs = useMemo(() => {
    const q = auditSearch.trim().toLowerCase();
    if (!q) return logs;
    return logs.filter(
      (l) =>
        l.action.toLowerCase().includes(q) ||
        l.targetCollection.toLowerCase().includes(q) ||
        (l.details || '').toLowerCase().includes(q) ||
        (l.actorName || '').toLowerCase().includes(q) ||
        (l.reason || '').toLowerCase().includes(q)
    );
  }, [logs, auditSearch]);

  const handleUpdateStoreStatus = async (
    store: Store,
    status: Store['status']
  ) => {
    try {
      await updateDoc(doc(db, 'stores', store.id), {
        status,
        ...(status === 'active' ? { subscriptionStatus: 'active' } : {}),
        ...(status === 'blocked' ? { subscriptionStatus: 'blocked', isOpen: false } : {}),
        updatedAt: serverTimestamp(),
      });
      const auditRef = doc(collection(db, 'auditLogs'));
      await setDoc(auditRef, {
        id: auditRef.id,
        actorUid,
        actorName,
        action: 'STORE_STATUS_CHANGED',
        targetCollection: 'stores',
        targetId: store.id,
        storeId: store.id,
        details: `Status de ${store.name} alterado de ${store.status} para ${status}`,
        createdAt: serverTimestamp(),
      });
      await loadMasterData();
      setActionToast(`Status de ${store.name} atualizado para ${status}.`);
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `stores/${store.id}`);
    }
  };

  const handleExportStoreLgpdJson = (store: Store) => {
    const storeOrders = orders.filter((o) => o.storeId === store.id);
    const payload = {
      exportedAt: new Date().toISOString(),
      exportedBy: actorName,
      store,
      ordersCount: storeOrders.length,
      orders: storeOrders.slice(0, 100),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `lgpd-loja-${store.slug}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleToggleKitchenHidePrices = async (store: Store) => {
    const nextConfig = {
      hidePrices: !(store.kitchenConfig?.hidePrices ?? true),
      hideCustomerInfo: store.kitchenConfig?.hideCustomerInfo ?? false,
      stationFilter: store.kitchenConfig?.stationFilter ?? 'todas',
    };
    try {
      await updateDoc(doc(db, 'stores', store.id), {
        kitchenConfig: nextConfig,
        updatedAt: serverTimestamp(),
      });
      setStores((prev) =>
        prev.map((s) => (s.id === store.id ? { ...s, kitchenConfig: nextConfig } : s))
      );
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `stores/${store.id}`);
    }
  };

  const handleUpdateCourierStatus = async (
    courier: Courier,
    nextStatus: CourierRegistrationStatus
  ) => {
    try {
      const approved = nextStatus === 'APROVADO';
      const reason = rejectionReasons[courier.uid]?.trim();
      await updateDoc(doc(db, 'couriers', courier.uid), {
        registrationStatus: nextStatus,
        approved,
        ...(approved ? {} : { status: 'OFFLINE', currentOfferId: '' }),
        ...(reason && !approved ? { rejectionReason: reason } : {}),
        updatedAt: serverTimestamp(),
      });
      await setDoc(
        doc(db, 'courierQueue', courier.uid),
        {
          uid: courier.uid,
          affiliationType: courier.affiliationType,
          ...(courier.storeId ? { storeId: courier.storeId } : {}),
          registrationStatus: nextStatus,
          status: approved ? courier.status || 'OFFLINE' : 'OFFLINE',
          queueSince: Number(courier.queueSince || 0),
          lastHeartbeatAt: Number(courier.lastHeartbeatAt || 0),
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
      setCouriers((prev) =>
        prev.map((c) =>
          c.uid === courier.uid
            ? {
                ...c,
                registrationStatus: nextStatus,
                approved,
                ...(approved ? {} : { status: 'OFFLINE' }),
                ...(reason && !approved ? { rejectionReason: reason } : {}),
              }
            : c
        )
      );
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `couriers/${courier.uid}`);
    }
  };

  const handleSaveDispatchConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingCfg(true);
    try {
      await setDoc(
        doc(db, 'platformConfig', 'dispatch'),
        {
          ...dispatchCfg,
          id: 'dispatch',
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
      setActionToast('Regras globais da fila FIFO salvas.');
    } finally {
      setSavingCfg(false);
    }
  };

  const handleSeed = async () => {
    if (!firebaseUser) return;
    setSeeding(true);
    try {
      await seedDemoPlatformData(firebaseUser.uid, true);
      await loadMasterData();
      await refreshSessionData();
      setActionToast('Dados completos de demonstração carregados com sucesso.');
    } finally {
      setSeeding(false);
    }
  };

  const handleMigrateMissingCities = async () => {
    if (!firebaseUser) return;
    setMigratingCities(true);
    try {
      const count = await migrateStoresMissingCity({
        stores,
        actorUid,
        actorName,
      });
      await loadMasterData();
      setActionToast(
        count > 0
          ? `${count} loja(s) migrada(s) com cidade IBGE estruturada.`
          : 'Nenhuma loja sem cidade pôde ser inferida automaticamente. Edite manualmente.'
      );
    } finally {
      setMigratingCities(false);
    }
  };

  const tabs: { id: MasterTab; label: string; icon: typeof Activity }[] = [
    { id: 'overview', label: 'Visão Geral', icon: Activity },
    { id: 'cities', label: 'Cidades', icon: MapPin },
    { id: 'stores', label: 'Lojas & Entregadores', icon: StoreIcon },
    { id: 'marketplace', label: 'Marketplace', icon: Globe2 },
    { id: 'finance', label: 'Financeiro & Faturas', icon: BarChart3 },
    { id: 'support', label: 'Suporte & Moderação', icon: LifeBuoy },
    { id: 'config', label: 'Config, Auditoria & Produção', icon: Settings },
  ];

  const handleSwitchTab = (tab: MasterTab) => {
    setSelectedTab(tab);
    if (tab === 'finance' && pathname !== '/master/financeiro') {
      navigate('/master/financeiro');
    } else if (tab === 'cities' && pathname !== '/master/cidades') {
      navigate('/master/cidades');
    } else if (
      tab !== 'finance' &&
      tab !== 'cities' &&
      (pathname === '/master/financeiro' || pathname === '/master/cidades')
    ) {
      navigate('/master');
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 max-md:px-3 max-md:py-5 max-md:pb-24 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-extrabold">
            Painel Master da Plataforma
          </h1>
          <p className="text-sm text-stone-600 dark:text-stone-400">
            Governança completa multi-tenant: métricas, lojas, entregadores, marketplace, faturamento Pix manual, suporte e produção.
          </p>
        </div>
        <button
          type="button"
          onClick={handleSeed}
          disabled={seeding}
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[44px] max-md:w-full rounded-xl bg-[#EA1D2C] text-white text-xs font-semibold hover:bg-red-700 disabled:opacity-60"
        >
          <Sparkles className="w-4 h-4" />
          {seeding ? 'Carregando...' : 'Seed completo de demonstração'}
        </button>
      </div>

      {/* Desktop / Tablet Navigation Tabs (Mobile uses MobileBottomNav + Mais Sheet) */}
      <div className="hidden md:flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1 border-b border-stone-200 dark:border-stone-800">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const active = selectedTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => handleSwitchTab(tab.id)}
              className={`inline-flex items-center gap-1.5 px-4 py-2.5 min-h-[42px] rounded-t-xl text-xs font-bold whitespace-nowrap shrink-0 border-b-2 transition-colors ${
                active
                  ? 'border-[#EA1D2C] text-[#EA1D2C] bg-red-50/40 dark:bg-red-950/20'
                  : 'border-transparent text-stone-500 hover:text-stone-900 dark:hover:text-stone-100'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {actionToast && (
        <div className="p-3.5 rounded-2xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/30 text-xs font-semibold text-emerald-800 dark:text-emerald-300 flex items-center justify-between gap-2">
          <span>{actionToast}</span>
          <button
            type="button"
            onClick={() => setActionToast('')}
            className="text-emerald-700 dark:text-emerald-300 font-bold"
          >
            ×
          </button>
        </div>
      )}

      {/* Alert for stores missing structured city */}
      {missingCityStores.length > 0 && (
        <div className="p-4 rounded-2xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 text-xs text-amber-900 dark:text-amber-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <div>
              <p className="font-bold">
                {missingCityStores.length} loja(s) sem cidade configurada — oculta(s) no marketplace
              </p>
              <p className="text-[11px] opacity-90">
                Lojas sem cidade/UF (IBGE) não aparecem para clientes até serem regularizadas.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setCityFilterId('missing');
                handleSwitchTab('stores');
              }}
              className="px-3 py-1.5 min-h-[36px] rounded-xl border border-amber-400 font-bold"
            >
              Ver lojas sem cidade
            </button>
            <button
              type="button"
              disabled={migratingCities}
              onClick={() => void handleMigrateMissingCities()}
              className="px-3 py-1.5 min-h-[36px] rounded-xl bg-amber-600 text-white font-bold disabled:opacity-60"
            >
              {migratingCities ? 'Migrando...' : 'Auto-migrar legado'}
            </button>
          </div>
        </div>
      )}

      {/* City filter strip for Overview & Stores */}
      {(selectedTab === 'overview' || selectedTab === 'stores') && (
        <div className="flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-2xl px-4 py-3 text-xs">
          <span className="font-bold flex items-center gap-1.5 text-stone-700 dark:text-stone-300">
            <MapPin className="w-4 h-4 text-[#EA1D2C]" />
            Filtrar métricas e lojas por cidade:
          </span>
          <select
            aria-label="Filtrar painel Master por cidade"
            value={cityFilterId}
            onChange={(e) => setCityFilterId(e.target.value)}
            className="px-3 py-2 min-h-[40px] rounded-xl border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-950 text-xs font-semibold"
          >
            <option value="all">Todas as cidades ({stores.length} lojas)</option>
            {cityFilterOptions.map(([cid, label]) => (
              <option key={cid} value={cid}>
                {label}
              </option>
            ))}
            {missingCityStores.length > 0 && (
              <option value="missing">
                Sem cidade configurada ({missingCityStores.length})
              </option>
            )}
          </select>
        </div>
      )}

      {selectedTab === 'cities' && (
        <MasterCitiesPanel
          cities={cities}
          stores={stores}
          orders={orders}
          couriers={couriers}
          leads={cityLeads}
          globalConfig={globalCfg}
          actorUid={actorUid}
          actorName={actorName}
          onChanged={async () => {
            await loadMasterData();
            await refreshPlatformCities();
          }}
          onGlobalConfigSaved={setGlobalCfg}
        />
      )}

      {selectedTab === 'finance' && (
        <MasterFinancialPanel
          stores={stores}
          actorUid={actorUid}
          actorName={actorName}
          onStoresChanged={() => void loadMasterData()}
        />
      )}

      {selectedTab === 'marketplace' && (
        <MasterMarketplacePanel
          config={globalCfg}
          stores={stores}
          actorUid={actorUid}
          actorName={actorName}
          onConfigSaved={setGlobalCfg}
        />
      )}

      {selectedTab === 'support' && (
        <MasterSupportPanel
          stores={stores}
          actorUid={actorUid}
          actorName={actorName}
        />
      )}

      {selectedTab === 'config' && (
        <div className="space-y-8">
          <MasterSettingsAndProdPanel
            config={globalCfg}
            actorUid={actorUid}
            actorName={actorName}
            onConfigSaved={setGlobalCfg}
          />

          {/* Searchable Audit Logs */}
          <section className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-lg font-bold">
                  Trilha de Auditoria Pesquisável ({filteredLogs.length})
                </h2>
                <p className="text-xs text-stone-500">
                  Registro imutável de confirmações Pix, faturas, condições de assinatura, suporte autorizado e configurações.
                </p>
              </div>
              <div className="relative w-full sm:w-72">
                <Search className="w-4 h-4 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="search"
                  value={auditSearch}
                  onChange={(e) => setAuditSearch(e.target.value)}
                  placeholder="Filtrar ação, ator ou detalhe..."
                  className="w-full pl-9 pr-3 py-2 min-h-[40px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-xs"
                />
              </div>
            </div>

            {filteredLogs.length === 0 ? (
              <p className="text-sm text-stone-500 py-4">Nenhum evento corresponde ao filtro.</p>
            ) : (
              <div className="space-y-2 max-h-[420px] overflow-y-auto">
                {filteredLogs.map((log) => (
                  <div
                    key={log.id}
                    className="p-3.5 rounded-2xl bg-stone-50 dark:bg-stone-800/60 border border-stone-200/70 dark:border-stone-800 text-xs space-y-1"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono font-bold text-stone-900 dark:text-stone-100">
                        {log.action} · {log.targetCollection}
                      </span>
                      <span className="text-[11px] text-stone-500">
                        {log.actorName || log.actorUid}
                      </span>
                    </div>
                    {log.details && (
                      <p className="text-stone-600 dark:text-stone-300">{log.details}</p>
                    )}
                    {log.reason && (
                      <p className="text-[11px] text-stone-500 italic">Motivo: {log.reason}</p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {selectedTab === 'overview' && (
        <div className="space-y-6">
          {/* KPI & Product Metrics Strip */}
          <div className="grid sm:grid-cols-2 lg:grid-cols-5 gap-4">
            <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-2xl p-5">
              <p className="text-xs text-stone-500">Lojas Ativas / Bloqueadas</p>
              <p className="font-display text-2xl font-extrabold tabular-nums mt-1">
                {productMetrics.activeStores}{' '}
                <span className="text-sm font-normal text-stone-400">
                  / {productMetrics.blockedStores} bloq.
                </span>
              </p>
            </div>
            <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-2xl p-5">
              <p className="text-xs text-stone-500">Pedidos (24h / Total)</p>
              <p className="font-display text-2xl font-extrabold tabular-nums mt-1">
                {productMetrics.ordersLast24h}{' '}
                <span className="text-sm font-normal text-stone-400">
                  / {filteredOrdersByCity.length}
                </span>
              </p>
            </div>
            <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-2xl p-5">
              <p className="text-xs text-stone-500">Taxa de Conclusão</p>
              <p className="font-display text-2xl font-extrabold tabular-nums mt-1 text-emerald-600">
                {productMetrics.completionRate}%
              </p>
            </div>
            <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-2xl p-5">
              <p className="text-xs text-stone-500">Tempo Médio de Entrega</p>
              <p className="font-display text-2xl font-extrabold tabular-nums mt-1">
                {productMetrics.avgDeliveryMin} min
              </p>
            </div>
            <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-2xl p-5">
              <p className="text-xs text-stone-500">Entregadores Online (FIFO)</p>
              <p className="font-display text-2xl font-extrabold tabular-nums mt-1 text-emerald-600">
                {globalFifoOnline.length}{' '}
                <span className="text-sm font-normal text-stone-400">/ {couriers.length}</span>
              </p>
            </div>
          </div>

          {/* Cancellations by Reason */}
          {productMetrics.topCancelReasons.length > 0 && (
            <section className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-6 space-y-3">
              <h2 className="font-display text-base font-bold">
                Cancelamentos por Motivo ({productMetrics.cancelledCount} no período)
              </h2>
              <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2.5 text-xs">
                {productMetrics.topCancelReasons.map(([reason, count]) => (
                  <div
                    key={reason}
                    className="p-3 rounded-2xl bg-stone-50 dark:bg-stone-800/60 flex items-center justify-between gap-2"
                  >
                    <span className="truncate text-stone-700 dark:text-stone-300">{reason}</span>
                    <span className="font-mono font-bold text-red-600 shrink-0">{count}×</span>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Global Dispatch Governance + Live Global Queue */}
          <div className="grid lg:grid-cols-2 gap-6">
            <form
              onSubmit={handleSaveDispatchConfig}
              className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-6 space-y-4"
            >
              <h2 className="font-display text-lg font-bold flex items-center gap-2">
                <Settings className="w-5 h-5 text-[#EA1D2C]" />
                Regras Globais da Fila FIFO & Heartbeat
              </h2>

              <label className="flex items-start gap-2.5 text-xs cursor-pointer p-3 rounded-2xl bg-stone-50 dark:bg-stone-800/50 border border-stone-200 dark:border-stone-700">
                <input
                  type="checkbox"
                  checked={dispatchCfg.keepQueueOnRefusal}
                  onChange={(e) =>
                    setDispatchCfg((prev) => ({
                      ...prev,
                      keepQueueOnRefusal: e.target.checked,
                    }))
                  }
                  className="mt-0.5 w-4 h-4 accent-[#EA1D2C]"
                />
                <span>
                  <strong>Manter posição na fila ao recusar/expirar oferta</strong>
                  <span className="block text-[11px] text-stone-500">
                    Desmarcado (padrão): ao recusar ou deixar expirar, o entregador vai para o FIM da fila.
                  </span>
                </span>
              </label>

              <div className="grid grid-cols-3 gap-3 text-xs">
                <div>
                  <label className="block font-semibold mb-1">Timeout oferta (s)</label>
                  <input
                    type="number"
                    min={15}
                    max={180}
                    value={dispatchCfg.defaultOfferTimeoutSeconds}
                    onChange={(e) =>
                      setDispatchCfg((prev) => ({
                        ...prev,
                        defaultOfferTimeoutSeconds: Number(e.target.value) || 30,
                      }))
                    }
                    className="w-full px-3 py-2 min-h-[42px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Voltas máx.</label>
                  <input
                    type="number"
                    min={1}
                    max={5}
                    value={dispatchCfg.maxDispatchLoops}
                    onChange={(e) =>
                      setDispatchCfg((prev) => ({
                        ...prev,
                        maxDispatchLoops: Number(e.target.value) || 2,
                      }))
                    }
                    className="w-full px-3 py-2 min-h-[42px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Offline sem ping (s)</label>
                  <input
                    type="number"
                    min={60}
                    max={600}
                    value={dispatchCfg.heartbeatTimeoutSeconds}
                    onChange={(e) =>
                      setDispatchCfg((prev) => ({
                        ...prev,
                        heartbeatTimeoutSeconds: Number(e.target.value) || 120,
                      }))
                    }
                    className="w-full px-3 py-2 min-h-[42px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 font-mono"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={savingCfg}
                className="px-5 py-2.5 min-h-[44px] rounded-xl bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 text-xs font-bold"
              >
                {savingCfg ? 'Salvando...' : 'Salvar regra global'}
              </button>
            </form>

            <section className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-6 space-y-3">
              <h2 className="font-display text-lg font-bold flex items-center gap-2">
                <Bike className="w-5 h-5 text-emerald-600" />
                Fila FIFO Global ao Vivo ({globalFifoOnline.length})
              </h2>
              {globalFifoOnline.length === 0 ? (
                <p className="text-xs text-stone-500 py-8 text-center">
                  Nenhum entregador ONLINE_LIVRE no momento.
                </p>
              ) : (
                <ol className="space-y-2 max-h-60 overflow-y-auto">
                  {globalFifoOnline.map((c, idx) => (
                    <li
                      key={c.uid}
                      className="p-3 rounded-2xl border border-stone-200 dark:border-stone-800 flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="flex items-center gap-2.5">
                        <span className="w-6 h-6 rounded-lg bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-200 font-mono font-bold flex items-center justify-center">
                          {idx + 1}
                        </span>
                        <div>
                          <p className="font-bold">{c.name}</p>
                          <p className="text-[11px] text-stone-500">
                            {c.affiliationType === 'store'
                              ? `Loja (${c.storeName || c.storeId})`
                              : 'Plataforma'}{' '}
                            · {c.vehicleType}
                          </p>
                        </div>
                      </div>
                      <span className="font-mono text-[11px] text-stone-500 flex items-center gap-1">
                        <Clock className="w-3 h-3" />
                        {Math.max(
                          0,
                          Math.floor(
                            (Date.now() - (c.queueSince || c.onlineSince || Date.now())) / 60_000
                          )
                        )}
                        m
                      </span>
                    </li>
                  ))}
                </ol>
              )}
            </section>
          </div>
        </div>
      )}

      {selectedTab === 'stores' && (
        <div className="space-y-6">
          {/* Stores Management */}
          <section className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-6 space-y-4">
            <h2 className="font-display text-lg font-bold">
              Lojas, Assinaturas, Inadimplência & LGPD ({filteredStoresByCity.length})
            </h2>
            {loading ? (
              <div className="h-32 rounded-2xl bg-stone-100 dark:bg-stone-800 animate-pulse" />
            ) : filteredStoresByCity.length === 0 ? (
              <p className="text-sm text-stone-500">Nenhuma loja encontrada para este filtro.</p>
            ) : (
              <>
                {/* Mobile Stacked Cards */}
                <div className="md:hidden space-y-3">
                  {filteredStoresByCity.map((s) => {
                    const charge = resolveStoreMonthlyCharge(s, globalCfg);
                    return (
                      <div
                        key={s.id}
                        className="p-4 rounded-2xl border border-stone-200 dark:border-stone-800 bg-stone-50/60 dark:bg-stone-950/40 space-y-3"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <Link to={`/r/${s.slug}`} className="text-sm font-bold hover:underline block truncate">
                              {s.name}
                            </Link>
                            <span className="block text-xs font-mono text-stone-500 truncate">
                              /r/{s.slug} · {s.city ? `${s.city}/${s.state || ''}` : '⚠ Sem cidade'}
                            </span>
                          </div>
                          <span
                            className={`font-mono text-[11px] font-bold uppercase shrink-0 ${
                              s.subscriptionStatus === 'blocked'
                                ? 'text-red-600'
                                : s.subscriptionStatus === 'grace_period'
                                  ? 'text-amber-600'
                                  : s.subscriptionStatus === 'trial'
                                    ? 'text-sky-600'
                                    : s.subscriptionStatus === 'exempt'
                                      ? 'text-violet-600'
                                      : 'text-emerald-600'
                            }`}
                          >
                            {s.subscriptionStatus || 'active'}
                          </span>
                        </div>

                        <div className="flex items-center justify-between text-xs border-y border-stone-200/70 dark:border-stone-800 py-2">
                          <span className="text-stone-500">Mensalidade</span>
                          <div className="text-right">
                            <span className="font-mono font-bold block">{formatCentsBRL(charge.amountCents)}</span>
                            <span className="text-[11px] text-stone-500">{charge.priceLabel}</span>
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-2">
                          <select
                            aria-label={`Status de ${s.name}`}
                            value={s.status}
                            onChange={(e) =>
                              void handleUpdateStoreStatus(
                                s,
                                e.target.value as Store['status']
                              )
                            }
                            className="px-3 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-xs font-semibold"
                          >
                            <option value="active">Ativa</option>
                            <option value="pending">Pendente</option>
                            <option value="suspended">Suspensa</option>
                            <option value="blocked">Bloqueada</option>
                          </select>
                          <button
                            type="button"
                            onClick={() => void handleToggleKitchenHidePrices(s)}
                            className="px-3 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-xs font-semibold"
                          >
                            KDS R$: {s.kitchenConfig?.hidePrices ? 'Oculto' : 'Visível'}
                          </button>
                        </div>

                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            onClick={() => handleExportStoreLgpdJson(s)}
                            className="inline-flex items-center justify-center gap-1.5 px-3 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-xs font-semibold"
                          >
                            <Download className="w-3.5 h-3.5" />
                            Exportar LGPD
                          </button>
                          <Link
                            to={`/r/${s.slug}`}
                            className="inline-flex items-center justify-center px-3 min-h-[44px] rounded-xl bg-[#EA1D2C] text-white text-xs font-bold"
                          >
                            Visitar loja
                          </Link>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Desktop / Tablet Table */}
                <div className="hidden md:block overflow-x-auto mobile-table-scroll">
                  <table className="w-full text-left text-xs sm:text-sm">
                    <thead>
                      <tr className="border-b border-stone-200 dark:border-stone-800 text-stone-500">
                        <th className="py-3 pr-4 font-semibold">Estabelecimento</th>
                        <th className="py-3 pr-4 font-semibold">Mensalidade</th>
                        <th className="py-3 pr-4 font-semibold">Status</th>
                        <th className="py-3 pr-4 font-semibold">Assinatura</th>
                        <th className="py-3 pr-4 font-semibold">Cozinha (R$)</th>
                        <th className="py-3 font-semibold text-right">Ações</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-stone-100 dark:divide-stone-800">
                      {filteredStoresByCity.map((s) => {
                        const charge = resolveStoreMonthlyCharge(s, globalCfg);
                        return (
                          <tr key={s.id}>
                            <td className="py-3 pr-4">
                              <Link to={`/r/${s.slug}`} className="font-bold hover:underline">
                                {s.name}
                              </Link>
                              <span className="block text-xs font-mono text-stone-500">
                                /r/{s.slug} ·{' '}
                                {s.city ? (
                                  <span>{s.city}/{s.state || ''}</span>
                                ) : (
                                  <span className="text-amber-600 font-bold">⚠ Sem cidade</span>
                                )}
                                {s.supportAccessConsent ? ' · ✓ Suporte autorizado' : ''}
                              </span>
                            </td>
                            <td className="py-3 pr-4">
                              <span className="font-mono font-bold text-xs">
                                {formatCentsBRL(charge.amountCents)}
                              </span>
                              <span className="block text-[11px] text-stone-500">
                                {charge.priceLabel}
                              </span>
                            </td>
                            <td className="py-3 pr-4">
                              <select
                                aria-label={`Status de ${s.name}`}
                                value={s.status}
                                onChange={(e) =>
                                  void handleUpdateStoreStatus(
                                    s,
                                    e.target.value as Store['status']
                                  )
                                }
                                className="px-2.5 py-1.5 min-h-[36px] rounded-lg border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-xs font-semibold"
                              >
                                <option value="active">Ativa</option>
                                <option value="pending">Pendente</option>
                                <option value="suspended">Suspensa</option>
                                <option value="blocked">Bloqueada</option>
                              </select>
                            </td>
                            <td className="py-3 pr-4">
                              <span
                                className={`font-mono text-[11px] font-bold uppercase ${
                                  s.subscriptionStatus === 'blocked'
                                    ? 'text-red-600'
                                    : s.subscriptionStatus === 'grace_period'
                                      ? 'text-amber-600'
                                      : s.subscriptionStatus === 'trial'
                                        ? 'text-sky-600'
                                        : s.subscriptionStatus === 'exempt'
                                          ? 'text-violet-600'
                                          : 'text-emerald-600'
                                }`}
                              >
                                {s.subscriptionStatus || 'active'}
                              </span>
                            </td>
                            <td className="py-3 pr-4">
                              <button
                                type="button"
                                onClick={() => void handleToggleKitchenHidePrices(s)}
                                className="px-2.5 py-1.5 min-h-[36px] rounded-lg border border-stone-200 dark:border-stone-700 text-xs font-semibold"
                              >
                                {s.kitchenConfig?.hidePrices ? 'Oculto' : 'Visível'}
                              </button>
                            </td>
                            <td className="py-3 text-right">
                              <div className="inline-flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => handleExportStoreLgpdJson(s)}
                                  title="Exportar dados da loja (LGPD)"
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-stone-200 dark:border-stone-700 text-xs font-semibold"
                                >
                                  <Download className="w-3.5 h-3.5" />
                                  LGPD
                                </button>
                                <Link
                                  to={`/r/${s.slug}`}
                                  className="text-xs font-semibold text-[#EA1D2C] hover:underline"
                                >
                                  Visitar
                                </Link>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </section>

          {/* Couriers Governance */}
          <section className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-6 space-y-4">
            <h2 className="font-display text-lg font-bold">
              Governança de Entregadores ({couriers.length})
            </h2>
            {couriers.length === 0 ? (
              <p className="text-sm text-stone-500">Nenhum entregador cadastrado.</p>
            ) : (
              <div className="grid lg:grid-cols-2 gap-3 max-h-[520px] overflow-y-auto">
                {couriers.map((c) => {
                  const reg = getCourierRegistrationStatus(c);
                  return (
                    <div
                      key={c.uid}
                      className="p-4 rounded-2xl border border-stone-200 dark:border-stone-800 space-y-2.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <p className="text-sm font-bold">{c.name}</p>
                          <p className="text-xs text-stone-500">
                            {c.vehicleType} {c.vehiclePlate || ''} ·{' '}
                            {c.affiliationType === 'store'
                              ? `Próprio (${c.storeName || c.storeId})`
                              : 'Plataforma'}{' '}
                            · <span className="font-mono">{c.status}</span>
                          </p>
                        </div>
                        <span
                          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-mono font-bold ${
                            reg === 'APROVADO'
                              ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                              : reg === 'PENDENTE'
                                ? 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300'
                                : 'bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300'
                          }`}
                        >
                          {reg === 'APROVADO' ? (
                            <CheckCircle2 className="w-3.5 h-3.5" />
                          ) : reg === 'PENDENTE' ? (
                            <ShieldAlert className="w-3.5 h-3.5" />
                          ) : (
                            <XCircle className="w-3.5 h-3.5" />
                          )}
                          {reg}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="text"
                          value={rejectionReasons[c.uid] || ''}
                          onChange={(e) =>
                            setRejectionReasons((prev) => ({
                              ...prev,
                              [c.uid]: e.target.value,
                            }))
                          }
                          placeholder="Motivo (se reprovar/bloquear)"
                          className="flex-1 min-w-[150px] px-2.5 py-1.5 min-h-[36px] rounded-lg border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-xs"
                        />
                        <button
                          type="button"
                          onClick={() => void handleUpdateCourierStatus(c, 'APROVADO')}
                          className="px-3 py-1.5 min-h-[36px] max-md:min-h-[44px] rounded-lg bg-emerald-600 text-white text-xs font-semibold"
                        >
                          Aprovar
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleUpdateCourierStatus(c, 'REPROVADO')}
                          className="px-3 py-1.5 min-h-[36px] max-md:min-h-[44px] rounded-lg border border-amber-300 text-amber-700 dark:text-amber-300 text-xs font-semibold"
                        >
                          Reprovar
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleUpdateCourierStatus(c, 'BLOQUEADO')}
                          className="px-3 py-1.5 min-h-[36px] max-md:min-h-[44px] rounded-lg border border-red-300 text-red-600 text-xs font-semibold"
                        >
                          Bloquear
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}

      <MobileBottomNav
        activeId={selectedTab}
        moreTitle="Módulos Master"
        primaryItems={[
          {
            id: 'overview',
            label: 'Geral',
            icon: Activity,
            onSelect: () => handleSwitchTab('overview'),
          },
          {
            id: 'stores',
            label: 'Lojas',
            icon: StoreIcon,
            onSelect: () => handleSwitchTab('stores'),
          },
          {
            id: 'finance',
            label: 'Faturas',
            icon: BarChart3,
            onSelect: () => handleSwitchTab('finance'),
          },
          {
            id: 'support',
            label: 'Suporte',
            icon: LifeBuoy,
            onSelect: () => handleSwitchTab('support'),
          },
        ]}
        moreItems={[
          {
            id: 'cities',
            label: 'Cidades',
            icon: MapPin,
            onSelect: () => handleSwitchTab('cities'),
          },
          {
            id: 'marketplace',
            label: 'Marketplace',
            icon: Globe2,
            onSelect: () => handleSwitchTab('marketplace'),
          },
          {
            id: 'config',
            label: 'Config & Auditoria',
            icon: Settings,
            onSelect: () => handleSwitchTab('config'),
          },
        ]}
      />
    </div>
  );
}
