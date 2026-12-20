import React, { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import {
  Download,
  RefreshCw,
  Share,
  Smartphone,
  WifiOff,
  X,
} from 'lucide-react';
import {
  useOnlineStatus,
  usePWAInstall,
  usePWAUpdate,
  useScopedPWAManifest,
} from '../hooks/usePWA';

function getAppExperienceLabel(pathname: string): { title: string; subtitle: string } {
  if (pathname.startsWith('/painel') || pathname.startsWith('/cozinha')) {
    return {
      title: 'Instalar Painel Loja / KDS',
      subtitle: 'Abra pedidos e a cozinha em tela cheia com 1 toque.',
    };
  }
  if (pathname.startsWith('/entregador')) {
    return {
      title: 'Instalar App do Entregador',
      subtitle: 'Receba ofertas de entrega e acesse rotas direto da tela inicial.',
    };
  }
  return {
    title: 'Instalar EntregaJá',
    subtitle: 'Peça mais rápido, acompanhe pedidos e receba avisos sem abrir o navegador.',
  };
}

/**
 * Compact install button suitable for headers, account screens, or help panels.
 * Automatically hides when already running in standalone mode.
 */
export function PWAInstallButton({ compact = false }: { compact?: boolean }) {
  const { pathname } = useLocation();
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled || (!isInstallable && !isIOS)) return null;

  const experience = getAppExperienceLabel(pathname);

  return (
    <>
      <button
        type="button"
        onClick={() => {
          if (isInstallable) {
            void install();
          } else {
            setShowIOSGuide(true);
          }
        }}
        className={`inline-flex items-center justify-center gap-1.5 rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 text-stone-800 dark:text-stone-100 hover:bg-stone-50 dark:hover:bg-stone-800 transition-colors whitespace-nowrap shrink-0 min-h-[40px] ${
          compact ? 'px-3 py-1.5 text-xs font-semibold' : 'px-4 py-2 text-xs font-bold'
        }`}
        aria-label={experience.title}
      >
        <Download className="w-3.5 h-3.5 text-[#EA1D2C]" />
        <span>{compact ? 'Instalar' : experience.title}</span>
      </button>

      {showIOSGuide && (
        <IOSInstallModal
          title={experience.title}
          onClose={() => setShowIOSGuide(false)}
        />
      )}
    </>
  );
}

function IOSInstallModal({ title, onClose }: { title: string; onClose: () => void }) {
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="ios-install-title"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-xs p-4"
    >
      <div className="w-full max-w-sm rounded-3xl bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 p-6 space-y-4 shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-2xl bg-red-50 dark:bg-red-950/40 text-[#EA1D2C] flex items-center justify-center shrink-0">
              <Smartphone className="w-5 h-5" />
            </div>
            <h3 id="ios-install-title" className="font-display text-base font-extrabold">
              {title} no iPhone
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar instruções"
            className="p-2 min-w-[40px] min-h-[40px] rounded-xl text-stone-500 hover:bg-stone-100 dark:hover:bg-stone-800 flex items-center justify-center"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <ol className="space-y-3 text-sm text-stone-700 dark:text-stone-300">
          <li className="flex items-start gap-2.5">
            <span className="w-6 h-6 rounded-full bg-stone-100 dark:bg-stone-800 font-mono text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">
              1
            </span>
            <span>
              Toque no botão{' '}
              <strong className="inline-flex items-center gap-1">
                Compartilhar <Share className="w-3.5 h-3.5 inline" />
              </strong>{' '}
              na barra inferior do Safari.
            </span>
          </li>
          <li className="flex items-start gap-2.5">
            <span className="w-6 h-6 rounded-full bg-stone-100 dark:bg-stone-800 font-mono text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">
              2
            </span>
            <span>
              Role para baixo e escolha <strong>Adicionar à Tela de Início</strong>.
            </span>
          </li>
          <li className="flex items-start gap-2.5">
            <span className="w-6 h-6 rounded-full bg-stone-100 dark:bg-stone-800 font-mono text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">
              3
            </span>
            <span>
              Toque em <strong>Adicionar</strong>. No iOS 16.4+, abrir pela Tela de Início também libera notificações push.
            </span>
          </li>
        </ol>

        <button
          type="button"
          onClick={onClose}
          className="w-full py-3 min-h-[44px] rounded-xl bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 text-sm font-bold hover:opacity-90"
        >
          Entendi
        </button>
      </div>
    </div>
  );
}

/**
 * Orchestrates scoped manifests, offline indicator, service worker update toast,
 * and non-intrusive install banner (only shown after 12s dwell and never if dismissed).
 */
export function PWALifecycleOverlays() {
  const { pathname } = useLocation();
  useScopedPWAManifest(pathname);

  const isOnline = useOnlineStatus();
  const { isInstallable, isInstalled, isIOS, dismissed, install, dismissBanner } = usePWAInstall();
  const { needRefresh, applyUpdate, dismissUpdate } = usePWAUpdate();
  const [dwellReady, setDwellReady] = useState(false);
  const [showIOSGuide, setShowIOSGuide] = useState(false);
  const [updating, setUpdating] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => setDwellReady(true), 12000);
    return () => window.clearTimeout(timer);
  }, []);

  const experience = getAppExperienceLabel(pathname);
  const showInstallBanner =
    dwellReady &&
    !isInstalled &&
    !dismissed &&
    (isInstallable || isIOS) &&
    !pathname.startsWith('/checkout');

  return (
    <>
      {/* Offline Connection Indicator */}
      {!isOnline && (
        <div
          role="status"
          aria-live="polite"
          className="no-print sticky top-14 z-40 bg-amber-500 text-stone-950 px-4 py-2 text-xs font-bold flex items-center justify-center gap-2 text-center shadow-xs"
        >
          <WifiOff className="w-4 h-4 shrink-0" />
          <span>
            Sem conexão com a internet. Você pode navegar no cardápio carregado, mas criar pedidos e alterar status exigem rede ativa.
          </span>
        </div>
      )}

      {/* New Version Update Toast (never loses cart or local state) */}
      {needRefresh && (
        <div
          role="status"
          aria-live="polite"
          className="no-print fixed top-16 right-4 left-4 sm:left-auto sm:max-w-sm z-50 bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 border border-stone-700 dark:border-stone-300 rounded-2xl p-4 shadow-2xl flex items-start justify-between gap-3"
        >
          <div className="space-y-1 text-xs">
            <p className="font-display font-extrabold text-sm">Nova versão disponível</p>
            <p className="opacity-85">
              Atualize agora para aplicar melhorias sem perder seu carrinho.
            </p>
            <div className="flex items-center gap-2 pt-2">
              <button
                type="button"
                disabled={updating}
                onClick={async () => {
                  setUpdating(true);
                  await applyUpdate();
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-xl bg-[#EA1D2C] text-white text-xs font-bold hover:bg-red-700 disabled:opacity-60"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${updating ? 'animate-spin' : ''}`} />
                {updating ? 'Atualizando...' : 'Atualizar agora'}
              </button>
              <button
                type="button"
                onClick={dismissUpdate}
                className="px-3 py-2 min-h-[40px] rounded-xl text-xs font-semibold opacity-80 hover:opacity-100"
              >
                Depois
              </button>
            </div>
          </div>
          <button
            type="button"
            onClick={dismissUpdate}
            aria-label="Dispensar aviso de atualização"
            className="p-1.5 rounded-lg opacity-70 hover:opacity-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Non-intrusive Install Banner (respects dismissal) */}
      {showInstallBanner && !needRefresh && (
        <div
          role="region"
          aria-label="Instalação do aplicativo"
          className="no-print fixed bottom-20 md:bottom-4 right-4 left-4 md:left-auto md:max-w-sm z-40 bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-700 rounded-2xl p-4 shadow-xl flex items-start gap-3"
        >
          <div className="w-10 h-10 rounded-xl bg-red-50 dark:bg-red-950/40 text-[#EA1D2C] flex items-center justify-center shrink-0">
            <Download className="w-5 h-5" />
          </div>
          <div className="flex-1 min-w-0 space-y-1">
            <p className="font-display text-sm font-extrabold">{experience.title}</p>
            <p className="text-xs text-stone-600 dark:text-stone-400 leading-relaxed">
              {experience.subtitle}
            </p>
            <div className="flex items-center gap-2 pt-1.5">
              <button
                type="button"
                onClick={() => {
                  if (isInstallable) {
                    void install();
                  } else {
                    setShowIOSGuide(true);
                  }
                }}
                className="px-3.5 py-2 min-h-[40px] rounded-xl bg-[#EA1D2C] text-white text-xs font-bold hover:bg-red-700"
              >
                {isInstallable ? 'Instalar app' : 'Ver como instalar'}
              </button>
              <button
                type="button"
                onClick={dismissBanner}
                className="px-3 py-2 min-h-[40px] rounded-xl text-xs font-semibold text-stone-500 hover:text-stone-900 dark:hover:text-stone-100"
              >
                Agora não
              </button>
            </div>
          </div>
          <button
            type="button"
            onClick={dismissBanner}
            aria-label="Fechar sugestão de instalação"
            className="p-1.5 rounded-lg text-stone-400 hover:text-stone-700 dark:hover:text-stone-200"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {showIOSGuide && (
        <IOSInstallModal
          title={experience.title}
          onClose={() => setShowIOSGuide(false)}
        />
      )}
    </>
  );
}
