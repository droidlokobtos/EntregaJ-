import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { collection, getDocs, limit, query, where } from 'firebase/firestore';
import { motion } from 'framer-motion';
import {
  MapPin,
  Search,
  Sparkles,
  Star,
  Store as StoreIcon,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { isStoreCurrentlyOpen } from '../lib/deliveryCalc';
import { formatCentsBRL } from '../lib/money';
import { DEFAULT_PLATFORM_GLOBAL_CONFIG } from '../lib/subscriptionEngine';
import { CustomerFirstOrderGuide } from '../components/OnboardingChecklist';
import { MobileFilterDrawer } from '../components/mobile/MobileFilterDrawer';
import { getPlatformGlobalConfig } from '../lib/platformMasterService';
import { isDemoToolsEnabled, seedDemoPlatformData } from '../lib/seedData';
import { formatCurrencyBRL } from '../lib/validators';
import { useAuth } from '../contexts/AuthContext';
import { PlatformGlobalConfig, Store } from '../types/domain';

export function MarketplacePage() {
  const navigate = useNavigate();
  const { firebaseUser, isMaster, refreshSessionData } = useAuth();
  const [stores, setStores] = useState<Store[]>([]);
  const [platformConfig, setPlatformConfig] = useState<PlatformGlobalConfig>(
    DEFAULT_PLATFORM_GLOBAL_CONFIG
  );
  const [loading, setLoading] = useState(true);
  const [seeding, setSeeding] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('Todas');
  const [selectedCity, setSelectedCity] = useState('Todas');
  const [onlyOpen, setOnlyOpen] = useState(false);
  const [sortBy, setSortBy] = useState<'featured' | 'rating' | 'fee' | 'time'>('featured');

  const fetchMarketplace = async () => {
    setLoading(true);
    try {
      const [snap, gCfg] = await Promise.all([
        getDocs(query(collection(db, 'stores'), where('status', '==', 'active'), limit(50))),
        getPlatformGlobalConfig(),
      ]);
      // Hide blocked/delinquent stores from public marketplace
      const activePublic = snap.docs
        .map((d) => d.data() as Store)
        .filter((s) => s.subscriptionStatus !== 'blocked');
      setStores(activePublic);
      setPlatformConfig(gCfg);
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
  };

  useEffect(() => {
    void fetchMarketplace();
  }, []);

  const categories = useMemo(() => {
    const set = new Set<string>(['Todas']);
    platformConfig.marketplaceCategories.forEach((c) => set.add(c));
    stores.forEach((s) => {
      if (s.category) set.add(s.category);
    });
    return Array.from(set);
  }, [platformConfig.marketplaceCategories, stores]);

  const activeBanners = useMemo(() => {
    if (!platformConfig.featureFlags.enableMarketplaceBanners) return [];
    return [...platformConfig.marketplaceBanners]
      .filter((b) => b.active)
      .sort((a, b) => a.sortOrder - b.sortOrder);
  }, [platformConfig]);

  const featuredSet = useMemo(
    () => new Set(platformConfig.featuredStoreIds || []),
    [platformConfig.featuredStoreIds]
  );

  const filteredStores = useMemo(() => {
    return stores
      .filter((s) => {
        if (onlyOpen && !isStoreCurrentlyOpen(s).open) return false;
        if (selectedCategory !== 'Todas' && s.category !== selectedCategory) return false;
        if (selectedCity !== 'Todas') {
          const addr = (s.address || '').toLowerCase();
          if (addr && !addr.includes(selectedCity.toLowerCase())) return false;
        }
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
  }, [stores, onlyOpen, selectedCategory, selectedCity, searchTerm, sortBy, featuredSet]);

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

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-8">
      {/* Hero Banner */}
      <section className="relative overflow-hidden rounded-3xl bg-stone-900 text-white border border-stone-800">
        <div className="grid lg:grid-cols-2 items-stretch">
          <div className="p-6 sm:p-10 flex flex-col justify-center space-y-5 z-10">
            <p className="text-xs font-semibold tracking-wide text-red-300">
              Plataforma multi-estabelecimento · Pix direto na loja e acompanhamento em tempo real
            </p>
            <h1 className="font-display text-3xl max-md:text-[clamp(1.5rem,6.5vw,1.875rem)] sm:text-4xl lg:text-[42px] font-extrabold leading-tight [text-wrap:balance]">
              Os melhores restaurantes da cidade em um só lugar.
            </h1>
            <p className="text-sm sm:text-base text-stone-300 max-w-xl leading-relaxed">
              Explore cardápios exclusivos com identidade própria, pague via Pix manual, dinheiro ou cartão na entrega e acompanhe cada etapa.
            </p>

            {/* Search bar */}
            <div className="relative max-w-lg">
              <Search className="w-4 h-4 text-stone-400 absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Buscar por loja, pizza, burger ou culinária..."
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

      {/* Master-configured Promotional Banners */}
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

      {/* Filters Toolbar */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 md:gap-4">
          <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1 max-md:w-full">
            <MobileFilterDrawer
              title="Filtrar estabelecimentos"
              activeCount={
                (selectedCity !== 'Todas' ? 1 : 0) +
                (onlyOpen ? 1 : 0) +
                (sortBy !== 'featured' ? 1 : 0)
              }
              onReset={() => {
                setSelectedCity('Todas');
                setOnlyOpen(false);
                setSortBy('featured');
              }}
            >
              {platformConfig.servedCities.length > 0 && (
                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-stone-700 dark:text-stone-300">
                    Cidade
                  </label>
                  <select
                    aria-label="Filtrar por cidade (mobile)"
                    value={selectedCity}
                    onChange={(e) => setSelectedCity(e.target.value)}
                    className="w-full px-3.5 py-2.5 min-h-[48px] rounded-xl text-sm font-semibold bg-stone-50 dark:bg-stone-800 border border-stone-200 dark:border-stone-700 text-stone-900 dark:text-stone-100"
                  >
                    <option value="Todas">Todas as cidades</option>
                    {platformConfig.servedCities.map((city) => (
                      <option key={city} value={city}>
                        {city}
                      </option>
                    ))}
                  </select>
                </div>
              )}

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
            {platformConfig.servedCities.length > 0 && (
              <div className="relative flex items-center">
                <MapPin className="w-3.5 h-3.5 text-stone-400 absolute left-3 pointer-events-none" />
                <select
                  aria-label="Filtrar por cidade"
                  value={selectedCity}
                  onChange={(e) => setSelectedCity(e.target.value)}
                  className="pl-8 pr-3 py-2 min-h-[44px] rounded-xl text-xs font-semibold bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 text-stone-700 dark:text-stone-200"
                >
                  <option value="Todas">Todas as cidades</option>
                  {platformConfig.servedCities.map((city) => (
                    <option key={city} value={city}>
                      {city}
                    </option>
                  ))}
                </select>
              </div>
            )}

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

      {/* Store Grid */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-xl font-bold">
            Estabelecimentos ({filteredStores.length})
          </h2>
          {stores.length === 0 && !loading && isDemoToolsEnabled() && (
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
        ) : filteredStores.length === 0 ? (
          <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-10 text-center space-y-4">
            <div className="w-12 h-12 rounded-2xl bg-stone-100 dark:bg-stone-800 text-stone-500 mx-auto flex items-center justify-center">
              <StoreIcon className="w-6 h-6" />
            </div>
            <h3 className="text-lg font-bold">Nenhuma loja encontrada</h3>
            <p className="text-sm text-stone-600 dark:text-stone-400 max-w-md mx-auto">
              {stores.length === 0
                ? 'O banco de dados ainda não possui estabelecimentos cadastrados. Entre com sua conta e carregue as lojas de demonstração.'
                : 'Tente limpar os filtros ou buscar por outro termo.'}
            </p>
            {stores.length === 0 && isDemoToolsEnabled() && (
              <button
                type="button"
                onClick={handleSeedDemo}
                disabled={seeding}
                className="inline-flex items-center justify-center px-5 py-3 min-h-[44px] rounded-xl bg-[#EA1D2C] text-white text-sm font-semibold hover:bg-red-700 transition-colors"
              >
                {firebaseUser
                  ? seeding
                    ? 'Criando lojas...'
                    : 'Carregar lojas de demonstração'
                  : 'Entrar para carregar demonstração'}
              </button>
            )}
          </div>
        ) : (
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-6">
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
                        <span aria-hidden="true">·</span>
                        <span className="truncate">/r/{store.slug}</span>
                      </div>
                    </div>
                  </Link>
                </motion.div>
              );
            })}
          </div>
        )}
      </section>

      {/* Partner Store CTA */}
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
    </div>
  );
}
