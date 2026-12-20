import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  FileText,
  QrCode,
  Rocket,
  Save,
  Settings,
  ShieldCheck,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react';
import { NotificationSettingsPanel } from '../NotificationSettingsPanel';
import { isAppCheckConfigured } from '../../lib/firebase';
import { centsToReais, reaisToCents } from '../../lib/money';
import {
  listMasterTeamMembers,
  migrateLegacyOrdersPaymentMethods,
  saveMasterTeamMember,
  savePlatformGlobalConfig,
} from '../../lib/platformMasterService';
import { clearDemoPlatformData, isDemoToolsEnabled } from '../../lib/seedData';
import {
  MasterAdminMember,
  MasterAdminRole,
  PixKeyType,
  PlatformGlobalConfig,
} from '../../types/domain';

interface MasterSettingsAndProdPanelProps {
  config: PlatformGlobalConfig;
  actorUid: string;
  actorName: string;
  onConfigSaved: (next: PlatformGlobalConfig) => void;
}

const PROD_CHECKLIST_STORAGE_KEY = 'entregaja_prod_checklist_v1';

interface ChecklistItemDef {
  id: string;
  title: string;
  description: string;
  autoVerified?: boolean;
}

export function MasterSettingsAndProdPanel({
  config,
  actorUid,
  actorName,
  onConfigSaved,
}: MasterSettingsAndProdPanelProps) {
  const [draft, setDraft] = useState<PlatformGlobalConfig>(config);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  // Team RBAC
  const [team, setTeam] = useState<MasterAdminMember[]>([]);
  const [memberUid, setMemberUid] = useState('');
  const [memberName, setMemberName] = useState('');
  const [memberEmail, setMemberEmail] = useState('');
  const [memberRole, setMemberRole] = useState<MasterAdminRole>('suporte');
  const [savingMember, setSavingMember] = useState(false);

  // Legacy payment migration & demo cleanup
  const [migrating, setMigrating] = useState(false);
  const [cleaningDemo, setCleaningDemo] = useState(false);
  const [confirmCleanDemo, setConfirmCleanDemo] = useState(false);
  const demoToolsActive = isDemoToolsEnabled();

  // Production checklist
  const hasAppCheckKey = isAppCheckConfigured();
  const hasMapsKey = Boolean(import.meta.env.VITE_GOOGLE_MAPS_API_KEY);

  const checklistDefs: ChecklistItemDef[] = [
    {
      id: 'api_key_restrictions',
      title: 'Restringir chaves de API no Google Cloud',
      description:
        'Configure restrições por domínio (HTTP referrers) nas chaves do Firebase e Google Maps, liberando apenas as APIs utilizadas.',
      autoVerified: hasMapsKey,
    },
    {
      id: 'auth_domains',
      title: 'Domínios autorizados no Firebase Authentication',
      description:
        'Adicione o domínio oficial de produção em Authentication > Settings > Authorized domains e remova domínios temporários de teste.',
    },
    {
      id: 'gcp_billing_alerts',
      title: 'Alertas de faturamento e orçamento no GCP',
      description:
        'Defina limites de orçamento (50%, 90%, 100%) com alerta por e-mail para evitar surpresas em picos de tráfego.',
    },
    {
      id: 'firestore_backups',
      title: 'Backups agendados do Firestore (PITR / Export)',
      description:
        'Ative Point-in-Time Recovery (PITR) ou agendamento diário de exportação para um bucket protegido.',
    },
    {
      id: 'app_check',
      title: 'Proteção anti-abuso (Firebase App Check — opcional) e monitoramento',
      description: hasAppCheckKey
        ? 'App Check ativo no cliente. Quando quiser, ative a imposição (enforcement) no Console do Firebase.'
        : 'Opcional: o código já está pronto para ativar App Check quando desejar ir para produção com maior proteção contra bots.',
      autoVerified: hasAppCheckKey,
    },
    {
      id: 'rules_lgpd_review',
      title: 'Revisão final das Regras de Segurança e Termos LGPD',
      description:
        'Confirme que a chave Pix da plataforma, WhatsApp do Master e textos de Termos/Privacidade estão atualizados antes da abertura ao público.',
      autoVerified: Boolean(draft.platformPixKey && draft.platformWhatsapp && draft.legalTermsVersion),
    },
  ];

  const [checkedItems, setCheckedItems] = useState<Record<string, boolean>>(() => {
    try {
      const saved = localStorage.getItem(PROD_CHECKLIST_STORAGE_KEY);
      return saved ? (JSON.parse(saved) as Record<string, boolean>) : {};
    } catch {
      return {};
    }
  });

  const toggleChecklistItem = (id: string) => {
    setCheckedItems((prev) => {
      const next = { ...prev, [id]: !prev[id] };
      try {
        localStorage.setItem(PROD_CHECKLIST_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore storage quota errors
      }
      return next;
    });
  };

  const loadTeam = useCallback(async () => {
    try {
      const members = await listMasterTeamMembers();
      setTeam(members);
    } catch {
      // ignore if rules block non-admin
    }
  }, []);

  useEffect(() => {
    void loadTeam();
  }, [loadTeam]);

  const handleSaveGlobalConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFeedback('');
    setErrorMsg('');
    try {
      await savePlatformGlobalConfig(draft, actorUid, actorName);
      onConfigSaved(draft);
      setFeedback('Configurações globais, Pix da plataforma e textos legais salvos com sucesso.');
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Erro ao salvar configurações globais.'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleSaveTeamMember = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingMember(true);
    setFeedback('');
    setErrorMsg('');
    try {
      await saveMasterTeamMember({
        uid: memberUid,
        name: memberName,
        email: memberEmail,
        role: memberRole,
        active: true,
        actorUid,
        actorName,
      });
      setMemberUid('');
      setMemberName('');
      setMemberEmail('');
      await loadTeam();
      setFeedback('Membro da equipe Master salvo e registrado em auditoria.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao salvar membro Master.');
    } finally {
      setSavingMember(false);
    }
  };

  const handleToggleMemberActive = async (m: MasterAdminMember) => {
    setErrorMsg('');
    setFeedback('');
    try {
      await saveMasterTeamMember({
        uid: m.uid,
        name: m.name,
        email: m.email,
        role: m.role,
        active: !m.active,
        actorUid,
        actorName,
      });
      await loadTeam();
      setFeedback(`Status de ${m.name} atualizado para ${!m.active ? 'ativo' : 'inativo'}.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao alterar status do membro.');
    }
  };

  const handleMigrateLegacyOrders = async () => {
    setMigrating(true);
    setFeedback('');
    setErrorMsg('');
    try {
      const count = await migrateLegacyOrdersPaymentMethods(actorUid, actorName);
      setFeedback(
        count === 0
          ? 'Todos os pedidos já estão normalizados nos 3 métodos oficiais (PIX_MANUAL, DINHEIRO, CARTAO_NA_ENTREGA).'
          : `${count} pedido(s) antigos migrados com sucesso para o padrão atual.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao migrar pedidos legados.');
    } finally {
      setMigrating(false);
    }
  };

  const handleClearDemoData = async () => {
    setCleaningDemo(true);
    setFeedback('');
    setErrorMsg('');
    try {
      const res = await clearDemoPlatformData(actorUid, actorName);
      setConfirmCleanDemo(false);
      setFeedback(
        `Limpeza concluída: ${res.storesRemoved} loja(s) de demonstração e ${res.deletedDocs} registros removidos (auditado).`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao limpar dados de demonstração.');
    } finally {
      setCleaningDemo(false);
    }
  };

  const completedCount = checklistDefs.filter(
    (item) => checkedItems[item.id] || item.autoVerified
  ).length;

  return (
    <div className="space-y-8">
      {feedback && (
        <div className="p-3.5 rounded-2xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/30 text-xs font-semibold text-emerald-800 dark:text-emerald-300 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          {feedback}
        </div>
      )}
      {errorMsg && (
        <div className="p-3.5 rounded-2xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/30 text-xs font-semibold text-red-700 dark:text-red-300">
          {errorMsg}
        </div>
      )}

      {/* Global Platform Config Form */}
      <form
        onSubmit={handleSaveGlobalConfig}
        className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-6 space-y-6"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-xl font-bold flex items-center gap-2">
              <Settings className="w-5 h-5 text-[#EA1D2C]" />
              Configurações Globais da Plataforma
            </h2>
            <p className="text-xs text-stone-500">
              Chave Pix da mensalidade única, régua de inadimplência, modo manutenção, feature flags e termos legais versionados.
            </p>
          </div>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-2 px-5 py-2.5 min-h-[44px] rounded-xl bg-[#EA1D2C] text-white text-xs font-bold hover:bg-red-700 disabled:opacity-60"
          >
            <Save className="w-4 h-4" />
            {saving ? 'Salvando...' : 'Salvar configurações globais'}
          </button>
        </div>

        {/* Platform Pix & WhatsApp */}
        <div className="p-5 rounded-2xl border border-stone-200 dark:border-stone-800 bg-stone-50/70 dark:bg-stone-950/40 space-y-4">
          <h3 className="text-sm font-bold flex items-center gap-2">
            <QrCode className="w-4 h-4 text-[#EA1D2C]" />
            Pix Manual da Plataforma (Recebimento da Mensalidade Única)
          </h3>
          <div className="grid sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
            <div>
              <label className="block font-semibold mb-1">Tipo da chave</label>
              <select
                value={draft.platformPixKeyType}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    platformPixKeyType: e.target.value as PixKeyType,
                  }))
                }
                className="w-full px-3 py-2 min-h-[40px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900"
              >
                <option value="cpf_cnpj">CPF / CNPJ</option>
                <option value="email">E-mail</option>
                <option value="telefone">Telefone</option>
                <option value="aleatoria">Chave aleatória</option>
              </select>
            </div>
            <div className="lg:col-span-2">
              <label className="block font-semibold mb-1">Chave Pix da plataforma</label>
              <input
                type="text"
                required
                value={draft.platformPixKey}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, platformPixKey: e.target.value }))
                }
                className="w-full px-3 py-2 min-h-[40px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 font-mono"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Beneficiário (até 25 chars)</label>
              <input
                type="text"
                maxLength={25}
                value={draft.platformPixBeneficiary}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, platformPixBeneficiary: e.target.value }))
                }
                className="w-full px-3 py-2 min-h-[40px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Cidade Pix (sem acento)</label>
              <input
                type="text"
                maxLength={15}
                value={draft.platformPixCity}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, platformPixCity: e.target.value }))
                }
                className="w-full px-3 py-2 min-h-[40px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900"
              />
            </div>
          </div>

          <div className="grid sm:grid-cols-3 gap-3 text-xs">
            <div>
              <label className="block font-semibold mb-1">WhatsApp Financeiro do Master</label>
              <input
                type="text"
                value={draft.platformWhatsapp}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    platformWhatsapp: e.target.value.replace(/\D/g, ''),
                  }))
                }
                placeholder="5511999990000"
                className="w-full px-3 py-2 min-h-[40px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 font-mono"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Mensalidade única padrão (R$)</label>
              <input
                type="number"
                step="0.01"
                min={0}
                value={centsToReais(draft.mensalidadeCentavos)}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    mensalidadeCentavos: reaisToCents(e.target.value),
                    defaultCommissionPercent: 0,
                    defaultOrderFixedFeeCents: 0,
                  }))
                }
                className="w-full px-3 py-2 min-h-[40px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 font-mono"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Período de teste padrão (dias)</label>
              <input
                type="number"
                min={0}
                max={365}
                value={draft.defaultTrialDays}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    defaultTrialDays: Math.max(0, Number(e.target.value) || 0),
                  }))
                }
                className="w-full px-3 py-2 min-h-[40px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 font-mono"
              />
            </div>
          </div>
        </div>

        {/* Delinquency & Maintenance & Flags */}
        <div className="grid lg:grid-cols-2 gap-6 text-xs">
          <div className="space-y-4">
            <h3 className="text-sm font-bold">Régua de Inadimplência (Dias)</h3>
            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="block font-semibold mb-1">Aviso antes venc.</label>
                <input
                  type="number"
                  min={0}
                  max={15}
                  value={draft.delinquencyNotifyBeforeDays}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      delinquencyNotifyBeforeDays: Math.max(0, Number(e.target.value) || 0),
                    }))
                  }
                  className="w-full px-3 py-2 min-h-[40px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 font-mono"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Carência (aviso)</label>
                <input
                  type="number"
                  min={1}
                  max={30}
                  value={draft.delinquencyGraceDays}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      delinquencyGraceDays: Math.max(1, Number(e.target.value) || 5),
                    }))
                  }
                  className="w-full px-3 py-2 min-h-[40px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 font-mono"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Bloqueio loja</label>
                <input
                  type="number"
                  min={2}
                  max={60}
                  value={draft.delinquencyBlockDays}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      delinquencyBlockDays: Math.max(2, Number(e.target.value) || 10),
                    }))
                  }
                  className="w-full px-3 py-2 min-h-[40px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 font-mono"
                />
              </div>
            </div>

            <div className="p-4 rounded-2xl border border-amber-200 dark:border-amber-900 bg-amber-50/50 dark:bg-amber-950/20 space-y-3">
              <label className="flex items-center gap-2.5 cursor-pointer font-bold text-amber-900 dark:text-amber-200">
                <input
                  type="checkbox"
                  checked={draft.maintenanceMode}
                  onChange={(e) =>
                    setDraft((prev) => ({ ...prev, maintenanceMode: e.target.checked }))
                  }
                  className="w-4 h-4 accent-[#EA1D2C]"
                />
                <AlertTriangle className="w-4 h-4" />
                Ativar Modo Manutenção Global
              </label>
              <input
                type="text"
                value={draft.maintenanceMessage || ''}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, maintenanceMessage: e.target.value }))
                }
                placeholder="Mensagem exibida aos usuários durante a manutenção"
                className="w-full px-3 py-2 min-h-[40px] rounded-xl border border-amber-200 dark:border-amber-800 bg-white dark:bg-stone-950"
              />
            </div>
          </div>

          <div className="space-y-3">
            <h3 className="text-sm font-bold">Feature Flags Globais</h3>
            <div className="space-y-2 p-4 rounded-2xl border border-stone-200 dark:border-stone-800">
              {(
                [
                  ['enableMarketplaceBanners', 'Exibir banners promocionais na vitrine inicial'],
                  ['enableAutoPromotions', 'Habilitar promoções automáticas nas lojas elegíveis'],
                  ['enableCustomerWallet', 'Habilitar carteira de cupons do cliente (/carteira)'],
                  ['enableSupportDisputes', 'Habilitar abertura de disputas e chamados de suporte'],
                  ['enableAppCheckEnforcement', 'Registrar intenção de enforcement do App Check'],
                ] as const
              ).map(([key, label]) => (
                <label key={key} className="flex items-center gap-2.5 cursor-pointer py-1">
                  <input
                    type="checkbox"
                    checked={draft.featureFlags[key]}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        featureFlags: { ...prev.featureFlags, [key]: e.target.checked },
                      }))
                    }
                    className="w-4 h-4 accent-[#EA1D2C]"
                  />
                  <span>{label}</span>
                </label>
              ))}
            </div>
          </div>
        </div>

        {/* Versioned Legal Texts */}
        <div className="space-y-4 pt-2 border-t border-stone-200 dark:border-stone-800 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold flex items-center gap-2">
              <FileText className="w-4 h-4 text-[#EA1D2C]" />
              Termos de Uso & Política de Privacidade (LGPD Versionados)
            </h3>
            <div className="flex items-center gap-2">
              <span className="font-semibold text-stone-500">Versão:</span>
              <input
                type="text"
                value={draft.legalTermsVersion}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, legalTermsVersion: e.target.value }))
                }
                className="w-32 px-2.5 py-1.5 rounded-lg border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 font-mono font-bold"
              />
            </div>
          </div>
          <div className="grid lg:grid-cols-2 gap-4">
            <div>
              <label className="block font-semibold mb-1">Termos de Uso</label>
              <textarea
                rows={4}
                value={draft.termsOfUseText}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, termsOfUseText: e.target.value }))
                }
                className="w-full px-3 py-2 rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 leading-relaxed"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Política de Privacidade (LGPD)</label>
              <textarea
                rows={4}
                value={draft.privacyPolicyText}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, privacyPolicyText: e.target.value }))
                }
                className="w-full px-3 py-2 rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 leading-relaxed"
              />
            </div>
          </div>
        </div>
      </form>

      {/* Master Internal Team RBAC + Legacy Data Migration */}
      <div className="grid lg:grid-cols-2 gap-6">
        <section className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-6 space-y-4">
          <h3 className="font-display text-base font-bold flex items-center gap-2">
            <Users className="w-4 h-4 text-[#EA1D2C]" />
            Equipe Interna do Master (Perfis & Permissões)
          </h3>
          <form onSubmit={handleSaveTeamMember} className="space-y-3 text-xs">
            <div className="grid sm:grid-cols-2 gap-2.5">
              <input
                type="text"
                required
                value={memberUid}
                onChange={(e) => setMemberUid(e.target.value)}
                placeholder="UID do Firebase Auth *"
                className="px-3 py-2 min-h-[40px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 font-mono"
              />
              <input
                type="text"
                required
                value={memberName}
                onChange={(e) => setMemberName(e.target.value)}
                placeholder="Nome completo *"
                className="px-3 py-2 min-h-[40px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950"
              />
            </div>
            <div className="grid sm:grid-cols-2 gap-2.5">
              <input
                type="email"
                required
                value={memberEmail}
                onChange={(e) => setMemberEmail(e.target.value)}
                placeholder="E-mail corporativo *"
                className="px-3 py-2 min-h-[40px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950"
              />
              <select
                value={memberRole}
                onChange={(e) => setMemberRole(e.target.value as MasterAdminRole)}
                className="px-3 py-2 min-h-[40px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 font-semibold"
              >
                <option value="administrador">Administrador (acesso total)</option>
                <option value="financeiro">Financeiro (assinaturas, faturas e auditoria)</option>
                <option value="suporte">Suporte (lojas, marketplace e chamados)</option>
              </select>
            </div>
            <button
              type="submit"
              disabled={savingMember}
              className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-xl bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 font-bold disabled:opacity-50"
            >
              <UserPlus className="w-3.5 h-3.5" />
              {savingMember ? 'Salvando...' : 'Adicionar / Atualizar membro'}
            </button>
          </form>

          {team.length > 0 && (
            <div className="space-y-2 pt-2 border-t border-stone-200 dark:border-stone-800 max-h-56 overflow-y-auto text-xs">
              {team.map((m) => (
                <div
                  key={m.uid}
                  className="p-3 rounded-2xl border border-stone-200 dark:border-stone-800 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <p className="font-bold truncate">{m.name}</p>
                    <p className="text-[11px] text-stone-500 truncate">
                      {m.email || m.uid} · <span className="uppercase font-mono">{m.role}</span>
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleToggleMemberActive(m)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border shrink-0 ${
                      m.active
                        ? 'border-emerald-300 text-emerald-700 dark:text-emerald-300'
                        : 'border-stone-300 text-stone-400'
                    }`}
                  >
                    {m.active ? 'Ativo' : 'Inativo'}
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-6 space-y-4">
          <h3 className="font-display text-base font-bold flex items-center gap-2">
            <Database className="w-4 h-4 text-[#EA1D2C]" />
            Manutenção & Migração de Pedidos Antigos
          </h3>
          <p className="text-xs text-stone-600 dark:text-stone-400 leading-relaxed">
            A plataforma aceita exclusivamente <strong>PIX_MANUAL</strong>, <strong>DINHEIRO</strong> e <strong>CARTAO_NA_ENTREGA</strong>. Use o botão abaixo para normalizar eventuais pedidos antigos de teste no Firestore para o formato atual.
          </p>
          <button
            type="button"
            disabled={migrating}
            onClick={() => void handleMigrateLegacyOrders()}
            className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[42px] rounded-xl border border-stone-300 dark:border-stone-700 text-xs font-bold hover:bg-stone-50 dark:hover:bg-stone-800 disabled:opacity-50"
          >
            <Database className="w-4 h-4" />
            {migrating ? 'Migrando pedidos...' : 'Normalizar métodos de pagamento legados'}
          </button>

          <div className="p-4 rounded-2xl bg-stone-50 dark:bg-stone-800/50 border border-stone-200 dark:border-stone-700 text-xs space-y-1.5">
            <p className="font-bold flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-emerald-600" />
              Status das Integrações de Proteção
            </p>
            <p className="text-stone-600 dark:text-stone-400">
              Firebase App Check (reCAPTCHA v3):{' '}
              <strong className={hasAppCheckKey ? 'text-emerald-600' : 'text-stone-500'}>
                {hasAppCheckKey ? 'Ativo' : 'Desativado (opcional)'}
              </strong>
            </p>
            <p className="text-stone-600 dark:text-stone-400">
              Google Maps Platform:{' '}
              <strong className={hasMapsKey ? 'text-emerald-600' : 'text-amber-600'}>
                {hasMapsKey ? 'Ativo' : 'Chave ausente'}
              </strong>
            </p>
          </div>

          {demoToolsActive && (
            <div className="p-4 rounded-2xl border border-amber-200 dark:border-amber-900 bg-amber-50/50 dark:bg-amber-950/20 space-y-2.5 text-xs">
              <p className="font-bold text-amber-900 dark:text-amber-200 flex items-center gap-1.5">
                <Trash2 className="w-4 h-4" />
                Limpar dados de demonstração (somente DEV / pré-lançamento)
              </p>
              <p className="text-stone-600 dark:text-stone-400">
                Remove as 3 lojas de demonstração (Brava Burger, Forno &amp; Massa, Koi Sushi), seus produtos, pedidos e chamados de teste antes de publicar em produção.
              </p>
              {!confirmCleanDemo ? (
                <button
                  type="button"
                  onClick={() => setConfirmCleanDemo(true)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-xl border border-red-300 dark:border-red-800 text-red-700 dark:text-red-300 font-bold hover:bg-red-50 dark:hover:bg-red-950/40"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Preparar limpeza de demonstração
                </button>
              ) : (
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={cleaningDemo}
                    onClick={() => void handleClearDemoData()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-xl bg-red-600 text-white font-bold disabled:opacity-50"
                  >
                    {cleaningDemo ? 'Removendo...' : 'Confirmar remoção dos dados demo'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmCleanDemo(false)}
                    className="px-3 py-2 min-h-[40px] rounded-xl border border-stone-300 dark:border-stone-700 font-semibold"
                  >
                    Cancelar
                  </button>
                </div>
              )}
            </div>
          )}
        </section>
      </div>

      {/* Master Push & Sound Diagnostics */}
      <NotificationSettingsPanel scope="master" />

      {/* Interactive "Ir para Produção" Checklist */}
      <section className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-bold flex items-center gap-2">
              <Rocket className="w-5 h-5 text-[#EA1D2C]" />
              Checklist "Ir para Produção"
            </h2>
            <p className="text-xs text-stone-500">
              Verifique cada etapa operacional antes de divulgar a plataforma para estabelecimentos e clientes reais.
            </p>
          </div>
          <span className="font-mono text-xs font-bold px-3 py-1.5 rounded-xl bg-stone-100 dark:bg-stone-800">
            {completedCount}/{checklistDefs.length} concluídos
          </span>
        </div>

        <div className="grid md:grid-cols-2 gap-3">
          {checklistDefs.map((item) => {
            const isChecked = Boolean(checkedItems[item.id] || item.autoVerified);
            return (
              <label
                key={item.id}
                className={`flex items-start gap-3 p-4 rounded-2xl border cursor-pointer transition-colors ${
                  isChecked
                    ? 'border-emerald-300 dark:border-emerald-900 bg-emerald-50/50 dark:bg-emerald-950/20'
                    : 'border-stone-200 dark:border-stone-800 hover:bg-stone-50 dark:hover:bg-stone-800/40'
                }`}
              >
                <input
                  type="checkbox"
                  checked={isChecked}
                  onChange={() => toggleChecklistItem(item.id)}
                  className="mt-1 w-4 h-4 accent-emerald-600 shrink-0"
                />
                <div className="space-y-1 text-xs">
                  <p className="font-bold text-stone-900 dark:text-stone-100">{item.title}</p>
                  <p className="text-stone-600 dark:text-stone-400 leading-relaxed">
                    {item.description}
                  </p>
                </div>
              </label>
            );
          })}
        </div>
      </section>
    </div>
  );
}
