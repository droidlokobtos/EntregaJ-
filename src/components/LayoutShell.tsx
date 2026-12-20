import React, { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  AlertTriangle,
  Bike,
  Compass,
  HelpCircle,
  ShieldCheck,
  Store,
  UserCircle2,
} from 'lucide-react';
import { PWAInstallButton, PWALifecycleOverlays } from './PWAManager';
import { useAuth } from '../contexts/AuthContext';
import { getPlatformGlobalConfig } from '../lib/platformMasterService';
import { PlatformGlobalConfig } from '../types/domain';

const COOKIE_PREF_KEY = 'entregaja_lgpd_cookie_consent_v1';

export function LayoutShell({ children }: { children: React.ReactNode }) {
  const { pathname } = useLocation();
  const { firebaseUser, profile, guestSession, isMaster } = useAuth();
  const [globalCfg, setGlobalCfg] = useState<PlatformGlobalConfig | null>(null);
  const [showCookieBanner, setShowCookieBanner] = useState<boolean>(() => {
    try {
      return !localStorage.getItem(COOKIE_PREF_KEY);
    } catch {
      return false;
    }
  });

  useEffect(() => {
    void getPlatformGlobalConfig().then(setGlobalCfg);
  }, []);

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

  const navLinks = [
    { to: '/', label: 'Explorar' },
    { to: '/carteira', label: 'Cupons' },
    { to: '/painel', label: 'Painel Loja' },
    { to: '/cozinha', label: 'Cozinha' },
    { to: '/entregador', label: 'Entregador' },
    ...(isMaster ? [{ to: '/master', label: 'Master' }] : []),
  ];

  const accountLabel = firebaseUser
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

  return (
    <div className="min-h-[100dvh] flex flex-col bg-[#FAFAF8] dark:bg-stone-950 text-stone-900 dark:text-stone-100">
      {/* PWA Offline, Update & Install Overlays */}
      <PWALifecycleOverlays />

      {/* Global Maintenance Banner */}
      {maintenanceActive && (
        <div className="no-print bg-amber-500 text-stone-950 px-4 py-2 text-xs font-bold flex items-center justify-center gap-2 text-center">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>
            {globalCfg?.maintenanceMessage ||
              'Plataforma em manutenção programada. Algumas operações podem estar indisponíveis.'}
            {isMaster ? ' (Modo Master ativo)' : ''}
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

      {/* Desktop Footer */}
      <footer className="no-print hidden md:block border-t border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900 py-6">
        <div className="max-w-7xl mx-auto px-6 flex items-center justify-between text-xs text-stone-500 dark:text-stone-400">
          <span>EntregaJá · Plataforma multi-estabelecimento de delivery</span>
          <div className="flex items-center gap-6">
            <Link to="/ajuda" className="hover:text-stone-900 dark:hover:text-stone-100">
              Central de Ajuda
            </Link>
            <Link to="/privacidade" className="hover:text-stone-900 dark:hover:text-stone-100">
              Privacidade e LGPD
            </Link>
            <Link to="/master" className="hover:text-stone-900 dark:hover:text-stone-100">
              Administração Master
            </Link>
          </div>
        </div>
      </footer>

      {/* Mobile Fixed Bottom Tab Bar (hidden inside panels/KDS/entregador which own their mobile nav) */}
      {!hideGlobalMobileNav && (
        <nav
          aria-label="Navegação principal"
          className="no-print md:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 dark:bg-stone-900/95 backdrop-blur-md border-t border-stone-200 dark:border-stone-800 pb-safe"
        >
          <div className={`grid ${isMaster ? 'grid-cols-5' : 'grid-cols-4'} h-16 mobile-landscape-compact-bar items-center`}>
            <Link
              to="/"
              className={`min-h-[44px] flex flex-col items-center justify-center gap-1 ${
                pathname === '/' ? 'text-[#EA1D2C]' : 'text-stone-500 dark:text-stone-400'
              }`}
            >
              <Compass className="w-5 h-5" />
              <span className="text-[11px] font-medium whitespace-nowrap">Explorar</span>
            </Link>
            <Link
              to="/painel"
              className={`min-h-[44px] flex flex-col items-center justify-center gap-1 ${
                pathname.startsWith('/painel') ? 'text-[#EA1D2C]' : 'text-stone-500 dark:text-stone-400'
              }`}
            >
              <Store className="w-5 h-5" />
              <span className="text-[11px] font-medium whitespace-nowrap">Loja</span>
            </Link>
            <Link
              to="/entregador"
              className={`min-h-[44px] flex flex-col items-center justify-center gap-1 ${
                pathname.startsWith('/entregador') ? 'text-[#EA1D2C]' : 'text-stone-500 dark:text-stone-400'
              }`}
            >
              <Bike className="w-5 h-5" />
              <span className="text-[11px] font-medium whitespace-nowrap">Entregador</span>
            </Link>
            {isMaster && (
              <Link
                to="/master"
                className={`min-h-[44px] flex flex-col items-center justify-center gap-1 ${
                  pathname.startsWith('/master') ? 'text-[#EA1D2C]' : 'text-stone-500 dark:text-stone-400'
                }`}
              >
                <ShieldCheck className="w-5 h-5" />
                <span className="text-[11px] font-medium whitespace-nowrap">Master</span>
              </Link>
            )}
            <Link
              to="/entrar"
              className={`min-h-[44px] flex flex-col items-center justify-center gap-1 ${
                pathname.startsWith('/entrar') ? 'text-[#EA1D2C]' : 'text-stone-500 dark:text-stone-400'
              }`}
            >
              <UserCircle2 className="w-5 h-5" />
              <span className="text-[11px] font-medium whitespace-nowrap">Conta</span>
            </Link>
          </div>
        </nav>
      )}
    </div>
  );
}
