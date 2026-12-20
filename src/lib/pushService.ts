import {
  deleteDoc,
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
} from 'firebase/firestore';
import { app, db } from './firebase';
import { AlertSoundType, playAlertSound, unlockAudioContext } from './soundAlerts';

export type PushProfileScope = 'cliente' | 'loja' | 'cozinha' | 'entregador' | 'master';

export type PushEventKey =
  // Loja / Atendente / Cozinha
  | 'new_order'
  | 'pix_proof'
  | 'order_no_courier'
  | 'order_delayed'
  | 'scheduled_soon'
  // Entregador
  | 'new_offer'
  | 'offer_expiring'
  | 'order_reassigned'
  | 'payout_paid'
  // Cliente
  | 'order_confirmed'
  | 'out_for_delivery'
  | 'order_arrived'
  | 'payment_confirmed'
  | 'order_cancelled'
  // Master
  | 'store_pending'
  | 'invoice_status'
  | 'support_ticket';

export interface PushEventMeta {
  key: PushEventKey;
  scope: PushProfileScope[];
  label: string;
  description: string;
  soundEvent: AlertSoundType;
  defaultDeepLink: string;
}

export const PUSH_EVENT_CATALOG: PushEventMeta[] = [
  // Loja / Cozinha
  {
    key: 'new_order',
    scope: ['loja', 'cozinha'],
    label: 'Novo pedido recebido',
    description: 'Alerta imediato quando um cliente conclui um pedido.',
    soundEvent: 'new_order',
    defaultDeepLink: '/painel/pedidos',
  },
  {
    key: 'pix_proof',
    scope: ['loja'],
    label: 'Comprovante Pix informado',
    description: 'Cliente sinalizou envio do comprovante para conferência.',
    soundEvent: 'pix_proof_sent',
    defaultDeepLink: '/painel/pedidos',
  },
  {
    key: 'order_no_courier',
    scope: ['loja'],
    label: 'Pedido pronto sem entregador',
    description: 'Avisa quando a fila não encontrou entregador disponível.',
    soundEvent: 'delayed_order',
    defaultDeepLink: '/painel/pedidos',
  },
  {
    key: 'order_delayed',
    scope: ['loja', 'cozinha'],
    label: 'Pedido atrasado',
    description: 'Sinaliza pedidos acima do tempo de preparo esperado.',
    soundEvent: 'delayed_order',
    defaultDeepLink: '/cozinha',
  },
  {
    key: 'scheduled_soon',
    scope: ['loja', 'cozinha'],
    label: 'Pedido agendado chegando',
    description: 'Lembrete minutos antes de iniciar preparo de pedido agendado.',
    soundEvent: 'scheduled_waking',
    defaultDeepLink: '/painel/pedidos',
  },
  // Entregador
  {
    key: 'new_offer',
    scope: ['entregador'],
    label: 'Nova oferta de entrega',
    description: 'Alta prioridade com ações rápidas para aceitar ou recusar.',
    soundEvent: 'new_order',
    defaultDeepLink: '/entregador',
  },
  {
    key: 'offer_expiring',
    scope: ['entregador'],
    label: 'Oferta prestes a expirar',
    description: 'Aviso rápido antes da oferta passar para o próximo da fila.',
    soundEvent: 'delayed_order',
    defaultDeepLink: '/entregador',
  },
  {
    key: 'order_reassigned',
    scope: ['entregador'],
    label: 'Pedido reatribuído ou cancelado',
    description: 'Informa imediatamente se a entrega foi alterada pela loja.',
    soundEvent: 'system_alert',
    defaultDeepLink: '/entregador',
  },
  {
    key: 'payout_paid',
    scope: ['entregador'],
    label: 'Repasse pago',
    description: 'Confirmação quando a loja ou plataforma registra seu pagamento.',
    soundEvent: 'pix_proof_sent',
    defaultDeepLink: '/entregador',
  },
  // Cliente
  {
    key: 'order_confirmed',
    scope: ['cliente'],
    label: 'Pedido confirmado pela loja',
    description: 'Avisa quando a cozinha começou a preparar seu pedido.',
    soundEvent: 'new_order',
    defaultDeepLink: '/',
  },
  {
    key: 'out_for_delivery',
    scope: ['cliente'],
    label: 'Saiu para entrega',
    description: 'Notifica assim que o entregador coletar o pedido.',
    soundEvent: 'scheduled_waking',
    defaultDeepLink: '/',
  },
  {
    key: 'order_arrived',
    scope: ['cliente'],
    label: 'Entregador chegou',
    description: 'Aviso imediato na chegada ao endereço informado.',
    soundEvent: 'pix_proof_sent',
    defaultDeepLink: '/',
  },
  {
    key: 'payment_confirmed',
    scope: ['cliente'],
    label: 'Pagamento Pix confirmado',
    description: 'Confirmação da loja após conferir seu Pix no extrato.',
    soundEvent: 'pix_proof_sent',
    defaultDeepLink: '/',
  },
  {
    key: 'order_cancelled',
    scope: ['cliente'],
    label: 'Pedido cancelado',
    description: 'Avisa imediatamente caso a loja cancele, exibindo o motivo.',
    soundEvent: 'delayed_order',
    defaultDeepLink: '/',
  },
  // Master
  {
    key: 'store_pending',
    scope: ['master'],
    label: 'Nova loja aguardando aprovação',
    description: 'Notifica novos estabelecimentos cadastrados.',
    soundEvent: 'new_order',
    defaultDeepLink: '/master',
  },
  {
    key: 'invoice_status',
    scope: ['master'],
    label: 'Fatura paga ou vencida',
    description: 'Comprovantes de mensalidade e alertas de inadimplência.',
    soundEvent: 'pix_proof_sent',
    defaultDeepLink: '/master/financeiro',
  },
  {
    key: 'support_ticket',
    scope: ['master'],
    label: 'Nova ocorrência ou denúncia',
    description: 'Chamados abertos por clientes, lojas ou entregadores.',
    soundEvent: 'delayed_order',
    defaultDeepLink: '/master',
  },
];

export interface UserNotificationPreferences {
  enabled: boolean;
  soundInForeground: boolean;
  events: Record<PushEventKey, boolean>;
  updatedAt?: unknown;
}

export function buildDefaultNotificationPrefs(): UserNotificationPreferences {
  const events = {} as Record<PushEventKey, boolean>;
  for (const item of PUSH_EVENT_CATALOG) {
    events[item.key] = true;
  }
  return {
    enabled: true,
    soundInForeground: true,
    events,
  };
}

const LOCAL_TOKEN_KEY = 'entregaja_fcm_token_v1';
const LOCAL_PREFS_KEY = 'entregaja_notif_prefs_v1';

// In-memory recent event dedupe cache (prevents push + sound double alert for same event)
const recentAlertIds = new Map<string, number>();
const DEDUPE_WINDOW_MS = 12_000;

export function shouldDeliverAlertOnce(eventId: string, nowMs = Date.now()): boolean {
  // Prune stale entries
  for (const [key, ts] of recentAlertIds.entries()) {
    if (nowMs - ts > DEDUPE_WINDOW_MS) recentAlertIds.delete(key);
  }
  if (recentAlertIds.has(eventId)) return false;
  recentAlertIds.set(eventId, nowMs);
  return true;
}

export function isIOSDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent.toLowerCase();
  return (
    /iphone|ipad|ipod/.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  );
}

export function isRunningStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (window.navigator as unknown as { standalone?: boolean }).standalone === true
  );
}

export function getPushEnvironmentStatus(): {
  supported: boolean;
  permission: NotificationPermission | 'unsupported';
  requiresIOSHomeScreen: boolean;
  hasVapidKey: boolean;
} {
  const iosNeedsHome = isIOSDevice() && !isRunningStandalone();
  const hasNotificationApi = typeof window !== 'undefined' && 'Notification' in window;
  const hasSW = typeof navigator !== 'undefined' && 'serviceWorker' in navigator;
  const envMap = import.meta.env as Record<string, string | undefined> | undefined;
  const vapidKey = (envMap?.['VITE_FIREBASE_VAPID_KEY'] || '').trim();

  return {
    supported: hasNotificationApi && hasSW && !iosNeedsHome,
    permission: hasNotificationApi ? Notification.permission : 'unsupported',
    requiresIOSHomeScreen: iosNeedsHome,
    hasVapidKey: vapidKey.length > 20,
  };
}

function hashTokenId(token: string): string {
  let hash = 2166136261;
  for (let i = 0; i < token.length; i++) {
    hash ^= token.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `dev_${(hash >>> 0).toString(16)}`;
}

export async function loadNotificationPreferences(
  uid?: string | null
): Promise<UserNotificationPreferences> {
  const defaults = buildDefaultNotificationPrefs();
  if (uid) {
    try {
      const snap = await getDoc(doc(db, 'users', uid, 'notificationPrefs', 'default'));
      if (snap.exists()) {
        const data = snap.data() as Partial<UserNotificationPreferences>;
        return {
          enabled: data.enabled ?? true,
          soundInForeground: data.soundInForeground ?? true,
          events: { ...defaults.events, ...(data.events || {}) },
        };
      }
    } catch {
      // Fall back to local cache
    }
  }
  try {
    const raw = localStorage.getItem(LOCAL_PREFS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<UserNotificationPreferences>;
      return {
        enabled: parsed.enabled ?? true,
        soundInForeground: parsed.soundInForeground ?? true,
        events: { ...defaults.events, ...(parsed.events || {}) },
      };
    }
  } catch {
    // ignore
  }
  return defaults;
}

export async function saveNotificationPreferences(
  uid: string | null | undefined,
  prefs: UserNotificationPreferences
): Promise<void> {
  try {
    localStorage.setItem(LOCAL_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // ignore
  }
  if (!uid) return;
  await setDoc(
    doc(db, 'users', uid, 'notificationPrefs', 'default'),
    {
      enabled: prefs.enabled,
      soundInForeground: prefs.soundInForeground,
      events: prefs.events,
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );
}

/**
 * Requests notification permission ONLY after an explicit user click,
 * registers the FCM token in users/{uid}/fcmTokens/{deviceId} when VAPID is configured,
 * and binds foreground message handling (playing WebAudio instead of duplicate system push).
 */
export async function enablePushForUser(
  uid: string,
  profileScope: PushProfileScope
): Promise<{ ok: boolean; token?: string; message: string }> {
  const env = getPushEnvironmentStatus();
  if (env.requiresIOSHomeScreen) {
    return {
      ok: false,
      message:
        'No iPhone (iOS 16.4+), instale primeiro o app na Tela de Início pelo botão Compartilhar do Safari para ativar notificações push.',
    };
  }
  if (!env.supported) {
    return {
      ok: false,
      message: 'Este navegador não suporta notificações push web.',
    };
  }

  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    return {
      ok: false,
      message:
        'Permissão negada no navegador. Reative nas configurações do site (ícone de cadeado na barra de endereço) e tente novamente.',
    };
  }

  // Register messaging SW + FCM token when VAPID key is available
  const envMap = import.meta.env as Record<string, string | undefined> | undefined;
  const vapidKey = (envMap?.['VITE_FIREBASE_VAPID_KEY'] || '').trim();

  if (vapidKey.length > 20) {
    try {
      const swReg = await navigator.serviceWorker.register('/firebase-messaging-sw.js');
      const { getMessaging, getToken, isSupported, onMessage } = await import(
        'firebase/messaging'
      );
      if (await isSupported()) {
        const messaging = getMessaging(app);
        const token = await getToken(messaging, {
          vapidKey,
          serviceWorkerRegistration: swReg,
        });
        if (token) {
          const tokenId = hashTokenId(token);
          await setDoc(
            doc(db, 'users', uid, 'fcmTokens', tokenId),
            {
              token,
              scope: profileScope,
              platform: isIOSDevice() ? 'ios_pwa' : 'web',
              userAgent: navigator.userAgent.slice(0, 180),
              active: true,
              updatedAt: serverTimestamp(),
              createdAt: serverTimestamp(),
            },
            { merge: true }
          );
          try {
            localStorage.setItem(LOCAL_TOKEN_KEY, token);
          } catch {
            // ignore
          }
          onMessage(messaging, (payload) => {
            const eventId = payload.data?.eventId || `fg-${Date.now()}`;
            if (!shouldDeliverAlertOnce(eventId)) return;
            const eventKey = (payload.data?.eventType || 'new_order') as PushEventKey;
            const meta = PUSH_EVENT_CATALOG.find((e) => e.key === eventKey);
            playAlertSound(meta?.soundEvent || 'new_order');
          });
          return {
            ok: true,
            token,
            message: 'Notificações push ativadas e dispositivo registrado com sucesso!',
          };
        }
      }
    } catch (err) {
      console.warn('Falha ao registrar token FCM (fallback para alertas locais):', err);
    }
  }

  // Fallback when VAPID key is not yet configured in Console: browser notifications + foreground audio work
  return {
    ok: true,
    message:
      'Permissão concedida! Alertas sonoros e notificações locais estão ativos. Para push com o app fechado, adicione a chave Web Push (VAPID) no Firebase Messaging.',
  };
}

/**
 * Removes current device FCM token on sign-out so another user sharing the device
 * never receives private notifications.
 */
export async function unregisterCurrentDevicePushToken(uid?: string | null): Promise<void> {
  if (!uid) return;
  try {
    const token = localStorage.getItem(LOCAL_TOKEN_KEY);
    if (!token) return;
    const tokenId = hashTokenId(token);
    await deleteDoc(doc(db, 'users', uid, 'fcmTokens', tokenId)).catch(() => {});
    localStorage.removeItem(LOCAL_TOKEN_KEY);
  } catch {
    // ignore cleanup error
  }
}

/**
 * Runs an end-to-end local diagnostic for Sound + Browser Notification.
 */
export async function runNotificationAndSoundDiagnostic(
  scope: PushProfileScope
): Promise<{ soundPlayed: boolean; notificationShown: boolean; details: string }> {
  const soundEvent: AlertSoundType =
    scope === 'entregador'
      ? 'new_order'
      : scope === 'cozinha'
        ? 'new_order'
        : 'pix_proof_sent';

  await unlockAudioContext();
  await playAlertSound(soundEvent);

  const env = getPushEnvironmentStatus();
  if (env.requiresIOSHomeScreen) {
    return {
      soundPlayed: true,
      notificationShown: false,
      details:
        'Som reproduzido. Para testar push no iPhone, abra o app pela Tela de Início (iOS 16.4+).',
    };
  }

  if (env.permission !== 'granted') {
    return {
      soundPlayed: true,
      notificationShown: false,
      details:
        'Som reproduzido. Conceda permissão de notificações acima para testar o aviso visual do sistema.',
    };
  }

  const labels: Record<PushProfileScope, { title: string; body: string }> = {
    loja: {
      title: 'Teste EntregaJá — Painel da Loja',
      body: 'Novo pedido e comprovante Pix aparecerão assim com som e alerta.',
    },
    cozinha: {
      title: 'Teste EntregaJá — Cozinha (KDS)',
      body: 'Comandas liberadas na cozinha tocarão alerta sonoro imediato.',
    },
    entregador: {
      title: 'Teste EntregaJá — Entregador',
      body: 'Nova oferta de entrega! Toque para aceitar antes de expirar.',
    },
    cliente: {
      title: 'Teste EntregaJá — Acompanhamento',
      body: 'Você será avisado quando seu pedido confirmar e sair para entrega.',
    },
    master: {
      title: 'Teste EntregaJá — Painel Master',
      body: 'Alertas de aprovação de lojas, faturas e suporte estão ativos.',
    },
  };

  try {
    const sample = labels[scope];
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg) {
        await reg.showNotification(sample.title, {
          body: sample.body,
          icon: '/pwa-192x192.png',
          tag: `diagnostic-${scope}`,
        });
        return {
          soundPlayed: true,
          notificationShown: true,
          details: 'Som e notificação do sistema testados com sucesso!',
        };
      }
    }
    new Notification(sample.title, { body: sample.body, icon: '/pwa-192x192.png' });
    return {
      soundPlayed: true,
      notificationShown: true,
      details: 'Som e notificação do navegador exibidos com sucesso!',
    };
  } catch {
    return {
      soundPlayed: true,
      notificationShown: false,
      details: 'Som reproduzido, mas o navegador bloqueou o popup de teste neste momento.',
    };
  }
}

/**
 * Pure helper used by tests & Cloud Functions mirroring to format short PT-BR push copy.
 */
export function buildPushNotificationCopy(
  eventType: PushEventKey,
  params: { orderNumber?: string; storeName?: string; reason?: string; amountText?: string }
): { title: string; body: string } {
  const num = params.orderNumber ? `#${params.orderNumber}` : '';
  const store = params.storeName || 'sua loja';
  switch (eventType) {
    case 'new_order':
      return { title: `Novo pedido ${num}`.trim(), body: `Chegou um pedido em ${store}. Confira agora.` };
    case 'pix_proof':
      return { title: `Comprovante Pix ${num}`.trim(), body: 'Cliente informou envio do comprovante. Confira o extrato.' };
    case 'order_no_courier':
      return { title: `Pedido ${num} sem entregador`.trim(), body: 'Nenhum entregador aceitou na fila. Atribua manualmente.' };
    case 'order_delayed':
      return { title: `Pedido ${num} em atraso`.trim(), body: 'Tempo de preparo excedido na cozinha.' };
    case 'scheduled_soon':
      return { title: `Pedido agendado ${num}`.trim(), body: 'Hora de iniciar o preparo do pedido agendado.' };
    case 'new_offer':
      return { title: 'Nova oferta de entrega!', body: `${store}${params.amountText ? ` · ${params.amountText}` : ''}. Aceite antes de expirar.` };
    case 'offer_expiring':
      return { title: 'Oferta expirando', body: 'Restam poucos segundos para aceitar a entrega.' };
    case 'order_reassigned':
      return { title: `Entrega ${num} alterada`.trim(), body: 'Este pedido foi reatribuído ou cancelado pela loja.' };
    case 'payout_paid':
      return { title: 'Repasse registrado!', body: `Pagamento${params.amountText ? ` de ${params.amountText}` : ''} confirmado.` };
    case 'order_confirmed':
      return { title: `Pedido ${num} confirmado`.trim(), body: `${store} aceitou seu pedido e iniciou o preparo.` };
    case 'out_for_delivery':
      return { title: `Pedido ${num} saiu para entrega!`.trim(), body: 'Acompanhe o trajeto em tempo real no app.' };
    case 'order_arrived':
      return { title: `Entregador chegou! (${num})`.trim(), body: 'Seu pedido está na porta. Prepare o código de entrega.' };
    case 'payment_confirmed':
      return { title: `Pix confirmado (${num})`.trim(), body: `${store} confirmou seu pagamento.` };
    case 'order_cancelled':
      return { title: `Pedido ${num} cancelado`.trim(), body: params.reason ? `Motivo: ${params.reason}` : 'Confira os detalhes no pedido.' };
    case 'store_pending':
      return { title: 'Nova loja pendente', body: `${store} aguarda aprovação no Painel Master.` };
    case 'invoice_status':
      return { title: 'Atualização de fatura', body: `${store}${params.amountText ? ` · ${params.amountText}` : ''}.` };
    case 'support_ticket':
      return { title: 'Nova ocorrência aberta', body: 'Um chamado precisa de análise no Painel Master.' };
  }
}
