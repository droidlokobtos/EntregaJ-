import React, { useEffect, useMemo, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import {
  AlertTriangle,
  BellRing,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  MessageCircle,
  QrCode,
  ShieldAlert,
  XCircle,
} from 'lucide-react';
import { formatCentsBRL, reaisToCents } from '../lib/money';
import {
  buildPixProofWhatsAppLink,
  buildPixProofWhatsAppMessage,
  generateStaticPixBrCode,
  PIX_KEY_TYPE_LABELS,
} from '../lib/pixEmv';
import { notifyCustomerPixProofSent } from '../lib/pixPaymentService';
import { Order, Store } from '../types/domain';

interface PixManualPaymentCardProps {
  order: Order;
  store?: Store | null;
  customerPhone?: string;
}

export function PixManualPaymentCard({
  order,
  store,
  customerPhone,
}: PixManualPaymentCardProps) {
  const [copiedKey, setCopiedKey] = useState(false);
  const [copiedBrCode, setCopiedBrCode] = useState(false);
  const [copiedMsg, setCopiedMsg] = useState(false);
  const [notifying, setNotifying] = useState(false);
  const [notifiedLocal, setNotifiedLocal] = useState(Boolean(order.pixProofNotifiedAt));
  const [notifyError, setNotifyError] = useState('');
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    setNotifiedLocal(Boolean(order.pixProofNotifiedAt));
  }, [order.pixProofNotifiedAt]);

  useEffect(() => {
    if (order.paymentStatus !== 'aguardando_comprovante' || !order.pixExpiresAt) return;
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [order.paymentStatus, order.pixExpiresAt]);

  const payCfg = store?.paymentConfig;
  const pixKey = payCfg?.pixKey?.trim() || '';
  const pixKeyType = payCfg?.pixKeyType || 'aleatoria';
  const beneficiaryName = payCfg?.pixBeneficiaryName?.trim() || store?.name || order.storeName;
  const beneficiaryCity = payCfg?.pixCity?.trim() || store?.city || 'SAO PAULO';
  const totalCents = order.financialSnapshot?.totalCents ?? reaisToCents(order.total);
  const trackingUrl =
    typeof window !== 'undefined' ? `${window.location.origin}/pedido/${order.id}` : `/pedido/${order.id}`;

  const brCode = useMemo(() => {
    if (!pixKey) return '';
    try {
      return generateStaticPixBrCode({
        pixKey,
        pixKeyType,
        beneficiaryName,
        city: beneficiaryCity,
        amountCents: totalCents,
        txid: `EJ${order.orderNumber}`,
      });
    } catch {
      return '';
    }
  }, [pixKey, pixKeyType, beneficiaryName, beneficiaryCity, totalCents, order.orderNumber]);

  const proofMessage = useMemo(
    () =>
      buildPixProofWhatsAppMessage({
        order,
        customerName: order.customerDisplayName || customerPhone || 'Cliente',
        trackingUrl,
      }),
    [order, customerPhone, trackingUrl]
  );

  const whatsappUrl = useMemo(
    () =>
      buildPixProofWhatsAppLink({
        storeWhatsapp: order.storeWhatsapp || store?.whatsapp || '',
        order,
        customerName: order.customerDisplayName || customerPhone || 'Cliente',
        trackingUrl,
      }),
    [order, store?.whatsapp, customerPhone, trackingUrl]
  );

  const remainingMs = order.pixExpiresAt ? order.pixExpiresAt - nowMs : null;
  const isExpired = typeof remainingMs === 'number' && remainingMs <= 0;
  const formattedCountdown = useMemo(() => {
    if (remainingMs === null) return null;
    if (remainingMs <= 0) return '00:00';
    const totalSec = Math.floor(remainingMs / 1000);
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }, [remainingMs]);

  const copyText = async (text: string, setter: (v: boolean) => void) => {
    try {
      await navigator.clipboard.writeText(text);
      setter(true);
      setTimeout(() => setter(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleNotifyProofSent = async () => {
    if (notifying) return;
    setNotifyError('');
    setNotifying(true);
    try {
      await notifyCustomerPixProofSent(order.id);
      setNotifiedLocal(true);
    } catch (err) {
      setNotifyError(
        err instanceof Error ? err.message : 'Não foi possível avisar a loja agora.'
      );
    } finally {
      setNotifying(false);
    }
  };

  if (order.paymentStatus === 'pago') {
    return (
      <div className="bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 rounded-3xl p-5 flex items-start gap-3">
        <CheckCircle2 className="w-6 h-6 text-emerald-600 shrink-0 mt-0.5" />
        <div className="space-y-1">
          <p className="text-sm font-bold text-emerald-900 dark:text-emerald-200">
            Pagamento Pix confirmado pela loja
          </p>
          <p className="text-xs text-emerald-800/80 dark:text-emerald-300/80">
            Valor confirmado: <strong className="font-mono">{formatCentsBRL(totalCents)}</strong>
            {order.paymentConfirmedAt
              ? ` · em ${new Date(order.paymentConfirmedAt).toLocaleTimeString('pt-BR', {
                  hour: '2-digit',
                  minute: '2-digit',
                })}`
              : ''}
            {order.paymentConfirmedByName ? ` por ${order.paymentConfirmedByName}` : ''}.
          </p>
        </div>
      </div>
    );
  }

  if (order.paymentStatus === 'estornado') {
    return (
      <div className="bg-purple-50 dark:bg-purple-950/30 border border-purple-200 dark:border-purple-800 rounded-3xl p-5 flex items-start gap-3">
        <ShieldAlert className="w-6 h-6 text-purple-600 shrink-0 mt-0.5" />
        <div className="space-y-1">
          <p className="text-sm font-bold text-purple-900 dark:text-purple-200">
            Pagamento Pix estornado
          </p>
          <p className="text-xs text-purple-800/80 dark:text-purple-300/80">
            A loja registrou a devolução deste pagamento Pix. Em caso de dúvida, fale pelo WhatsApp da loja.
          </p>
        </div>
      </div>
    );
  }

  if (order.paymentStatus === 'nao_pago' || order.status === 'CANCELADO') {
    return (
      <div className="bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-800 rounded-3xl p-5 flex items-start gap-3">
        <XCircle className="w-6 h-6 text-red-600 shrink-0 mt-0.5" />
        <div className="space-y-1">
          <p className="text-sm font-bold text-red-900 dark:text-red-200">
            Pagamento Pix não confirmado
          </p>
          <p className="text-xs text-red-800/80 dark:text-red-300/80">
            {order.cancelReason ||
              'O pagamento não foi confirmado dentro do prazo. Fale com a loja se você já realizou a transferência.'}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="bg-white dark:bg-stone-900 border-2 border-emerald-500/70 dark:border-emerald-700 rounded-3xl p-5 sm:p-6 space-y-5 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-11 h-11 rounded-2xl bg-emerald-50 dark:bg-emerald-950/50 text-emerald-600 flex items-center justify-center shrink-0">
            <QrCode className="w-6 h-6" />
          </div>
          <div>
            <p className="text-xs font-bold uppercase tracking-wide text-emerald-700 dark:text-emerald-400">
              Pague com Pix · Pedido #{order.orderNumber}
            </p>
            <h2 className="font-display text-2xl font-extrabold font-mono tabular-nums text-stone-900 dark:text-stone-100">
              {formatCentsBRL(totalCents)}
            </h2>
            <p className="text-xs text-stone-500 dark:text-stone-400">
              Favorecido: <strong>{beneficiaryName}</strong>
            </p>
          </div>
        </div>

        <div className="flex flex-col items-end max-md:items-start gap-1">
          <span
            className={`px-3 py-1 rounded-full text-xs font-bold inline-flex items-center gap-1.5 ${
              notifiedLocal
                ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
                : 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300'
            }`}
          >
            <Clock className="w-3.5 h-3.5" />
            {notifiedLocal
              ? 'Comprovante avisado · aguardando conferência'
              : 'Aguardando comprovante'}
          </span>
          {formattedCountdown && (
            <span
              className={`text-xs font-mono font-bold tabular-nums ${
                isExpired ? 'text-red-600' : 'text-stone-600 dark:text-stone-400'
              }`}
            >
              {isExpired ? 'Prazo expirado' : `Expira em ${formattedCountdown}`}
            </span>
          )}
        </div>
      </div>

      {isExpired && (
        <div className="p-3 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600" />
          <span>
            O prazo padrão do Pix expirou. Se já pagou, envie o comprovante no WhatsApp da loja imediatamente.
          </span>
        </div>
      )}

      {/* QR Code + Pix Key */}
      <div className="grid sm:grid-cols-[180px_1fr] gap-4 items-center p-4 rounded-2xl bg-stone-50 dark:bg-stone-800/60 border border-stone-200 dark:border-stone-700">
        {brCode ? (
          <div className="flex flex-col items-center gap-2 bg-white p-3 rounded-2xl border border-stone-200 mx-auto">
            <QRCodeSVG value={brCode} size={148} level="M" includeMargin={false} />
            <span className="text-[10px] font-semibold text-stone-500">
              QR Code Pix estático
            </span>
          </div>
        ) : (
          <div className="p-4 rounded-2xl bg-stone-100 dark:bg-stone-900 text-center text-xs text-stone-500">
            Use a chave Pix da loja abaixo
          </div>
        )}

        <div className="space-y-3 min-w-0">
          {pixKey ? (
            <div className="space-y-1.5">
              <p className="text-[11px] font-semibold text-stone-500 uppercase">
                Chave Pix ({PIX_KEY_TYPE_LABELS[pixKeyType] || pixKeyType})
              </p>
              <div className="flex items-center gap-2 max-md:flex-col max-md:items-stretch">
                <code className="flex-1 px-3 py-2 rounded-xl bg-white dark:bg-stone-950 border border-stone-200 dark:border-stone-700 text-xs font-mono truncate">
                  {pixKey}
                </code>
                <button
                  type="button"
                  onClick={() => void copyText(pixKey, setCopiedKey)}
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-2 min-h-[38px] max-md:min-h-[44px] rounded-xl bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 text-xs font-bold shrink-0"
                >
                  {copiedKey ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                  {copiedKey ? 'Copiada!' : 'Copiar chave'}
                </button>
              </div>
            </div>
          ) : (
            <p className="text-xs text-amber-700 dark:text-amber-300">
              Chave Pix não disponível no momento. Solicite pelo WhatsApp da loja.
            </p>
          )}

          {brCode && (
            <div className="space-y-1.5">
              <p className="text-[11px] font-semibold text-stone-500 uppercase">
                Pix Copia e Cola (valor exato preenchido)
              </p>
              <div className="flex items-center gap-2 max-md:flex-col max-md:items-stretch">
                <code className="flex-1 px-3 py-2 rounded-xl bg-white dark:bg-stone-950 border border-stone-200 dark:border-stone-700 text-[11px] font-mono truncate">
                  {brCode}
                </code>
                <button
                  type="button"
                  onClick={() => void copyText(brCode, setCopiedBrCode)}
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-2 min-h-[38px] max-md:min-h-[44px] rounded-xl border border-stone-300 dark:border-stone-600 bg-white dark:bg-stone-900 text-xs font-bold shrink-0"
                >
                  {copiedBrCode ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                  {copiedBrCode ? 'Copiado!' : 'Copiar código Pix'}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* 3-Step Guide */}
      <ol className="grid sm:grid-cols-3 gap-2.5 text-xs">
        <li className="p-3 rounded-2xl bg-stone-50 dark:bg-stone-800/50 border border-stone-200 dark:border-stone-700">
          <span className="font-mono font-extrabold text-emerald-600 block mb-0.5">Passo 1</span>
          Pague <strong>{formatCentsBRL(totalCents)}</strong> no app do seu banco usando o QR Code ou a chave acima.
        </li>
        <li className="p-3 rounded-2xl bg-stone-50 dark:bg-stone-800/50 border border-stone-200 dark:border-stone-700">
          <span className="font-mono font-extrabold text-emerald-600 block mb-0.5">Passo 2</span>
          Envie o comprovante no WhatsApp da loja usando o botão verde abaixo.
        </li>
        <li className="p-3 rounded-2xl bg-stone-50 dark:bg-stone-800/50 border border-stone-200 dark:border-stone-700">
          <span className="font-mono font-extrabold text-emerald-600 block mb-0.5">Passo 3</span>
          Toque em <strong>“Já enviei o comprovante”</strong> para alertar o caixa da loja.
        </li>
      </ol>

      {/* Primary WhatsApp CTA + Copy message */}
      <div className="flex flex-col sm:flex-row gap-2.5">
        <a
          href={whatsappUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="flex-1 inline-flex items-center justify-center gap-2 px-5 py-3.5 min-h-[48px] rounded-2xl bg-emerald-600 text-white text-sm font-extrabold hover:bg-emerald-700 shadow-sm"
        >
          <MessageCircle className="w-5 h-5" />
          Enviar comprovante no WhatsApp
        </a>
        <button
          type="button"
          onClick={() => void copyText(proofMessage, setCopiedMsg)}
          className="inline-flex items-center justify-center gap-2 px-4 py-3.5 min-h-[48px] rounded-2xl border border-stone-200 dark:border-stone-700 text-xs font-bold hover:bg-stone-50 dark:hover:bg-stone-800"
        >
          {copiedMsg ? <Check className="w-4 h-4 text-emerald-600" /> : <Copy className="w-4 h-4" />}
          {copiedMsg ? 'Mensagem copiada!' : 'Copiar mensagem'}
        </button>
      </div>

      {/* Advisory button "Já enviei o comprovante" */}
      <div className="pt-2 border-t border-stone-200 dark:border-stone-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="text-[11px] text-stone-500 dark:text-stone-400">
          <strong className="text-stone-700 dark:text-stone-300">Aviso importante:</strong> este botão apenas avisa a loja que você enviou o comprovante. A confirmação final acontece após a loja conferir o valor no extrato bancário.
        </div>
        <button
          type="button"
          disabled={notifying || notifiedLocal}
          onClick={() => void handleNotifyProofSent()}
          className={`max-md:w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[44px] rounded-xl text-xs font-bold shrink-0 transition-colors ${
            notifiedLocal
              ? 'bg-amber-100 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-700'
              : 'bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 hover:opacity-90'
          } disabled:opacity-75`}
        >
          <BellRing className="w-4 h-4" />
          {notifying
            ? 'Avisando loja...'
            : notifiedLocal
              ? 'Loja avisada! Aguardando confirmação'
              : 'Já enviei o comprovante'}
        </button>
      </div>

      {notifyError && <p className="text-xs font-semibold text-red-600">{notifyError}</p>}
    </div>
  );
}
