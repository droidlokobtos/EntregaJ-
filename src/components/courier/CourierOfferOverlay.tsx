import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Clock,
  DollarSign,
  Lock,
  MapPin,
  Navigation,
  Volume2,
  X,
} from 'lucide-react';
import { respondDispatchOffer } from '../../lib/dispatchService';
import { isAudioContextUnlocked, playAlertSound, unlockAudioContext } from '../../lib/soundAlerts';
import { formatCurrencyBRL } from '../../lib/validators';
import { DispatchOffer, PaymentMethod } from '../../types/domain';

interface CourierOfferOverlayProps {
  offer: DispatchOffer;
  courierUid: string;
  onResolved?: (accepted: boolean, orderId: string) => void;
}

const PAYMENT_SHORT: Record<PaymentMethod, string> = {
  PIX_MANUAL: 'Pix (direto p/ loja)',
  DINHEIRO: 'Dinheiro na entrega',
  CARTAO_NA_ENTREGA: 'Cartão na entrega',
};

const REFUSAL_REASONS = [
  'Muito longe no momento',
  'Trânsito / região difícil',
  'Fazendo pausa / encerrando turno',
  'Problema com veículo',
];

export function CourierOfferOverlay({
  offer,
  courierUid,
  onResolved,
}: CourierOfferOverlayProps) {
  const [secondsLeft, setSecondsLeft] = useState(() =>
    Math.max(0, Math.ceil((offer.expiresAt - Date.now()) / 1000))
  );
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [refuseReason, setRefuseReason] = useState('');
  const [showRefuseOptions, setShowRefuseOptions] = useState(false);
  const [soundLocked, setSoundLocked] = useState(() => !isAudioContextUnlocked());
  const expiredFiredRef = useRef(false);

  // Sound + vibrate + Notification loop while pending
  useEffect(() => {
    expiredFiredRef.current = false;
    setSecondsLeft(Math.max(0, Math.ceil((offer.expiresAt - Date.now()) / 1000)));
    setErrorMsg('');
    setShowRefuseOptions(false);

    const triggerAlert = async () => {
      const ok = await playAlertSound('new_order', 0.9);
      setSoundLocked(!ok);
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        try {
          navigator.vibrate([300, 140, 300]);
        } catch {
          // ignore
        }
      }
    };

    void triggerAlert();
    if (
      typeof Notification !== 'undefined' &&
      Notification.permission === 'granted' &&
      document.hidden
    ) {
      try {
        new Notification(`Nova corrida #${offer.orderNumber} — ${offer.storeName}`, {
          body: `${offer.deliveryNeighborhood} · Ganho ${formatCurrencyBRL(offer.payoutAmount)}`,
        });
      } catch {
        // ignore
      }
    }

    const soundInterval = window.setInterval(() => {
      void triggerAlert();
    }, 3600);

    return () => window.clearInterval(soundInterval);
  }, [offer.id, offer.expiresAt, offer.orderNumber, offer.storeName, offer.deliveryNeighborhood, offer.payoutAmount]);

  // Countdown tick & automatic expiration
  useEffect(() => {
    const timer = window.setInterval(() => {
      const left = Math.max(0, Math.ceil((offer.expiresAt - Date.now()) / 1000));
      setSecondsLeft(left);
      if (left <= 0 && !expiredFiredRef.current) {
        expiredFiredRef.current = true;
        void respondDispatchOffer({
          offerId: offer.id,
          courierUid,
          action: 'EXPIRADA',
          reason: 'Tempo esgotado sem resposta',
        })
          .then((res) => onResolved?.(res.accepted, res.orderId))
          .catch(() => {});
      }
    }, 500);

    return () => window.clearInterval(timer);
  }, [offer.id, offer.expiresAt, courierUid, onResolved]);

  const handleUnlockSound = async () => {
    const ok = await unlockAudioContext();
    setSoundLocked(!ok);
    if (ok) {
      await playAlertSound('new_order', 0.9);
    }
  };

  const handleAccept = async () => {
    setBusy(true);
    setErrorMsg('');
    try {
      const res = await respondDispatchOffer({
        offerId: offer.id,
        courierUid,
        action: 'ACEITA',
      });
      onResolved?.(res.accepted, res.orderId);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Não foi possível aceitar a corrida.');
    } finally {
      setBusy(false);
    }
  };

  const handleRefuse = async (reasonText?: string) => {
    setBusy(true);
    setErrorMsg('');
    try {
      const res = await respondDispatchOffer({
        offerId: offer.id,
        courierUid,
        action: 'RECUSADA',
        reason: reasonText || refuseReason || 'Recusada pelo entregador',
      });
      onResolved?.(res.accepted, res.orderId);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao recusar corrida.');
    } finally {
      setBusy(false);
    }
  };

  const totalWindowSec = 30;
  const progressPct = Math.min(100, Math.max(0, Math.round((secondsLeft / totalWindowSec) * 100)));

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Nova corrida disponível"
      className="fixed inset-0 z-50 bg-stone-950/90 backdrop-blur-xs flex items-end sm:items-center justify-center p-3 sm:p-6 max-md:p-0"
    >
      <div className="w-full max-w-md max-md:max-w-none max-md:h-[100dvh] max-md:rounded-none max-md:flex max-md:flex-col bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl overflow-hidden shadow-2xl">
        {/* Header countdown */}
        <div className="bg-[#EA1D2C] text-white px-5 py-4 max-md:pt-[calc(1rem+env(safe-area-inset-top,0px))] space-y-2 shrink-0">
          <div className="flex items-center justify-between gap-3">
            <div>
              <span className="text-[11px] font-bold uppercase tracking-wider opacity-90">
                Nova oferta de entrega · Rodada {offer.round}
              </span>
              <h2 className="font-display text-xl font-extrabold">
                Pedido #{offer.orderNumber}
              </h2>
            </div>
            <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-black/25 font-mono text-lg font-extrabold tabular-nums">
              <Clock className="w-4 h-4" />
              {secondsLeft}s
            </div>
          </div>
          <div className="w-full h-1.5 rounded-full bg-white/30 overflow-hidden">
            <div
              className="h-full bg-white transition-all duration-300"
              style={{ width: `${progressPct}%` }}
            />
          </div>
        </div>

        <div className="p-5 max-md:p-4 max-md:flex-1 max-md:overflow-y-auto max-md:flex max-md:flex-col max-md:justify-between max-md:pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))] space-y-4">
          {soundLocked && (
            <button
              type="button"
              onClick={handleUnlockSound}
              className="w-full px-3 py-2.5 min-h-[44px] rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 text-amber-900 dark:text-amber-200 text-xs font-semibold flex items-center justify-center gap-2"
            >
              <Volume2 className="w-4 h-4" />
              Ativar alerta sonoro neste aparelho
            </button>
          )}

          {/* Payout & Distance */}
          <div className="grid grid-cols-2 gap-3">
            <div className="p-3.5 rounded-2xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900">
              <p className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 flex items-center gap-1">
                <DollarSign className="w-3.5 h-3.5" /> Seu ganho
              </p>
              <p className="font-display text-2xl font-extrabold text-emerald-700 dark:text-emerald-300 tabular-nums mt-0.5">
                {formatCurrencyBRL(offer.payoutAmount)}
              </p>
            </div>
            <div className="p-3.5 rounded-2xl bg-stone-50 dark:bg-stone-800/70 border border-stone-200 dark:border-stone-700">
              <p className="text-[11px] font-semibold text-stone-500 flex items-center gap-1">
                <Navigation className="w-3.5 h-3.5" /> Distância aprox.
              </p>
              <p className="font-display text-2xl font-extrabold tabular-nums mt-0.5">
                {(offer.distanceKm ?? 2.5).toFixed(1)} km
              </p>
            </div>
          </div>

          {/* Route preview (Neighborhood only before accept!) */}
          <div className="space-y-2.5 p-3.5 rounded-2xl bg-stone-50 dark:bg-stone-800/50 border border-stone-200 dark:border-stone-700">
            <div className="flex items-start gap-2.5">
              <span className="w-2.5 h-2.5 rounded-full bg-amber-500 mt-1.5 shrink-0" />
              <div className="min-w-0">
                <p className="text-[11px] text-stone-500 font-semibold">Coleta na loja</p>
                <p className="text-sm font-bold truncate">{offer.storeName}</p>
                {offer.storeNeighborhood && (
                  <p className="text-xs text-stone-500 truncate">{offer.storeNeighborhood}</p>
                )}
              </div>
            </div>
            <div className="flex items-start gap-2.5 pt-2 border-t border-stone-200 dark:border-stone-700">
              <MapPin className="w-4 h-4 text-[#EA1D2C] mt-0.5 shrink-0" />
              <div className="min-w-0">
                <p className="text-[11px] text-stone-500 font-semibold">Bairro de entrega</p>
                <p className="text-sm font-bold">{offer.deliveryNeighborhood}</p>
                <p className="text-[11px] text-stone-500 flex items-center gap-1 mt-0.5">
                  <Lock className="w-3 h-3" />
                  Endereço completo liberado somente após aceitar
                </p>
              </div>
            </div>
          </div>

          {/* Payment & Collect */}
          <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-stone-100 dark:bg-stone-800 text-xs">
            <span className="text-stone-600 dark:text-stone-300">
              {PAYMENT_SHORT[offer.paymentMethod]}
            </span>
            <span className="font-bold tabular-nums">
              {offer.amountToCollect > 0
                ? `Cobrar ${formatCurrencyBRL(offer.amountToCollect)}`
                : 'Já pago (não cobrar)'}
            </span>
          </div>

          {showRefuseOptions && (
            <div className="space-y-2 p-3 rounded-2xl border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-800/40">
              <p className="text-xs font-semibold">Motivo da recusa (opcional):</p>
              <div className="flex flex-wrap gap-1.5">
                {REFUSAL_REASONS.map((reason) => (
                  <button
                    key={reason}
                    type="button"
                    onClick={() => handleRefuse(reason)}
                    disabled={busy}
                    className="px-2.5 py-1.5 min-h-[36px] max-md:min-h-[44px] rounded-lg border border-stone-300 dark:border-stone-600 bg-white dark:bg-stone-900 text-xs hover:border-[#EA1D2C]"
                  >
                    {reason}
                  </button>
                ))}
              </div>
              <div className="flex gap-2 pt-1">
                <input
                  type="text"
                  value={refuseReason}
                  onChange={(e) => setRefuseReason(e.target.value)}
                  placeholder="Outro motivo..."
                  className="flex-1 px-3 py-2 min-h-[40px] max-md:min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-xs"
                />
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleRefuse()}
                  className="px-3.5 py-2 min-h-[40px] max-md:min-h-[44px] rounded-xl bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 text-xs font-bold"
                >
                  Confirmar recusa
                </button>
              </div>
            </div>
          )}

          {errorMsg && (
            <div className="p-2.5 rounded-xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Action buttons */}
          <div className="grid grid-cols-5 gap-2.5 pt-1">
            <button
              type="button"
              disabled={busy}
              onClick={() => (showRefuseOptions ? handleRefuse() : setShowRefuseOptions(true))}
              className="col-span-2 py-3.5 min-h-[54px] rounded-2xl border border-stone-300 dark:border-stone-700 hover:bg-stone-100 dark:hover:bg-stone-800 text-sm font-bold flex items-center justify-center gap-1.5"
            >
              <X className="w-4 h-4" />
              Recusar
            </button>
            <button
              type="button"
              disabled={busy || secondsLeft <= 0}
              onClick={handleAccept}
              className="col-span-3 py-3.5 min-h-[54px] rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-extrabold flex items-center justify-center gap-2 disabled:opacity-50"
            >
              <Check className="w-5 h-5" />
              {busy ? 'Aceitando...' : 'ACEITAR CORRIDA'}
            </button>
          </div>

          <p className="text-[11px] text-center text-stone-500">
            Recusar ou deixar expirar envia a corrida ao próximo da fila e reposiciona você ao fim da fila.
          </p>
        </div>
      </div>
    </div>
  );
}
