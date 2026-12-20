import React, { useEffect, useMemo, useState } from 'react';
import {
  collection,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  CreditCard,
  QrCode,
  RefreshCw,
  Save,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { db } from '../../lib/firebase';
import { formatCentsBRL, reaisToCents } from '../../lib/money';
import { getTimestampMillis } from '../../lib/orderStateMachine';
import { PIX_KEY_TYPE_LABELS, validatePixKey } from '../../lib/pixEmv';
import {
  findExpiredPendingPixOrders,
  normalizePaymentMethod,
  normalizePaymentStatus,
  PAYMENT_STATUS_LABELS,
  processExpiredPixOrdersForStore,
  toggleOrderPixReconciled,
} from '../../lib/pixPaymentService';
import {
  Order,
  PixKeyType,
  PixKitchenReleasePolicy,
  PixTimeoutAction,
  Store,
  StorePaymentConfig,
} from '../../types/domain';

interface PaymentsConfigPanelProps {
  store: Store;
  onStoreUpdated?: () => Promise<void>;
}

export function PaymentsConfigPanel({ store, onStoreUpdated }: PaymentsConfigPanelProps) {
  const { firebaseUser, profile, isMaster, hasPermission } = useAuth();
  const isOwnerOrMaster = isMaster || store.ownerId === firebaseUser?.uid;
  const canEditConfig =
    isOwnerOrMaster || hasPermission('editStoreTheme') || hasPermission('confirmPayments');
  const canConfirmPayments =
    isOwnerOrMaster || hasPermission('confirmPayments') || hasPermission('viewFinancial');

  const initial: StorePaymentConfig = {
    pixEnabled: store.paymentConfig?.pixEnabled ?? Boolean(store.paymentConfig?.pixKey),
    pixKeyType: store.paymentConfig?.pixKeyType ?? 'cpf_cnpj',
    pixKey: store.paymentConfig?.pixKey ?? '',
    pixBeneficiaryName: store.paymentConfig?.pixBeneficiaryName ?? store.name,
    pixCity: store.paymentConfig?.pixCity ?? store.city ?? 'SAO PAULO',
    acceptCash: store.paymentConfig?.acceptCash ?? true,
    acceptCardOnDelivery: store.paymentConfig?.acceptCardOnDelivery ?? true,
    pixExpirationMinutes: store.paymentConfig?.pixExpirationMinutes ?? 30,
    pixTimeoutAction: store.paymentConfig?.pixTimeoutAction ?? 'auto_cancel',
    pixKitchenPolicy: store.paymentConfig?.pixKitchenPolicy ?? 'after_payment',
  };

  const [pixEnabled, setPixEnabled] = useState(initial.pixEnabled);
  const [pixKeyType, setPixKeyType] = useState<PixKeyType>(initial.pixKeyType || 'cpf_cnpj');
  const [pixKey, setPixKey] = useState(initial.pixKey || '');
  const [beneficiaryName, setBeneficiaryName] = useState(initial.pixBeneficiaryName || store.name);
  const [beneficiaryCity, setBeneficiaryCity] = useState(
    initial.pixCity || store.city || 'SAO PAULO'
  );
  const [acceptCash, setAcceptCash] = useState(initial.acceptCash);
  const [acceptCardOnDelivery, setAcceptCardOnDelivery] = useState(initial.acceptCardOnDelivery);
  const [pixTimeoutMinutes, setPixTimeoutMinutes] = useState(initial.pixExpirationMinutes);
  const [pixTimeoutAction, setPixTimeoutAction] = useState<PixTimeoutAction>(
    initial.pixTimeoutAction
  );
  const [pixKitchenReleasePolicy, setPixKitchenReleasePolicy] = useState<PixKitchenReleasePolicy>(
    initial.pixKitchenPolicy
  );

  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [orders, setOrders] = useState<Order[]>([]);
  const [reconcileDate, setReconcileDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [sweeping, setSweeping] = useState(false);
  const [reconcilingId, setReconcilingId] = useState<string | null>(null);

  useEffect(() => {
    const q = query(
      collection(db, 'orders'),
      where('storeId', '==', store.id),
      orderBy('createdAt', 'desc'),
      limit(150)
    );
    return onSnapshot(
      q,
      (snap) => setOrders(snap.docs.map((d) => d.data() as Order)),
      () => {}
    );
  }, [store.id]);

  const pixOrders = useMemo(
    () => orders.filter((o) => normalizePaymentMethod(o.paymentMethod) === 'PIX_MANUAL'),
    [orders]
  );

  const pixStats = useMemo(() => {
    let pendingCount = 0;
    let pendingCents = 0;
    let paidCount = 0;
    let paidCents = 0;
    let unpaidCount = 0;
    let reconciledCount = 0;

    for (const o of pixOrders) {
      const st = normalizePaymentStatus(o.paymentStatus);
      const cents = o.financialSnapshot?.totalCents ?? reaisToCents(o.total);
      if (st === 'aguardando_comprovante' && o.status !== 'CANCELADO') {
        pendingCount += 1;
        pendingCents += cents;
      } else if (st === 'pago') {
        paidCount += 1;
        paidCents += cents;
        if (o.paymentReconciled) reconciledCount += 1;
      } else if (st === 'nao_pago') {
        unpaidCount += 1;
      }
    }

    const expired = findExpiredPendingPixOrders(pixOrders);
    return {
      pendingCount,
      pendingCents,
      paidCount,
      paidCents,
      unpaidCount,
      reconciledCount,
      expiredCount: expired.length,
    };
  }, [pixOrders]);

  const reconciliationOrders = useMemo(() => {
    return pixOrders.filter((o) => {
      const d = new Date(getTimestampMillis(o.createdAt));
      const dayKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
        d.getDate()
      ).padStart(2, '0')}`;
      return dayKey === reconcileDate;
    });
  }, [pixOrders, reconcileDate]);

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEditConfig || !firebaseUser) return;
    setFeedback(null);

    if (pixEnabled) {
      const check = validatePixKey(pixKey, pixKeyType);
      if (!check.valid) {
        setFeedback({ type: 'err', text: check.reason || 'Chave Pix inválida.' });
        return;
      }
      if (beneficiaryName.trim().length < 2) {
        setFeedback({ type: 'err', text: 'Informe o nome do favorecido da conta Pix.' });
        return;
      }
    }

    if (!pixEnabled && !acceptCash && !acceptCardOnDelivery) {
      setFeedback({
        type: 'err',
        text: 'Mantenha pelo menos uma forma de pagamento ativa (Pix, Dinheiro ou Cartão na entrega).',
      });
      return;
    }

    setSaving(true);
    try {
      const payload: StorePaymentConfig = {
        pixEnabled,
        pixKeyType,
        pixKey: pixKey.trim(),
        pixBeneficiaryName: beneficiaryName.trim().slice(0, 80),
        pixCity: beneficiaryCity.trim().slice(0, 40) || store.city || 'SAO PAULO',
        acceptCash,
        acceptCardOnDelivery,
        pixExpirationMinutes: Math.max(5, Math.min(240, Math.round(pixTimeoutMinutes || 30))),
        pixTimeoutAction,
        pixKitchenPolicy: pixKitchenReleasePolicy,
      };

      await updateDoc(doc(db, 'stores', store.id), {
        paymentConfig: payload,
        updatedAt: serverTimestamp(),
      });

      const logRef = doc(collection(db, 'auditLogs'));
      await setDoc(logRef, {
        id: logRef.id,
        actorUid: firebaseUser.uid,
        actorName: profile?.displayName || firebaseUser.email || 'Loja',
        storeId: store.id,
        action: 'STORE_PAYMENT_CONFIG_UPDATED',
        targetPath: `stores/${store.id}`,
        details: `Configuração de pagamentos atualizada (Pix ${pixEnabled ? 'ativo' : 'inativo'}, política cozinha: ${pixKitchenReleasePolicy})`,
        createdAt: serverTimestamp(),
      });

      await onStoreUpdated?.();
      setFeedback({ type: 'ok', text: 'Configurações de pagamento salvas com sucesso.' });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Erro ao salvar configuração de pagamentos.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleSweepExpired = async () => {
    if (!canConfirmPayments || !firebaseUser) return;
    setSweeping(true);
    setFeedback(null);
    try {
      const processedCount = await processExpiredPixOrdersForStore({
        store,
        orders: pixOrders,
        actorUid: firebaseUser.uid,
        actorName: profile?.displayName || firebaseUser.email || 'Loja',
      });
      setFeedback({
        type: 'ok',
        text:
          processedCount === 0
            ? 'Nenhum pedido Pix vencido encontrado.'
            : `${processedCount} pedido(s) Pix expirado(s) processado(s) conforme a regra da loja.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Erro ao processar Pix expirados.',
      });
    } finally {
      setSweeping(false);
    }
  };

  const handleToggleReconciled = async (order: Order) => {
    if (!canConfirmPayments || !firebaseUser) return;
    setReconcilingId(order.id);
    try {
      await toggleOrderPixReconciled({
        orderId: order.id,
        storeId: store.id,
        reconciled: !order.paymentReconciled,
        actorUid: firebaseUser.uid,
        actorName: profile?.displayName || firebaseUser.email || 'Loja',
      });
    } finally {
      setReconcilingId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header + Live Pix Summary */}
      <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 flex items-center gap-1.5">
              <QrCode className="w-4 h-4" />
              Pagamentos sem intermediador · Pix direto na conta da loja
            </p>
            <h2 className="font-display text-xl font-extrabold">
              Pix Manual, Entrega e Conciliação
            </h2>
            <p className="text-xs text-stone-500 max-w-2xl">
              A plataforma não intermedia recebimentos. O cliente paga direto para a sua chave Pix, envia o comprovante no WhatsApp da loja e sua equipe confirma após conferir o extrato bancário.
            </p>
          </div>

          {canConfirmPayments && (
            <button
              type="button"
              disabled={sweeping}
              onClick={() => void handleSweepExpired()}
              className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 text-xs font-bold hover:bg-stone-50 dark:hover:bg-stone-800 disabled:opacity-50"
            >
              <RefreshCw className={`w-4 h-4 ${sweeping ? 'animate-spin' : ''}`} />
              Processar Pix expirados ({pixStats.expiredCount})
            </button>
          )}
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="p-4 rounded-2xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900">
            <p className="text-[11px] font-semibold text-amber-800 dark:text-amber-300">
              Aguardando comprovante
            </p>
            <p className="font-mono text-xl font-extrabold text-amber-900 dark:text-amber-100 mt-1">
              {pixStats.pendingCount}
            </p>
            <p className="text-[11px] font-mono text-amber-700 dark:text-amber-400">
              {formatCentsBRL(pixStats.pendingCents)}
            </p>
          </div>
          <div className="p-4 rounded-2xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900">
            <p className="text-[11px] font-semibold text-emerald-800 dark:text-emerald-300">
              Pix confirmados
            </p>
            <p className="font-mono text-xl font-extrabold text-emerald-900 dark:text-emerald-100 mt-1">
              {pixStats.paidCount}
            </p>
            <p className="text-[11px] font-mono text-emerald-700 dark:text-emerald-400">
              {formatCentsBRL(pixStats.paidCents)}
            </p>
          </div>
          <div className="p-4 rounded-2xl bg-stone-50 dark:bg-stone-800/50 border border-stone-200 dark:border-stone-700">
            <p className="text-[11px] font-semibold text-stone-500">Conferidos no extrato</p>
            <p className="font-mono text-xl font-extrabold mt-1">
              {pixStats.reconciledCount}/{pixStats.paidCount}
            </p>
            <p className="text-[11px] text-stone-500">Conciliação manual</p>
          </div>
          <div className="p-4 rounded-2xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900">
            <p className="text-[11px] font-semibold text-red-700 dark:text-red-300">
              Não pagos / Expirados
            </p>
            <p className="font-mono text-xl font-extrabold text-red-700 dark:text-red-200 mt-1">
              {pixStats.unpaidCount}
            </p>
            <p className="text-[11px] text-red-600 dark:text-red-400">
              {pixStats.expiredCount} vencido(s) agora
            </p>
          </div>
        </div>
      </div>

      {/* Pix & Accepted Methods Configuration Form */}
      <form
        onSubmit={handleSaveConfig}
        className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-6 space-y-6"
      >
        <div className="flex items-center justify-between gap-3">
          <h3 className="font-display text-base font-bold flex items-center gap-2">
            <CreditCard className="w-4 h-4 text-[#EA1D2C]" />
            Formas de pagamento aceitas pela loja
          </h3>
          {!canEditConfig && (
            <span className="text-[11px] text-stone-500">Somente leitura para seu cargo</span>
          )}
        </div>

        <div className="grid sm:grid-cols-3 gap-3">
          <label className="p-4 rounded-2xl border border-stone-200 dark:border-stone-700 flex items-start gap-3 cursor-pointer">
            <input
              type="checkbox"
              disabled={!canEditConfig}
              checked={pixEnabled}
              onChange={(e) => setPixEnabled(e.target.checked)}
              className="mt-1 w-4 h-4 accent-[#EA1D2C]"
            />
            <div>
              <p className="text-xs font-bold">Pix (comprovante WhatsApp)</p>
              <p className="text-[11px] text-stone-500">Exibido no checkout somente com chave válida.</p>
            </div>
          </label>
          <label className="p-4 rounded-2xl border border-stone-200 dark:border-stone-700 flex items-start gap-3 cursor-pointer">
            <input
              type="checkbox"
              disabled={!canEditConfig}
              checked={acceptCash}
              onChange={(e) => setAcceptCash(e.target.checked)}
              className="mt-1 w-4 h-4 accent-[#EA1D2C]"
            />
            <div>
              <p className="text-xs font-bold">Dinheiro na entrega</p>
              <p className="text-[11px] text-stone-500">Permite informar troco no checkout.</p>
            </div>
          </label>
          <label className="p-4 rounded-2xl border border-stone-200 dark:border-stone-700 flex items-start gap-3 cursor-pointer">
            <input
              type="checkbox"
              disabled={!canEditConfig}
              checked={acceptCardOnDelivery}
              onChange={(e) => setAcceptCardOnDelivery(e.target.checked)}
              className="mt-1 w-4 h-4 accent-[#EA1D2C]"
            />
            <div>
              <p className="text-xs font-bold">Cartão na entrega</p>
              <p className="text-[11px] text-stone-500">Maquininha física de débito/crédito.</p>
            </div>
          </label>
        </div>

        {pixEnabled && (
          <div className="p-5 rounded-2xl bg-stone-50 dark:bg-stone-800/40 border border-stone-200 dark:border-stone-700 space-y-4">
            <h4 className="text-xs font-bold uppercase tracking-wide text-stone-600 dark:text-stone-300">
              Dados da chave Pix da loja (usados no QR Code estático EMV)
            </h4>
            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Tipo da chave *</label>
                <select
                  disabled={!canEditConfig}
                  value={pixKeyType}
                  onChange={(e) => setPixKeyType(e.target.value as PixKeyType)}
                  className="w-full px-3 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-xs"
                >
                  {(Object.keys(PIX_KEY_TYPE_LABELS) as PixKeyType[]).map((kt) => (
                    <option key={kt} value={kt}>
                      {PIX_KEY_TYPE_LABELS[kt]}
                    </option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-2 lg:col-span-3">
                <label className="block text-xs font-semibold mb-1">Chave Pix *</label>
                <input
                  type="text"
                  disabled={!canEditConfig}
                  value={pixKey}
                  onChange={(e) => setPixKey(e.target.value)}
                  placeholder="Ex.: 12.345.678/0001-99 ou contato@sualoja.com.br"
                  className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-sm font-mono"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold mb-1">
                  Nome do favorecido (titular da conta) *
                </label>
                <input
                  type="text"
                  disabled={!canEditConfig}
                  value={beneficiaryName}
                  onChange={(e) => setBeneficiaryName(e.target.value)}
                  placeholder="Nome exibido no app do banco do cliente"
                  className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-sm"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold mb-1">Cidade do favorecido</label>
                <input
                  type="text"
                  disabled={!canEditConfig}
                  value={beneficiaryCity}
                  onChange={(e) => setBeneficiaryCity(e.target.value)}
                  placeholder="Ex.: São Paulo"
                  className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-sm"
                />
              </div>
            </div>

            <div className="grid sm:grid-cols-3 gap-3 pt-2 border-t border-stone-200 dark:border-stone-700">
              <div>
                <label className="block text-xs font-semibold mb-1">
                  Prazo para envio do comprovante (min)
                </label>
                <input
                  type="number"
                  min={5}
                  max={240}
                  disabled={!canEditConfig}
                  value={pixTimeoutMinutes}
                  onChange={(e) => setPixTimeoutMinutes(Number(e.target.value) || 30)}
                  className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-sm font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Ao expirar o prazo</label>
                <select
                  disabled={!canEditConfig}
                  value={pixTimeoutAction}
                  onChange={(e) => setPixTimeoutAction(e.target.value as PixTimeoutAction)}
                  className="w-full px-3 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-xs"
                >
                  <option value="auto_cancel">Cancelar automaticamente (devolve estoque/cupom)</option>
                  <option value="flag_only">Apenas sinalizar como não pago</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">
                  Liberação para a cozinha (KDS)
                </label>
                <select
                  disabled={!canEditConfig}
                  value={pixKitchenReleasePolicy}
                  onChange={(e) =>
                    setPixKitchenReleasePolicy(e.target.value as PixKitchenReleasePolicy)
                  }
                  className="w-full px-3 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-xs"
                >
                  <option value="after_payment">
                    Política A (padrão): só libera na cozinha após confirmar Pix
                  </option>
                  <option value="immediate_pending">
                    Política B: aparece na cozinha com aviso "pagamento pendente"
                  </option>
                </select>
              </div>
            </div>
          </div>
        )}

        {feedback && (
          <p
            className={`text-xs font-semibold ${
              feedback.type === 'ok' ? 'text-emerald-600' : 'text-red-600'
            }`}
          >
            {feedback.text}
          </p>
        )}

        {canEditConfig && (
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 px-5 py-3 min-h-[44px] rounded-xl bg-[#EA1D2C] text-white text-xs font-bold hover:bg-red-700 disabled:opacity-50"
            >
              <Save className="w-4 h-4" />
              {saving ? 'Salvando...' : 'Salvar configurações de pagamento'}
            </button>
          </div>
        )}
      </form>

      {/* Daily Bank Statement Manual Reconciliation */}
      <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-display text-base font-bold flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-600" />
              Conciliação diária de Pix com extrato bancário
            </h3>
            <p className="text-xs text-stone-500">
              Marque cada pedido Pix após bater o valor no extrato do banco.
            </p>
          </div>
          <input
            type="date"
            value={reconcileDate}
            onChange={(e) => setReconcileDate(e.target.value)}
            className="px-3 py-2 min-h-[40px] rounded-xl border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-950 text-xs font-mono"
          />
        </div>

        {reconciliationOrders.length === 0 ? (
          <p className="text-xs text-stone-500 py-6 text-center">
            Nenhum pedido Pix registrado em {reconcileDate}.
          </p>
        ) : (
          <div className="overflow-x-auto mobile-table-scroll">
            <table className="w-full text-xs text-left min-w-[580px]">
              <thead>
                <tr className="border-b border-stone-200 dark:border-stone-800 text-stone-500">
                  <th className="py-2 pr-3">Pedido</th>
                  <th className="py-2 pr-3">Cliente</th>
                  <th className="py-2 pr-3">Valor</th>
                  <th className="py-2 pr-3">Status Pix</th>
                  <th className="py-2 pr-3">Confirmado por / Ref.</th>
                  <th className="py-2 text-right">Conferido no extrato</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100 dark:divide-stone-800">
                {reconciliationOrders.map((o) => {
                  const st = normalizePaymentStatus(o.paymentStatus);
                  const cents = o.financialSnapshot?.totalCents ?? reaisToCents(o.total);
                  return (
                    <tr key={o.id}>
                      <td className="py-2.5 pr-3 font-mono font-bold">#{o.orderNumber}</td>
                      <td className="py-2.5 pr-3">{o.customerDisplayName}</td>
                      <td className="py-2.5 pr-3 font-mono font-bold tabular-nums">
                        {formatCentsBRL(cents)}
                      </td>
                      <td className="py-2.5 pr-3">
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-semibold ${
                            st === 'pago'
                              ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                              : st === 'aguardando_comprovante'
                                ? 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300'
                                : 'bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300'
                          }`}
                        >
                          {st === 'pago' ? (
                            <CheckCircle2 className="w-3 h-3" />
                          ) : st === 'aguardando_comprovante' ? (
                            <Clock className="w-3 h-3" />
                          ) : (
                            <XCircle className="w-3 h-3" />
                          )}
                          {PAYMENT_STATUS_LABELS[st]}
                        </span>
                      </td>
                      <td className="py-2.5 pr-3 text-stone-500">
                        {o.paymentConfirmedByName ? (
                          <span>
                            {o.paymentConfirmedByName}
                            {o.paymentConfirmationNote ? ` · ${o.paymentConfirmationNote}` : ''}
                          </span>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="py-2.5 text-right">
                        <button
                          type="button"
                          disabled={!canConfirmPayments || st !== 'pago' || reconcilingId === o.id}
                          onClick={() => void handleToggleReconciled(o)}
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-semibold disabled:opacity-40 ${
                            o.paymentReconciled
                              ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                              : 'border-stone-200 dark:border-stone-700'
                          }`}
                        >
                          {o.paymentReconciled ? (
                            <>
                              <Check className="w-3.5 h-3.5" />
                              Conferido
                            </>
                          ) : (
                            'Marcar conferido'
                          )}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        <div className="p-3 rounded-2xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 text-[11px] text-amber-900 dark:text-amber-200 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600" />
          <span>
            Dica antifraude: sempre confira o crédito no aplicativo do banco antes de confirmar o pagamento. Prints de comprovante podem ser adulterados.
          </span>
        </div>
      </div>
    </div>
  );
}
