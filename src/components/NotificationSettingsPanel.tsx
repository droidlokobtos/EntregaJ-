import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  BellOff,
  CheckCircle2,
  Smartphone,
  Volume2,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import {
  buildDefaultNotificationPrefs,
  enablePushForUser,
  getPushEnvironmentStatus,
  loadNotificationPreferences,
  PUSH_EVENT_CATALOG,
  PushEventKey,
  PushProfileScope,
  runNotificationAndSoundDiagnostic,
  saveNotificationPreferences,
  UserNotificationPreferences,
} from '../lib/pushService';

interface NotificationSettingsPanelProps {
  scope: PushProfileScope;
  title?: string;
  compact?: boolean;
}

const SCOPE_BENEFIT_COPY: Record<PushProfileScope, string> = {
  loja: 'Receba avisos instantâneos de novos pedidos, comprovantes Pix e alertas de atraso mesmo se trocar de aba.',
  cozinha: 'Garanta alerta sonoro na tela aberta e aviso do sistema quando novos pedidos forem liberados para preparo.',
  entregador: 'Receba ofertas de entrega em alta prioridade com som forte para aceitar antes de expirar.',
  cliente: 'Saiba na hora quando seu Pix for confirmado, o pedido sair para entrega ou o entregador chegar.',
  master: 'Acompanhe novas lojas aguardando aprovação, faturas informadas e chamados de suporte.',
};

export function NotificationSettingsPanel({
  scope,
  title = 'Notificações Push e Alertas Sonoros',
  compact = false,
}: NotificationSettingsPanelProps) {
  const { firebaseUser } = useAuth();
  const [env, setEnv] = useState(() => getPushEnvironmentStatus());
  const [prefs, setPrefs] = useState<UserNotificationPreferences>(() =>
    buildDefaultNotificationPrefs()
  );
  const [enabling, setEnabling] = useState(false);
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'warn'; text: string } | null>(null);

  useEffect(() => {
    void loadNotificationPreferences(firebaseUser?.uid).then(setPrefs);
    setEnv(getPushEnvironmentStatus());
  }, [firebaseUser?.uid]);

  const scopedEvents = PUSH_EVENT_CATALOG.filter((item) => item.scope.includes(scope));

  const handleEnablePush = async () => {
    setEnabling(true);
    setFeedback(null);
    try {
      const uid = firebaseUser?.uid || 'guest';
      const res = await enablePushForUser(uid, scope);
      setEnv(getPushEnvironmentStatus());
      setFeedback({ type: res.ok ? 'ok' : 'warn', text: res.message });
    } finally {
      setEnabling(false);
    }
  };

  const handleToggleEvent = async (key: PushEventKey) => {
    const next: UserNotificationPreferences = {
      ...prefs,
      events: {
        ...prefs.events,
        [key]: !prefs.events[key],
      },
    };
    setPrefs(next);
    setSaving(true);
    try {
      await saveNotificationPreferences(firebaseUser?.uid, next);
    } finally {
      setSaving(false);
    }
  };

  const handleToggleGlobal = async (field: 'enabled' | 'soundInForeground') => {
    const next: UserNotificationPreferences = {
      ...prefs,
      [field]: !prefs[field],
    };
    setPrefs(next);
    setSaving(true);
    try {
      await saveNotificationPreferences(firebaseUser?.uid, next);
    } finally {
      setSaving(false);
    }
  };

  const handleDiagnosticTest = async () => {
    setTesting(true);
    setFeedback(null);
    try {
      const res = await runNotificationAndSoundDiagnostic(scope);
      setFeedback({
        type: res.notificationShown ? 'ok' : 'warn',
        text: res.details,
      });
    } finally {
      setTesting(false);
    }
  };

  return (
    <section
      aria-label={title}
      className={`bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl ${
        compact ? 'p-4 space-y-3' : 'p-6 space-y-5'
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h3 className="font-display text-base font-extrabold flex items-center gap-2">
            <Bell className="w-4 h-4 text-[#EA1D2C]" />
            {title}
          </h3>
          <p className="text-xs text-stone-600 dark:text-stone-400 max-w-2xl leading-relaxed">
            {SCOPE_BENEFIT_COPY[scope]} Com o app aberto, toca o alerta sonoro; em segundo plano, envia push do sistema sem duplicar.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {env.permission !== 'granted' && !env.requiresIOSHomeScreen && (
            <button
              type="button"
              disabled={enabling || env.permission === 'denied'}
              onClick={() => void handleEnablePush()}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 min-h-[44px] rounded-xl bg-[#EA1D2C] text-white text-xs font-bold hover:bg-red-700 disabled:opacity-50"
            >
              <Bell className="w-4 h-4" />
              {enabling ? 'Ativando...' : 'Ativar notificações push'}
            </button>
          )}
          <button
            type="button"
            disabled={testing}
            onClick={() => void handleDiagnosticTest()}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 text-xs font-bold hover:bg-stone-50 dark:hover:bg-stone-800 disabled:opacity-50"
          >
            <Volume2 className="w-4 h-4 text-[#EA1D2C]" />
            {testing ? 'Testando...' : 'Testar notificação e som'}
          </button>
        </div>
      </div>

      {/* iOS Home Screen Requirement Notice */}
      {env.requiresIOSHomeScreen && (
        <div className="p-4 rounded-2xl bg-sky-50 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-900 text-xs text-sky-900 dark:text-sky-200 flex items-start gap-2.5">
          <Smartphone className="w-4 h-4 text-sky-600 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <p className="font-bold">Push no iPhone exige instalação na Tela de Início (iOS 16.4+)</p>
            <p>
              Toque em <strong>Compartilhar</strong> no Safari → <strong>Adicionar à Tela de Início</strong> e abra o EntregaJá pelo ícone instalado para ativar notificações push.
            </p>
          </div>
        </div>
      )}

      {/* Denied Permission Recovery Guide */}
      {env.permission === 'denied' && (
        <div className="p-4 rounded-2xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2.5">
          <BellOff className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <p className="font-bold">Notificações bloqueadas neste navegador</p>
            <p>
              Para reativar: clique no ícone de <strong>cadeado / configurações do site</strong> ao lado do endereço, mude <strong>Notificações</strong> para <strong>Permitir</strong> e recarregue a página.
            </p>
          </div>
        </div>
      )}

      {env.permission === 'granted' && (
        <div className="flex flex-wrap items-center gap-4 text-xs text-emerald-700 dark:text-emerald-400">
          <span className="inline-flex items-center gap-1.5 font-semibold">
            <CheckCircle2 className="w-4 h-4" />
            Permissão de notificações concedida neste dispositivo
          </span>
          <label className="inline-flex items-center gap-2 text-stone-700 dark:text-stone-300 cursor-pointer">
            <input
              type="checkbox"
              checked={prefs.enabled}
              onChange={() => void handleToggleGlobal('enabled')}
              className="w-4 h-4 accent-[#EA1D2C]"
            />
            Receber push neste perfil
          </label>
          <label className="inline-flex items-center gap-2 text-stone-700 dark:text-stone-300 cursor-pointer">
            <input
              type="checkbox"
              checked={prefs.soundInForeground}
              onChange={() => void handleToggleGlobal('soundInForeground')}
              className="w-4 h-4 accent-[#EA1D2C]"
            />
            Som com o app aberto
          </label>
        </div>
      )}

      {/* Event Preferences List */}
      {!compact && (
        <div className="grid sm:grid-cols-2 gap-2.5 pt-2 border-t border-stone-200 dark:border-stone-800">
          {scopedEvents.map((ev) => {
            const active = prefs.enabled && prefs.events[ev.key] !== false;
            return (
              <label
                key={ev.key}
                className="p-3.5 rounded-2xl border border-stone-200 dark:border-stone-800 flex items-start justify-between gap-3 cursor-pointer hover:bg-stone-50 dark:hover:bg-stone-800/40 transition-colors"
              >
                <div className="space-y-0.5">
                  <p className="text-xs font-bold">{ev.label}</p>
                  <p className="text-[11px] text-stone-500">{ev.description}</p>
                </div>
                <input
                  type="checkbox"
                  checked={active}
                  disabled={!prefs.enabled || saving}
                  onChange={() => void handleToggleEvent(ev.key)}
                  aria-label={`Alternar notificação: ${ev.label}`}
                  className="mt-0.5 w-5 h-5 accent-[#EA1D2C] shrink-0"
                />
              </label>
            );
          })}
        </div>
      )}

      {feedback && (
        <div
          role="status"
          className={`p-3 rounded-xl text-xs font-semibold flex items-center gap-2 ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-200'
              : 'bg-amber-50 dark:bg-amber-950/30 text-amber-900 dark:text-amber-200'
          }`}
        >
          {feedback.type === 'ok' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : (
            <AlertTriangle className="w-4 h-4 shrink-0" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}
    </section>
  );
}
