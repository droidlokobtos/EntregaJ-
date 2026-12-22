import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { collection, getDocs, limit, query, where } from 'firebase/firestore';
import { motion } from 'framer-motion';
import {
  AlertTriangle,
  CheckCircle2,
  MapPin,
  Navigation,
  Search,
  Send,
  Sparkles,
  Star,
  Store as StoreIcon,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  findNearestActivePlatformCity,
  isCityActiveInPlatform,
  isStoreMissingCity,
  platformCityToCatalogItem,
} from '../lib/cities';
import { isStoreCurrentlyOpen } from '../lib/deliveryCalc';
import { getDevE2EData } from '../lib/e2eHarness';
import { formatCentsBRL } from '../lib/money';
import { DEFAULT_PLATFORM_GLOBAL_CONFIG } from '../lib/subscriptionEngine';
import { CustomerFirstOrderGuide } from '../components/OnboardingChecklist';
import { MobileFilterDrawer } from '../components/mobile/MobileFilterDrawer';
import {
  getPlatformGlobalConfig,
  submitCityInterestLead,
} from '../lib/platformMasterService';
import { isDemoToolsEnabled, seedDemoPlatformData } from '../lib/seedData';
import { formatCurrencyBRL } from '../lib/validators';
import { useAuth } from '../contexts/AuthContext';
import { useCity } from '../contexts/CityContext';
import { PlatformGlobalConfig, Store } from '../types/domain';

export function MarketplacePage() {
  const navigate = useNavigate();
  const {
    firebaseUser,
    profile,
    isMaster,
    hasAnyManagementRole,
    viewMode,
    refreshSessionData,
  } = useAuth();
  const {
    selectedCity,
    citySource,
    pendingGeoConfirmation,
    confirmDetectedCity,
    dismissGeoConfirmation,
    setSelectedCity,
    setSelectorOpen,
    platformCities,
    activeCities,
    getPlatformCityById,
  } = useCity();

  const selectedPlatformCity = getPlatformCityById(selectedCity.cityId);

  const nearestActiveSuggestion = useMemo(() => {
    const byCoords = findNearestActivePlatformCity(
      selectedCity.lat,
      selectedCity.lng,
      platformCities,
      selectedCity.cityId
    );
    if (byCoords) return byCoords;
    const fallbackActive = activeCities.find((c) => c.cityId !== selectedCity.cityId);
    if (fallbackActive) return { city: fallbackActive, distanceKm: null as number | null };
    return null;
  }, [selectedCity.lat, selectedCity.lng, selectedCity.cityId, platformCities, activeCities]);

  const [stores, setStores] = useState<Store[]>([]);
  const [cityReleased, setCityReleased] = useState(true);
  const [platformConfig, setPlatformConfig] = useState<PlatformGlobalConfig>(
    DEFAULT_PLATFORM_GLOBAL_CONFIG
  );
  const [loading, setLoading] = useState(true);
  const [seeding, setSeeding] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('Todas');
  const [onlyOpen, setOnlyOpen] = useState(false);
  const [sortBy, setSortBy] = useState<'featured' | 'rating' | 'fee' | 'time'>('featured');

  // City interest / waitlist form state
  const [leadName, setLeadName] = useState(profile?.displayName || '');
  const [leadContact, setLeadContact] = useState('');
  const [leadConsent, setLeadConsent] = useState(false);
  const [leadSubmitting, setLeadSubmitting] = useState(false);
  const [leadSubmitted, setLeadSubmitted] = useState(false);
  const [leadError, setLeadError] = useState('');

  useEffect(() => {
    setLeadSubmitted(false);
    setLeadError('');
    setSelectedCategory('Todas');
  }, [selectedCity.cityId]);

  const fetchMarketplace = useCallback(async () => {
    setLoading(true);
    try {
      const devFixture = getDevE2EData();
      const gCfg = devFixture?.platformConfig || (await getPlatformGlobalConfig());
      setPlatformConfig(gCfg);

      const released = isCityActiveInPlatform(selectedCity.cityId, gCfg, platformCities);
      setCityReleased(released);

      if (!released) {
        setStores([]);
      } else if (devFixture?.stores) {
        const activeCityStores = devFixture.stores.filter(
          (s) =>
            s.status === 'active' &&
            s.subscriptionStatus !== 'blocked' &&
            !isStoreMissingCity(s) &&
            Array.isArray(s.servedCityIds) &&
            s.servedCityIds.includes(selectedCity.cityId)
        );
        setStores(activeCityStores);
      } else {
        // Server-side Firestore query strictly scoped to the customer's cityId
        const snap = await getDocs(
          query(
            collection(db, 'stores'),
            where('status', '==', 'active'),
            where('servedCityIds', 'array-contains', selectedCity.cityId),
            limit(50)
          )
        );
        const activePublic = snap.docs
          .map((d) => d.data() as Store)
          .filter((s) => s.subscriptionStatus !== 'blocked' && !isStoreMissingCity(s));
        setStores(activePublic);
      }

      if (gCfg.marketplaceDefaultSort === 'fastest') {
        setSortBy('time');
      } else if (gCfg.marketplaceDefaultSort === 'lowest_fee') {
        setSortBy('fee');
      } else if (gCfg.marketplaceDefaultSort === 'rating') {
        setSortBy('rating');
      } else {
        setSortBy('featured');
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, 'stores');
    } finally {
      setLoading(false);
    }
  }, [selectedCity.cityId, platformCities]);

  useEffect(() => {
    void fetchMarketplace();
  }, [fetchMarketplace]);

  // Categories strictly derived from stores in the customer's city
  const categories = useMemo(() => {
    const set = new Set<string>(['Todas']);
    stores.forEach((s) => {
      if (s.category) set.add(s.category);
    });
    return Array.from(set);
  }, [stores]);

  // Banners strictly scoped to the customer's city (hide banners targeting other cities or stores outside this city)
  const activeBanners = useMemo(() => {
    if (!platformConfig?.featureFlags?.enableMarketplaceBanners) return [];
    if (!cityReleased || stores.length === 0) return [];
    const citySlugs = new Set(stores.map((s) => s.slug));
    return [...(platformConfig.marketplaceBanners || [])]
      .filter((b) => {
        if (!b.active) return false;
        if (b.cityId && b.cityId !== selectedCity.cityId) return false;
        if (b.linkUrl && b.linkUrl.startsWith('/r/')) {
          const targetSlug = b.linkUrl.slice(3).split(/[/?#]/)[0];
          if (targetSlug && !citySlugs.has(targetSlug)) return false;
        }
        return true;
      })
      .sort((a, b) => a.sortOrder - b.sortOrder);
  }, [platformConfig, cityReleased, stores, selectedCity.cityId]);

  const featuredSet = useMemo(
    () => new Set(platformConfig.featuredStoreIds || []),
    [platformConfig.featuredStoreIds]
  );

  const filteredStores = useMemo(() => {
    return stores
      .filter((s) => {
        if (onlyOpen && !isStoreCurrentlyOpen(s).open) return false;
        if (selectedCategory !== 'Todas' && s.category !== selectedCategory) return false;
        if (searchTerm.trim()) {
          const term = searchTerm.toLowerCase();
          const matchName = s.name.toLowerCase().includes(term);
          const matchCat = s.category.toLowerCase().includes(term);
          const matchDesc = (s.description || '').toLowerCase().includes(term);
          if (!matchName && !matchCat && !matchDesc) return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (sortBy === 'featured') {
          const fa = featuredSet.has(a.id) ? 1 : 0;
          const fb = featuredSet.has(b.id) ? 1 : 0;
          if (fa !== fb) return fb - fa;
          return (b.rating ?? 4.8) - (a.rating ?? 4.8);
        }
        if (sortBy === 'fee') return (a.deliveryFeeBase ?? 0) - (b.deliveryFeeBase ?? 0);
        if (sortBy === 'time') return (a.estimatedTimeMin ?? 30) - (b.estimatedTimeMin ?? 30);
        return (b.rating ?? 4.8) - (a.rating ?? 4.8);
      });
  }, [stores, onlyOpen, selectedCategory, searchTerm, sortBy, featuredSet]);

  const handleSeedDemo = async () => {
    if (!firebaseUser) {
      navigate('/entrar');
      return;
    }
    setSeeding(true);
    try {
      await seedDemoPlatformData(firebaseUser.uid, isMaster);
      await fetchMarketplace();
      await refreshSessionData();
    } finally {
      setSeeding(false);
    }
  };

  const handleSubmitInterest = async (e: React.FormEvent) => {
    e.preventDefault();
    setLeadError('');
    setLeadSubmitting(true);
    try {
      await submitCityInterestLead({
        cityId: selectedCity.cityId,
        city: selectedCity.city,
        state: selectedCity.state,
        name: leadName,
        contact: leadContact,
        lgpdConsent: leadConsent,
        uid: firebaseUser?.uid,
      });
      setLeadSubmitted(true);
      setLeadContact('');
    } catch (err) {
      setLeadError(err instanceof Error ? err.message : 'Não foi possível enviar seu interesse.');
    } finally {
      setLeadSubmitting(false);
    }
  };

  // Pure logged-in customers (and staff in "Modo cliente") never see store-management or partner CTAs
  const isPureCustomerExperience = Boolean(firebaseUser) && (!hasAnyManagementRole || viewMode === 'customer');
  const showSeedButton =
    stores.length === 0 && !loading && isDemoToolsEnabled() && isMaster && viewMode === 'staff';
  const showPartnerCta = !isPureCustomerExperience;

  const isCityEmpty = !loading && (!cityReleased || stores.length === 0);

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-8">
      {/* Clean Single-Action City Bar at Top of Home */}
      <div className="space-y-2.5">
        <section
          aria-label="Cidade selecionada"
          data-testid="home-city-bar"
          className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-2xl px-3.5 sm:px-4 py-2.5 sm:py-3 flex items-center justify-between gap-2.5"
        >
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0 flex-1">
            <div className="w-9 h-9 rounded-xl bg-red-50 dark:bg-red-950/40 text-[#EA1D2C] flex items-center justify-center shrink-0">
              <MapPin className="w-4 h-4" />
            </div>
            <div className="min-w-0 flex-1">
              <p
                data-testid="home-city-title"
                className="font-display text-sm sm:text-base font-extrabold text-stone-900 dark:text-white truncate"
              >
                Lojas em {selectedCity.city} - {selectedCity.state}
              </p>
              <p
                data-testid="home-city-subtitle"
                className="text-[11px] sm:text-xs text-stone-500 dark:text-stone-400 truncate"
              >
                {citySource === 'geolocation'
                  ? 'definida pela sua localização'
                  : citySource === 'address'
                    ? 'definida pelo seu endereço'
                    : 'escolhida por você'}
                {isCityEmpty ? ' · Fora da área? Veja outras cidades' : ''}
              </p>
            </div>
          </div>

          <button
            type="button"
            data-testid="home-city-selector-btn"
            onClick={() => setSelectorOpen(true)}
            className="shrink-0 inline-flex items-center justify-center px-3.5 sm:px-4 py-2 min-h-[44px] rounded-xl bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 text-xs font-bold hover:opacity-90 transition-opacity whitespace-nowrap"
          >
            Trocar cidade
          </button>
        </section>

        {/* Visible Confirmation Banner after Geolocation Detection */}
        {pendingGeoConfirmation && (
          <section
            role="status"
            data-testid="geo-confirmation-banner"
            className={`rounded-2xl border px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
              pendingGeoConfirmation.isImprecise
                ? 'bg-amber-50 dark:bg-amber-950/35 border-amber-300 dark:border-amber-800 text-amber-950 dark:text-amber-100'
                : 'bg-stone-50 dark:bg-stone-900 border-stone-200 dark:border-stone-700 text-stone-900 dark:text-stone-100'
            }`}
          >
            <div className="flex items-start gap-2.5 min-w-0">
              {pendingGeoConfirmation.isImprecise ? (
                <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              ) : (
                <Navigation className="w-4 h-4 text-[#EA1D2C] shrink-0 mt-0.5" />
              )}
              <div className="text-xs sm:text-sm leading-snug">
                {pendingGeoConfirmation.isImprecise ? (
                  <>
                    <p className="font-bold">
                      Localização aproximada (precisão de ~
                      {((pendingGeoConfirmation.accuracyMeters || 5000) / 1000).toFixed(1)} km).
                    </p>
                    <p className="text-xs opacity-90 mt-0.5">
                      Detectamos{' '}
                      <strong>
                        {pendingGeoConfirmation.city.city} - {pendingGeoConfirmation.city.state}
                      </strong>{' '}
                      (pode ser estimativa por IP ou VPN). Confirme se está correto ou troque
                      manualmente.
                    </p>
                  </>
                ) : (
                  <p>
                    Detectamos que você está em{' '}
                    <strong>
                      {pendingGeoConfirmation.city.city} - {pendingGeoConfirmation.city.state}
                    </strong>
                    . Está correto?
                  </p>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                data-testid="geo-confirm-btn"
                onClick={confirmDetectedCity}
                className="max-sm:flex-1 px-3.5 py-2 min-h-[40px] rounded-xl bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700 transition-colors"
              >
                Confirmar
              </button>
              <button
                type="button"
                data-testid="geo-change-btn"
                onClick={dismissGeoConfirmation}
                className="max-sm:flex-1 px-3.5 py-2 min-h-[40px] rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-800 text-stone-800 dark:text-stone-100 text-xs font-bold hover:bg-stone-100 dark:hover:bg-stone-700 transition-colors"
              >
                Trocar
              </button>
            </div>
          </section>
        )}
      </div>

      {/* Hero Banner */}
      <section className="relative overflow-hidden rounded-3xl bg-stone-900 text-white border border-stone-800">
        <div className="grid lg:grid-cols-2 items-stretch">
          <div className="p-6 sm:p-10 flex flex-col justify-center space-y-5 z-10">
            <p className="text-xs font-semibold tracking-wide text-red-300">
              {selectedCity.city} - {selectedCity.state} · Pix direto na loja e acompanhamento em tempo real
            </p>
            <h1 className="font-display text-3xl max-md:text-[clamp(1.5rem,6.5vw,1.875rem)] sm:text-4xl lg:text-[42px] font-extrabold leading-tight [text-wrap:balance]">
              Os melhores restaurantes de {selectedCity.city} em um só lugar.
            </h1>
            <p className="text-sm sm:text-base text-stone-300 max-w-xl leading-relaxed">
              Explore cardápios exclusivos da sua cidade, pague via Pix manual, dinheiro ou cartão na entrega e acompanhe cada etapa.
            </p>

            {/* Search bar */}
            <div className="relative max-w-lg">
              <Search className="w-4 h-4 text-stone-400 absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder={`Buscar lojas ou culinária em ${selectedCity.city}...`}
                className="w-full pl-11 pr-4 py-3.5 min-h-[48px] rounded-2xl bg-white text-stone-900 text-sm placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-[#EA1D2C]"
              />
            </div>
          </div>

          <div className="relative min-h-[220px] lg:min-h-[340px]">
            <img
              src="/src/assets/images/marketplace_hero_delivery_1797607246915.jpg"
              alt="Seleção de pratos artesanais disponíveis na plataforma EntregaJá"
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover"
            />
            <div className="absolute inset-0 bg-gradient-to-t lg:bg-gradient-to-r from-stone-900 via-stone-900/35 to-transparent" />
          </div>
        </div>
      </section>

      {/* First-Order Contextual Guide */}
      <CustomerFirstOrderGuide />

      {/* Master-configured Promotional Banners (city-scoped) */}
      {activeBanners.length > 0 && (
        <section className="grid md:grid-cols-2 gap-4">
          {activeBanners.map((banner) => {
            const isExternal = banner.linkUrl?.startsWith('http');
            const content = (
              <div className="relative h-36 sm:h-40 rounded-2xl overflow-hidden border border-stone-200 dark:border-stone-800 group">
                <img
                  src={banner.imageUrl}
                  alt={banner.title}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                />
                <div className="absolute inset-0 bg-gradient-to-r from-black/80 via-black/45 to-transparent" />
                <div className="absolute inset-0 p-5 flex flex-col justify-end text-white">
                  <p className="font-display text-lg font-extrabold leading-snug">
                    {banner.title}
                  </p>
                  {banner.subtitle && (
                    <p className="text-xs text-stone-200 mt-1 max-w-md">{banner.subtitle}</p>
                  )}
                </div>
              </div>
            );
            if (!banner.linkUrl) return <div key={banner.id}>{content}</div>;
            return isExternal ? (
              <a key={banner.id} href={banner.linkUrl} target="_blank" rel="noreferrer">
                {content}
              </a>
            ) : (
              <Link key={banner.id} to={banner.linkUrl}>
                {content}
              </Link>
            );
          })}
        </section>
      )}

      {/* Filters Toolbar (shown when city has stores) */}
      {!isCityEmpty && (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 md:gap-4">
            <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1 max-md:w-full">
              <MobileFilterDrawer
                title="Filtrar estabelecimentos"
                activeCount={(onlyOpen ? 1 : 0) + (sortBy !== 'featured' ? 1 : 0)}
                onReset={() => {
                  setOnlyOpen(false);
                  setSortBy('featured');
                }}
              >
                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-stone-700 dark:text-stone-300">
                    Disponibilidade
                  </label>
                  <button
                    type="button"
                    onClick={() => setOnlyOpen((prev) => !prev)}
                    className={`w-full px-4 py-3 min-h-[48px] rounded-xl text-sm font-semibold border transition-colors text-left flex items-center justify-between ${
                      onlyOpen
                        ? 'bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 border-stone-900 dark:border-stone-100'
                        : 'bg-stone-50 dark:bg-stone-800 text-stone-700 dark:text-stone-300 border-stone-200 dark:border-stone-700'
                    }`}
                  >
                    <span>Mostrar apenas abertas agora</span>
                    <span className="text-xs font-bold">{onlyOpen ? 'Ativo' : 'Off'}</span>
                  </button>
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-stone-700 dark:text-stone-300">
                    Ordenar por
                  </label>
                  <select
                    aria-label="Ordenar estabelecimentos (mobile)"
                    value={sortBy}
                    onChange={(e) =>
                      setSortBy(e.target.value as 'featured' | 'rating' | 'fee' | 'time')
                    }
                    className="w-full px-3.5 py-2.5 min-h-[48px] rounded-xl text-sm font-semibold bg-stone-50 dark:bg-stone-800 border border-stone-200 dark:border-stone-700 text-stone-900 dark:text-stone-100"
                  >
                    <option value="featured">Destaques</option>
                    <option value="rating">Melhor avaliação</option>
                    <option value="fee">Menor taxa de entrega</option>
                    <option value="time">Entrega mais rápida</option>
                  </select>
                </div>
              </MobileFilterDrawer>

              {categories.map((category) => {
                const active = selectedCategory === category;
                return (
                  <button
                    key={category}
                    type="button"
                    onClick={() => setSelectedCategory(category)}
                    className={`px-4 py-2 min-h-[44px] rounded-xl text-sm font-medium whitespace-nowrap shrink-0 transition-colors ${
                      active
                        ? 'bg-[#EA1D2C] text-white'
                        : 'bg-white dark:bg-stone-900 text-stone-700 dark:text-stone-300 border border-stone-200 dark:border-stone-800 hover:bg-stone-100 dark:hover:bg-stone-800'
                    }`}
                  >
                    {category}
                  </button>
                );
              })}
            </div>

            <div className="hidden md:flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => setOnlyOpen((prev) => !prev)}
                className={`px-4 py-2 min-h-[44px] rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 border transition-colors ${
                  onlyOpen
                    ? 'bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 border-stone-900 dark:border-stone-100'
                    : 'bg-white dark:bg-stone-900 text-stone-700 dark:text-stone-300 border-stone-200 dark:border-stone-800'
                }`}
              >
                Abertas agora
              </button>

              <select
                aria-label="Ordenar estabelecimentos"
                value={sortBy}
                onChange={(e) =>
                  setSortBy(e.target.value as 'featured' | 'rating' | 'fee' | 'time')
                }
                className="px-3 py-2 min-h-[44px] rounded-xl text-xs font-semibold bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 text-stone-700 dark:text-stone-200 focus:outline-none focus:ring-2 focus:ring-[#EA1D2C]"
              >
                <option value="featured">Destaques</option>
                <option value="rating">Melhor avaliação</option>
                <option value="fee">Menor taxa de entrega</option>
                <option value="time">Entrega mais rápida</option>
              </select>
            </div>
          </div>
        </section>
      )}

      {/* Store Grid or City Empty State */}
      <section className="space-y-4">
        <div className="flex items-center justify-between gap-3">
          <h2 className="font-display text-xl font-bold">
            Estabelecimentos em {selectedCity.city} ({filteredStores.length})
          </h2>
          {showSeedButton && (
            <button
              type="button"
              onClick={handleSeedDemo}
              disabled={seeding}
              className="inline-flex items-center gap-2 px-4 py-2 min-h-[44px] rounded-xl bg-[#EA1D2C] text-white text-xs font-semibold hover:bg-red-700 disabled:opacity-60 transition-colors"
            >
              <Sparkles className="w-4 h-4" />
              {seeding ? 'Carregando demonstração...' : 'Carregar lojas de demonstração'}
            </button>
          )}
        </div>

        {loading ? (
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-6">
            {[1, 2, 3].map((n) => (
              <div
                key={n}
                className="h-72 rounded-2xl bg-stone-200 dark:bg-stone-800 animate-pulse"
              />
            ))}
          </div>
        ) : isCityEmpty ? (
          <div
            data-testid="city-empty-state"
            className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-6 sm:p-10 space-y-6"
          >
            <div className="text-center max-w-xl mx-auto space-y-3">
              {selectedPlatformCity?.comingSoonImageUrl ? (
                <div className="w-full max-w-md mx-auto aspect-[16/9] rounded-2xl overflow-hidden border border-stone-200 dark:border-stone-800 mb-2">
                  <img
                    src={selectedPlatformCity.comingSoonImageUrl}
                    alt={`Em breve em ${selectedCity.city}`}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                </div>
              ) : (
                <div className="w-12 h-12 rounded-2xl bg-red-50 dark:bg-red-950/40 text-[#EA1D2C] mx-auto flex items-center justify-center">
                  <MapPin className="w-6 h-6" />
                </div>
              )}
              <h3 className="font-display text-xl sm:text-2xl font-extrabold">
                Ainda não chegamos em {selectedCity.city} - {selectedCity.state}
              </h3>
              {selectedPlatformCity?.status === 'EM_BREVE' && selectedPlatformCity.launchDate && (
                <p className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs font-bold text-amber-800 dark:text-amber-300">
                  Previsão de lançamento:{' '}
                  {selectedPlatformCity.launchDate.split('-').reverse().join('/')}
                </p>
              )}
              <p className="text-sm text-stone-600 dark:text-stone-400">
                {selectedPlatformCity?.comingSoonMessage?.trim() ||
                  'No momento ainda não temos estabelecimentos ativos atendendo esta cidade. Você pode escolher outra cidade ou deixar seu contato para ser avisado quando inaugurarmos por aí.'}
              </p>
              <div className="pt-2 flex flex-wrap items-center justify-center gap-2.5">
                {nearestActiveSuggestion && (
                  <button
                    type="button"
                    data-testid="see-nearest-active-city-btn"
                    onClick={() =>
                      setSelectedCity(platformCityToCatalogItem(nearestActiveSuggestion.city), {
                        source: 'manual',
                        confirmed: true,
                      })
                    }
                    className="inline-flex items-center justify-center gap-2 px-5 py-3 min-h-[44px] rounded-xl bg-[#EA1D2C] text-white text-sm font-bold hover:bg-red-700 transition-colors"
                  >
                    <StoreIcon className="w-4 h-4" />
                    Ver lojas em {nearestActiveSuggestion.city.name} -{' '}
                    {nearestActiveSuggestion.city.state}
                    {typeof nearestActiveSuggestion.distanceKm === 'number'
                      ? ` (~${Math.round(nearestActiveSuggestion.distanceKm)} km)`
                      : ''}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setSelectorOpen(true)}
                  className="inline-flex items-center justify-center gap-2 px-5 py-3 min-h-[44px] rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-800 text-stone-900 dark:text-stone-100 text-sm font-bold hover:bg-stone-50 dark:hover:bg-stone-700 transition-colors"
                >
                  <MapPin className="w-4 h-4" />
                  Escolher outra cidade
                </button>
              </div>
            </div>

            {/* Waitlist / Interest Form with LGPD consent */}
            <div className="max-w-lg mx-auto pt-5 border-t border-stone-200 dark:border-stone-800">
              {leadSubmitted ? (
                <div className="p-4 rounded-2xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 text-xs sm:text-sm text-emerald-800 dark:text-emerald-300 flex items-center gap-2.5">
                  <CheckCircle2 className="w-5 h-5 shrink-0" />
                  <span>
                    Recebemos seu interesse para <strong>{selectedCity.city} - {selectedCity.state}</strong>! Avisaremos assim que as primeiras lojas estiverem ativas.
                  </span>
                </div>
              ) : (
                <form onSubmit={handleSubmitInterest} className="space-y-3">
                  <p className="text-xs font-bold uppercase tracking-wide text-stone-500 text-center">
                    Quero ser avisado quando o EntregaJá chegar em {selectedCity.city}
                  </p>
                  <div className="grid sm:grid-cols-2 gap-3">
                    <input
                      type="text"
                      required
                      value={leadName}
                      onChange={(e) => setLeadName(e.target.value)}
                      placeholder="Seu nome *"
                      className="px-3.5 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-950 text-sm"
                    />
                    <input
                      type="text"
                      required
                      value={leadContact}
                      onChange={(e) => setLeadContact(e.target.value)}
                      placeholder="E-mail ou WhatsApp *"
                      className="px-3.5 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-950 text-sm"
                    />
                  </div>
                  <label className="flex items-start gap-2.5 text-xs text-stone-600 dark:text-stone-400 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={leadConsent}
                      onChange={(e) => setLeadConsent(e.target.checked)}
                      className="mt-0.5 w-4 h-4 accent-[#EA1D2C]"
                    />
                    <span>
                      Autorizo o EntregaJá a usar meu contato exclusivamente para avisar quando chegarmos em {selectedCity.city} - {selectedCity.state} (LGPD).
                    </span>
                  </label>
                  {leadError && (
                    <p className="text-xs font-semibold text-red-600">{leadError}</p>
                  )}
                  <button
                    type="submit"
                    disabled={leadSubmitting}
                    className="w-full inline-flex items-center justify-center gap-2 px-5 py-3 min-h-[44px] rounded-xl bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 text-xs font-bold hover:opacity-90 disabled:opacity-60"
                  >
                    <Send className="w-3.5 h-3.5" />
                    {leadSubmitting ? 'Enviando...' : 'Quero ser avisado'}
                  </button>
                </form>
              )}
            </div>
          </div>
        ) : filteredStores.length === 0 ? (
          <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-10 text-center space-y-4">
            <div className="w-12 h-12 rounded-2xl bg-stone-100 dark:bg-stone-800 text-stone-500 mx-auto flex items-center justify-center">
              <StoreIcon className="w-6 h-6" />
            </div>
            <h3 className="text-lg font-bold">Nenhuma loja encontrada com estes filtros</h3>
            <p className="text-sm text-stone-600 dark:text-stone-400 max-w-md mx-auto">
              Tente limpar a busca ou desativar os filtros em {selectedCity.city}.
            </p>
            <button
              type="button"
              onClick={() => {
                setSearchTerm('');
                setSelectedCategory('Todas');
                setOnlyOpen(false);
              }}
              className="inline-flex items-center justify-center px-5 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 text-xs font-bold"
            >
              Limpar filtros
            </button>
          </div>
        ) : (
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-6" data-testid="marketplace-store-grid">
            {filteredStores.map((store) => {
              const openState = isStoreCurrentlyOpen(store);
              const isFeatured = featuredSet.has(store.id);
              return (
                <motion.div
                  key={store.id}
                  whileHover={{ y: -2 }}
                  transition={{ duration: 0.16 }}
                >
                  <Link
                    to={`/r/${store.slug}`}
                    data-testid={`store-card-${store.slug}`}
                    className={`block bg-white dark:bg-stone-900 border rounded-2xl overflow-hidden transition-colors ${
                      isFeatured
                        ? 'border-amber-400/80 dark:border-amber-600/70'
                        : 'border-stone-200 dark:border-stone-800 hover:border-stone-300 dark:hover:border-stone-700'
                    }`}
                  >
                    <div className="relative aspect-[16/9] bg-stone-100 dark:bg-stone-800 overflow-hidden">
                      {store.theme?.bannerUrl ? (
                        <img
                          src={store.theme.bannerUrl}
                          alt={store.name}
                          loading="lazy"
                          decoding="async"
                          referrerPolicy="no-referrer"
                          className={`w-full h-full object-cover ${
                            openState.open ? '' : 'grayscale opacity-75'
                          }`}
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-stone-400">
                          <StoreIcon className="w-10 h-10" />
                        </div>
                      )}
                      <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-black/15 to-transparent" />
                      {isFeatured && (
                        <span className="absolute top-3 left-3 px-2.5 py-1 rounded-lg bg-amber-400 text-stone-950 text-[11px] font-extrabold tracking-tight">
                          Destaque
                        </span>
                      )}
                      <div className="absolute bottom-3 left-4 right-4 flex items-center justify-between text-white text-xs font-semibold">
                        <span>{openState.open ? 'Aberta agora' : 'Fechada no momento'}</span>
                        <span className="tabular-nums">
                          {store.estimatedTimeMin ?? 25}-{store.estimatedTimeMax ?? 40} min
                        </span>
                      </div>
                    </div>

                    <div className="p-4 space-y-2">
                      <div className="flex items-start justify-between gap-3">
                        <h3 className="font-display text-base font-bold text-stone-900 dark:text-stone-100 truncate">
                          {store.name}
                        </h3>
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-600 dark:text-amber-400 tabular-nums shrink-0">
                          <Star className="w-3.5 h-3.5 fill-current" />
                          {(store.rating ?? 4.8).toFixed(1)}
                        </span>
                      </div>

                      <p className="text-xs text-stone-500 dark:text-stone-400 line-clamp-2">
                        {store.theme?.slogan ||
                          store.description ||
                          'Estabelecimento parceiro EntregaJá'}
                      </p>

                      <div className="pt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-stone-500 dark:text-stone-400 tabular-nums">
                        <span>{store.category}</span>
                        <span aria-hidden="true">·</span>
                        <span>Taxa {formatCurrencyBRL(store.deliveryFeeBase ?? 0)}</span>
                        {store.city && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="truncate">
                              {store.city}{store.state ? `/${store.state}` : ''}
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                  </Link>
                </motion.div>
              );
            })}
          </div>
        )}
      </section>

      {/* Partner Store CTA (hidden from pure logged-in customers & Modo cliente) */}
      {showPartnerCta && (
        <section className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-6 sm:p-8 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <p className="text-xs font-bold uppercase tracking-wide text-[#EA1D2C]">
              Para restaurantes e lanchonetes
            </p>
            <h2 className="font-display text-xl font-extrabold">
              Uma única mensalidade, sem comissão por pedido.
            </h2>
            <p className="text-xs sm:text-sm text-stone-600 dark:text-stone-400 max-w-2xl">
              Comece com {platformConfig.defaultTrialDays || 30} dias grátis e tenha cardápio próprio, KDS da cozinha, entregadores, cupons e financeiro completo por apenas{' '}
              <strong className="font-mono text-stone-900 dark:text-white">
                {formatCentsBRL(platformConfig.mensalidadeCentavos)}/mês
              </strong>
              .
            </p>
          </div>
          <Link
            to="/entrar"
            className="max-md:w-full inline-flex items-center justify-center px-5 py-3 min-h-[44px] rounded-xl bg-[#EA1D2C] text-white text-sm font-bold hover:bg-red-700 transition-colors shrink-0"
          >
            Cadastrar minha loja
          </Link>
        </section>
      )}
    </div>
  );
}
