import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getTimestampMillis } from '../lib/orderStateMachine';
import {
  AlertSoundType,
  isAudioContextUnlocked,
  playAlertSound,
  unlockAudioContext,
} from '../lib/soundAlerts';
import { Order } from '../types/domain';

export type AudioStatus = 'active' | 'muted' | 'locked';

interface StoredAlertPrefs {
  enabled: boolean;
  volume: number;
}

interface UseOrderAlertsOptions {
  storeId: string;
  uid: string;
  scope: 'orders' | 'kds';
  orders: Order[];
  customSoundUrl?: string;
  defaultEnabled?: boolean;
  defaultVolume?: number;
  scheduledWakeMinutes?: number;
  dangerMinutes?: number;
  enableWakeLock?: boolean;
}

export function useOrderAlerts({
  storeId,
  uid,
  scope,
  orders,
  customSoundUrl,
  defaultEnabled = true,
  defaultVolume = 0.85,
  scheduledWakeMinutes = 30,
  dangerMinutes = 20,
  enableWakeLock = false,
}: UseOrderAlertsOptions) {
  const prefsKey = `entregaja_alert_prefs_${scope}_${uid}`;
  const notifiedKey = `entregaja_notified_${scope}_${storeId}`;

  const [prefs, setPrefs] = useState<StoredAlertPrefs>(() => {
    try {
      const raw = localStorage.getItem(prefsKey);
      if (raw) {
        const parsed = JSON.parse(raw) as StoredAlertPrefs;
        return {
          enabled: typeof parsed.enabled === 'boolean' ? parsed.enabled : defaultEnabled,
          volume: typeof parsed.volume === 'number' ? parsed.volume : defaultVolume,
        };
      }
    } catch {
      // ignore
    }
    return { enabled: defaultEnabled, volume: defaultVolume };
  });

  const [audioUnlocked, setAudioUnlocked] = useState<boolean>(() => isAudioContextUnlocked());
  const [silencedOrderIds, setSilencedOrderIds] = useState<Record<string, boolean>>({});
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [isBackgroundTab, setIsBackgroundTab] = useState<boolean>(() =>
    typeof document !== 'undefined' ? document.visibilityState === 'hidden' : false
  );
  const [wakeLockActive, setWakeLockActive] = useState(false);
  const [notificationPermission, setNotificationPermission] = useState<NotificationPermission>(
    () => (typeof Notification !== 'undefined' ? Notification.permission : 'default')
  );

  const notifiedSetRef = useRef<Set<string>>(new Set());
  const delayedAlertedRef = useRef<Set<string>>(new Set());
  const scheduledWakedRef = useRef<Set<string>>(new Set());
  const hydratedFirstBatchRef = useRef(false);

  // Load deduplicated notified order IDs from localStorage
  useEffect(() => {
    try {
      const raw = localStorage.getItem(notifiedKey);
      if (raw) {
        const arr = JSON.parse(raw) as string[];
        notifiedSetRef.current = new Set(arr.slice(-150));
      } else {
        notifiedSetRef.current = new Set();
      }
    } catch {
      notifiedSetRef.current = new Set();
    }
    hydratedFirstBatchRef.current = false;
  }, [notifiedKey]);

  const persistNotifiedIds = useCallback(() => {
    try {
      const arr = Array.from(notifiedSetRef.current).slice(-150);
      localStorage.setItem(notifiedKey, JSON.stringify(arr));
    } catch {
      // ignore
    }
  }, [notifiedKey]);

  const updatePrefs = useCallback(
    (patch: Partial<StoredAlertPrefs>) => {
      setPrefs((prev) => {
        const next = { ...prev, ...patch };
        try {
          localStorage.setItem(prefsKey, JSON.stringify(next));
        } catch {
          // ignore
        }
        return next;
      });
    },
    [prefsKey]
  );

  const handleUnlockAudio = useCallback(async () => {
    const ok = await unlockAudioContext();
    setAudioUnlocked(ok);
    if (ok && prefs.enabled) {
      await playAlertSound('system_alert', prefs.volume);
    }
    return ok;
  }, [prefs.enabled, prefs.volume]);

  const requestNotificationPermission = useCallback(async () => {
    if (typeof Notification === 'undefined') return 'denied' as NotificationPermission;
    try {
      const perm = await Notification.requestPermission();
      setNotificationPermission(perm);
      return perm;
    } catch {
      return 'denied' as NotificationPermission;
    }
  }, []);

  const triggerSignal = useCallback(
    async (type: AlertSoundType, notifTitle?: string, notifBody?: string) => {
      if (prefs.enabled) {
        const played = await playAlertSound(type, prefs.volume, customSoundUrl);
        if (!played && isAudioContextUnlocked()) {
          setAudioUnlocked(true);
        }
      }
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        try {
          navigator.vibrate(type === 'new_order' ? [220, 120, 220] : [180, 90, 180]);
        } catch {
          // ignore
        }
      }
      if (
        notifTitle &&
        typeof Notification !== 'undefined' &&
        Notification.permission === 'granted' &&
        document.visibilityState === 'hidden'
      ) {
        try {
          new Notification(notifTitle, { body: notifBody });
        } catch {
          // ignore
        }
      }
    },
    [customSoundUrl, prefs.enabled, prefs.volume]
  );

  const testSound = useCallback(
    async (type: AlertSoundType) => {
      const ok = await unlockAudioContext();
      setAudioUnlocked(ok);
      await playAlertSound(type, prefs.volume, customSoundUrl);
    },
    [customSoundUrl, prefs.volume]
  );

  const silenceOrder = useCallback((orderId: string) => {
    setSilencedOrderIds((prev) => ({ ...prev, [orderId]: true }));
  }, []);

  const silenceAllPending = useCallback((orderIds: string[]) => {
    setSilencedOrderIds((prev) => {
      const next = { ...prev };
      orderIds.forEach((id) => {
        next[id] = true;
      });
      return next;
    });
  }, []);

  // Online / Offline & tab visibility listeners
  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    const onVisibility = () =>
      setIsBackgroundTab(document.visibilityState === 'hidden');
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  // Wake Lock API for Kitchen KDS
  useEffect(() => {
    if (!enableWakeLock || typeof navigator === 'undefined' || !('wakeLock' in navigator)) {
      return;
    }
    let sentinel: WakeLockSentinel | null = null;
    let cancelled = false;

    const acquire = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        sentinel = await navigator.wakeLock.request('screen');
        if (!cancelled) setWakeLockActive(true);
        sentinel.addEventListener('release', () => {
          if (!cancelled) setWakeLockActive(false);
        });
      } catch {
        if (!cancelled) setWakeLockActive(false);
      }
    };

    acquire();
    const onVis = () => {
      if (document.visibilityState === 'visible') acquire();
    };
    document.addEventListener('visibilitychange', onVis);

    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVis);
      if (sentinel) {
        sentinel.release().catch(() => {});
      }
    };
  }, [enableWakeLock]);

  const unacceptedNewOrders = useMemo(
    () => orders.filter((o) => o.status === 'RECEBIDO' && !silencedOrderIds[o.id]),
    [orders, silencedOrderIds]
  );

  // Detect new orders cleanly with localStorage deduplication
  useEffect(() => {
    if (orders.length === 0) return;
    const newPending = orders.filter((o) => o.status === 'RECEBIDO');

    if (!hydratedFirstBatchRef.current) {
      hydratedFirstBatchRef.current = true;
      let changed = false;
      for (const o of newPending) {
        if (!notifiedSetRef.current.has(o.id)) {
          // On fresh load within 90s of creation, still ring once if unlocked
          const ageMs = Date.now() - getTimestampMillis(o.createdAt);
          if (ageMs < 90_000) {
            void triggerSignal(
              'new_order',
              `Novo pedido #${o.orderNumber}`,
              `${o.customerDisplayName} · ${o.items.length} item(ns)`
            );
          }
          notifiedSetRef.current.add(o.id);
          changed = true;
        }
      }
      if (changed) persistNotifiedIds();
      return;
    }

    let triggered = false;
    for (const o of newPending) {
      if (!notifiedSetRef.current.has(o.id)) {
        notifiedSetRef.current.add(o.id);
        if (!triggered) {
          triggered = true;
          void triggerSignal(
            'new_order',
            `Novo pedido #${o.orderNumber}`,
            `${o.customerDisplayName} · R$ ${o.total.toFixed(2).replace('.', ',')}`
          );
        }
      }
    }
    if (triggered) persistNotifiedIds();
  }, [orders, persistNotifiedIds, triggerSignal]);

  // Repeating alarm while orders remain RECEBIDO and not silenced
  useEffect(() => {
    if (!prefs.enabled || unacceptedNewOrders.length === 0) return;
    const timer = window.setInterval(() => {
      if (isAudioContextUnlocked()) {
        setAudioUnlocked(true);
        void playAlertSound('new_order', prefs.volume, customSoundUrl);
      }
    }, 7000);
    return () => window.clearInterval(timer);
  }, [customSoundUrl, prefs.enabled, prefs.volume, unacceptedNewOrders.length]);

  // Tab title blinking when unread new orders exist
  useEffect(() => {
    const baseTitle = scope === 'kds' ? 'Cozinha KDS · EntregaJá' : 'Pedidos · EntregaJá';
    if (unacceptedNewOrders.length === 0) {
      document.title = baseTitle;
      return;
    }
    let flip = false;
    const timer = window.setInterval(() => {
      flip = !flip;
      document.title = flip
        ? `(${unacceptedNewOrders.length}) Novo pedido! · EntregaJá`
        : baseTitle;
    }, 1000);
    return () => {
      window.clearInterval(timer);
      document.title = baseTitle;
    };
  }, [scope, unacceptedNewOrders.length]);

  // Monitor delayed prep orders & waking scheduled orders every 20s
  const wakingScheduledOrders = useMemo(() => {
    const now = Date.now();
    return orders.filter((o) => {
      if (!o.scheduledFor || o.status === 'ENTREGUE' || o.status === 'RETIRADO' || o.status === 'CANCELADO') {
        return false;
      }
      const targetMs = Date.parse(o.scheduledFor);
      if (Number.isNaN(targetMs)) return false;
      const diffMins = (targetMs - now) / 60_000;
      return diffMins <= scheduledWakeMinutes && diffMins >= -120;
    });
  }, [orders, scheduledWakeMinutes]);

  useEffect(() => {
    const checkTimers = () => {
      const now = Date.now();
      for (const o of orders) {
        if (o.status === 'CONFIRMADO' || o.status === 'EM_PREPARO') {
          const startedAt =
            o.statusHistory.find((h) => h.status === 'CONFIRMADO' || h.status === 'EM_PREPARO')?.at ||
            getTimestampMillis(o.createdAt);
          const minsElapsed = (now - startedAt) / 60_000;
          if (minsElapsed >= dangerMinutes && !delayedAlertedRef.current.has(o.id)) {
            delayedAlertedRef.current.add(o.id);
            void triggerSignal(
              'delayed_order',
              `Pedido #${o.orderNumber} atrasado`,
              `${Math.floor(minsElapsed)} min em preparo`
            );
          }
        }
      }
      for (const o of wakingScheduledOrders) {
        if (!scheduledWakedRef.current.has(o.id)) {
          scheduledWakedRef.current.add(o.id);
          void triggerSignal(
            'scheduled_waking',
            `Pedido agendado #${o.orderNumber} próximo do horário`,
            `Iniciar preparo para ${o.customerDisplayName}`
          );
        }
      }
    };

    const timer = window.setInterval(checkTimers, 20_000);
    return () => window.clearInterval(timer);
  }, [dangerMinutes, orders, triggerSignal, wakingScheduledOrders]);

  const audioStatus: AudioStatus = !prefs.enabled
    ? 'muted'
    : audioUnlocked
      ? 'active'
      : 'locked';

  return {
    audioStatus,
    audioUnlocked,
    soundEnabled: prefs.enabled,
    volume: prefs.volume,
    isOnline,
    isBackgroundTab,
    wakeLockActive,
    notificationPermission,
    unacceptedCount: unacceptedNewOrders.length,
    unacceptedNewOrders,
    wakingScheduledOrders,
    silencedOrderIds,
    setSoundEnabled: (enabled: boolean) => updatePrefs({ enabled }),
    setVolume: (volume: number) => updatePrefs({ volume }),
    unlockAudio: handleUnlockAudio,
    requestNotificationPermission,
    testSound,
    silenceOrder,
    silenceAllPending,
  };
}
