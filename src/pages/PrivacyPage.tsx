import { useEffect, useState } from 'react';
import { CheckCircle2, Cookie, Download, FileText, ShieldCheck, Trash2 } from 'lucide-react';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { useAuth } from '../contexts/AuthContext';
import { db } from '../lib/firebase';
import { DEFAULT_PLATFORM_GLOBAL_CONFIG } from '../lib/subscriptionEngine';
import { getPlatformGlobalConfig } from '../lib/platformMasterService';
import { PlatformGlobalConfig } from '../types/domain';

const COOKIE_PREF_KEY = 'entregaja_lgpd_cookie_consent_v1';

export function PrivacyPage() {
  const { firebaseUser, privateInfo, acceptLgpdConsent, exportMyData, deleteMyAccountData } =
    useAuth();
  const [config, setConfig] = useState<PlatformGlobalConfig>(DEFAULT_PLATFORM_GLOBAL_CONFIG);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');
  const [analyticsConsent, setAnalyticsConsent] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(COOKIE_PREF_KEY);
      if (!saved) return false;
      const parsed = JSON.parse(saved) as { analytics?: boolean };
      return Boolean(parsed.analytics);
    } catch {
      return false;
    }
  });

  useEffect(() => {
    void getPlatformGlobalConfig().then(setConfig);
  }, []);

  const handleSavePreferences = async (nextAnalytics: boolean) => {
    setAnalyticsConsent(nextAnalytics);
    try {
      localStorage.setItem(
        COOKIE_PREF_KEY,
        JSON.stringify({
          essential: true,
          analytics: nextAnalytics,
          version: config.legalTermsVersion,
          decidedAt: Date.now(),
        })
      );
    } catch {
      // ignore storage quota errors
    }

    if (firebaseUser) {
      await setDoc(
        doc(db, 'users', firebaseUser.uid, 'private', 'info'),
        {
          lgpdAccepted: true,
          lgpdVersion: config.legalTermsVersion,
          analyticsConsent: nextAnalytics,
          lgpdAcceptedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      ).catch(() => null);
    }
    setStatusMessage('Preferências de privacidade e versão dos termos salvas.');
  };

  const handleExport = async () => {
    const json = await exportMyData();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'meus-dados-entregaja-lgpd.json';
    a.click();
    URL.revokeObjectURL(url);
    setStatusMessage('Arquivo JSON exportado com sucesso.');
  };

  const handleDelete = async () => {
    await deleteMyAccountData();
    setStatusMessage('Seus dados pessoais foram excluídos conforme a LGPD.');
    setConfirmDelete(false);
  };

  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      <div>
        <h1 className="font-display text-2xl sm:text-3xl font-extrabold">
          Privacidade, Termos e LGPD
        </h1>
        <p className="text-sm text-stone-600 dark:text-stone-400">
          Gerencie seu consentimento de cookies, leia a versão vigente dos termos e exerça seus direitos de portabilidade e exclusão.
        </p>
      </div>

      {/* Versioned Terms & Privacy Policy */}
      <section className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-display text-lg font-bold flex items-center gap-2">
            <FileText className="w-5 h-5 text-[#EA1D2C]" />
            Documentos Legais Vigentes
          </h2>
          <span className="font-mono text-xs font-bold px-2.5 py-1 rounded-lg bg-stone-100 dark:bg-stone-800 text-stone-600 dark:text-stone-300">
            Versão {config.legalTermsVersion}
          </span>
        </div>

        <div className="space-y-2">
          <h3 className="text-sm font-bold">Termos de Uso</h3>
          <p className="text-xs sm:text-sm text-stone-600 dark:text-stone-400 leading-relaxed whitespace-pre-line">
            {config.termsOfUseText}
          </p>
        </div>

        <div className="space-y-2 pt-3 border-t border-stone-200 dark:border-stone-800">
          <h3 className="text-sm font-bold">Política de Privacidade (LGPD)</h3>
          <p className="text-xs sm:text-sm text-stone-600 dark:text-stone-400 leading-relaxed whitespace-pre-line">
            {config.privacyPolicyText}
          </p>
        </div>
      </section>

      {/* Cookie & Analytics Preferences */}
      <section className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-6 space-y-4">
        <h2 className="font-display text-lg font-bold flex items-center gap-2">
          <Cookie className="w-5 h-5 text-[#EA1D2C]" />
          Preferências de Cookies e Telemetria
        </h2>

        <div className="space-y-3 text-xs sm:text-sm">
          <div className="p-3.5 rounded-2xl bg-stone-50 dark:bg-stone-800/50 flex items-center justify-between gap-3">
            <div>
              <p className="font-bold">Cookies essenciais de sessão e carrinho</p>
              <p className="text-xs text-stone-500">
                Necessários para autenticação, carrinho e tema visual da loja. Sempre ativos.
              </p>
            </div>
            <span className="font-mono text-xs font-bold text-emerald-600">ATIVO</span>
          </div>

          <label className="p-3.5 rounded-2xl border border-stone-200 dark:border-stone-800 flex items-center justify-between gap-3 cursor-pointer">
            <div>
              <p className="font-bold">Métricas anônimas de desempenho e navegação</p>
              <p className="text-xs text-stone-500">
                Ajuda a melhorar a velocidade do cardápio e estabilidade da plataforma.
              </p>
            </div>
            <input
              type="checkbox"
              checked={analyticsConsent}
              onChange={(e) => void handleSavePreferences(e.target.checked)}
              className="w-5 h-5 accent-[#EA1D2C] shrink-0"
            />
          </label>
        </div>
      </section>

      {/* Data Isolation & Rights */}
      <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-6 space-y-5">
        <div className="flex items-start gap-3">
          <ShieldCheck className="w-5 h-5 text-[#EA1D2C] shrink-0 mt-0.5" />
          <div className="space-y-1 text-sm">
            <h2 className="font-bold">Isolamento de Dados Pessoais (PII)</h2>
            <p className="text-stone-600 dark:text-stone-400">
              E-mail, telefone e CPF são armazenados em subcoleção privada acessível exclusivamente ao titular e ao administrador autorizado para suporte legal.
            </p>
          </div>
        </div>

        {firebaseUser ? (
          <div className="pt-2 flex flex-wrap items-center gap-3">
            {!privateInfo?.lgpdAccepted ? (
              <button
                type="button"
                onClick={async () => {
                  await acceptLgpdConsent();
                  await handleSavePreferences(analyticsConsent);
                }}
                className="max-md:w-full px-4 py-2.5 min-h-[44px] rounded-xl bg-[#EA1D2C] text-white text-xs font-semibold"
              >
                Aceitar Termos (v. {config.legalTermsVersion})
              </button>
            ) : (
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                <CheckCircle2 className="w-4 h-4" />
                Consentimento LGPD registrado
              </span>
            )}
            <button
              type="button"
              onClick={handleExport}
              className="max-md:w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 text-xs font-semibold"
            >
              <Download className="w-4 h-4" />
              Exportar meus dados (JSON)
            </button>
            {!confirmDelete ? (
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                className="max-md:w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[44px] rounded-xl text-xs font-semibold text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30"
              >
                <Trash2 className="w-4 h-4" />
                Excluir minha conta e dados
              </button>
            ) : (
              <button
                type="button"
                onClick={handleDelete}
                className="max-md:w-full px-4 py-2.5 min-h-[44px] rounded-xl bg-red-600 text-white text-xs font-semibold"
              >
                Confirmar exclusão definitiva
              </button>
            )}
          </div>
        ) : (
          <p className="text-xs text-stone-500">
            Entre na sua conta em <code>/entrar</code> para exportar ou excluir seus dados pessoais.
          </p>
        )}

        {statusMessage && (
          <p className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
            {statusMessage}
          </p>
        )}
      </div>
    </div>
  );
}
