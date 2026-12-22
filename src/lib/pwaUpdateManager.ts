/**
 * Singleton Service Worker update manager for EntregaJá PWA.
 *
 * Guarantees:
 * - Zero false prompts in DEV / AI Studio iframe preview (gated by VITE_ENABLE_PWA_DEV).
 * - Single registration & single listener set (no duplicate banners or leaked listeners).
 * - Prompt-mode SKIP_WAITING -> controllerchange -> single reload with reload-loop protection.
 * - 4s stall fallback with multi-tab detection + "Recarregar mesmo assim" clearing ONLY shell caches
 *   (never touches localStorage cart, auth session, or IndexedDB).
 * - "Depois" dismisses per session AND per SW version (24h TTL; re-alerts only for newer versions).
 * - Automatic update checks throttled to at most once every 30 minutes & on tab focus/visibility.
 */

export const DISMISS_SESSION_KEY = 'entregaja_pwa_dismissed_session_v1';
export const DISMISS_LOCAL_KEY = 'entregaja_pwa_dismissed_v1';
export const RELOAD_GUARD_KEY = 'entregaja_pwa_reload_guard_v1';
export const TAB_CHANNEL_NAME = 'entregaja_pwa_tabs_v1';

export const DISMISS_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
export const CHECK_THROTTLE_MS = 30 * 60 * 1000; // 30 minutes
export const STALL_TIMEOUT_MS = 4_000; // 4 seconds
export const RELOAD_LOOP_WINDOW_MS = 30_000; // 30 seconds

export const APP_VERSION: string =
  typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '1.0.0';

export const APP_BUILD_DATE: string =
  typeof __APP_BUILD_DATE__ !== 'undefined' ? __APP_BUILD_DATE__ : '2026-01-01T00:00:00.000Z';

export function formatAppBuildDate(iso = APP_BUILD_DATE): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  try {
    return parsed.toLocaleDateString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    });
  } catch {
    return iso.slice(0, 10);
  }
}

export interface DismissRecord {
  versionId: string;
  dismissedAt: number;
}

export interface ReloadGuardRecord {
  versionId: string;
  reloadedAt: number;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export type ManualCheckOutcome =
  | 'idle'
  | 'checking'
  | 'update-found'
  | 'up-to-date'
  | 'disabled-dev'
  | 'unsupported'
  | 'error';

export interface PWAUpdateState {
  enabled: boolean;
  needRefresh: boolean;
  updating: boolean;
  stalled: boolean;
  hasOtherTabs: boolean;
  waitingVersionId: string | null;
  activeVersionId: string | null;
  manualCheckStatus: ManualCheckOutcome;
  lastCheckedAt: number | null;
}

/**
 * Optional deterministic bridge injected ONLY in automated tests (Playwright / unit tests)
 * to simulate waiting service workers, SKIP_WAITING, controllerchange, and multi-tab stalls.
 */
export interface PWATestBridge {
  activeVersionId: string;
  waitingVersionId: string | null;
  simulateStall?: boolean;
  simulateOtherTabs?: boolean;
  stallTimeoutMs?: number;
  checkCalls: number;
  skipWaitingCalls: number;
  reloadCalls: number;
  shellCachesCleared: number;
  onUpdateAvailable?: (cb: (waitingVersionId: string) => void) => () => void;
  onControllerChange?: (cb: (newActiveVersionId: string) => void) => () => void;
  postSkipWaiting?: () => void;
  checkForUpdate?: () => Promise<string | null>;
  reloadPage?: () => void;
}

declare global {
  interface Window {
    __ENTREGAJA_PWA_TEST_BRIDGE__?: PWATestBridge;
  }
}

export function shouldEnablePwaServiceWorker(params: {
  isDev: boolean;
  isProd: boolean;
  enableInDevFlag: boolean;
  isInIframe: boolean;
  hasTestBridge?: boolean;
}): boolean {
  if (params.hasTestBridge) return true;
  if (params.isProd) return true;
  if (params.isDev) {
    if (params.isInIframe) return false;
    return params.enableInDevFlag;
  }
  return false;
}

function readJson<T>(storage: StorageLike | null | undefined, key: string): T | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function writeJson(storage: StorageLike | null | undefined, key: string, value: unknown): void {
  if (!storage) return;
  try {
    storage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore storage quota errors
  }
}

export function isVersionDismissed(
  versionId: string,
  nowMs: number,
  sessionStore?: StorageLike | null,
  localStore?: StorageLike | null
): boolean {
  if (!versionId) return false;

  const sessionRec = readJson<DismissRecord>(sessionStore, DISMISS_SESSION_KEY);
  if (sessionRec && sessionRec.versionId === versionId) {
    return true;
  }

  const localRec = readJson<DismissRecord>(localStore, DISMISS_LOCAL_KEY);
  if (
    localRec &&
    localRec.versionId === versionId &&
    typeof localRec.dismissedAt === 'number' &&
    nowMs - localRec.dismissedAt < DISMISS_TTL_MS
  ) {
    return true;
  }

  return false;
}

export function saveDismissedVersion(
  versionId: string,
  nowMs: number,
  sessionStore?: StorageLike | null,
  localStore?: StorageLike | null
): void {
  if (!versionId) return;
  const rec: DismissRecord = { versionId, dismissedAt: nowMs };
  writeJson(sessionStore, DISMISS_SESSION_KEY, rec);
  writeJson(localStore, DISMISS_LOCAL_KEY, rec);
}

export function canTriggerReloadForVersion(
  versionId: string,
  nowMs: number,
  sessionStore?: StorageLike | null
): boolean {
  const prev = readJson<ReloadGuardRecord>(sessionStore, RELOAD_GUARD_KEY);
  if (!prev) return true;
  if (prev.versionId === versionId && nowMs - prev.reloadedAt < RELOAD_LOOP_WINDOW_MS) {
    return false;
  }
  return true;
}

export function recordReloadForVersion(
  versionId: string,
  nowMs: number,
  sessionStore?: StorageLike | null
): void {
  writeJson(sessionStore, RELOAD_GUARD_KEY, {
    versionId,
    reloadedAt: nowMs,
  } satisfies ReloadGuardRecord);
}

const SHELL_CACHE_PREFIXES = [
  'workbox-precache',
  'workbox-runtime',
  'google-fonts-',
  'store-media-cache',
];

export function isShellCacheName(cacheName: string): boolean {
  return SHELL_CACHE_PREFIXES.some((prefix) => cacheName.startsWith(prefix));
}

export async function clearShellCachesOnly(): Promise<number> {
  if (typeof caches === 'undefined') return 0;
  try {
    const names = await caches.keys();
    const shellNames = names.filter(isShellCacheName);
    await Promise.all(shellNames.map((name) => caches.delete(name)));
    return shellNames.length;
  } catch {
    return 0;
  }
}

async function resolveServiceWorkerVersionId(worker: ServiceWorker): Promise<string> {
  const scriptUrl = worker.scriptURL || '/sw.js';
  try {
    const res = await fetch(scriptUrl, { method: 'HEAD', cache: 'no-store' });
    const etag = res.headers.get('etag');
    const lastModified = res.headers.get('last-modified');
    const contentLength = res.headers.get('content-length');
    const fingerprint = etag || lastModified || contentLength;
    if (fingerprint) {
      return `${scriptUrl}::${fingerprint}`;
    }
  } catch {
    // offline or blocked HEAD request — fall back to scriptURL + build marker
  }
  return `${scriptUrl}::${APP_VERSION}`;
}

export interface PWAUpdateControllerOptions {
  isDev?: boolean;
  isProd?: boolean;
  enableInDevFlag?: boolean;
  isInIframe?: boolean;
  sessionStorage?: StorageLike | null;
  localStorage?: StorageLike | null;
  now?: () => number;
  reload?: () => void;
  clearShellCaches?: () => Promise<number>;
  stallTimeoutMs?: number;
  testBridge?: PWATestBridge | null;
}

export class PWAUpdateController {
  private state: PWAUpdateState;
  private listeners = new Set<() => void>();
  private refCount = 0;
  private initialized = false;
  private registration: ServiceWorkerRegistration | null = null;
  private reloading = false;
  private stallTimerId: ReturnType<typeof setTimeout> | null = null;
  private intervalId: ReturnType<typeof setInterval> | null = null;
  private cleanupFns: Array<() => void> = [];
  private tabChannel: BroadcastChannel | null = null;
  private tabId = `tab_${Math.random().toString(36).slice(2, 10)}`;
  private otherTabsDetected = false;

  private readonly isDev: boolean;
  private readonly isProd: boolean;
  private readonly enableInDevFlag: boolean;
  private readonly isInIframe: boolean;
  private readonly sessionStore: StorageLike | null;
  private readonly localStore: StorageLike | null;
  private readonly now: () => number;
  private readonly reloadFn: () => void;
  private readonly clearShellFn: () => Promise<number>;
  private readonly stallTimeoutMs: number;
  private bridge: PWATestBridge | null;

  constructor(opts: PWAUpdateControllerOptions = {}) {
    const env = (import.meta as unknown as { env?: Record<string, unknown> })?.env;
    this.isDev = opts.isDev ?? Boolean(env?.DEV);
    this.isProd = opts.isProd ?? Boolean(env?.PROD);
    this.enableInDevFlag =
      opts.enableInDevFlag ?? String(env?.VITE_ENABLE_PWA_DEV || '').toLowerCase() === 'true';
    this.isInIframe =
      opts.isInIframe ??
      (typeof window !== 'undefined'
        ? (() => {
            try {
              return window.self !== window.top;
            } catch {
              return true;
            }
          })()
        : false);
    this.sessionStore =
      opts.sessionStorage !== undefined
        ? opts.sessionStorage
        : typeof window !== 'undefined'
          ? window.sessionStorage
          : null;
    this.localStore =
      opts.localStorage !== undefined
        ? opts.localStorage
        : typeof window !== 'undefined'
          ? window.localStorage
          : null;
    this.now = opts.now ?? (() => Date.now());
    this.reloadFn =
      opts.reload ??
      (() => {
        if (typeof window !== 'undefined') {
          window.location.reload();
        }
      });
    this.clearShellFn = opts.clearShellCaches ?? clearShellCachesOnly;
    this.bridge =
      opts.testBridge !== undefined
        ? opts.testBridge
        : typeof window !== 'undefined'
          ? window.__ENTREGAJA_PWA_TEST_BRIDGE__ || null
          : null;
    this.stallTimeoutMs = opts.stallTimeoutMs ?? this.bridge?.stallTimeoutMs ?? STALL_TIMEOUT_MS;

    const enabled = shouldEnablePwaServiceWorker({
      isDev: this.isDev,
      isProd: this.isProd,
      enableInDevFlag: this.enableInDevFlag,
      isInIframe: this.isInIframe,
      hasTestBridge: Boolean(this.bridge),
    });

    this.state = {
      enabled,
      needRefresh: false,
      updating: false,
      stalled: false,
      hasOtherTabs: false,
      waitingVersionId: null,
      activeVersionId: this.bridge?.activeVersionId ?? `v${APP_VERSION}`,
      manualCheckStatus: 'idle',
      lastCheckedAt: null,
    };
  }

  getSnapshot = (): PWAUpdateState => this.state;

  private setState(patch: Partial<PWAUpdateState>): void {
    const next: PWAUpdateState = { ...this.state, ...patch };
    const changed = (Object.keys(next) as Array<keyof PWAUpdateState>).some(
      (k) => next[k] !== this.state[k]
    );
    if (!changed) return;
    this.state = next;
    this.listeners.forEach((l) => l());
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    this.refCount += 1;
    if (this.refCount === 1) {
      this.start();
    }
    return () => {
      this.listeners.delete(listener);
      this.refCount = Math.max(0, this.refCount - 1);
      if (this.refCount === 0) {
        this.destroy();
      }
    };
  };

  start(): void {
    if (this.initialized) return;
    this.initialized = true;

    // Pick up bridge if injected right before mount
    if (!this.bridge && typeof window !== 'undefined' && window.__ENTREGAJA_PWA_TEST_BRIDGE__) {
      this.bridge = window.__ENTREGAJA_PWA_TEST_BRIDGE__;
      const enabled = shouldEnablePwaServiceWorker({
        isDev: this.isDev,
        isProd: this.isProd,
        enableInDevFlag: this.enableInDevFlag,
        isInIframe: this.isInIframe,
        hasTestBridge: true,
      });
      this.setState({
        enabled,
        activeVersionId: this.bridge.activeVersionId,
      });
    }

    if (!this.state.enabled) {
      // In DEV / AI Studio preview, clean up any stale dev SW so stuck banners vanish immediately
      // without touching localStorage, cart, auth, or firebase-messaging-sw.js.
      if (this.isDev && typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
        void navigator.serviceWorker
          .getRegistrations()
          .then((regs) => {
            for (const reg of regs) {
              const url =
                reg.active?.scriptURL || reg.waiting?.scriptURL || reg.installing?.scriptURL || '';
              if (url && !url.includes('firebase-messaging-sw')) {
                void reg.unregister();
              }
            }
          })
          .catch(() => {});
      }
      return;
    }

    this.setupMultiTabChannel();

    if (this.bridge) {
      this.initTestBridge(this.bridge);
    } else if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      void this.initRealServiceWorker();
    }

    if (typeof window !== 'undefined' && typeof document !== 'undefined') {
      const onVisibility = () => {
        if (document.visibilityState === 'visible') {
          void this.checkForUpdate({ force: false });
        }
      };
      const onFocus = () => {
        void this.checkForUpdate({ force: false });
      };
      document.addEventListener('visibilitychange', onVisibility);
      window.addEventListener('focus', onFocus);
      this.cleanupFns.push(() => {
        document.removeEventListener('visibilitychange', onVisibility);
        window.removeEventListener('focus', onFocus);
      });

      this.intervalId = setInterval(() => {
        void this.checkForUpdate({ force: false });
      }, CHECK_THROTTLE_MS);
    }
  }

  destroy(): void {
    if (!this.initialized) return;
    this.initialized = false;
    if (this.stallTimerId !== null) {
      clearTimeout(this.stallTimerId);
      this.stallTimerId = null;
    }
    if (this.intervalId !== null) {
      clearInterval(this.intervalId);
      this.intervalId = null;
    }
    while (this.cleanupFns.length > 0) {
      const fn = this.cleanupFns.pop();
      try {
        fn?.();
      } catch {
        // ignore
      }
    }
    if (this.tabChannel) {
      try {
        this.tabChannel.close();
      } catch {
        // ignore
      }
      this.tabChannel = null;
    }
  }

  private setupMultiTabChannel(): void {
    if (typeof BroadcastChannel === 'undefined') return;
    try {
      const ch = new BroadcastChannel(TAB_CHANNEL_NAME);
      ch.onmessage = (event: MessageEvent<{ type?: string; tabId?: string }>) => {
        const data = event.data;
        if (!data || data.tabId === this.tabId) return;
        if (data.type === 'PING') {
          ch.postMessage({ type: 'PONG', tabId: this.tabId });
        } else if (data.type === 'PONG') {
          this.otherTabsDetected = true;
          if (this.state.stalled) {
            this.setState({ hasOtherTabs: true });
          }
        }
      };
      this.tabChannel = ch;
    } catch {
      this.tabChannel = null;
    }
  }

  private probeOtherTabs(): void {
    if (this.bridge?.simulateOtherTabs) {
      this.otherTabsDetected = true;
      return;
    }
    this.otherTabsDetected = false;
    try {
      this.tabChannel?.postMessage({ type: 'PING', tabId: this.tabId });
    } catch {
      // ignore
    }
  }

  private initTestBridge(bridge: PWATestBridge): void {
    if (bridge.waitingVersionId) {
      this.notifyWaitingVersion(bridge.waitingVersionId, false);
    }
    if (bridge.onUpdateAvailable) {
      const unsub = bridge.onUpdateAvailable((versionId) => {
        this.notifyWaitingVersion(versionId, false);
      });
      this.cleanupFns.push(unsub);
    }
    if (bridge.onControllerChange) {
      const unsub = bridge.onControllerChange((newVersionId) => {
        this.handleControllerChanged(newVersionId);
      });
      this.cleanupFns.push(unsub);
    }
  }

  private async initRealServiceWorker(): Promise<void> {
    try {
      const reg = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
      this.registration = reg;

      const onControllerChange = () => {
        const nextVersion = this.state.waitingVersionId || `v${APP_VERSION}`;
        this.handleControllerChanged(nextVersion);
      };
      navigator.serviceWorker.addEventListener('controllerchange', onControllerChange);
      this.cleanupFns.push(() => {
        navigator.serviceWorker.removeEventListener('controllerchange', onControllerChange);
      });

      const handleWaitingWorker = async (worker: ServiceWorker | null, forceShow: boolean) => {
        if (!worker) return;
        // Only treat as an update when an existing controller is already running
        if (!navigator.serviceWorker.controller) return;
        const versionId = await resolveServiceWorkerVersionId(worker);
        this.notifyWaitingVersion(versionId, forceShow);
      };

      if (reg.waiting) {
        await handleWaitingWorker(reg.waiting, false);
      }

      const onUpdateFound = () => {
        const installing = reg.installing;
        if (!installing) return;
        const onStateChange = () => {
          if (installing.state === 'installed' && navigator.serviceWorker.controller) {
            void handleWaitingWorker(reg.waiting || installing, false);
          }
        };
        installing.addEventListener('statechange', onStateChange);
        this.cleanupFns.push(() => installing.removeEventListener('statechange', onStateChange));
      };

      reg.addEventListener('updatefound', onUpdateFound);
      this.cleanupFns.push(() => reg.removeEventListener('updatefound', onUpdateFound));
      this.setState({ lastCheckedAt: this.now() });
    } catch (err) {
      console.warn('[PWA] Falha ao registrar Service Worker:', err);
    }
  }

  notifyWaitingVersion(versionId: string, forceShow: boolean): void {
    const dismissed = !forceShow && isVersionDismissed(
      versionId,
      this.now(),
      this.sessionStore,
      this.localStore
    );

    this.setState({
      waitingVersionId: versionId,
      needRefresh: !dismissed,
      stalled: false,
    });
  }

  private handleControllerChanged(newVersionId: string): void {
    if (this.stallTimerId !== null) {
      clearTimeout(this.stallTimerId);
      this.stallTimerId = null;
    }

    const wasUpdating = this.state.updating;
    this.setState({
      activeVersionId: newVersionId,
      waitingVersionId: null,
      needRefresh: false,
      updating: false,
      stalled: false,
      hasOtherTabs: false,
    });

    // Only auto-reload when the user explicitly clicked "Atualizar agora" (prevents surprise reloads
    // while typing checkout forms or infinite reload loops on first claim).
    if (!wasUpdating) return;
    if (this.reloading) return;

    const nowMs = this.now();
    if (!canTriggerReloadForVersion(newVersionId, nowMs, this.sessionStore)) {
      return;
    }

    this.reloading = true;
    recordReloadForVersion(newVersionId, nowMs, this.sessionStore);
    if (this.bridge) {
      this.bridge.reloadCalls += 1;
      if (this.bridge.reloadPage) {
        this.bridge.reloadPage();
        return;
      }
    }
    this.reloadFn();
  }

  applyUpdate = async (): Promise<void> => {
    if (this.state.updating || this.reloading) return;
    const targetVersion = this.state.waitingVersionId || `v${APP_VERSION}`;

    this.probeOtherTabs();
    this.setState({
      updating: true,
      stalled: false,
      hasOtherTabs: false,
    });

    // Guard timeout: if controllerchange doesn't fire within 4s, surface clear fallback UI
    const timeoutMs = this.bridge?.stallTimeoutMs ?? this.stallTimeoutMs;
    this.stallTimerId = setTimeout(() => {
      this.stallTimerId = null;
      if (!this.reloading && this.state.updating) {
        this.setState({
          updating: false,
          stalled: true,
          hasOtherTabs: this.otherTabsDetected || Boolean(this.bridge?.simulateOtherTabs),
        });
      }
    }, timeoutMs);

    if (this.bridge) {
      this.bridge.skipWaitingCalls += 1;
      if (this.bridge.postSkipWaiting) {
        this.bridge.postSkipWaiting();
      } else if (!this.bridge.simulateStall) {
        this.bridge.activeVersionId = targetVersion;
        this.bridge.waitingVersionId = null;
        this.handleControllerChanged(targetVersion);
      }
      return;
    }

    const waiting = this.registration?.waiting;
    if (waiting) {
      waiting.postMessage({ type: 'SKIP_WAITING' });
      return;
    }

    // Fallback: try fetching an update first if waiting disappeared
    try {
      await this.registration?.update();
      if (this.registration?.waiting) {
        this.registration.waiting.postMessage({ type: 'SKIP_WAITING' });
        return;
      }
    } catch {
      // fall through to stalled timeout
    }
  };

  forceReloadClearingShellCache = async (): Promise<void> => {
    if (this.reloading) return;
    if (this.stallTimerId !== null) {
      clearTimeout(this.stallTimerId);
      this.stallTimerId = null;
    }

    const targetVersion = this.state.waitingVersionId || `force_${this.now()}`;
    const removed = await this.clearShellFn();
    if (this.bridge) {
      this.bridge.shellCachesCleared += Math.max(1, removed);
    }

    const nowMs = this.now();
    this.setState({
      needRefresh: false,
      updating: false,
      stalled: false,
    });

    if (!canTriggerReloadForVersion(targetVersion, nowMs, this.sessionStore)) {
      return;
    }
    this.reloading = true;
    recordReloadForVersion(targetVersion, nowMs, this.sessionStore);
    if (this.bridge) {
      this.bridge.reloadCalls += 1;
      if (this.bridge.reloadPage) {
        this.bridge.reloadPage();
        return;
      }
    }
    this.reloadFn();
  };

  dismissUpdate = (): void => {
    if (this.stallTimerId !== null) {
      clearTimeout(this.stallTimerId);
      this.stallTimerId = null;
    }
    const versionId = this.state.waitingVersionId;
    if (versionId) {
      saveDismissedVersion(versionId, this.now(), this.sessionStore, this.localStore);
    }
    this.setState({
      needRefresh: false,
      updating: false,
      stalled: false,
      hasOtherTabs: false,
    });
  };

  checkForUpdate = async (options: { force?: boolean } = {}): Promise<ManualCheckOutcome> => {
    const force = Boolean(options.force);
    const nowMs = this.now();

    if (!this.state.enabled) {
      if (force) {
        this.setState({ manualCheckStatus: 'disabled-dev', lastCheckedAt: nowMs });
      }
      return 'disabled-dev';
    }

    if (!force && this.state.lastCheckedAt !== null && nowMs - this.state.lastCheckedAt < CHECK_THROTTLE_MS) {
      return this.state.waitingVersionId ? 'update-found' : 'up-to-date';
    }

    if (force) {
      this.setState({ manualCheckStatus: 'checking' });
    }

    if (this.bridge) {
      this.bridge.checkCalls += 1;
      const foundId = this.bridge.checkForUpdate
        ? await this.bridge.checkForUpdate()
        : this.bridge.waitingVersionId;
      this.setState({ lastCheckedAt: nowMs });
      if (foundId) {
        this.notifyWaitingVersion(foundId, force);
        if (force) this.setState({ manualCheckStatus: 'update-found' });
        return 'update-found';
      }
      if (force) this.setState({ manualCheckStatus: 'up-to-date' });
      return 'up-to-date';
    }

    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
      if (force) this.setState({ manualCheckStatus: 'unsupported', lastCheckedAt: nowMs });
      return 'unsupported';
    }

    try {
      if (!this.registration) {
        this.registration = (await navigator.serviceWorker.getRegistration('/')) || null;
      }
      if (!this.registration) {
        if (force) this.setState({ manualCheckStatus: 'up-to-date', lastCheckedAt: nowMs });
        return 'up-to-date';
      }

      await this.registration.update();
      this.setState({ lastCheckedAt: nowMs });

      const waiting = this.registration.waiting;
      if (waiting && navigator.serviceWorker.controller) {
        const versionId = await resolveServiceWorkerVersionId(waiting);
        this.notifyWaitingVersion(versionId, force);
        if (force) this.setState({ manualCheckStatus: 'update-found' });
        return 'update-found';
      }

      if (force) this.setState({ manualCheckStatus: 'up-to-date' });
      return 'up-to-date';
    } catch {
      if (force) this.setState({ manualCheckStatus: 'error', lastCheckedAt: nowMs });
      return 'error';
    }
  };
}

let singletonController: PWAUpdateController | null = null;

export function getPWAUpdateController(): PWAUpdateController {
  if (!singletonController) {
    singletonController = new PWAUpdateController();
  }
  return singletonController;
}

export function resetPWAUpdateControllerForTests(): void {
  singletonController?.destroy();
  singletonController = null;
}
