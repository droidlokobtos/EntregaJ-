import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  collection,
  doc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
} from 'firebase/firestore';
import {
  ChefHat,
  ExternalLink,
  MessageCircle,
  Printer,
  Save,
  Trash2,
  Upload,
  Volume2,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { DEFAULT_WHATSAPP_STATUS_TEMPLATES } from '../../lib/orderStateMachine';
import { playAlertSound, unlockAudioContext } from '../../lib/soundAlerts';
import { Category, KitchenConfig, Store } from '../../types/domain';

interface KitchenConfigSettingsProps {
  store: Store;
  onUpdated: () => Promise<void>;
}

const SUGGESTED_STATIONS = ['Geral', 'Chapa', 'Forno', 'Frios', 'Bebidas', 'Sobremesas'];

export function KitchenConfigSettings({ store, onUpdated }: KitchenConfigSettingsProps) {
  const initialKitchen: KitchenConfig = store.kitchenConfig || {
    hidePrices: true,
    hideCustomerInfo: false,
    showOrderType: true,
    stationFilter: 'todas',
    stationMap: {},
    kdsWarnMinutes: 12,
    kdsDangerMinutes: 20,
    kdsSoundEnabled: true,
    kdsSoundVolume: 0.85,
  };

  const [hidePrices, setHidePrices] = useState<boolean>(initialKitchen.hidePrices ?? true);
  const [hideCustomerInfo, setHideCustomerInfo] = useState<boolean>(
    initialKitchen.hideCustomerInfo ?? false
  );
  const [showOrderType, setShowOrderType] = useState<boolean>(
    initialKitchen.showOrderType ?? true
  );
  const [stationFilter, setStationFilter] = useState<string>(
    initialKitchen.stationFilter || 'todas'
  );
  const [stationMap, setStationMap] = useState<Record<string, string>>(
    initialKitchen.stationMap || {}
  );
  const [kdsWarnMinutes, setKdsWarnMinutes] = useState<number>(
    initialKitchen.kdsWarnMinutes ?? 12
  );
  const [kdsDangerMinutes, setKdsDangerMinutes] = useState<number>(
    initialKitchen.kdsDangerMinutes ?? 20
  );
  const [kdsSoundEnabled, setKdsSoundEnabled] = useState<boolean>(
    initialKitchen.kdsSoundEnabled ?? true
  );
  const [kdsSoundVolume, setKdsSoundVolume] = useState<number>(
    initialKitchen.kdsSoundVolume ?? 0.85
  );

  const [scheduledWakeMinutes, setScheduledWakeMinutes] = useState<number>(
    store.scheduledWakeMinutes ?? 30
  );
  const [autoPrintOnAccept, setAutoPrintOnAccept] = useState<boolean>(
    Boolean(store.autoPrintOnAccept)
  );
  const [allowCustomerCancel, setAllowCustomerCancel] = useState<boolean>(
    store.allowCustomerCancel !== false
  );
  const [customAlertSoundUrl, setCustomAlertSoundUrl] = useState<string>(
    store.customAlertSoundUrl || ''
  );

  const [tplConfirmed, setTplConfirmed] = useState<string>(
    store.whatsappStatusTemplates?.CONFIRMADO || DEFAULT_WHATSAPP_STATUS_TEMPLATES.CONFIRMADO
  );
  const [tplReady, setTplReady] = useState<string>(
    store.whatsappStatusTemplates?.PRONTO || DEFAULT_WHATSAPP_STATUS_TEMPLATES.PRONTO
  );
  const [tplOut, setTplOut] = useState<string>(
    store.whatsappStatusTemplates?.SAIU_PARA_ENTREGA ||
      DEFAULT_WHATSAPP_STATUS_TEMPLATES.SAIU_PARA_ENTREGA
  );

  const [categories, setCategories] = useState<Category[]>([]);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);

  useEffect(() => {
    getDocs(
      query(
        collection(db, 'stores', store.id, 'categories'),
        orderBy('sortOrder', 'asc'),
        limit(50)
      )
    )
      .then((snap) => setCategories(snap.docs.map((d) => d.data() as Category)))
      .catch(() => setCategories([]));
  }, [store.id]);

  const handleUploadCustomSound = (e: React.ChangeEvent<HTMLInputElement>) => {
    setFeedback(null);
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.includes('audio') && !file.name.toLowerCase().endsWith('.mp3')) {
      setFeedback({ type: 'error', text: 'Envie um arquivo de áudio (.mp3) válido.' });
      return;
    }
    if (file.size > 500 * 1024) {
      setFeedback({
        type: 'error',
        text: 'O arquivo de áudio deve ter no máximo 500 KB.',
      });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      if (dataUrl.length > 690000) {
        setFeedback({
          type: 'error',
          text: 'Áudio excede o limite de armazenamento direto. Use um arquivo menor (até 450 KB).',
        });
        return;
      }
      setCustomAlertSoundUrl(dataUrl);
      setFeedback({
        type: 'ok',
        text: 'Som personalizado carregado! Clique em Salvar configurações para aplicar.',
      });
    };
    reader.readAsDataURL(file);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);

    if (kdsWarnMinutes >= kdsDangerMinutes) {
      setFeedback({
        type: 'error',
        text: 'O limite vermelho (atraso crítico) deve ser maior que o limite amarelo.',
      });
      return;
    }

    setSaving(true);
    try {
      await updateDoc(doc(db, 'stores', store.id), {
        kitchenConfig: {
          hidePrices,
          hideCustomerInfo,
          showOrderType,
          stationFilter: stationFilter.trim() || 'todas',
          stationMap,
          kdsWarnMinutes: Math.max(1, Math.min(180, kdsWarnMinutes)),
          kdsDangerMinutes: Math.max(2, Math.min(240, kdsDangerMinutes)),
          kdsSoundEnabled,
          kdsSoundVolume: Math.max(0, Math.min(1, kdsSoundVolume)),
        },
        scheduledWakeMinutes: Math.max(5, Math.min(180, scheduledWakeMinutes)),
        autoPrintOnAccept,
        allowCustomerCancel,
        customAlertSoundUrl,
        whatsappStatusTemplates: {
          CONFIRMADO: tplConfirmed.trim(),
          PRONTO: tplReady.trim(),
          SAIU_PARA_ENTREGA: tplOut.trim(),
        },
        updatedAt: serverTimestamp(),
      });
      await onUpdated();
      setFeedback({ type: 'ok', text: 'Configurações de Cozinha (KDS) e Alertas salvas!' });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Erro ao salvar configurações.',
      });
      handleFirestoreError(err, OperationType.UPDATE, `stores/${store.id}`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={handleSave} className="space-y-6">
      {/* Header */}
      <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-xs text-stone-500 dark:text-stone-400">Operação & Cozinha</p>
          <h2 className="font-display text-xl font-extrabold flex items-center gap-2">
            <ChefHat className="w-5 h-5 text-[#EA1D2C]" />
            Configuração da Cozinha (KDS) e Alertas
          </h2>
        </div>
        <Link
          to="/cozinha"
          className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[44px] rounded-xl bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 text-xs font-bold hover:opacity-90"
        >
          <ExternalLink className="w-4 h-4" />
          Abrir tela da Cozinha (/cozinha)
        </Link>
      </div>

      {/* KDS Display & RBAC Privacy */}
      <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-6 space-y-4">
        <h3 className="font-display text-base font-bold">Exibição e Privacidade na Cozinha</h3>
        <div className="grid sm:grid-cols-2 gap-3">
          <label className="flex items-start gap-3 p-3.5 rounded-2xl border border-stone-200 dark:border-stone-800 cursor-pointer">
            <input
              type="checkbox"
              checked={hidePrices}
              onChange={(e) => setHidePrices(e.target.checked)}
              className="mt-0.5 w-4 h-4 accent-[#EA1D2C]"
            />
            <div className="text-xs">
              <span className="font-bold block">Ocultar preços e valores na cozinha</span>
              <span className="text-stone-500">
                Exibe apenas itens, quantidades e observações de preparo no KDS.
              </span>
            </div>
          </label>

          <label className="flex items-start gap-3 p-3.5 rounded-2xl border border-stone-200 dark:border-stone-800 cursor-pointer">
            <input
              type="checkbox"
              checked={hideCustomerInfo}
              onChange={(e) => setHideCustomerInfo(e.target.checked)}
              className="mt-0.5 w-4 h-4 accent-[#EA1D2C]"
            />
            <div className="text-xs">
              <span className="font-bold block">Ocultar dados do cliente no KDS</span>
              <span className="text-stone-500">
                Bloqueia leitura de telefone/endereço nas Security Rules para o perfil COZINHA.
              </span>
            </div>
          </label>

          <label className="flex items-start gap-3 p-3.5 rounded-2xl border border-stone-200 dark:border-stone-800 cursor-pointer">
            <input
              type="checkbox"
              checked={showOrderType}
              onChange={(e) => setShowOrderType(e.target.checked)}
              className="mt-0.5 w-4 h-4 accent-[#EA1D2C]"
            />
            <div className="text-xs">
              <span className="font-bold block">Mostrar tipo (Entrega / Retirada)</span>
              <span className="text-stone-500">
                Ajuda a cozinha na embalagem correta (viagem vs balcão).
              </span>
            </div>
          </label>

          <label className="flex items-start gap-3 p-3.5 rounded-2xl border border-stone-200 dark:border-stone-800 cursor-pointer">
            <input
              type="checkbox"
              checked={allowCustomerCancel}
              onChange={(e) => setAllowCustomerCancel(e.target.checked)}
              className="mt-0.5 w-4 h-4 accent-[#EA1D2C]"
            />
            <div className="text-xs">
              <span className="font-bold block">Permitir cancelamento pelo cliente</span>
              <span className="text-stone-500">
                Cliente pode cancelar em /pedido/:id apenas enquanto estiver em RECEBIDO.
              </span>
            </div>
          </label>
        </div>

        {/* Timers */}
        <div className="grid sm:grid-cols-3 gap-3 pt-2">
          <div>
            <label className="block text-xs font-semibold mb-1">
              Alerta amarelo (min em preparo)
            </label>
            <input
              type="number"
              min={1}
              max={180}
              value={kdsWarnMinutes}
              onChange={(e) => setKdsWarnMinutes(Number(e.target.value) || 10)}
              className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 font-mono text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">
              Alerta vermelho crítico (min)
            </label>
            <input
              type="number"
              min={2}
              max={240}
              value={kdsDangerMinutes}
              onChange={(e) => setKdsDangerMinutes(Number(e.target.value) || 20)}
              className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 font-mono text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">
              Despertar pedido agendado (min antes)
            </label>
            <input
              type="number"
              min={5}
              max={180}
              value={scheduledWakeMinutes}
              onChange={(e) => setScheduledWakeMinutes(Number(e.target.value) || 30)}
              className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 font-mono text-sm"
            />
          </div>
        </div>
      </div>

      {/* Category -> Station Mapping */}
      <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-display text-base font-bold">Estações de Preparo por Categoria</h3>
            <p className="text-xs text-stone-500">
              Direcione categorias do cardápio para telas específicas (ex.: Chapa, Bebidas, Sobremesas).
            </p>
          </div>
          <div className="flex items-center gap-2 text-xs">
            <span className="font-semibold">Estação padrão:</span>
            <select
              value={stationFilter}
              onChange={(e) => setStationFilter(e.target.value)}
              className="px-3 py-2 min-h-[40px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950"
            >
              <option value="todas">Todas as estações</option>
              {SUGGESTED_STATIONS.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>
        </div>

        {categories.length === 0 ? (
          <p className="text-xs text-stone-500">Nenhuma categoria cadastrada ainda.</p>
        ) : (
          <div className="grid sm:grid-cols-2 gap-3">
            {categories.map((cat) => (
              <div
                key={cat.id}
                className="flex items-center justify-between gap-3 p-3 rounded-2xl border border-stone-200 dark:border-stone-800"
              >
                <span className="text-xs font-bold truncate">{cat.name}</span>
                <input
                  type="text"
                  list="kds-stations-list"
                  value={stationMap[cat.id] || 'Geral'}
                  onChange={(e) =>
                    setStationMap((prev) => ({ ...prev, [cat.id]: e.target.value }))
                  }
                  placeholder="Ex.: Chapa"
                  className="w-36 px-3 py-1.5 min-h-[40px] rounded-xl border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-950 text-xs"
                />
              </div>
            ))}
            <datalist id="kds-stations-list">
              {SUGGESTED_STATIONS.map((s) => (
                <option key={s} value={s} />
              ))}
            </datalist>
          </div>
        )}
      </div>

      {/* Sound & Thermal Print Settings */}
      <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-6 space-y-4">
        <h3 className="font-display text-base font-bold flex items-center gap-2">
          <Volume2 className="w-4 h-4 text-[#EA1D2C]" />
          Som do KDS, Áudio Personalizado e Impressão
        </h3>

        <div className="grid sm:grid-cols-2 gap-4">
          <label className="flex items-center gap-3 p-3.5 rounded-2xl border border-stone-200 dark:border-stone-800 cursor-pointer">
            <input
              type="checkbox"
              checked={kdsSoundEnabled}
              onChange={(e) => setKdsSoundEnabled(e.target.checked)}
              className="w-4 h-4 accent-[#EA1D2C]"
            />
            <span className="text-xs font-bold">Som ligado por padrão no KDS</span>
          </label>

          <label className="flex items-center gap-3 p-3.5 rounded-2xl border border-stone-200 dark:border-stone-800 cursor-pointer">
            <input
              type="checkbox"
              checked={autoPrintOnAccept}
              onChange={(e) => setAutoPrintOnAccept(e.target.checked)}
              className="w-4 h-4 accent-[#EA1D2C]"
            />
            <span className="text-xs font-bold flex items-center gap-1.5">
              <Printer className="w-4 h-4 text-stone-500" />
              Imprimir comanda automaticamente ao aceitar pedido
            </span>
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-4 text-xs">
          <label className="flex items-center gap-2 font-semibold">
            Volume padrão KDS:
            <input
              type="range"
              min={0.1}
              max={1}
              step={0.1}
              value={kdsSoundVolume}
              onChange={(e) => setKdsSoundVolume(Number(e.target.value))}
              className="w-28 accent-[#EA1D2C]"
            />
            <span className="font-mono">{Math.round(kdsSoundVolume * 100)}%</span>
          </label>
        </div>

        <div className="p-4 rounded-2xl bg-stone-50 dark:bg-stone-800/40 border border-stone-200 dark:border-stone-800 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-xs font-bold">Campainha personalizada da loja (.mp3 até 500 KB)</p>
              <p className="text-[11px] text-stone-500">
                Opcional. Se vazio, usa a campainha digital nativa integrada.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <label className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 text-xs font-semibold cursor-pointer">
                <Upload className="w-3.5 h-3.5" />
                Enviar MP3
                <input
                  type="file"
                  accept="audio/mpeg,.mp3"
                  onChange={handleUploadCustomSound}
                  className="hidden"
                />
              </label>
              <button
                type="button"
                onClick={async () => {
                  await unlockAudioContext();
                  await playAlertSound('new_order', kdsSoundVolume, customAlertSoundUrl);
                }}
                className="px-3.5 py-2 min-h-[40px] rounded-xl border border-stone-200 dark:border-stone-700 text-xs font-semibold"
              >
                Ouvir toque
              </button>
              {customAlertSoundUrl && (
                <button
                  type="button"
                  onClick={() => setCustomAlertSoundUrl('')}
                  className="p-2 min-h-[40px] rounded-xl text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30"
                  title="Remover som personalizado"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* WhatsApp Status Templates */}
      <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-6 space-y-4">
        <div>
          <h3 className="font-display text-base font-bold flex items-center gap-2">
            <MessageCircle className="w-4 h-4 text-emerald-600" />
            Mensagens opcionais de WhatsApp ao cliente por status
          </h3>
          <p className="text-xs text-stone-500">
            Variáveis disponíveis: <code>{'{{cliente}}'}</code>, <code>{'{{numero}}'}</code>,{' '}
            <code>{'{{loja}}'}</code>, <code>{'{{previsao}}'}</code>, <code>{'{{tipo_acao}}'}</code>,{' '}
            <code>{'{{total}}'}</code>, <code>{'{{link_pedido}}'}</code>
          </p>
        </div>

        <div className="space-y-3">
          <div>
            <label className="block text-xs font-semibold mb-1">Status: Confirmado</label>
            <textarea
              rows={2}
              value={tplConfirmed}
              onChange={(e) => setTplConfirmed(e.target.value)}
              className="w-full p-3 rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-xs font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Status: Pronto</label>
            <textarea
              rows={2}
              value={tplReady}
              onChange={(e) => setTplReady(e.target.value)}
              className="w-full p-3 rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-xs font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Status: Saiu para entrega</label>
            <textarea
              rows={2}
              value={tplOut}
              onChange={(e) => setTplOut(e.target.value)}
              className="w-full p-3 rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-xs font-mono"
            />
          </div>
        </div>
      </div>

      {feedback && (
        <p
          className={`text-xs font-semibold ${
            feedback.type === 'error'
              ? 'text-red-600 dark:text-red-400'
              : 'text-emerald-700 dark:text-emerald-400'
          }`}
        >
          {feedback.text}
        </p>
      )}

      <div className="flex justify-end">
        <button
          type="submit"
          disabled={saving}
          className="inline-flex items-center gap-2 px-6 py-3 min-h-[48px] rounded-xl bg-[#EA1D2C] text-white text-sm font-bold hover:bg-red-700 disabled:opacity-60"
        >
          <Save className="w-4 h-4" />
          {saving ? 'Salvando...' : 'Salvar configurações'}
        </button>
      </div>
    </form>
  );
}
