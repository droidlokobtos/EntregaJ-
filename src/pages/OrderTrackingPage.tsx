import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { AdvancedMarker, APIProvider, Map, Pin } from '@vis.gl/react-google-maps';
import { doc, getDoc, onSnapshot } from 'firebase/firestore';
import {
  ArrowLeft,
  Bike,
  CheckCircle2,
  Clock,
  Lock,
  MapPin,
  Maximize2,
  MessageCircle,
  PackageCheck,
  ShieldCheck,
  Star,
  Volume2,
  VolumeX,
  X,
  XCircle,
} from 'lucide-react';
import { PixManualPaymentCard } from '../components/PixManualPaymentCard';
import { useAuth } from '../contexts/AuthContext';
import { submitCourierRating } from '../lib/dispatchService';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { transitionOrderStatus } from '../lib/orderService';
import { ORDER_STATUS_META } from '../lib/orderStateMachine';
import {
  normalizePaymentMethod,
  normalizePaymentStatus,
  PAYMENT_METHOD_LABELS,
  PAYMENT_STATUS_LABELS,
} from '../lib/pixPaymentService';
import { playAlertSound, unlockAudioContext } from '../lib/soundAlerts';
import { formatCurrencyBRL, isValidId } from '../lib/validators';
import { buildWhatsAppLink } from '../lib/whatsapp';
import {
  CourierRating,
  DeliveryStage,
  Order,
  OrderPrivateCustomer,
  OrderStatus,
  Store,
} from '../types/domain';

const DELIVERY_STEPS: { key: OrderStatus; label: string; desc: string }[] = [
  { key: 'RECEBIDO', label: 'Pedido recebido', desc: 'Aguardando confirmação da loja' },
  { key: 'CONFIRMADO', label: 'Confirmado', desc: 'Loja aceitou seu pedido' },
  { key: 'EM_PREPARO', label: 'Em preparo', desc: 'Sua comida está sendo preparada' },
  { key: 'PRONTO', label: 'Pronto', desc: 'Embalado e pronto para envio' },
  { key: 'SAIU_PARA_ENTREGA', label: 'Saiu para entrega', desc: 'Entregador a caminho do endereço' },
  { key: 'ENTREGUE', label: 'Entregue', desc: 'Pedido concluído com sucesso' },
];

const PICKUP_STEPS: { key: OrderStatus; label: string; desc: string }[] = [
  { key: 'RECEBIDO', label: 'Pedido recebido', desc: 'Aguardando confirmação da loja' },
  { key: 'CONFIRMADO', label: 'Confirmado', desc: 'Loja aceitou seu pedido' },
  { key: 'EM_PREPARO', label: 'Em preparo', desc: 'Sua comida está sendo preparada' },
  { key: 'PRONTO', label: 'Pronto para retirada', desc: 'Pode retirar no balcão da loja' },
  { key: 'RETIRADO', label: 'Retirado', desc: 'Pedido retirado com sucesso' },
];

const STAGE_LABELS: Record<DeliveryStage, string> = {
  A_CAMINHO_LOJA: 'Entregador indo retirar na loja',
  CHEGUEI_LOJA: 'Entregador na loja retirando o pedido',
  COLETEI: 'Pedido coletado! Saindo para entrega',
  A_CAMINHO_CLIENTE: 'A caminho do seu endereço',
  CHEGUEI_CLIENTE: 'Entregador chegou ao local!',
  ENTREGUE: 'Entrega concluída',
};

export function OrderTrackingPage() {
  const { id } = useParams<{ id: string }>();
  const { firebaseUser, profile } = useAuth();
  const apiKey = import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined;
  const [mapsQuotaError, setMapsQuotaError] = useState(false);

  const [order, setOrder] = useState<Order | null>(null);
  const [store, setStore] = useState<Store | null>(null);
  const [privateInfo, setPrivateInfo] = useState<OrderPrivateCustomer | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);

  const [customerSoundOn, setCustomerSoundOn] = useState(false);
  const [mapExpandedMobile, setMapExpandedMobile] = useState(false);
  const [showCancelBox, setShowCancelBox] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelling, setCancelling] = useState(false);
  const [cancelError, setCancelError] = useState('');

  // Rating state
  const [existingRating, setExistingRating] = useState<CourierRating | null>(null);
  const [ratingStars, setRatingStars] = useState(5);
  const [ratingComment, setRatingComment] = useState('');
  const [ratingBusy, setRatingBusy] = useState(false);
  const [ratingSaved, setRatingSaved] = useState(false);

  const lastStatusRef = useRef<OrderStatus | null>(null);

  useEffect(() => {
    const onQuota = () => setMapsQuotaError(true);
    window.addEventListener('gmp-quota-exceeded', onQuota);
    return () => window.removeEventListener('gmp-quota-exceeded', onQuota);
  }, []);

  useEffect(() => {
    if (!id || !isValidId(id)) {
      setNotFound(true);
      setLoading(false);
      return;
    }

    setLoading(true);
    const unsub = onSnapshot(
      doc(db, 'orders', id),
      (snap) => {
        if (!snap.exists()) {
          setNotFound(true);
          setOrder(null);
        } else {
          const nextOrder = snap.data() as Order;
          if (
            lastStatusRef.current &&
            lastStatusRef.current !== nextOrder.status &&
            customerSoundOn
          ) {
            void playAlertSound('scheduled_waking', 0.75);
            if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
              try {
                navigator.vibrate([180, 90, 180]);
              } catch {
                // ignore
              }
            }
          }
          lastStatusRef.current = nextOrder.status;
          setNotFound(false);
          setOrder(nextOrder);
        }
        setLoading(false);
      },
      (error) => {
        setLoading(false);
        handleFirestoreError(error, OperationType.GET, `orders/${id}`);
      }
    );

    return unsub;
  }, [id, customerSoundOn]);

  useEffect(() => {
    if (!order?.storeId) return;
    getDoc(doc(db, 'stores', order.storeId))
      .then((snap) => {
        if (snap.exists()) setStore(snap.data() as Store);
      })
      .catch(() => {});
  }, [order?.storeId]);

  useEffect(() => {
    if (!id || !firebaseUser || !order) return;
    getDoc(doc(db, 'orders', id, 'private', 'customer'))
      .then((snap) => {
        if (snap.exists()) {
          setPrivateInfo(snap.data() as OrderPrivateCustomer);
        }
      })
      .catch(() => {});

    if (order.status === 'ENTREGUE' && order.courierId) {
      getDoc(doc(db, 'courierRatings', order.id))
        .then((snap) => {
          if (snap.exists()) {
            setExistingRating(snap.data() as CourierRating);
          }
        })
        .catch(() => {});
    }
  }, [id, firebaseUser, order]);

  const steps = useMemo(
    () => (order?.deliveryType === 'pickup' ? PICKUP_STEPS : DELIVERY_STEPS),
    [order?.deliveryType]
  );

  const handleToggleCustomerSound = async () => {
    if (!customerSoundOn) {
      await unlockAudioContext();
      await playAlertSound('system_alert', 0.6);
      setCustomerSoundOn(true);
    } else {
      setCustomerSoundOn(false);
    }
  };

  const handleCustomerCancel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!order || !firebaseUser) return;
    setCancelError('');
    if (cancelReason.trim().length < 3) {
      setCancelError('Informe o motivo do cancelamento (mínimo 3 caracteres).');
      return;
    }
    setCancelling(true);
    try {
      await transitionOrderStatus({
        order,
        nextStatus: 'CANCELADO',
        actorUid: firebaseUser.uid,
        actorName: profile?.displayName || order.customerDisplayName,
        cancelReason: cancelReason.trim(),
      });
      setShowCancelBox(false);
    } catch (err) {
      setCancelError(
        err instanceof Error
          ? err.message
          : 'Não foi possível cancelar o pedido (verifique se a loja já confirmou).'
      );
    } finally {
      setCancelling(false);
    }
  };

  const handleSubmitRating = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!order || !firebaseUser) return;
    setRatingBusy(true);
    try {
      await submitCourierRating({
        order,
        customerId: firebaseUser.uid,
        stars: ratingStars,
        comment: ratingComment,
      });
      setRatingSaved(true);
      setExistingRating({
        id: order.id,
        orderId: order.id,
        storeId: order.storeId,
        courierId: order.courierId!,
        customerId: firebaseUser.uid,
        stars: ratingStars,
        comment: ratingComment,
      });
    } finally {
      setRatingBusy(false);
    }
  };

  if (loading) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-8">
        <div className="h-64 rounded-3xl bg-stone-200 dark:bg-stone-800 animate-pulse" />
      </div>
    );
  }

  if (notFound || !order) {
    return (
      <div className="max-w-lg mx-auto px-4 py-16 text-center space-y-4">
        <PackageCheck className="w-10 h-10 text-stone-400 mx-auto" />
        <h1 className="font-display text-2xl font-bold">Pedido não encontrado</h1>
        <p className="text-sm text-stone-500">
          Verifique o código do pedido ou volte ao marketplace.
        </p>
        <Link
          to="/"
          className="inline-flex items-center gap-2 px-5 py-3 min-h-[44px] rounded-xl bg-[#EA1D2C] text-white text-sm font-semibold"
        >
          <ArrowLeft className="w-4 h-4" />
          Voltar ao marketplace
        </Link>
      </div>
    );
  }

  const currentIdx = steps.findIndex((s) => s.key === order.status);
  const isCancelled = order.status === 'CANCELADO';
  const canSelfCancel =
    Boolean(firebaseUser) &&
    order.customerId === firebaseUser?.uid &&
    order.status === 'RECEBIDO';

  const contactUrl = buildWhatsAppLink(
    order.storeWhatsapp,
    `Olá ${order.storeName}, gostaria de acompanhar meu pedido #${order.orderNumber} (${order.id}).`
  );

  const showCourierWhatsapp =
    order.status === 'SAIU_PARA_ENTREGA' && Boolean(order.courierPhone);
  const courierWhatsAppUrl = showCourierWhatsapp
    ? buildWhatsAppLink(
        order.courierPhone!,
        `Olá ${order.courierName || 'entregador'}, sou cliente do pedido #${order.orderNumber} (${order.storeName}).`
      )
    : '';

  const hasLiveGps =
    order.status === 'SAIU_PARA_ENTREGA' &&
    typeof order.courierLat === 'number' &&
    typeof order.courierLng === 'number';

  const etaClock = order.estimatedReadyAt
    ? new Date(order.estimatedReadyAt).toLocaleTimeString('pt-BR', {
        hour: '2-digit',
        minute: '2-digit',
      })
    : null;

  const canRateCourier =
    order.status === 'ENTREGUE' &&
    Boolean(order.courierId) &&
    Boolean(firebaseUser) &&
    order.customerId === firebaseUser?.uid &&
    !existingRating;

  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 py-6 space-y-6 pb-20">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          to={`/r/${order.storeSlug}`}
          className="inline-flex items-center gap-2 text-xs font-semibold text-stone-600 dark:text-stone-400"
        >
          <ArrowLeft className="w-4 h-4" />
          Voltar para {order.storeName}
        </Link>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleToggleCustomerSound()}
            className={`inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] max-md:min-h-[44px] rounded-xl border text-xs font-semibold ${
              customerSoundOn
                ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300'
                : 'border-stone-200 dark:border-stone-700 text-stone-600 dark:text-stone-300'
            }`}
          >
            {customerSoundOn ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
            {customerSoundOn ? 'Som ativo' : 'Avisar com som'}
          </button>

          <a
            href={contactUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] max-md:min-h-[44px] rounded-xl bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700"
          >
            <MessageCircle className="w-4 h-4" />
            WhatsApp loja
          </a>
        </div>
      </div>

      {/* Pix Manual Payment Panel */}
      {normalizePaymentMethod(order.paymentMethod) === 'PIX_MANUAL' && (
        <PixManualPaymentCard
          order={order}
          store={store}
          customerPhone={privateInfo?.customerPhone}
        />
      )}

      {/* Confirmation Code + Courier Card */}
      {order.deliveryType === 'delivery' && !isCancelled && (
        <div className="grid sm:grid-cols-2 gap-4">
          {order.confirmationCode && order.status !== 'ENTREGUE' && (
            <div className="bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-800 rounded-3xl p-5 flex items-center justify-between gap-4">
              <div>
                <p className="text-xs font-bold text-amber-900 dark:text-amber-200 flex items-center gap-1.5">
                  <Lock className="w-4 h-4" />
                  Código de entrega
                </p>
                <p className="text-[11px] text-amber-800/80 dark:text-amber-300/80 mt-0.5">
                  Informe este código ao entregador somente ao receber o pedido.
                </p>
              </div>
              <span className="font-mono text-2xl font-extrabold tracking-widest px-3.5 py-2 rounded-2xl bg-white dark:bg-stone-900 border border-amber-300 dark:border-amber-700 tabular-nums">
                {order.confirmationCode}
              </span>
            </div>
          )}

          {order.courierId && (
            <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-5 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-11 h-11 rounded-2xl bg-stone-100 dark:bg-stone-800 overflow-hidden flex items-center justify-center shrink-0">
                  {order.courierPhotoUrl ? (
                    <img
                      src={order.courierPhotoUrl}
                      alt={order.courierName || 'Entregador'}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <Bike className="w-5 h-5 text-[#EA1D2C]" />
                  )}
                </div>
                <div className="min-w-0">
                  <p className="text-[11px] text-stone-500 font-semibold">Entregador responsável</p>
                  <p className="text-sm font-bold truncate">{order.courierName || 'Entregador'}</p>
                  <p className="text-[11px] text-stone-500 truncate">
                    {(order.courierVehicle || 'moto').toUpperCase()}
                    {order.courierPlate ? ` · ${order.courierPlate}` : ''}
                    {order.deliveryStage ? ` · ${STAGE_LABELS[order.deliveryStage]}` : ''}
                  </p>
                </div>
              </div>

              {showCourierWhatsapp && (
                <a
                  href={courierWhatsAppUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-xl bg-emerald-600 text-white text-xs font-bold shrink-0"
                >
                  <MessageCircle className="w-4 h-4" />
                  WhatsApp
                </a>
              )}
            </div>
          )}
        </div>
      )}

      {/* Live Map during SAIU_PARA_ENTREGA */}
      {order.status === 'SAIU_PARA_ENTREGA' && (
        <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-base font-bold flex items-center gap-2">
              <Bike className="w-4 h-4 text-[#EA1D2C]" />
              Acompanhamento em tempo real
            </h2>
            <span className="text-[11px] text-stone-500 flex items-center gap-1">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
              GPS ativo só durante a rota
            </span>
          </div>

          {hasLiveGps && apiKey && !mapsQuotaError ? (
            <div
              className={
                mapExpandedMobile
                  ? 'fixed inset-0 z-50 bg-stone-950 flex flex-col h-[100dvh]'
                  : 'relative w-full h-56 max-md:h-[40dvh] rounded-2xl overflow-hidden border border-stone-200 dark:border-stone-700'
              }
            >
              {mapExpandedMobile && (
                <div className="px-4 py-3 pt-[calc(0.75rem+env(safe-area-inset-top,0px))] bg-stone-900 text-white flex items-center justify-between gap-3 shrink-0">
                  <span className="text-sm font-bold">Entregador em tempo real</span>
                  <button
                    type="button"
                    onClick={() => setMapExpandedMobile(false)}
                    className="px-3.5 min-h-[44px] rounded-xl bg-white/15 text-white text-xs font-bold inline-flex items-center gap-1.5"
                  >
                    <X className="w-4 h-4" />
                    Fechar
                  </button>
                </div>
              )}
              <div className="relative flex-1 w-full h-full">
                <APIProvider apiKey={apiKey} libraries={['marker']}>
                  <Map
                    mapId="DEMO_MAP_ID"
                    center={{ lat: order.courierLat!, lng: order.courierLng! }}
                    defaultZoom={15}
                    gestureHandling={mapExpandedMobile ? 'greedy' : 'cooperative'}
                    disableDefaultUI
                    internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
                  >
                    <AdvancedMarker
                      position={{ lat: order.courierLat!, lng: order.courierLng! }}
                      title={order.courierName || 'Entregador'}
                    >
                      <Pin background="#059669" borderColor="#065F46" glyphColor="#FFFFFF" />
                    </AdvancedMarker>
                    {typeof privateInfo?.address?.lat === 'number' &&
                      typeof privateInfo?.address?.lng === 'number' && (
                        <AdvancedMarker
                          position={{
                            lat: privateInfo.address.lat,
                            lng: privateInfo.address.lng,
                          }}
                          title="Seu endereço"
                        >
                          <Pin background="#EA1D2C" borderColor="#991B1B" glyphColor="#FFFFFF" />
                        </AdvancedMarker>
                      )}
                  </Map>
                </APIProvider>
                {!mapExpandedMobile && (
                  <button
                    type="button"
                    onClick={() => setMapExpandedMobile(true)}
                    className="md:hidden absolute bottom-3 right-3 z-10 inline-flex items-center gap-1.5 px-3 min-h-[44px] rounded-xl bg-white/95 dark:bg-stone-900/95 text-stone-900 dark:text-white border border-stone-200 dark:border-stone-700 shadow-md text-xs font-bold"
                  >
                    <Maximize2 className="w-3.5 h-3.5 text-[#EA1D2C]" />
                    Expandir
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="p-4 rounded-2xl bg-stone-50 dark:bg-stone-800/60 border border-stone-200 dark:border-stone-700 text-xs text-stone-600 dark:text-stone-300 flex items-center justify-between gap-3">
              <span>
                {hasLiveGps
                  ? `Entregador em deslocamento (${order.courierLat?.toFixed(4)}, ${order.courierLng?.toFixed(4)}).`
                  : 'Entregador a caminho! A posição GPS aparecerá assim que o aparelho enviar sinal.'}
              </span>
              {order.deliveryStage && (
                <span className="font-semibold text-[#EA1D2C] shrink-0">
                  {STAGE_LABELS[order.deliveryStage]}
                </span>
              )}
            </div>
          )}
        </div>
      )}

      {/* Header + ETA + Timeline */}
      <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-6 sm:p-8 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-red-50 dark:bg-red-950/40 text-[#EA1D2C] flex items-center justify-center shrink-0">
              <PackageCheck className="w-5 h-5" />
            </div>
            <div>
              <p className="text-xs text-stone-500">
                {order.storeName} · {ORDER_STATUS_META[order.status]?.label}
              </p>
              <h1 className="font-display text-xl font-extrabold font-mono">
                Pedido #{order.orderNumber}
              </h1>
            </div>
          </div>

          <div className="text-right text-xs">
            <p className="text-stone-500">Previsão estimada</p>
            <p className="font-mono font-bold text-stone-800 dark:text-stone-200 tabular-nums">
              {isCancelled
                ? 'Cancelado'
                : etaClock
                  ? `Até ${etaClock} (${order.estimatedMinutes} min)`
                  : order.estimatedMinutes
                    ? `${order.estimatedMinutes} min`
                    : 'A confirmar'}
            </p>
          </div>
        </div>

        {isCancelled ? (
          <div className="p-4 rounded-2xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 flex items-start gap-3 text-red-700 dark:text-red-300">
            <XCircle className="w-5 h-5 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="text-sm font-bold">Pedido cancelado</p>
              {order.cancelReason && (
                <p className="text-xs font-semibold">Motivo: {order.cancelReason}</p>
              )}
              <p className="text-xs opacity-90">
                Em caso de dúvidas ou estorno, fale com a loja pelo WhatsApp.
              </p>
            </div>
          </div>
        ) : (
          <ol className="space-y-4 border-t border-stone-200 dark:border-stone-800 pt-5">
            {steps.map((step, index) => {
              const reached = currentIdx >= index;
              const isCurrent = currentIdx === index;
              const historyEntry = order.statusHistory.find((h) => h.status === step.key);

              return (
                <li key={step.key} className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3">
                    <span
                      className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-mono shrink-0 mt-0.5 ${
                        reached
                          ? 'bg-[#EA1D2C] text-white'
                          : 'border border-stone-300 dark:border-stone-700 text-stone-400'
                      }`}
                    >
                      {reached ? <CheckCircle2 className="w-4 h-4" /> : index + 1}
                    </span>
                    <div>
                      <p
                        className={`text-sm font-bold ${
                          isCurrent
                            ? 'text-[#EA1D2C]'
                            : reached
                              ? 'text-stone-900 dark:text-stone-100'
                              : 'text-stone-400'
                        }`}
                      >
                        {step.label}
                      </p>
                      <p className="text-xs text-stone-500">{step.desc}</p>
                    </div>
                  </div>
                  {historyEntry && (
                    <span className="text-[11px] font-mono text-stone-500 shrink-0 flex items-center gap-1">
                      <Clock className="w-3 h-3" />
                      {new Date(historyEntry.at).toLocaleTimeString('pt-BR', {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  )}
                </li>
              );
            })}
          </ol>
        )}

        {canSelfCancel && (
          <div className="pt-3 border-t border-stone-200 dark:border-stone-800">
            {!showCancelBox ? (
              <button
                type="button"
                onClick={() => setShowCancelBox(true)}
                className="text-xs font-semibold text-red-600 hover:underline"
              >
                Precisa cancelar este pedido antes da confirmação?
              </button>
            ) : (
              <form onSubmit={handleCustomerCancel} className="space-y-2.5">
                <label className="block text-xs font-semibold">
                  Informe o motivo para cancelar enquanto aguarda aceite:
                </label>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    required
                    minLength={3}
                    value={cancelReason}
                    onChange={(e) => setCancelReason(e.target.value)}
                    placeholder="Ex.: Errei o endereço ou mudei de ideia"
                    className="flex-1 px-3 py-2 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-xs"
                  />
                  <button
                    type="submit"
                    disabled={cancelling}
                    className="px-4 py-2 min-h-[44px] rounded-xl bg-red-600 text-white text-xs font-bold"
                  >
                    {cancelling ? 'Cancelando...' : 'Confirmar cancelamento'}
                  </button>
                </div>
                {cancelError && <p className="text-xs text-red-600">{cancelError}</p>}
              </form>
            )}
          </div>
        )}
      </div>

      {/* Courier Rating Form after ENTREGUE */}
      {canRateCourier && (
        <form
          onSubmit={handleSubmitRating}
          className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-6 space-y-4"
        >
          <h2 className="font-display text-base font-bold">
            Avalie o entregador ({order.courierName || 'Entregador'})
          </h2>
          <div className="flex items-center gap-2">
            {[1, 2, 3, 4, 5].map((n) => (
              <button
                key={n}
                type="button"
                onClick={() => setRatingStars(n)}
                className="p-2 min-h-[44px] min-w-[44px] rounded-xl border border-stone-200 dark:border-stone-700 flex items-center justify-center"
              >
                <Star
                  className={`w-6 h-6 ${
                    n <= ratingStars ? 'text-amber-500 fill-amber-400' : 'text-stone-300'
                  }`}
                />
              </button>
            ))}
          </div>
          <input
            type="text"
            value={ratingComment}
            onChange={(e) => setRatingComment(e.target.value)}
            placeholder="Deixe um elogio ou comentário (opcional)"
            className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-xs"
          />
          <button
            type="submit"
            disabled={ratingBusy}
            className="px-5 py-2.5 min-h-[44px] rounded-xl bg-[#EA1D2C] text-white text-xs font-bold"
          >
            {ratingBusy ? 'Enviando...' : 'Enviar avaliação'}
          </button>
        </form>
      )}

      {(existingRating || ratingSaved) && (
        <div className="p-4 rounded-2xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-800 dark:text-emerald-200 flex items-center gap-2">
          <Star className="w-4 h-4 fill-amber-400 text-amber-500" />
          <span>
            Avaliação registrada ({existingRating?.stars || ratingStars}/5 estrelas). Obrigado!
          </span>
        </div>
      )}

      {/* Order Summary */}
      <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-6 space-y-4">
        <h2 className="font-display text-base font-bold">Resumo do pedido</h2>

        <div className="text-xs text-stone-600 dark:text-stone-400 space-y-1">
          <p className="inline-flex items-center gap-1.5">
            <MapPin className="w-3.5 h-3.5 text-[#EA1D2C]" />
            {order.deliveryType === 'pickup'
              ? 'Retirada no balcão'
              : privateInfo?.address
                ? `${privateInfo.address.street}, ${privateInfo.address.number} · ${privateInfo.address.neighborhood}`
                : order.deliverySummary || 'Entrega'}
          </p>
          {order.scheduledFor && (
            <p>
              <strong>Agendamento:</strong>{' '}
              {new Date(order.scheduledFor).toLocaleString('pt-BR')}
            </p>
          )}
          <p>
            <strong>Pagamento:</strong>{' '}
            {PAYMENT_METHOD_LABELS[normalizePaymentMethod(order.paymentMethod)]} ·{' '}
            <span className="font-semibold">
              {PAYMENT_STATUS_LABELS[normalizePaymentStatus(order.paymentStatus)]}
            </span>
          </p>
        </div>

        <div className="divide-y divide-stone-200 dark:divide-stone-800 border-t border-stone-200 dark:border-stone-800 text-sm">
          {order.items.map((item, idx) => (
            <div key={`${item.productId}-${idx}`} className="py-3 flex justify-between gap-3">
              <div>
                <p className="font-semibold">
                  {item.quantity}x {item.name}
                  {item.variationName ? ` (${item.variationName})` : ''}
                </p>
                {item.addons.map((a, aIdx) => (
                  <p key={aIdx} className="text-xs text-stone-500">
                    + {a.optionName}
                  </p>
                ))}
                {item.notes && <p className="text-xs italic text-stone-500">Obs.: {item.notes}</p>}
              </div>
              <span className="font-mono font-bold tabular-nums shrink-0">
                {formatCurrencyBRL(item.lineTotal)}
              </span>
            </div>
          ))}
        </div>

        <div className="border-t border-stone-200 dark:border-stone-800 pt-3 space-y-1.5 text-sm tabular-nums">
          <div className="flex justify-between text-stone-500">
            <span>Subtotal</span>
            <span className="font-mono">{formatCurrencyBRL(order.subtotal)}</span>
          </div>
          <div className="flex justify-between text-stone-500">
            <span>Taxa de entrega</span>
            <span className="font-mono">
              {order.deliveryFee === 0 ? 'Grátis' : formatCurrencyBRL(order.deliveryFee)}
            </span>
          </div>
          <div className="flex justify-between font-bold text-base pt-2 border-t border-stone-200 dark:border-stone-800">
            <span>Total</span>
            <span className="font-mono text-[#EA1D2C]">{formatCurrencyBRL(order.total)}</span>
          </div>
        </div>
      </div>
    </div>
  );
}
