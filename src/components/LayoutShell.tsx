import React, { useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  Bike,
  Briefcase,
  Compass,
  HelpCircle,
  ShieldCheck,
  ShoppingBag,
  Store,
  Ticket,
  UserCircle2,
} from 'lucide-react';
import { CitySelectorModal } from './CitySelector';
import { PWAInstallButton, PWALifecycleOverlays } from './PWAManager';
import { useAuth } from '../contexts/AuthContext';
import { useCity } from '../contexts/CityContext';
import { resolveActiveCityIds } from '../lib/cities';
import { getDevE2EData } from '../lib/e2eHarness';
import { getPlatformGlobalConfig } from '../lib/platformMasterService';
import { PlatformGlobalConfig } from '../types/domain';

const COOKIE_PREF_KEY = 'entregaja_lgpd_cookie_consent_v1';

export function LayoutShell({ children }: { children: React.ReactNode }) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const {
    firebaseUser,
    profile,
    guestSession,
    isMaster,
    hasStoreAccess,
    isApprovedCourier,
    hasAnyManagementRole,
    hasPermission,
    viewMode,
    setViewMode,
  } = useAuth();
  const {
    selectedCity,
    setSelectedCity,
    selectorOpen,
    setSelectorOpen,
    detectCityByGeolocation,
    geoBusy,
    geoError,
    clearGeoError,
    platformCities,
  } = useCity();

  const [globalCfg, setGlobalCfg] = useState<PlatformGlobalConfig | null>(null);
  const [showCookieBanner, setShowCookieBanner] = useState<boolean>(() => {
    try {
      return !localStorage.getItem(COOKIE_PREF_KEY);
    } catch {
      return false;
    }
  });

  useEffect(() => {
    const devData = getDevE2EData();
    if (devData?.platformConfig) {
      setGlobalCfg(devData.platformConfig);
      return;
    }
    void getPlatformGlobalConfig().then(setGlobalCfg);
  }, []);

  const activeCityIds = useMemo(
    () => resolveActiveCityIds(globalCfg, platformCities),
    [globalCfg, platformCities]
  );

  const handleCookieDecision = (allowAnalytics: boolean) => {
    try {
      localStorage.setItem(
        COOKIE_PREF_KEY,
        JSON.stringify({
          essential: true,
          analytics: allowAnalytics,
          version: globalCfg?.legalTermsVersion || '2026-06-v1',
          decidedAt: Date.now(),
        })
      );
    } catch {
      // ignore storage quota errors
    }
    setShowCookieBanner(false);
  };

  // STRICT RULE 2: Pure customers and staff in "Modo cliente" NEVER see store/kitchen/courier/master UI
  const showManagementNav = hasAnyManagementRole && viewMode === 'staff';

  const navLinks = [
    { to: '/', label: 'Explorar' },
    { to: '/carteira', label: 'Cupons' },
    ...(showManagementNav && hasStoreAccess ? [{ to: '/painel', label: 'Painel Loja' }] : []),
    ...(showManagementNav && hasStoreAccess && hasPermission('viewOrders')
      ? [{ to: '/cozinha', label: 'Cozinha' }]
      : []),
    ...(showManagementNav && isApprovedCourier ? [{ to: '/entregador', label: 'Entregador' }] : []),
    ...(showManagementNav && isMaster ? [{ to: '/master', label: 'Master' }] : []),
  ];

  const accountLabel =
    firebaseUser && !firebaseUser.isAnonymous
      ? profile?.displayName?.split(' ')[0] || 'Conta'
      : guestSession
        ? guestSession.name.split(' ')[0]
        : 'Entrar';

  const maintenanceActive = Boolean(globalCfg?.maintenanceMode);

  const hideGlobalMobileNav =
    pathname.startsWith('/entregador') ||
    pathname.startsWith('/painel') ||
    pathname.startsWith('/cozinha') ||
    pathname.startsWith('/master');

  const handleToggleWorkspaceMode = () => {
    if (viewMode === 'staff') {
      setViewMode('customer');
      if (
        pathname.startsWith('/painel') ||
        pathname.startsWith('/cozinha') ||
        pathname.startsWith('/master') ||
        pathname.startsWith('/entregador')
      ) {
        navigate('/', { replace: true });
      }
    } else {
      setViewMode('staff');
    }
  };

  // Build mobile bottom tabs strictly according to verified role & viewMode
  const mobileNavItems = showManagementNav
    ? [
        { to: '/', label: 'Explorar', icon: Compass, match: pathname === '/' },
        ...(hasStoreAccess
          ? [
              {
                to: '/painel',
                label: 'Loja',
                icon: Store,
                match: pathname.startsWith('/painel'),
              },
            ]
          : []),
        ...(isApprovedCourier
          ? [
              {
                to: '/entregador',
                label: 'Entregador',
                icon: Bike,
                match: pathname.startsWith('/entregador'),
              },
            ]
          : []),
        ...(isMaster
          ? [
              {
                to: '/master',
                label: 'Master',
                icon: ShieldCheck,
                match: pathname.startsWith('/master'),
              },
            ]
          : []),
        { to: '/entrar', label: 'Conta', icon: UserCircle2, match: pathname.startsWith('/entrar') },
      ]
    : [
        { to: '/', label: 'Explorar', icon: Compass, match: pathname === '/' },
        { to: '/carteira', label: 'Cupons', icon: Ticket, match: pathname.startsWith('/carteira') },
        { to: '/ajuda', label: 'Ajuda', icon: HelpCircle, match: pathname.startsWith('/ajuda') },
        { to: '/entrar', label: 'Conta', icon: UserCircle2, match: pathname.startsWith('/entrar') },
      ];

  const mobileGridCols =
    mobileNavItems.length === 5
      ? 'grid-cols-5'
      : mobileNavItems.length === 3
        ? 'grid-cols-3'
        : 'grid-cols-4';

  return (
    <div className="min-h-[100dvh] flex flex-col bg-[#FAFAF8] dark:bg-stone-950 text-stone-900 dark:text-stone-100">
      {/* PWA Offline, Update & Install Overlays */}
      <PWALifecycleOverlays />

      {/* Global City Selector Modal */}
      <CitySelectorModal
        open={selectorOpen}
        onClose={() => {
          clearGeoError();
          setSelectorOpen(false);
        }}
        selectedCity={selectedCity}
        activeCityIds={activeCityIds}
        platformCities={platformCities}
        geoBusy={geoBusy}
        geoError={geoError}
        onClearGeoError={clearGeoError}
        onSelectCity={(city) => {
          setSelectedCity(city, { source: 'manual', confirmed: true });
          setSelectorOpen(false);
        }}
        onUseGeolocation={detectCityByGeolocation}
      />

      {/* Global Maintenance Banner */}
      {maintenanceActive && (
        <div className="no-print bg-amber-500 text-stone-950 px-4 py-2 text-xs font-bold flex items-center justify-center gap-2 text-center">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>
            {globalCfg?.maintenanceMessage ||
              'Plataforma em manutenção programada. Algumas operações podem estar indisponíveis.'}
            {showManagementNav && isMaster ? ' (Modo Master ativo)' : ''}
          </span>
        </div>
      )}

      {/* Top Bar Contract: 3 zones separated by gap-8 on desktop, compact gap-2 on mobile */}
      <header className="no-print sticky top-0 z-30 h-14 max-md:pt-[env(safe-area-inset-top,0px)] max-md:h-auto max-md:min-h-[3.5rem] bg-white/95 dark:bg-stone-900/95 backdrop-blur-md border-b border-stone-200 dark:border-stone-800">
        <div className="max-w-7xl mx-auto h-14 max-md:mobile-landscape-compact-bar px-4 sm:px-6 flex items-center justify-between gap-2 md:gap-8">
          <Link
            to="/"
            className="font-display text-lg font-extrabold tracking-tight text-[#EA1D2C] whitespace-nowrap shrink-0 max-md:min-h-[44px] inline-flex items-center"
          >
            EntregaJá
          </Link>

          <nav
            aria-label="Navegação superior"
            className="hidden md:flex items-center gap-6 text-sm font-medium text-stone-600 dark:text-stone-300"
          >
            {navLinks.map((item) => {
              const active =
                item.to === '/' ? pathname === '/' : pathname.startsWith(item.to);
              return (
                <Link
                  key={item.to}
                  to={item.to}
                  className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors ${
                    active
                      ? 'border-[#EA1D2C] text-stone-900 dark:text-white font-semibold'
                      : 'border-transparent hover:text-stone-900 dark:hover:text-white'
                  }`}
                >
                  {item.label}
                </Link>
              );
            })}
          </nav>

          <div className="flex items-center gap-1.5 md:gap-2 shrink-0">
            {hasAnyManagementRole && (
              <button
                type="button"
                data-testid="workspace-mode-toggle"
                onClick={handleToggleWorkspaceMode}
                title={
                  viewMode === 'staff'
                    ? 'Alternar para Modo cliente (ocultar gestão)'
                    : 'Voltar ao modo gestão'
                }
                className={`hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] rounded-xl border text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  viewMode === 'customer'
                    ? 'border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-800 text-stone-700 dark:text-stone-200 hover:border-[#EA1D2C]'
                    : 'border-red-200 dark:border-red-900/60 bg-red-50/70 dark:bg-red-950/30 text-[#EA1D2C]'
                }`}
              >
                {viewMode === 'staff' ? (
                  <>
                    <ShoppingBag className="w-3.5 h-3.5" />
                    Modo cliente
                  </>
                ) : (
                  <>
                    <Briefcase className="w-3.5 h-3.5" />
                    Voltar à gestão
                  </>
                )}
              </button>
            )}
            <PWAInstallButton compact />
            <Link
              to="/ajuda"
              aria-label="Central de Ajuda"
              title="Central de Ajuda"
              className="p-2 min-w-[40px] min-h-[40px] max-md:min-w-[44px] max-md:min-h-[44px] rounded-xl text-stone-500 hover:text-stone-900 dark:text-stone-400 dark:hover:text-white inline-flex items-center justify-center"
            >
              <HelpCircle className="w-4 h-4" />
            </Link>
            <Link
              to="/entrar"
              className="inline-flex items-center justify-center px-3 md:px-4 py-2 min-h-[40px] max-md:min-h-[44px] rounded-xl bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 text-xs font-semibold hover:opacity-90 transition-opacity whitespace-nowrap shrink-0 max-md:max-w-[110px] truncate"
            >
              {accountLabel}
            </Link>
          </div>
        </div>
      </header>

      <main className="flex-1 pb-[calc(5.25rem+env(safe-area-inset-bottom,0px))] md:pb-8">
        {children}
      </main>

      {/* Non-intrusive LGPD Cookie & Privacy Consent Bar */}
      {showCookieBanner && (
        <div className="no-print fixed bottom-[calc(4.75rem+env(safe-area-inset-bottom,0px))] md:bottom-4 left-4 right-4 z-50 max-w-2xl mx-auto bg-stone-900 text-white border border-stone-700 rounded-2xl p-4 shadow-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
          <p className="text-stone-200 leading-relaxed">
            Usamos cookies essenciais para o funcionamento do carrinho e sua sessão. Consulte nossa política em{' '}
            <Link to="/privacidade" className="underline text-white font-semibold">
              Privacidade e LGPD
            </Link>
            .
          </p>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => handleCookieDecision(false)}
              className="max-md:flex-1 px-3 py-2 min-h-[40px] max-md:min-h-[44px] rounded-xl border border-stone-600 text-stone-200 font-semibold hover:bg-stone-800"
            >
              Apenas essenciais
            </button>
            <button
              type="button"
              onClick={() => handleCookieDecision(true)}
              className="max-md:flex-1 px-3.5 py-2 min-h-[40px] max-md:min-h-[44px] rounded-xl bg-[#EA1D2C] text-white font-bold hover:bg-red-700"
            >
              Aceitar todos
            </button>
          </div>
        </div>
      )}

      {/* Desktop Footer (Master link strictly visible ONLY to verified Master in staff mode) */}
      <footer className="no-print hidden md:block border-t border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900 py-6">
        <div className="max-w-7xl mx-auto px-6 flex items-center justify-between text-xs text-stone-500 dark:text-stone-400">
          <span>EntregaJá · Delivery local na sua cidade</span>
          <div className="flex items-center gap-6">
            <Link to="/ajuda" className="hover:text-stone-900 dark:hover:text-stone-100">
              Central de Ajuda
            </Link>
            <Link to="/privacidade" className="hover:text-stone-900 dark:hover:text-stone-100">
              Privacidade e LGPD
            </Link>
            {showManagementNav && isMaster && (
              <Link to="/master" className="hover:text-stone-900 dark:hover:text-stone-100">
                Administração Master
              </Link>
            )}
          </div>
        </div>
      </footer>

      {/* Mobile Fixed Bottom Tab Bar */}
      {!hideGlobalMobileNav && (
        <nav
          aria-label="Navegação principal"
          className="no-print md:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 dark:bg-stone-900/95 backdrop-blur-md border-t border-stone-200 dark:border-stone-800 pb-safe"
        >
          <div className={`grid ${mobileGridCols} h-16 mobile-landscape-compact-bar items-center`}>
            {mobileNavItems.map((item) => {
              const Icon = item.icon;
              return (
                <Link
                  key={item.to}
                  to={item.to}
                  className={`min-h-[44px] flex flex-col items-center justify-center gap-1 ${
                    item.match ? 'text-[#EA1D2C]' : 'text-stone-500 dark:text-stone-400'
                  }`}
                >
                  <Icon className="w-5 h-5" />
                  <span className="text-[11px] font-medium whitespace-nowrap">{item.label}</span>
                </Link>
              );
            })}
          </div>
        </nav>
      )}
    </div>
  );
}
