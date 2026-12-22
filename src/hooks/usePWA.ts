import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { getPWAUpdateController, ManualCheckOutcome } from '../lib/pwaUpdateManager';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

const INSTALL_DISMISS_KEY = 'entregaja_pwa_install_dismissed_until';
const DISMISS_TTL_MS = 14 * 24 * 60 * 60 * 1000; // 14 days

export function assertOnline(actionLabel = 'esta ação'): void {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error(
      `Você está sem conexão com a internet. Reconecte-se para concluir ${actionLabel}.`
    );
  }
}

export function useOnlineStatus(): boolean {
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  return isOnline;
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState<boolean>(false);
  const [isIOS, setIsIOS] = useState<boolean>(false);
  const [dismissed, setDismissed] = useState<boolean>(() => {
    try {
      const until = Number(localStorage.getItem(INSTALL_DISMISS_KEY) || '0');
      return until > Date.now();
    } catch {
      return false;
    }
  });

  useEffect(() => {
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true;
    setIsInstalled(isStandalone);

    const ua = window.navigator.userAgent.toLowerCase();
    const isIOSDevice =
      /iphone|ipad|ipod/.test(ua) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    setIsIOS(isIOSDevice);

    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    const onInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  const install = useCallback(async (): Promise<boolean> => {
    if (!deferredPrompt) return false;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      setIsInstalled(true);
      setDeferredPrompt(null);
      return true;
    }
    return false;
  }, [deferredPrompt]);

  const dismissBanner = useCallback(() => {
    try {
      localStorage.setItem(INSTALL_DISMISS_KEY, String(Date.now() + DISMISS_TTL_MS));
    } catch {
      // ignore storage error
    }
    setDismissed(true);
  }, []);

  return {
    isInstallable: Boolean(deferredPrompt),
    isInstalled,
    isIOS,
    dismissed,
    install,
    dismissBanner,
  };
}

export function usePWAUpdate() {
  const controller = getPWAUpdateController();
  const state = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot,
    controller.getSnapshot
  );

  const applyUpdate = useCallback(async () => {
    await controller.applyUpdate();
  }, [controller]);

  const forceReload = useCallback(async () => {
    await controller.forceReloadClearingShellCache();
  }, [controller]);

  const dismissUpdate = useCallback(() => {
    controller.dismissUpdate();
  }, [controller]);

  const checkForUpdate = useCallback(
    async (options?: { force?: boolean }): Promise<ManualCheckOutcome> =>
      controller.checkForUpdate(options),
    [controller]
  );

  return {
    ...state,
    applyUpdate,
    forceReload,
    dismissUpdate,
    checkForUpdate,
  };
}

/**
 * Dynamically swaps the <link rel="manifest"> and theme-color depending on the active profile route:
 * - /painel & /cozinha -> Painel da Loja & KDS manifest
 * - /entregador -> Entregador manifest
 * - Everything else -> Default Cliente manifest (/manifest.webmanifest)
 */
export function useScopedPWAManifest(pathname: string) {
  useEffect(() => {
    let manifestHref = '/manifest.webmanifest';
    let themeColor = '#EA1D2C';
    let appTitle = 'EntregaJá';
    let touchIcon = '/apple-touch-icon.png';

    if (pathname.startsWith('/painel') || pathname.startsWith('/cozinha')) {
      manifestHref = '/manifest-painel.webmanifest';
      themeColor = '#1C1917';
      appTitle = 'Loja KDS';
      touchIcon = '/icon-painel-192.png';
    } else if (pathname.startsWith('/entregador')) {
      manifestHref = '/manifest-entregador.webmanifest';
      themeColor = '#059669';
      appTitle = 'Entregador';
      touchIcon = '/icon-entregador-192.png';
    }

    let manifestLink = document.querySelector('link[rel="manifest"]') as HTMLLinkElement | null;
    if (!manifestLink) {
      manifestLink = document.createElement('link');
      manifestLink.rel = 'manifest';
      document.head.appendChild(manifestLink);
    }
    if (!manifestLink.href.endsWith(manifestHref)) {
      manifestLink.href = manifestHref;
    }

    const themeMeta = document.querySelector('meta[name="theme-color"]');
    if (themeMeta) themeMeta.setAttribute('content', themeColor);

    const appleTitle = document.querySelector('meta[name="apple-mobile-web-app-title"]');
    if (appleTitle) appleTitle.setAttribute('content', appTitle);

    const appleIcon = document.querySelector('link[rel="apple-touch-icon"]') as HTMLLinkElement | null;
    if (appleIcon && !appleIcon.href.endsWith(touchIcon)) {
      appleIcon.href = touchIcon;
    }
  }, [pathname]);
}
