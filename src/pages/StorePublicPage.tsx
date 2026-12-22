import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { collection, doc, getDoc, getDocs, limit, query, where } from 'firebase/firestore';
import {
  ArrowLeft,
  CalendarClock,
  Check,
  Clock,
  MapPin,
  Search,
  Share2,
  ShoppingBag,
  Star,
  Store as StoreIcon,
  Tag,
} from 'lucide-react';
import { CartDrawer } from '../components/CartDrawer';
import { ProductModal } from '../components/ProductModal';
import { useCart } from '../contexts/CartContext';
import { useCity } from '../contexts/CityContext';
import { doesStoreServeCity, formatCityLabel } from '../lib/cities';
import { listStoreAutoPromotions } from '../lib/couponService';
import {
  isCategoryVisibleNow,
  isStoreCurrentlyOpen,
  resolveEffectiveStoreRadiusKm,
} from '../lib/deliveryCalc';
import { getDevE2EData } from '../lib/e2eHarness';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  buildThemeCssVariables,
  cacheStoreTheme,
  ensureGoogleFontLoaded,
  loadCachedStoreTheme,
  resolveSafeStoreTheme,
  sanitizeStoreCustomCss,
} from '../lib/themeEngine';
import { buildStoreSeoMetadata } from '../lib/seoSchema';
import { formatCurrencyBRL, isValidSlug } from '../lib/validators';
import { AutoPromotion, Category, Product, Store } from '../types/domain';

export function StorePublicPage() {
  const { slug } = useParams<{ slug: string }>();
  const { store: cartStore, itemCount, subtotal, syncStoreSnapshot } = useCart();
  const { selectedCity, setSelectorOpen } = useCity();

  const [store, setStore] = useState<Store | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [autoPromotions, setAutoPromotions] = useState<AutoPromotion[]>([]);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);

  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const [cartOpen, setCartOpen] = useState(false);
  const [activeCategoryId, setActiveCategoryId] = useState<string>('');
  const [menuSearch, setMenuSearch] = useState('');
  const [copiedShare, setCopiedShare] = useState(false);
  const [carouselIdx, setCarouselIdx] = useState(0);

  const sectionRefs = useRef<Record<string, HTMLDivElement | null>>({});

  useEffect(() => {
    let active = true;
    async function loadStoreBySlug() {
      if (!slug || !isValidSlug(slug)) {
        setNotFound(true);
        setLoading(false);
        return;
      }
      setLoading(true);
      setNotFound(false);
      try {
        const devFixture = getDevE2EData();
        if (devFixture?.stores) {
          const found = devFixture.stores.find((s) => s.slug === slug);
          if (!found) {
            if (active) setNotFound(true);
            return;
          }
          if (active) {
            setStore(found);
            syncStoreSnapshot(found);
            setCategories([]);
            setProducts([]);
            setAutoPromotions([]);
          }
          return;
        }
        const slugSnap = await getDoc(doc(db, 'storeSlugs', slug));
        if (!slugSnap.exists()) {
          if (active) setNotFound(true);
          return;
        }
        const { storeId } = slugSnap.data() as { storeId: string };
        const storeSnap = await getDoc(doc(db, 'stores', storeId));
        if (!storeSnap.exists()) {
          if (active) setNotFound(true);
          return;
        }
        const storeData = storeSnap.data() as Store;
        if (active) {
          setStore(storeData);
          syncStoreSnapshot(storeData);
        }

        const [catSnap, prodSnap, promosList] = await Promise.all([
          getDocs(
            query(
              collection(db, 'stores', storeId, 'categories'),
              where('active', '==', true),
              limit(40)
            )
          ),
          getDocs(
            query(
              collection(db, 'stores', storeId, 'products'),
              where('available', '==', true),
              limit(100)
            )
          ),
          listStoreAutoPromotions(storeId, true).catch(() => []),
        ]);

        if (active) {
          const sortedCats = catSnap.docs
            .map((d) => d.data() as Category)
            .filter((c) => isCategoryVisibleNow(c.schedule))
            .sort((a, b) => a.sortOrder - b.sortOrder);
          setCategories(sortedCats);
          if (sortedCats[0]) setActiveCategoryId(sortedCats[0].id);
          setProducts(prodSnap.docs.map((d) => d.data() as Product));
          setAutoPromotions(promosList.filter((p) => p.active && !p.deletedAt));
        }
      } catch (error) {
        handleFirestoreError(error, OperationType.GET, `storeSlugs/${slug}`);
      } finally {
        if (active) setLoading(false);
      }
    }

    loadStoreBySlug();
    return () => {
      active = false;
    };
  }, [slug, syncStoreSnapshot]);

  const resolvedTheme = useMemo(() => {
    if (!store) return loadCachedStoreTheme(slug || '') || resolveSafeStoreTheme(undefined).theme;
    return resolveSafeStoreTheme(store.theme).theme;
  }, [store, slug]);

  // Dynamic SEO, Open Graph, Twitter, Canonical, Favicon/Apple Touch Icon & Restaurant JSON-LD
  useEffect(() => {
    if (!store) return;
    cacheStoreTheme(store.slug, resolvedTheme);
    ensureGoogleFontLoaded(resolvedTheme.headingFont || resolvedTheme.fontFamily || 'Plus Jakarta Sans');
    ensureGoogleFontLoaded(resolvedTheme.bodyFont || resolvedTheme.fontFamily || 'Inter');

    const prevTitle = document.title;
    const seo = buildStoreSeoMetadata({ ...store, theme: resolvedTheme }, window.location.origin);
    document.title = seo.title;

    const upsertMeta = (attr: 'name' | 'property', key: string, content: string) => {
      let el = document.querySelector(`meta[${attr}="${key}"]`);
      if (!el) {
        el = document.createElement('meta');
        el.setAttribute(attr, key);
        document.head.appendChild(el);
      }
      el.setAttribute('content', content);
    };

    upsertMeta('name', 'description', seo.description);
    upsertMeta('property', 'og:type', 'website');
    upsertMeta('property', 'og:title', seo.title);
    upsertMeta('property', 'og:description', seo.description);
    upsertMeta('property', 'og:image', seo.image);
    upsertMeta('property', 'og:url', seo.canonicalUrl);
    upsertMeta('name', 'twitter:card', 'summary_large_image');
    upsertMeta('name', 'twitter:title', seo.title);
    upsertMeta('name', 'twitter:description', seo.description);
    upsertMeta('name', 'twitter:image', seo.image);

    // Canonical URL
    let canonical = document.querySelector('link[rel="canonical"]') as HTMLLinkElement | null;
    const prevCanonical = canonical?.href || null;
    if (!canonical) {
      canonical = document.createElement('link');
      canonical.rel = 'canonical';
      document.head.appendChild(canonical);
    }
    canonical.href = seo.canonicalUrl;

    // Dynamic Favicon & Apple Touch Icon per store (with platform fallback)
    let iconLink = document.querySelector('link[rel="icon"]') as HTMLLinkElement | null;
    const prevFaviconHref = iconLink?.href || null;
    if (!iconLink) {
      iconLink = document.createElement('link');
      iconLink.rel = 'icon';
      document.head.appendChild(iconLink);
    }
    iconLink.href = seo.faviconUrl;

    let appleLink = document.querySelector('link[rel="apple-touch-icon"]') as HTMLLinkElement | null;
    const prevAppleHref = appleLink?.href || null;
    if (!appleLink) {
      appleLink = document.createElement('link');
      appleLink.rel = 'apple-touch-icon';
      document.head.appendChild(appleLink);
    }
    appleLink.href = seo.appleTouchIconUrl;

    // Schema.org Restaurant JSON-LD
    const ldId = 'entregaja-store-jsonld';
    let ldScript = document.getElementById(ldId) as HTMLScriptElement | null;
    if (!ldScript) {
      ldScript = document.createElement('script');
      ldScript.id = ldId;
      ldScript.type = 'application/ld+json';
      document.head.appendChild(ldScript);
    }
    ldScript.textContent = JSON.stringify(seo.jsonLd);

    return () => {
      document.title = prevTitle;
      if (prevCanonical && canonical) canonical.href = prevCanonical;
      if (prevFaviconHref && iconLink) iconLink.href = prevFaviconHref;
      if (prevAppleHref && appleLink) appleLink.href = prevAppleHref;
      document.getElementById(ldId)?.remove();
    };
  }, [store, resolvedTheme]);

  // Scroll-synced active category
  useEffect(() => {
    if (categories.length === 0) return;
    const onScroll = () => {
      const scrollY = window.scrollY + 150;
      let currentId = categories[0].id;
      for (const cat of categories) {
        const el = sectionRefs.current[cat.id];
        if (el && el.offsetTop <= scrollY) {
          currentId = cat.id;
        }
      }
      setActiveCategoryId(currentId);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [categories]);

  const filteredProducts = useMemo(() => {
    const q = menuSearch.trim().toLowerCase();
    if (!q) return products;
    return products.filter((p) =>
      `${p.name} ${p.description || ''}`.toLowerCase().includes(q)
    );
  }, [products, menuSearch]);

  const openStatus = useMemo(() => isStoreCurrentlyOpen(store), [store]);

  const handleShareStore = async () => {
    if (!store) return;
    const url = window.location.href;
    if (navigator.share) {
      try {
        await navigator.share({
          title: store.name,
          text: `Confira o cardápio de ${store.name} no EntregaJá:`,
          url,
        });
        return;
      } catch {
        // Fallback to copy
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      setCopiedShare(true);
      setTimeout(() => setCopiedShare(false), 2200);
    } catch {
      // ignore
    }
  };

  const scrollToCategory = (catId: string) => {
    setActiveCategoryId(catId);
    const el = sectionRefs.current[catId];
    if (el) {
      const y = el.getBoundingClientRect().top + window.scrollY - 120;
      window.scrollTo({ top: y, behavior: 'smooth' });
    }
  };

  if (loading) {
    return (
      <div className="max-w-5xl mx-auto px-4 py-8 space-y-6">
        <div className="h-56 rounded-3xl bg-stone-200 dark:bg-stone-800 animate-pulse" />
        <div className="h-32 rounded-2xl bg-stone-200 dark:bg-stone-800 animate-pulse" />
      </div>
    );
  }

  if (notFound || !store) {
    return (
      <div className="max-w-lg mx-auto px-4 py-16 text-center space-y-4">
        <div className="w-12 h-12 rounded-2xl bg-stone-100 dark:bg-stone-800 mx-auto flex items-center justify-center">
          <StoreIcon className="w-6 h-6 text-stone-500" />
        </div>
        <h1 className="font-display text-2xl font-bold">Loja não encontrada</h1>
        <p className="text-sm text-stone-600 dark:text-stone-400">
          O link /r/{slug} não corresponde a nenhum estabelecimento ativo.
        </p>
        <Link
          to="/"
          className="inline-flex items-center gap-2 px-5 py-3 min-h-[44px] rounded-xl bg-[#EA1D2C] text-white text-sm font-semibold"
        >
          <ArrowLeft className="w-4 h-4" />
          Explorar estabelecimentos
        </Link>
      </div>
    );
  }

  const theme = resolvedTheme;
  const themeVars = buildThemeCssVariables(theme);
  const safeCustomCss = theme.customCss ? sanitizeStoreCustomCss(theme.customCss).safeCss : '';
  const isDarkTheme = theme.colorMode === 'dark' || theme.darkMode;
  const isStoreBlocked = store.status !== 'active' || store.subscriptionStatus === 'blocked';
  const outsideCustomerCity =
    Boolean(store.cityId || store.city) && !doesStoreServeCity(store, selectedCity);
  const pickupAvailable = store.deliveryConfig?.pickupEnabled !== false;
  const displayName = theme.displayName || store.name;
  const extraBanners = theme.bannerCarouselUrls || theme.bannerCarousel || [];
  const carouselBanners = [
    ...(theme.bannerUrl ? [theme.bannerUrl] : []),
    ...extraBanners.filter((u) => u && u !== theme.bannerUrl),
  ];
  const activeBannerUrl = carouselBanners[carouselIdx % Math.max(1, carouselBanners.length)];

  const cardSurfaceClass =
    theme.cardStyle === 'minimal'
      ? 'bg-transparent border-b border-stone-200 dark:border-stone-800 rounded-none py-4 px-1'
      : theme.cardStyle === 'elevated'
        ? 'border border-stone-100 dark:border-stone-800 p-4 shadow-sm hover:shadow-md'
        : 'border border-stone-200 dark:border-stone-800 p-4 hover:border-stone-300 dark:hover:border-stone-700';

  const showingThisStoreCart = !isStoreBlocked && cartStore?.storeId === store.id && itemCount > 0;

  return (
    <div
      style={{
        ...themeVars,
        backgroundColor: theme.backgroundColor,
        color: theme.textColor,
        fontFamily: `'${theme.bodyFont || theme.fontFamily || 'Inter'}', sans-serif`,
      }}
      className={isDarkTheme ? 'dark min-h-[100dvh]' : 'min-h-[100dvh]'}
    >
      {safeCustomCss && <style>{safeCustomCss}</style>}
      <div className="max-w-5xl mx-auto px-4 sm:px-6 py-5 space-y-6 pb-28 max-md:pb-36">
        <div className="flex items-center justify-between gap-3 md:gap-4">
          <Link
            to="/"
            className="inline-flex items-center gap-2 max-md:min-h-[44px] text-xs font-semibold text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-white"
          >
            <ArrowLeft className="w-4 h-4 shrink-0" />
            <span className="truncate">Voltar ao marketplace</span>
          </Link>

          <button
            type="button"
            onClick={() => void handleShareStore()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] max-md:min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 text-xs font-semibold hover:bg-stone-50 dark:hover:bg-stone-800 shrink-0"
          >
            {copiedShare ? <Check className="w-4 h-4 text-emerald-600" /> : <Share2 className="w-4 h-4" />}
            {copiedShare ? 'Link copiado' : 'Compartilhar'}
          </button>
        </div>

        {/* Store Header */}
        <section
          className="border border-stone-200 dark:border-stone-800 overflow-hidden"
          style={{
            backgroundColor: theme.surfaceColor,
            borderRadius: 'var(--store-radius)',
            boxShadow: 'var(--store-shadow)',
          }}
        >
          <div className="relative h-48 sm:h-64 bg-stone-200 dark:bg-stone-800">
            {activeBannerUrl ? (
              <img
                src={activeBannerUrl}
                alt={displayName}
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
            ) : (
              <div
                className="w-full h-full flex items-center justify-center text-white font-display text-2xl font-bold"
                style={{ backgroundColor: 'var(--store-secondary)' }}
              >
                {displayName}
              </div>
            )}
            <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/30 to-transparent" />

            {carouselBanners.length > 1 && (
              <div className="absolute top-3 right-3 flex items-center gap-1.5 z-10">
                {carouselBanners.map((_, i) => (
                  <button
                    key={i}
                    type="button"
                    aria-label={`Banner ${i + 1}`}
                    onClick={() => setCarouselIdx(i)}
                    className={`h-2 rounded-full transition-all ${
                      carouselIdx % carouselBanners.length === i ? 'w-6 bg-white' : 'w-2 bg-white/50'
                    }`}
                  />
                ))}
              </div>
            )}

            <div className="absolute bottom-4 max-md:bottom-3 left-5 right-5 max-md:left-4 max-md:right-4 text-white flex flex-wrap items-end justify-between gap-3 md:gap-4">
              <div className="flex items-end gap-3.5 min-w-0 max-md:max-w-full">
                {theme.logoUrl && (
                  <img
                    src={theme.logoUrl}
                    alt={`Logo ${displayName}`}
                    referrerPolicy="no-referrer"
                    className="w-14 h-14 sm:w-16 sm:h-16 rounded-2xl object-cover border-2 border-white/80 bg-white shrink-0"
                  />
                )}
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-stone-200">
                    {store.category} ·{' '}
                    <span className={openStatus.open && !isStoreBlocked ? 'text-emerald-300' : 'text-amber-300'}>
                      {isStoreBlocked ? 'INDISPONÍVEL' : openStatus.open ? 'ABERTA' : 'FECHADA'}
                    </span>
                  </p>
                  <h1
                    className="store-hero-title text-2xl max-md:text-xl sm:text-3xl font-extrabold truncate"
                    style={{ fontFamily: `'${theme.headingFont || 'Plus Jakarta Sans'}', sans-serif` }}
                  >
                    {displayName}
                  </h1>
                  {theme.slogan && (
                    <p className="text-xs text-stone-200/90 truncate">{theme.slogan}</p>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-3 text-xs font-semibold tabular-nums">
                <span className="inline-flex items-center gap-1">
                  <Star className="w-4 h-4 fill-amber-400 text-amber-400" />
                  {(store.rating ?? 4.8).toFixed(1)}
                </span>
                <span aria-hidden="true">·</span>
                <span className="inline-flex items-center gap-1">
                  <Clock className="w-4 h-4" />
                  {store.estimatedTimeMin ?? 25}-{store.estimatedTimeMax ?? 40} min
                </span>
              </div>
            </div>
          </div>

          <div className="p-5 max-md:p-4 sm:p-6 space-y-3 text-xs sm:text-sm">
            <div className="flex flex-wrap items-center justify-between gap-3 md:gap-4">
              <div className="space-y-1 min-w-0">
                <p className="font-medium">{theme.welcomeMessage || store.description}</p>
                {store.address && (
                  <p className="inline-flex items-center gap-1.5 text-xs opacity-75">
                    <MapPin className="w-3.5 h-3.5 shrink-0" />
                    <span>{store.address}</span>
                  </p>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 tabular-nums font-medium opacity-85">
                <span>Taxa base: {formatCurrencyBRL(store.deliveryFeeBase ?? 0)}</span>
                <span aria-hidden="true">·</span>
                <span>Mínimo: {formatCurrencyBRL(store.minOrderValue ?? 0)}</span>
                <span aria-hidden="true">·</span>
                <span>Entrega até {resolveEffectiveStoreRadiusKm(store)} km</span>
              </div>
            </div>

            {(theme.badges || []).length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {theme.badges!.map((b, i) => (
                  <span
                    key={`${b}-${i}`}
                    className="px-2.5 py-1 rounded-full text-[11px] font-bold"
                    style={{
                      backgroundColor: `${theme.accentColor || theme.primaryColor}20`,
                      color: theme.accentColor || theme.primaryColor,
                    }}
                  >
                    {b}
                  </span>
                ))}
              </div>
            )}
          </div>
        </section>

        {isStoreBlocked && (
          <div className="p-4 rounded-2xl border border-red-300 dark:border-red-900 bg-red-50/90 dark:bg-red-950/40 text-xs sm:text-sm text-red-800 dark:text-red-200 font-semibold">
            Este estabelecimento está temporariamente indisponível para novos pedidos.
          </div>
        )}

        {/* Option A: Direct link opened from another city */}
        {!isStoreBlocked && outsideCustomerCity && (
          <div
            role="status"
            data-testid="outside-city-banner"
            className="p-4 rounded-2xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 flex flex-wrap items-start justify-between gap-3 text-xs sm:text-sm text-amber-950 dark:text-amber-100"
          >
            <div className="flex items-start gap-3 min-w-0 flex-1">
              <MapPin className="w-5 h-5 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
              <div className="space-y-1">
                <p className="font-bold">
                  Esta loja fica em {store.city || 'outra cidade'}
                  {store.state ? ` - ${store.state}` : ''} e não entrega em{' '}
                  {formatCityLabel(selectedCity)}.
                </p>
                <p className="text-xs opacity-90">
                  {pickupAvailable
                    ? 'Você pode navegar normalmente pelo cardápio e concluir o pedido escolhendo Retirada no balcão no checkout.'
                    : 'A entrega para sua cidade atual não está disponível nesta loja.'}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setSelectorOpen(true)}
                className="px-3.5 py-2 min-h-[40px] rounded-xl border border-amber-400 dark:border-amber-700 bg-white dark:bg-stone-900 text-xs font-bold hover:bg-amber-100/60"
              >
                Trocar cidade
              </button>
              <Link
                to="/"
                className="px-3.5 py-2 min-h-[40px] rounded-xl bg-stone-900 dark:bg-white text-white dark:text-stone-900 text-xs font-bold inline-flex items-center"
              >
                Ver lojas em {selectedCity.city}
              </Link>
            </div>
          </div>
        )}

        {/* Closed store notice */}
        {!openStatus.open && (
          <div className="p-4 rounded-2xl border border-amber-200 dark:border-amber-900 bg-amber-50/80 dark:bg-amber-950/30 flex items-start gap-3 text-xs sm:text-sm text-amber-900 dark:text-amber-200">
            <CalendarClock className="w-5 h-5 shrink-0 mt-0.5 text-amber-600" />
            <div>
              <p className="font-bold">Loja fechada no momento ({openStatus.reason})</p>
              <p className="text-xs opacity-90">
                {store.allowScheduledOrders
                  ? 'Você pode navegar pelo cardápio e agendar seu pedido para a próxima janela de funcionamento no checkout.'
                  : 'Você pode visualizar o cardápio agora e voltar durante o horário de atendimento.'}
              </p>
            </div>
          </div>
        )}

        {/* Active Auto Promotions Banner */}
        {autoPromotions.length > 0 && (
          <div className="p-4 rounded-2xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50/80 dark:bg-emerald-950/30 flex items-start gap-3 text-xs sm:text-sm">
            <Tag className="w-5 h-5 shrink-0 mt-0.5 text-emerald-600" />
            <div className="space-y-1">
              <p className="font-bold text-emerald-900 dark:text-emerald-200">
                Promoções automáticas ativas no carrinho
              </p>
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-emerald-800 dark:text-emerald-300">
                {autoPromotions.map((p) => (
                  <span key={p.id}>
                    <strong>{p.title}</strong>
                    {p.description ? ` — ${p.description}` : ''}
                  </span>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Sticky Category Nav + Menu Search */}
        {categories.length > 0 && (
          <div className="sticky top-14 max-md:top-[calc(3.5rem+env(safe-area-inset-top,0px))] z-20 bg-[#FAFAF8]/95 dark:bg-stone-950/95 backdrop-blur-md py-2.5 border-b border-stone-200 dark:border-stone-800 space-y-2.5">
            <div className="flex items-center gap-2 overflow-x-auto no-scrollbar">
              {categories.map((cat) => {
                const isActive = activeCategoryId === cat.id;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => scrollToCategory(cat.id)}
                    className={`px-3.5 py-2 min-h-[40px] max-md:min-h-[44px] rounded-xl text-xs font-bold whitespace-nowrap shrink-0 transition-colors ${
                      isActive
                        ? 'text-white'
                        : 'text-stone-600 dark:text-stone-300 bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800'
                    }`}
                    style={
                      isActive ? { backgroundColor: 'var(--store-primary)' } : undefined
                    }
                  >
                    {cat.name}
                  </button>
                );
              })}
            </div>

            <div className="relative">
              <Search className="w-4 h-4 text-stone-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={menuSearch}
                onChange={(e) => setMenuSearch(e.target.value)}
                placeholder="Buscar item no cardápio..."
                className="w-full pl-10 pr-4 py-2 min-h-[40px] max-md:min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900 text-xs sm:text-sm"
              />
            </div>
          </div>
        )}

        {/* Menu Sections */}
        <section className="space-y-8">
          {categories.length === 0 ? (
            <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-2xl p-8 text-center space-y-2">
              <h2 className="font-display text-lg font-bold">Cardápio em preparação</h2>
              <p className="text-sm text-stone-500 dark:text-stone-400">
                Este estabelecimento ainda está cadastrando os itens do cardápio.
              </p>
            </div>
          ) : (
            categories.map((cat) => {
              const catProducts = filteredProducts.filter((p) => p.categoryId === cat.id);
              if (catProducts.length === 0 && menuSearch.trim()) return null;

              return (
                <div
                  key={cat.id}
                  ref={(el) => {
                    sectionRefs.current[cat.id] = el;
                  }}
                  className="space-y-3"
                >
                  <h2 className="font-display text-lg font-extrabold border-b border-stone-200 dark:border-stone-800 pb-2">
                    {cat.name}
                  </h2>

                  {catProducts.length === 0 ? (
                    <p className="text-xs text-stone-500 py-2">
                      Nenhum item ativo nesta categoria.
                    </p>
                  ) : (
                    <div
                      className={
                        theme.menuLayout === 'list'
                          ? 'space-y-3'
                          : theme.menuLayout === 'large_cards'
                            ? 'grid sm:grid-cols-2 lg:grid-cols-3 gap-4'
                            : 'grid sm:grid-cols-2 gap-4'
                      }
                    >
                      {catProducts.map((prod) => {
                        const isOut = prod.stockEnabled && (prod.stockCount ?? 0) <= 0;
                        const hasPromo =
                          typeof prod.promoPrice === 'number' &&
                          prod.promoPrice > 0 &&
                          prod.promoPrice < prod.price &&
                          (!prod.variations || prod.variations.length === 0);
                        const displayPrice =
                          prod.variations && prod.variations.length > 0
                            ? Math.min(...prod.variations.map((v) => v.price))
                            : hasPromo
                              ? prod.promoPrice!
                              : prod.price;

                        return (
                          <button
                            key={prod.id}
                            type="button"
                            disabled={isStoreBlocked}
                            onClick={() => setSelectedProduct(prod)}
                            style={{
                              backgroundColor:
                                theme.cardStyle === 'minimal' ? 'transparent' : theme.surfaceColor,
                              borderRadius:
                                theme.cardStyle === 'minimal' ? 0 : 'var(--store-radius)',
                              boxShadow:
                                theme.cardStyle === 'elevated' ? 'var(--store-shadow)' : undefined,
                            }}
                            className={`${cardSurfaceClass} w-full text-left transition-all disabled:opacity-60 ${
                              theme.menuLayout === 'large_cards'
                                ? 'flex flex-col gap-3'
                                : 'flex items-center justify-between gap-4'
                            } ${isOut ? 'opacity-60' : ''}`}
                          >
                            {theme.menuLayout === 'large_cards' &&
                              theme.showProductPhotos !== false &&
                              prod.imageUrl && (
                                <img
                                  src={prod.imageUrl}
                                  alt={prod.name}
                                  referrerPolicy="no-referrer"
                                  className="w-full h-36 rounded-xl object-cover bg-stone-100 dark:bg-stone-800"
                                />
                              )}
                            <div className="space-y-1 min-w-0 flex-1 w-full">
                              <div className="flex items-center gap-2">
                                <h3
                                  className="font-bold text-sm sm:text-base truncate"
                                  style={{
                                    fontFamily: `'${theme.headingFont || 'Plus Jakarta Sans'}', sans-serif`,
                                  }}
                                >
                                  {prod.name}
                                </h3>
                                {hasPromo && (
                                  <span
                                    className="text-[11px] font-bold uppercase tracking-wide shrink-0"
                                    style={{ color: 'var(--store-primary)' }}
                                  >
                                    Promoção
                                  </span>
                                )}
                              </div>

                              {prod.description && (
                                <p className="text-xs text-stone-500 dark:text-stone-400 line-clamp-2">
                                  {prod.description}
                                </p>
                              )}

                              <div className="flex items-center gap-2 pt-1 tabular-nums">
                                <span
                                  className="text-sm font-extrabold font-mono"
                                  style={{ color: 'var(--store-primary)' }}
                                >
                                  {prod.variations && prod.variations.length > 0
                                    ? `A partir de ${formatCurrencyBRL(displayPrice)}`
                                    : formatCurrencyBRL(displayPrice)}
                                </span>
                                {hasPromo && (
                                  <span className="text-xs text-stone-400 line-through font-mono">
                                    {formatCurrencyBRL(prod.price)}
                                  </span>
                                )}
                                {isOut && (
                                  <span className="text-[11px] font-semibold text-red-600">
                                    · Esgotado
                                  </span>
                                )}
                              </div>
                            </div>

                            {theme.menuLayout !== 'large_cards' &&
                              theme.showProductPhotos !== false &&
                              prod.imageUrl && (
                                <img
                                  src={prod.imageUrl}
                                  alt={prod.name}
                                  referrerPolicy="no-referrer"
                                  className="w-24 h-24 rounded-xl object-cover shrink-0 bg-stone-100 dark:bg-stone-800"
                                />
                              )}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </section>

        {/* Store Custom Footer (About + Social Links) */}
        {(theme.aboutText ||
          theme.socialLinks?.instagram ||
          theme.socialLinks?.website ||
          theme.socialLinks?.facebook) && (
          <footer
            className="p-6 border border-stone-200 dark:border-stone-800 space-y-3 text-xs"
            style={{
              backgroundColor: theme.surfaceColor,
              borderRadius: 'var(--store-radius)',
            }}
          >
            <h3
              className="text-sm font-extrabold"
              style={{ fontFamily: `'${theme.headingFont || 'Plus Jakarta Sans'}', sans-serif` }}
            >
              Sobre {displayName}
            </h3>
            {theme.aboutText && <p className="opacity-80 leading-relaxed">{theme.aboutText}</p>}
            <div className="flex flex-wrap gap-3 pt-1 font-semibold">
              {theme.socialLinks?.instagram && (
                <a
                  href={
                    theme.socialLinks.instagram.startsWith('http')
                      ? theme.socialLinks.instagram
                      : `https://instagram.com/${theme.socialLinks.instagram.replace(/^@/, '')}`
                  }
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline"
                  style={{ color: 'var(--store-primary)' }}
                >
                  Instagram
                </a>
              )}
              {theme.socialLinks?.website && (
                <a
                  href={theme.socialLinks.website}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline"
                  style={{ color: 'var(--store-primary)' }}
                >
                  Site oficial
                </a>
              )}
              {theme.socialLinks?.facebook && (
                <a
                  href={theme.socialLinks.facebook}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline"
                  style={{ color: 'var(--store-primary)' }}
                >
                  Facebook
                </a>
              )}
            </div>
          </footer>
        )}
      </div>

      {/* Floating Cart Bar (Desktop & Mobile above bottom tab bar with safe-area) */}
      {(showingThisStoreCart || itemCount > 0) && (
        <div className="fixed bottom-[calc(4.75rem+env(safe-area-inset-bottom,0px))] md:bottom-6 left-4 right-4 z-30 flex justify-center pointer-events-none">
          <button
            type="button"
            onClick={() => setCartOpen(true)}
            className="pointer-events-auto w-full max-w-md min-h-[52px] px-5 rounded-2xl text-white shadow-xl flex items-center justify-between gap-4 font-bold text-sm btn-tactile"
            style={{ backgroundColor: 'var(--store-primary)' }}
          >
            <span className="inline-flex items-center gap-2.5 min-w-0">
              <ShoppingBag className="w-4 h-4 shrink-0" />
              <span className="truncate">
                Ver sacola ({itemCount} {itemCount === 1 ? 'item' : 'itens'})
              </span>
            </span>
            <span className="font-mono tabular-nums shrink-0">{formatCurrencyBRL(subtotal)}</span>
          </button>
        </div>
      )}

      {selectedProduct && (
        <ProductModal
          store={store}
          product={selectedProduct}
          onClose={() => setSelectedProduct(null)}
        />
      )}

      <CartDrawer
        open={cartOpen}
        onClose={() => setCartOpen(false)}
        currentStore={store}
      />
    </div>
  );
}
