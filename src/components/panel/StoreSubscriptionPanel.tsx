import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import {
  AlertTriangle,
  BellRing,
  CalendarClock,
  Check,
  CheckCircle2,
  Copy,
  CreditCard,
  Gift,
  MessageCircle,
  Receipt,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { formatCentsBRL } from '../../lib/money';
import {
  buildInvoiceProofWhatsAppLink,
  generateStaticPixBrCode,
  PIX_KEY_TYPE_LABELS,
} from '../../lib/pixEmv';
import {
  getPlatformGlobalConfig,
  listPlatformInvoices,
  notifyInvoiceProofSent,
} from '../../lib/platformMasterService';
import {
  DEFAULT_PLATFORM_GLOBAL_CONFIG,
  resolveStoreDueDateForPeriod,
  resolveStoreMonthlyCharge,
} from '../../lib/subscriptionEngine';
import {
  PlatformGlobalConfig,
  PlatformInvoice,
  Store,
} from '../../types/domain';

interface StoreSubscriptionPanelProps {
  store: Store;
  onStoreUpdated?: () => Promise<void>;
}

const SUBSCRIPTION_STATUS_META: Record<
  string,
  { label: string; badgeClass: string; description: string }
> = {
  active: {
    label: 'Em dia',
    badgeClass: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300',
    description: 'Assinatura ativa com acesso completo a todos os módulos da plataforma.',
  },
  trial: {
    label: 'Período de teste',
    badgeClass: 'bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300',
    description: 'Aproveite todos os módulos liberados sem cobrança durante seu período de teste.',
  },
  grace_period: {
    label: 'Em carência (fatura vencida)',
    badgeClass: 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300',
    description: 'Regularize sua fatura via Pix para evitar o bloqueio temporário da loja.',
  },
  blocked: {
    label: 'Bloqueada por atraso',
    badgeClass: 'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300',
    description: 'Loja pública pausada e painel restrito à Assinatura até confirmação do pagamento.',
  },
  exempt: {
    label: 'Isenta / Cortesia',
    badgeClass: 'bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-300',
    description: 'Estabelecimento com isenção de mensalidade concedida pela administração.',
  },
};

export function StoreSubscriptionPanel({ store }: StoreSubscriptionPanelProps) {
  const [globalCfg, setGlobalCfg] = useState<PlatformGlobalConfig>(DEFAULT_PLATFORM_GLOBAL_CONFIG);
  const [invoices, setInvoices] = useState<PlatformInvoice[]>([]);
  const [loading, setLoading] = useState(true);
  const [notifyingInvoiceId, setNotifyingInvoiceId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [cfg, invList] = await Promise.all([
        getPlatformGlobalConfig(),
        listPlatformInvoices(store.id),
      ]);
      setGlobalCfg(cfg);
      setInvoices(invList);
    } finally {
      setLoading(false);
    }
  }, [store.id]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const nowMs = Date.now();
  const effectiveCharge = useMemo(
    () => resolveStoreMonthlyCharge(store, globalCfg, nowMs),
    [store, globalCfg, nowMs]
  );

  const subStatus = store.subscriptionStatus || 'active';
  const statusMeta = SUBSCRIPTION_STATUS_META[subStatus] || SUBSCRIPTION_STATUS_META.active;
  const trialEndsAt = store.subscription?.trialEndsAt ?? store.trialEndsAt;
  const billingDay = store.subscription?.billingDay ?? 10;

  const openInvoices = useMemo(
    () => invoices.filter((i) => i.status === 'aberta' || i.status === 'vencida'),
    [invoices]
  );

  const nextDueLabel = useMemo(() => {
    if (effectiveCharge.source === 'exempt') return 'Isenta de cobrança';
    if (effectiveCharge.source === 'trial' && trialEndsAt) {
      return `Após teste (${new Date(trialEndsAt).toLocaleDateString('pt-BR')})`;
    }
    if (openInvoices.length > 0) {
      const earliest = [...openInvoices].sort((a, b) => a.dueAt - b.dueAt)[0];
      return new Date(earliest.dueAt).toLocaleDateString('pt-BR');
    }
    const d = new Date();
    const nextMonth = new Date(d.getFullYear(), d.getMonth() + 1, 1);
    const nextKey = `${nextMonth.getFullYear()}-${String(nextMonth.getMonth() + 1).padStart(2, '0')}`;
    const { dueAt } = resolveStoreDueDateForPeriod(nextKey, billingDay);
    return new Date(dueAt).toLocaleDateString('pt-BR');
  }, [billingDay, effectiveCharge.source, openInvoices, trialEndsAt]);

  const handleNotifyInvoiceProof = async (inv: PlatformInvoice) => {
    setNotifyingInvoiceId(inv.id);
    setFeedback(null);
    try {
      await notifyInvoiceProofSent(inv.id);
      await loadData();
      setFeedback({
        type: 'ok',
        text: `Aviso de comprovante enviado ao Master para a fatura ${inv.periodKey}. A liberação acontece imediatamente após conferência bancária.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Erro ao avisar envio do comprovante.',
      });
    } finally {
      setNotifyingInvoiceId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Delinquency Banner */}
      {(subStatus === 'grace_period' || subStatus === 'blocked') && (
        <div
          className={`p-5 rounded-3xl border flex items-start gap-3 ${
            subStatus === 'blocked'
              ? 'bg-red-50 dark:bg-red-950/40 border-red-300 dark:border-red-800 text-red-900 dark:text-red-200'
              : 'bg-amber-50 dark:bg-amber-950/40 border-amber-300 dark:border-amber-800 text-amber-900 dark:text-amber-200'
          }`}
        >
          <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" />
          <div className="space-y-1 text-xs">
            <p className="font-bold text-sm">
              {subStatus === 'blocked'
                ? 'Loja bloqueada por mensalidade em atraso'
                : `Fatura vencida — período de carência ativo${
                    store.overdueDays ? ` (${store.overdueDays} dia(s) em atraso)` : ''
                  }`}
            </p>
            <p>
              Pague a fatura abaixo via Pix com o valor exato, envie o comprovante no WhatsApp da plataforma e toque em &ldquo;Já enviei o comprovante&rdquo;. Assim que o pagamento for confirmado pelo Master, o desbloqueio é imediato.
            </p>
          </div>
        </div>
      )}

      {/* Subscription Summary Card */}
      <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div className="w-12 h-12 rounded-2xl bg-red-50 dark:bg-red-950/40 text-[#EA1D2C] flex items-center justify-center shrink-0">
              {effectiveCharge.source === 'exempt' ? (
                <Gift className="w-5 h-5" />
              ) : (
                <CreditCard className="w-5 h-5" />
              )}
            </div>
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-display text-xl font-extrabold">Assinatura EntregaJá</h2>
                <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${statusMeta.badgeClass}`}>
                  {statusMeta.label}
                </span>
              </div>
              <p className="text-xs text-stone-600 dark:text-stone-400">{statusMeta.description}</p>
              <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 flex items-center gap-1.5 pt-0.5">
                <Sparkles className="w-3.5 h-3.5" />
                Uma única mensalidade, sem comissão por pedido · Todos os módulos liberados
              </p>
            </div>
          </div>

          <div className="text-left sm:text-right tabular-nums">
            <p className="text-[11px] font-semibold text-stone-500 uppercase">Valor mensal atual</p>
            <p className="font-mono text-2xl font-extrabold text-stone-900 dark:text-white">
              {formatCentsBRL(effectiveCharge.amountCents)}
              <span className="text-xs font-normal text-stone-500">/mês</span>
            </p>
            <p className="text-[11px] text-stone-500">{effectiveCharge.priceLabel}</p>
          </div>
        </div>

        <div className="grid sm:grid-cols-3 gap-3 pt-4 border-t border-stone-200 dark:border-stone-800 text-xs">
          <div className="p-3.5 rounded-2xl bg-stone-50 dark:bg-stone-800/40 border border-stone-200 dark:border-stone-800">
            <p className="text-stone-500 flex items-center gap-1.5">
              <CalendarClock className="w-3.5 h-3.5" />
              Próxima cobrança
            </p>
            <p className="font-mono text-sm font-bold mt-1">{nextDueLabel}</p>
            <p className="text-[11px] text-stone-500 mt-0.5">Vencimento todo dia {billingDay}</p>
          </div>

          <div className="p-3.5 rounded-2xl bg-stone-50 dark:bg-stone-800/40 border border-stone-200 dark:border-stone-800">
            <p className="text-stone-500 flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5" />
              Módulos e limites
            </p>
            <p className="font-bold text-sm mt-1">Tudo incluso e sem limites</p>
            <p className="text-[11px] text-stone-500 mt-0.5">
              Cardápio, KDS, entregadores, cupons, financeiro e aparência
            </p>
          </div>

          <div className="p-3.5 rounded-2xl bg-stone-50 dark:bg-stone-800/40 border border-stone-200 dark:border-stone-800">
            <p className="text-stone-500 flex items-center gap-1.5">
              <Receipt className="w-3.5 h-3.5" />
              Comissão sobre pedidos
            </p>
            <p className="font-mono text-sm font-bold text-emerald-700 dark:text-emerald-400 mt-1">
              0% (R$ 0,00)
            </p>
            <p className="text-[11px] text-stone-500 mt-0.5">
              100% das suas vendas ficam com a loja
            </p>
          </div>
        </div>

        {store.subscription?.customPriceCents != null &&
          effectiveCharge.source === 'custom' &&
          store.subscription.customPriceEndsAt && (
            <p className="text-xs text-sky-700 dark:text-sky-300 bg-sky-50 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-900 rounded-xl px-3.5 py-2.5">
              Condição especial ativa ({store.subscription.customPriceLabel || 'Preço personalizado'}) válida até{' '}
              <strong>
                {new Date(store.subscription.customPriceEndsAt).toLocaleDateString('pt-BR')}
              </strong>
              . Após essa data, aplica-se a mensalidade padrão vigente ({formatCentsBRL(globalCfg.mensalidadeCentavos)}).
            </p>
          )}

        {effectiveCharge.source === 'exempt' && store.subscription?.exemptReason && (
          <p className="text-xs text-violet-700 dark:text-violet-300 bg-violet-50 dark:bg-violet-950/30 border border-violet-200 dark:border-violet-900 rounded-xl px-3.5 py-2.5">
            Motivo da isenção: <strong>{store.subscription.exemptReason}</strong>
          </p>
        )}
      </div>

      {/* Invoices List + Platform Manual Pix */}
      <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-display text-base font-bold flex items-center gap-2">
              <Receipt className="w-4 h-4 text-[#EA1D2C]" />
              Faturas mensais (Pix manual para a plataforma)
            </h3>
            <p className="text-xs text-stone-500">
              Sem cartão cadastrado e sem renovação automática surpresa. Pague via Pix e envie o comprovante no WhatsApp.
            </p>
          </div>
          <span className="text-xs font-mono text-stone-500">
            {openInvoices.length} em aberto · {invoices.length} total
          </span>
        </div>

        {feedback && (
          <div
            className={`p-3.5 rounded-2xl border text-xs font-semibold ${
              feedback.type === 'ok'
                ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
                : 'bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-800 text-red-700 dark:text-red-300'
            }`}
          >
            {feedback.text}
          </div>
        )}

        {loading ? (
          <div className="h-24 rounded-2xl bg-stone-100 dark:bg-stone-800 animate-pulse" />
        ) : invoices.length === 0 ? (
          <div className="p-6 rounded-2xl bg-stone-50 dark:bg-stone-800/40 border border-stone-200 dark:border-stone-800 text-center space-y-1">
            <p className="text-sm font-bold">Nenhuma fatura gerada até o momento</p>
            <p className="text-xs text-stone-500">
              {effectiveCharge.source === 'trial'
                ? 'Sua loja está em período de teste grátis. A primeira fatura será gerada após o fim do teste.'
                : 'Assim que a fatura da competência mensal for gerada, ela aparecerá aqui com QR Code Pix.'}
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {invoices.map((inv) => {
              const amountCents = inv.amountCents ?? inv.totalDueCents;
              const isOpen = inv.status === 'aberta' || inv.status === 'vencida';
              let invBrCode = '';
              if (isOpen && amountCents > 0 && globalCfg.platformPixKey) {
                try {
                  invBrCode = generateStaticPixBrCode({
                    pixKey: globalCfg.platformPixKey,
                    pixKeyType: globalCfg.platformPixKeyType,
                    beneficiaryName: globalCfg.platformPixBeneficiary || 'ENTREGAJA',
                    city: globalCfg.platformPixCity || 'SAO PAULO',
                    amountCents,
                    txid: `FAT${inv.periodKey.replace('-', '')}`,
                  });
                } catch {
                  invBrCode = '';
                }
              }

              const waLink = buildInvoiceProofWhatsAppLink({
                masterWhatsapp: globalCfg.platformWhatsapp,
                storeName: store.name,
                periodKey: inv.periodKey,
                totalDueCents: amountCents,
                invoiceId: inv.id,
              });

              return (
                <div
                  key={inv.id}
                  className={`p-5 rounded-2xl border space-y-4 ${
                    inv.status === 'vencida'
                      ? 'border-red-300 dark:border-red-800 bg-red-50/40 dark:bg-red-950/20'
                      : inv.status === 'paga'
                        ? 'border-emerald-200 dark:border-emerald-900 bg-emerald-50/30 dark:bg-emerald-950/10'
                        : inv.status === 'isenta'
                          ? 'border-violet-200 dark:border-violet-900 bg-violet-50/30 dark:bg-violet-950/10'
                          : 'border-stone-200 dark:border-stone-700'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <p className="text-xs font-mono font-bold text-stone-500">
                        Competência {inv.periodKey} · Vencimento{' '}
                        {new Date(inv.dueAt).toLocaleDateString('pt-BR')}
                      </p>
                      <p className="font-mono text-xl font-extrabold mt-0.5 tabular-nums">
                        {formatCentsBRL(amountCents)}
                      </p>
                      <p className="text-[11px] text-stone-500">
                        {inv.priceLabel || 'Mensalidade única EntregaJá (sem comissão por pedido)'}
                      </p>
                    </div>
                    <span
                      className={`px-3 py-1 rounded-full text-xs font-bold uppercase ${
                        inv.status === 'paga'
                          ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                          : inv.status === 'vencida'
                            ? 'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300'
                            : inv.status === 'isenta'
                              ? 'bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-300'
                              : 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
                      }`}
                    >
                      {inv.status}
                    </span>
                  </div>

                  {isOpen && amountCents > 0 && (
                    <div className="grid md:grid-cols-[152px_1fr] gap-4 pt-3 border-t border-stone-200 dark:border-stone-800 items-center">
                      {invBrCode && (
                        <div className="bg-white p-2.5 rounded-xl border border-stone-200 mx-auto">
                          <QRCodeSVG value={invBrCode} size={128} level="M" />
                        </div>
                      )}
                      <div className="space-y-3 text-xs">
                        <div className="space-y-1">
                          <p className="font-semibold text-stone-600 dark:text-stone-300">
                            Pix da plataforma ({PIX_KEY_TYPE_LABELS[globalCfg.platformPixKeyType]}) ·{' '}
                            {globalCfg.platformPixBeneficiary}
                          </p>
                          <p className="text-[11px] text-stone-500">
                            Chave: <span className="font-mono font-bold">{globalCfg.platformPixKey}</span> · Valor exato:{' '}
                            <strong className="font-mono">{formatCentsBRL(amountCents)}</strong>
                          </p>
                          <div className="flex items-center gap-2 pt-1">
                            <code className="flex-1 px-3 py-2 rounded-xl bg-stone-100 dark:bg-stone-800 font-mono text-[11px] truncate">
                              {invBrCode || globalCfg.platformPixKey}
                            </code>
                            <button
                              type="button"
                              onClick={async () => {
                                await navigator.clipboard
                                  .writeText(invBrCode || globalCfg.platformPixKey)
                                  .catch(() => {});
                                setCopiedId(inv.id);
                                setTimeout(() => setCopiedId(null), 2000);
                              }}
                              className="px-3 py-2 min-h-[38px] rounded-xl bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 font-bold inline-flex items-center gap-1 shrink-0"
                            >
                              {copiedId === inv.id ? (
                                <Check className="w-3.5 h-3.5 text-emerald-400" />
                              ) : (
                                <Copy className="w-3.5 h-3.5" />
                              )}
                              {copiedId === inv.id ? 'Copiado!' : 'Pix copia e cola'}
                            </button>
                          </div>
                        </div>

                        <div className="flex flex-wrap gap-2">
                          <a
                            href={waLink}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 px-4 py-2.5 min-h-[40px] rounded-xl bg-emerald-600 text-white font-bold hover:bg-emerald-700"
                          >
                            <MessageCircle className="w-4 h-4" />
                            Enviar comprovante no WhatsApp
                          </a>
                          <button
                            type="button"
                            disabled={notifyingInvoiceId === inv.id || Boolean(inv.proofNotifiedAt)}
                            onClick={() => void handleNotifyInvoiceProof(inv)}
                            className="inline-flex items-center gap-1.5 px-4 py-2.5 min-h-[40px] rounded-xl border border-stone-200 dark:border-stone-700 font-bold disabled:opacity-60"
                          >
                            <BellRing className="w-4 h-4" />
                            {inv.proofNotifiedAt
                              ? 'Comprovante avisado — aguardando conferência'
                              : notifyingInvoiceId === inv.id
                                ? 'Avisando...'
                                : 'Já enviei o comprovante'}
                          </button>
                        </div>
                      </div>
                    </div>
                  )}

                  {inv.status === 'paga' && inv.paidAt && (
                    <p className="text-[11px] text-emerald-700 dark:text-emerald-400 flex items-center gap-1.5">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Confirmada em {new Date(inv.paidAt).toLocaleDateString('pt-BR')}
                      {inv.confirmedByName ? ` por ${inv.confirmedByName}` : ''}
                      {inv.confirmationNote ? ` · ${inv.confirmationNote}` : ''}
                    </p>
                  )}

                  {inv.status === 'isenta' && (
                    <p className="text-[11px] text-violet-700 dark:text-violet-300 flex items-center gap-1.5">
                      <Gift className="w-3.5 h-3.5" />
                      {inv.exemptReason || inv.priceLabel || 'Competência isenta de cobrança.'}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
