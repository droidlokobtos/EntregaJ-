import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  collection,
  doc,
  getDoc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  AlertTriangle,
  Bell,
  BellOff,
  BellRing,
  Bike,
  Check,
  ClipboardCopy,
  Clock,
  FlaskConical,
  MessageCircle,
  Package,
  Plus,
  Printer,
  Search,
  Send,
  Sparkles,
  Store as StoreIcon,
  Truck,
  Volume2,
  VolumeX,
  WifiOff,
  X,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { MobileFilterDrawer } from '../mobile/MobileFilterDrawer';
import { useOrderAlerts } from '../../hooks/useOrderAlerts';
import {
  dispatchNextCourier,
  getCourierRegistrationStatus,
  manualAssignCourier,
  sortCouriersByFifoPriority,
  sweepExpiredOffersAndHeartbeats,
  unassignOrderCourier,
} from '../../lib/dispatchService';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { refundOrderTransaction } from '../../lib/financialService';
import { centsToReais, formatCentsBRL, reaisToCents } from '../../lib/money';
import {
  simulateDemoOrder,
  transitionOrderStatus,
  updateOrderEstimate,
} from '../../lib/orderService';
import {
  canRolePerformTransition,
  getTimestampMillis,
  ORDER_STATUS_META,
  renderStatusWhatsAppMessage,
} from '../../lib/orderStateMachine';
import {
  confirmOrderPixPayment,
  markOrderPixUnpaid,
  normalizePaymentMethod,
  normalizePaymentStatus,
  PAYMENT_METHOD_LABELS,
  PAYMENT_STATUS_LABELS,
  unmarkOrderPixPayment,
} from '../../lib/pixPaymentService';
import { playAlertSound } from '../../lib/soundAlerts';
import { formatCurrencyBRL } from '../../lib/validators';
import { buildWhatsAppLink, renderCourierWhatsAppMessage } from '../../lib/whatsapp';
import {
  Courier,
  DeliveryType,
  DispatchLog,
  Order,
  OrderPrivateCustomer,
  OrderStatus,
  PaymentMethod,
  Store,
} from '../../types/domain';
import { ManualOrderModal } from './ManualOrderModal';
import { OrderLocationMap } from './OrderLocationMap';
import { ReceiptWidth, ThermalReceipt } from './ThermalReceipt';
import { TechnicalErrorDetails } from '../TechnicalErrorDetails';
import {
  buildPermissionDiagnostic,
  extractPermissionDiagnostic,
  isPermissionDeniedError,
  PermissionErrorDiagnostic,
} from '../../lib/permissionDiagnostics';

type KanbanColumnId = 'novos' | 'preparo' | 'prontos' | 'entrega' | 'finalizados' | 'cancelados';

const KANBAN_COLUMNS: { id: KanbanColumnId; label: string }[] = [
  { id: 'novos', label: 'Novos' },
  { id: 'preparo', label: 'Em preparo' },
  { id: 'prontos', label: 'Prontos' },
  { id: 'entrega', label: 'Em entrega' },
  { id: 'finalizados', label: 'Finalizados' },
  { id: 'cancelados', label: 'Cancelados' },
];

const PAYMENT_LABELS: Record<PaymentMethod, string> = PAYMENT_METHOD_LABELS;

interface OrdersKanbanPanelProps {
  store: Store;
  onStoreUpdated?: () => Promise<void>;
}

export function OrdersKanbanPanel({ store, onStoreUpdated }: OrdersKanbanPanelProps) {
  const { firebaseUser, profile, effectiveRole, isMaster, activePermissions, hasPermission } =
    useAuth();

  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [queryLimit, setQueryLimit] = useState(60);
  const [nowTick, setNowTick] = useState(() => Date.now());

  // Filters
  const [periodFilter, setPeriodFilter] = useState<'today' | '7days' | 'all'>('today');
  const [typeFilter, setTypeFilter] = useState<'all' | DeliveryType | 'scheduled'>('all');
  const [paymentFilter, setPaymentFilter] = useState<'all' | PaymentMethod>('all');
  const [onlyWithoutCourier, setOnlyWithoutCourier] = useState(false);
  const [onlyPendingPix, setOnlyPendingPix] = useState(false);
  const [searchText, setSearchText] = useState('');
  const [mobileColumn, setMobileColumn] = useState<KanbanColumnId>('novos');
  const seenProofNotifiedRef = useRef<Record<string, number>>({});

  // Fase 6 Pix Confirmation / Unmark / Unpaid modals
  const [pixConfirmModalOrder, setPixConfirmModalOrder] = useState<Order | null>(null);
  const [pixConfirmNote, setPixConfirmNote] = useState('');
  const [pixUnmarkModalOrder, setPixUnmarkModalOrder] = useState<Order | null>(null);
  const [pixUnmarkReason, setPixUnmarkReason] = useState('');
  const [pixBusy, setPixBusy] = useState(false);

  // Fase 4 Courier dispatch state
  const [ownCouriers, setOwnCouriers] = useState<Courier[]>([]);
  const [platformCouriers, setPlatformCouriers] = useState<Courier[]>([]);
  const [recentDispatchLogs, setRecentDispatchLogs] = useState<DispatchLog[]>([]);
  const [manualCourierId, setManualCourierId] = useState('');
  const [dispatchBusy, setDispatchBusy] = useState(false);
  const [highlightedWhatsappLink, setHighlightedWhatsappLink] = useState<string | null>(null);
  const alertedLogisticKeysRef = useRef<Set<string>>(new Set());

  // Detail Drawer & Modals
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [selectedPrivate, setSelectedPrivate] = useState<OrderPrivateCustomer | null>(null);
  const [loadingPrivate, setLoadingPrivate] = useState(false);

  const [etaDraft, setEtaDraft] = useState<number>(
    Math.round((Number(store.estimatedTimeMin || 25) + Number(store.estimatedTimeMax || 40)) / 2)
  );
  const [receiptWidth, setReceiptWidth] = useState<ReceiptWidth>('80mm');
  const [printTarget, setPrintTarget] = useState<{
    order: Order;
    priv: OrderPrivateCustomer | null;
  } | null>(null);

  const [acceptModalOrder, setAcceptModalOrder] = useState<Order | null>(null);
  const [acceptEtaInput, setAcceptEtaInput] = useState<number>(35);

  const [cancelModalOrder, setCancelModalOrder] = useState<Order | null>(null);
  const [cancelReasonInput, setCancelReasonInput] = useState('');

  const [refundModalOrder, setRefundModalOrder] = useState<Order | null>(null);
  const [refundType, setRefundType] = useState<'total' | 'partial'>('partial');
  const [refundAmountReais, setRefundAmountReais] = useState('');
  const [refundReasonInput, setRefundReasonInput] = useState('');
  const [refundRestoreCoupon, setRefundRestoreCoupon] = useState(true);
  const [refundBusy, setRefundBusy] = useState(false);

  const [showManualModal, setShowManualModal] = useState(false);
  const [simulating, setSimulating] = useState(false);
  const [actionBusyId, setActionBusyId] = useState<string | null>(null);
  const [actionFeedback, setActionFeedback] = useState<{
    type: 'error' | 'ok';
    text: string;
    diagnostic?: PermissionErrorDiagnostic | null;
  } | null>(null);

  const isOwnerOrMaster = isMaster || store.ownerId === firebaseUser?.uid;
  const actorUid = firebaseUser?.uid || 'staff';
  const actorName = profile?.displayName || firebaseUser?.email || 'Equipe da loja';

  const canUpdateStatus = hasPermission('updateOrderStatus');
  const canCancel = hasPermission('cancelOrders');
  const canConfirmPayments =
    isOwnerOrMaster || hasPermission('confirmPayments') || hasPermission('viewFinancial');
  const canManageStore =
    hasPermission('editStoreTheme') || hasPermission('editMenu') || isOwnerOrMaster;

  // Live timer every 30s for delay indicators
  useEffect(() => {
    const id = window.setInterval(() => setNowTick(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  // Bounded real-time listener on store orders
  useEffect(() => {
    setLoading(true);
    const q = query(
      collection(db, 'orders'),
      where('storeId', '==', store.id),
      orderBy('createdAt', 'desc'),
      limit(queryLimit)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        setOrders(snap.docs.map((d) => d.data() as Order));
        setLoading(false);
      },
      (err) => {
        setLoading(false);
        handleFirestoreError(err, OperationType.LIST, 'orders');
      }
    );
    return unsub;
  }, [store.id, queryLimit]);

  // Listen to eligible couriers + dispatchLogs & sweep expired offers/heartbeats every 15s
  useEffect(() => {
    const unsubOwn = onSnapshot(
      query(
        collection(db, 'couriers'),
        where('storeId', '==', store.id),
        where('affiliationType', '==', 'store'),
        limit(40)
      ),
      (snap) => setOwnCouriers(snap.docs.map((d) => d.data() as Courier)),
      () => {}
    );

    const unsubPlat = onSnapshot(
      query(collection(db, 'couriers'), where('affiliationType', '==', 'platform'), limit(60)),
      (snap) => setPlatformCouriers(snap.docs.map((d) => d.data() as Courier)),
      () => {}
    );

    const unsubLogs = onSnapshot(
      query(
        collection(db, 'dispatchLogs'),
        where('storeId', '==', store.id),
        orderBy('createdAt', 'desc'),
        limit(12)
      ),
      (snap) => setRecentDispatchLogs(snap.docs.map((d) => d.data() as DispatchLog)),
      () => {}
    );

    void sweepExpiredOffersAndHeartbeats(store.id);
    const sweepTimer = window.setInterval(() => {
      void sweepExpiredOffersAndHeartbeats(store.id);
    }, 15_000);

    return () => {
      unsubOwn();
      unsubPlat();
      unsubLogs();
      window.clearInterval(sweepTimer);
    };
  }, [store.id]);

  const selectedOrder = useMemo(
    () => orders.find((o) => o.id === selectedOrderId) || null,
    [orders, selectedOrderId]
  );

  // Load isolated customer PII when opening drawer
  useEffect(() => {
    if (!selectedOrder) {
      setSelectedPrivate(null);
      return;
    }
    setEtaDraft(selectedOrder.estimatedMinutes || 35);
    setLoadingPrivate(true);
    getDoc(doc(db, 'orders', selectedOrder.id, 'private', 'customer'))
      .then((snap) => {
        setSelectedPrivate(snap.exists() ? (snap.data() as OrderPrivateCustomer) : null);
      })
      .catch(() => {
        setSelectedPrivate(null);
      })
      .finally(() => setLoadingPrivate(false));
  }, [selectedOrder?.id]);

  // Alert system
  const warnMinutes = store.kitchenConfig?.kdsWarnMinutes ?? 12;
  const dangerMinutes = store.kitchenConfig?.kdsDangerMinutes ?? 20;
  const scheduledWakeMinutes = store.scheduledWakeMinutes ?? 30;

  const alerts = useOrderAlerts({
    storeId: store.id,
    uid: actorUid,
    scope: 'orders',
    orders,
    customSoundUrl: store.customAlertSoundUrl,
    scheduledWakeMinutes,
    dangerMinutes,
    enableWakeLock: false,
  });

  const pendingPixOrders = useMemo(
    () =>
      orders.filter(
        (o) =>
          normalizePaymentMethod(o.paymentMethod) === 'PIX_MANUAL' &&
          normalizePaymentStatus(o.paymentStatus) === 'aguardando_comprovante' &&
          !ORDER_STATUS_META[o.status]?.isTerminal
      ),
    [orders]
  );

  // Sound alert whenever a customer taps "Já enviei o comprovante" on a pending Pix order
  useEffect(() => {
    let shouldRing = false;
    for (const o of pendingPixOrders) {
      if (o.pixProofNotifiedAt && seenProofNotifiedRef.current[o.id] !== o.pixProofNotifiedAt) {
        if (Object.keys(seenProofNotifiedRef.current).length > 0) {
          shouldRing = true;
        }
        seenProofNotifiedRef.current[o.id] = o.pixProofNotifiedAt;
      }
    }
    if (shouldRing && alerts.soundEnabled) {
      void playAlertSound('pix_proof_sent', alerts.volume);
    }
  }, [pendingPixOrders, alerts.soundEnabled, alerts.volume]);

  const withoutCourierCount = useMemo(
    () =>
      orders.filter(
        (o) =>
          o.deliveryType === 'delivery' &&
          !o.courierId &&
          !ORDER_STATUS_META[o.status]?.isTerminal
      ).length,
    [orders]
  );

  const logisticAlerts = useMemo(() => {
    const items: { key: string; orderId: string; orderNumber: string; label: string }[] = [];
    for (const o of orders) {
      if (ORDER_STATUS_META[o.status]?.isTerminal) continue;
      if (o.dispatchStatus === 'SEM_ENTREGADOR') {
        items.push({
          key: `no_courier_${o.id}`,
          orderId: o.id,
          orderNumber: o.orderNumber,
          label: `Pedido #${o.orderNumber} sem entregador disponível na fila`,
        });
      }
      if (o.courierOfflineAlert) {
        items.push({
          key: `offline_${o.id}`,
          orderId: o.id,
          orderNumber: o.orderNumber,
          label: `Entregador do pedido #${o.orderNumber} ficou sem sinal durante a rota`,
        });
      }
      if (o.courierIncident) {
        items.push({
          key: `inc_${o.id}_${o.courierIncident.at}`,
          orderId: o.id,
          orderNumber: o.orderNumber,
          label: `Ocorrência no #${o.orderNumber}: ${o.courierIncident.type}`,
        });
      }
    }
    for (const log of recentDispatchLogs.slice(0, 4)) {
      if (log.event === 'OFFER_REFUSED' || log.event === 'OFFER_EXPIRED') {
        items.push({
          key: `log_${log.id}`,
          orderId: log.orderId,
          orderNumber: log.orderNumber,
          label: `#${log.orderNumber}: ${log.courierName || 'Entregador'} (${
            log.event === 'OFFER_REFUSED' ? 'recusou' : 'expirou'
          })`,
        });
      }
    }
    return items;
  }, [orders, recentDispatchLogs]);

  useEffect(() => {
    const unseen = logisticAlerts.filter((a) => !alertedLogisticKeysRef.current.has(a.key));
    if (unseen.length > 0 && alerts.soundEnabled) {
      unseen.forEach((u) => alertedLogisticKeysRef.current.add(u.key));
      if (unseen.some((u) => !u.key.startsWith('log_'))) {
        void playAlertSound('delayed_order', alerts.volume);
      }
    }
  }, [logisticAlerts, alerts.soundEnabled, alerts.volume]);

  const selectableCouriers = useMemo(() => {
    const mode = store.courierMode || 'both_own_first';
    const combined: Courier[] = [];
    if (mode !== 'platform_only') combined.push(...ownCouriers);
    if (mode !== 'own_only') {
      platformCouriers.forEach((c) => {
        if (!combined.some((x) => x.uid === c.uid)) combined.push(c);
      });
    }
    const eligible = combined.filter(
      (c) =>
        c.approved &&
        getCourierRegistrationStatus(c) === 'APROVADO' &&
        c.status !== 'EM_ENTREGA' &&
        c.status !== 'OFFLINE'
    );
    return sortCouriersByFifoPriority(eligible, store);
  }, [ownCouriers, platformCouriers, store]);

  // Filtered orders
  const filteredOrders = useMemo(() => {
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    const todayMs = startOfToday.getTime();
    const sevenDaysMs = Date.now() - 7 * 24 * 60 * 60 * 1000;
    const term = searchText.trim().toLowerCase();

    return orders.filter((o) => {
      const createdMs = getTimestampMillis(o.createdAt);
      const isOpenOrder = !ORDER_STATUS_META[o.status]?.isTerminal;

      if (periodFilter === 'today' && !isOpenOrder && createdMs < todayMs) return false;
      if (periodFilter === '7days' && !isOpenOrder && createdMs < sevenDaysMs) return false;

      if (typeFilter === 'delivery' && o.deliveryType !== 'delivery') return false;
      if (typeFilter === 'pickup' && o.deliveryType !== 'pickup') return false;
      if (typeFilter === 'scheduled' && !o.scheduledFor) return false;

      if (paymentFilter !== 'all' && normalizePaymentMethod(o.paymentMethod) !== paymentFilter)
        return false;
      if (
        onlyPendingPix &&
        !(
          normalizePaymentMethod(o.paymentMethod) === 'PIX_MANUAL' &&
          normalizePaymentStatus(o.paymentStatus) === 'aguardando_comprovante' &&
          !ORDER_STATUS_META[o.status]?.isTerminal
        )
      ) {
        return false;
      }
      if (
        onlyWithoutCourier &&
        !(o.deliveryType === 'delivery' && !o.courierId && !ORDER_STATUS_META[o.status]?.isTerminal)
      ) {
        return false;
      }

      if (term) {
        const hay = `${o.orderNumber} ${o.customerDisplayName} ${o.deliverySummary || ''} ${o.courierName || ''}`.toLowerCase();
        if (!hay.includes(term)) return false;
      }
      return true;
    });
  }, [orders, periodFilter, typeFilter, paymentFilter, onlyPendingPix, onlyWithoutCourier, searchText]);

  const scheduledUpcoming = useMemo(
    () =>
      orders.filter(
        (o) => Boolean(o.scheduledFor) && !ORDER_STATUS_META[o.status]?.isTerminal
      ),
    [orders]
  );

  const groupedByColumn = useMemo(() => {
    const map: Record<KanbanColumnId, Order[]> = {
      novos: [],
      preparo: [],
      prontos: [],
      entrega: [],
      finalizados: [],
      cancelados: [],
    };
    for (const o of filteredOrders) {
      const col = ORDER_STATUS_META[o.status]?.kanbanColumn || 'novos';
      map[col].push(o);
    }
    return map;
  }, [filteredOrders]);

  const triggerThermalPrint = async (order: Order, cachedPriv?: OrderPrivateCustomer | null) => {
    let priv = cachedPriv ?? null;
    if (!priv) {
      try {
        const snap = await getDoc(doc(db, 'orders', order.id, 'private', 'customer'));
        if (snap.exists()) priv = snap.data() as OrderPrivateCustomer;
      } catch {
        // fallback gracefully without PII
      }
    }
    setPrintTarget({ order, priv });
    window.setTimeout(() => {
      window.print();
    }, 120);
  };

  const handleToggleAutoPrint = async () => {
    if (!canManageStore) return;
    try {
      await updateDoc(doc(db, 'stores', store.id), {
        autoPrintOnAccept: !store.autoPrintOnAccept,
        updatedAt: serverTimestamp(),
      });
      await onStoreUpdated?.();
    } catch (err) {
      setActionFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Erro ao salvar preferência de impressão.',
      });
    }
  };

  const runTransition = async (
    order: Order,
    nextStatus: OrderStatus,
    extra?: { estimatedMinutes?: number; cancelReason?: string }
  ) => {
    setActionFeedback(null);
    setActionBusyId(order.id);
    try {
      await transitionOrderStatus({
        order,
        nextStatus,
        actorUid,
        actorName,
        estimatedMinutes: extra?.estimatedMinutes,
        cancelReason: extra?.cancelReason,
      });

      if (nextStatus === 'CONFIRMADO' && store.autoPrintOnAccept) {
        void triggerThermalPrint({
          ...order,
          status: 'CONFIRMADO',
          estimatedMinutes: extra?.estimatedMinutes ?? order.estimatedMinutes,
        });
      }
    } catch (err) {
      setActionFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Falha ao atualizar status do pedido.',
      });
    } finally {
      setActionBusyId(null);
    }
  };

  const handleOpenAcceptModal = (order: Order) => {
    setAcceptEtaInput(
      order.estimatedMinutes ||
        Math.round((Number(store.estimatedTimeMin || 25) + Number(store.estimatedTimeMax || 40)) / 2)
    );
    setAcceptModalOrder(order);
  };

  const handleConfirmAccept = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!acceptModalOrder) return;
    const target = acceptModalOrder;
    setAcceptModalOrder(null);
    await runTransition(target, 'CONFIRMADO', { estimatedMinutes: acceptEtaInput });
  };

  const handleConfirmCancel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cancelModalOrder) return;
    if (cancelReasonInput.trim().length < 3) {
      setActionFeedback({
        type: 'error',
        text: 'Informe um motivo de cancelamento com pelo menos 3 caracteres.',
      });
      return;
    }
    const target = cancelModalOrder;
    const reason = cancelReasonInput.trim();
    setCancelModalOrder(null);
    setCancelReasonInput('');
    await runTransition(target, 'CANCELADO', { cancelReason: reason });
  };

  const handleSaveEta = async () => {
    if (!selectedOrder || !canUpdateStatus) return;
    setActionBusyId(selectedOrder.id);
    try {
      await updateOrderEstimate(selectedOrder, etaDraft);
      setActionFeedback({ type: 'ok', text: `Previsão atualizada para ${etaDraft} min.` });
    } catch (err) {
      setActionFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Erro ao atualizar previsão.',
      });
    } finally {
      setActionBusyId(null);
    }
  };

  const handleSimulateOrder = async () => {
    setActionFeedback(null);
    setSimulating(true);
    try {
      const res = await simulateDemoOrder(store, { actorRole: effectiveRole });
      setActionFeedback({
        type: 'ok',
        text: `Pedido de demonstração #${res.orderNumber} criado na fila de novos!`,
      });
    } catch (err) {
      const diagnostic =
        extractPermissionDiagnostic(err) ||
        (isPermissionDeniedError(err)
          ? buildPermissionDiagnostic({
              step: 'simulate_demo_order',
              operation: 'transaction',
              path: `orders/*`,
              role: effectiveRole,
              error: err,
            })
          : null);
      setActionFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Não foi possível simular o pedido.',
        diagnostic,
      });
    } finally {
      setSimulating(false);
    }
  };

  const getElapsedDisplay = (order: Order): { mins: number; toneClass: string } => {
    const startMs = getTimestampMillis(order.createdAt);
    const mins = Math.max(0, Math.floor((nowTick - startMs) / 60_000));
    if (ORDER_STATUS_META[order.status]?.isTerminal) {
      return { mins, toneClass: 'text-stone-500 dark:text-stone-400' };
    }
    if (mins >= dangerMinutes) {
      return { mins, toneClass: 'text-red-600 dark:text-red-400 font-bold' };
    }
    if (mins >= warnMinutes) {
      return { mins, toneClass: 'text-amber-600 dark:text-amber-400 font-bold' };
    }
    return { mins, toneClass: 'text-emerald-700 dark:text-emerald-400' };
  };

  const canDo = (order: Order, nextStatus: OrderStatus) =>
    canRolePerformTransition({
      role: effectiveRole,
      isOwnerOrMaster,
      permissions: activePermissions,
      fromStatus: order.status,
      toStatus: nextStatus,
      deliveryType: order.deliveryType,
    });

  const renderOrderCard = (order: Order) => {
    const elapsed = getElapsedDisplay(order);
    const busy = actionBusyId === order.id;
    const isRinging = order.status === 'RECEBIDO' && !alerts.silencedOrderIds[order.id];
    const itemsSummary = order.items.map((i) => `${i.quantity}x ${i.name}`).join(', ');
    const createdClock = new Date(getTimestampMillis(order.createdAt)).toLocaleTimeString(
      'pt-BR',
      { hour: '2-digit', minute: '2-digit' }
    );

    return (
      <article
        key={order.id}
        className={`bg-white dark:bg-stone-900 border rounded-2xl p-3.5 space-y-3 transition-colors ${
          order.status === 'RECEBIDO'
            ? 'border-red-400 dark:border-red-800'
            : 'border-stone-200 dark:border-stone-800'
        }`}
      >
        <div
          role="button"
          tabIndex={0}
          onClick={() => setSelectedOrderId(order.id)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              setSelectedOrderId(order.id);
            }
          }}
          className="text-left space-y-2 cursor-pointer"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono font-extrabold text-sm tabular-nums">
              #{order.orderNumber}
            </span>
            <div className="flex items-center gap-1.5 text-[11px] font-mono tabular-nums">
              <span className="text-stone-400">{createdClock}</span>
              <span aria-hidden="true">·</span>
              <span className={elapsed.toneClass}>{elapsed.mins} min</span>
            </div>
          </div>

          <div className="flex items-center justify-between gap-2">
            <p className="text-sm font-bold truncate">{order.customerDisplayName}</p>
            <span className="text-[11px] font-semibold text-stone-600 dark:text-stone-400 shrink-0">
              {order.deliveryType === 'pickup' ? 'Retirada' : 'Entrega'}
              {order.scheduledFor ? ' · Agendado' : ''}
            </span>
          </div>

          <p className="text-xs text-stone-600 dark:text-stone-400 line-clamp-2">
            {itemsSummary}
          </p>

          <div className="flex items-center justify-between gap-2 pt-1 border-t border-stone-100 dark:border-stone-800 text-xs tabular-nums">
            <span className="text-stone-500">
              {PAYMENT_LABELS[normalizePaymentMethod(order.paymentMethod)]}
            </span>
            <strong className="font-mono text-sm">{formatCurrencyBRL(order.total)}</strong>
          </div>

          {normalizePaymentMethod(order.paymentMethod) === 'PIX_MANUAL' && (
            <div className="flex flex-wrap items-center justify-between gap-1 text-[11px]">
              {normalizePaymentStatus(order.paymentStatus) === 'aguardando_comprovante' ? (
                <span
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-bold ${
                    order.pixProofNotifiedAt
                      ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 ring-1 ring-emerald-400'
                      : 'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300'
                  }`}
                >
                  <Clock className="w-3 h-3 shrink-0" />
                  {order.pixProofNotifiedAt
                    ? 'Comprovante avisado!'
                    : 'Aguardando comprovante'}
                </span>
              ) : normalizePaymentStatus(order.paymentStatus) === 'pago' ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 font-semibold">
                  <Check className="w-3 h-3" />
                  Pix confirmado
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 font-semibold">
                  {PAYMENT_STATUS_LABELS[normalizePaymentStatus(order.paymentStatus)]}
                </span>
              )}
              {order.pixKitchenReleased === false &&
                normalizePaymentStatus(order.paymentStatus) === 'aguardando_comprovante' && (
                  <span className="text-[10px] font-semibold text-stone-400">Retido no KDS</span>
                )}
            </div>
          )}

          {order.deliveryType === 'delivery' && !ORDER_STATUS_META[order.status]?.isTerminal && (
            <div className="flex items-center justify-between gap-1.5 text-[11px]">
              {order.courierName ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 font-semibold truncate">
                  <Bike className="w-3 h-3 shrink-0" />
                  {order.courierName}
                </span>
              ) : order.dispatchStatus === 'SEM_ENTREGADOR' ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-red-50 dark:bg-red-950/50 text-red-700 dark:text-red-300 font-bold">
                  <AlertTriangle className="w-3 h-3 shrink-0" />
                  Sem entregador
                </span>
              ) : order.dispatchStatus === 'OFERTA_ENVIADA' ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 font-semibold">
                  Oferta enviada...
                </span>
              ) : (
                <span className="text-stone-400">Aguardando despacho</span>
              )}
              {order.courierIncident && (
                <span className="px-1.5 py-0.5 rounded bg-red-600 text-white font-bold text-[10px]">
                  Ocorrência
                </span>
              )}
            </div>
          )}
        </div>

        {/* Quick actions */}
        <div className="flex flex-wrap gap-1.5 pt-1">
          {normalizePaymentMethod(order.paymentMethod) === 'PIX_MANUAL' &&
            normalizePaymentStatus(order.paymentStatus) === 'aguardando_comprovante' &&
            !ORDER_STATUS_META[order.status]?.isTerminal &&
            canConfirmPayments && (
              <button
                type="button"
                disabled={busy || !alerts.isOnline}
                onClick={() => {
                  setPixConfirmNote('');
                  setPixConfirmModalOrder(order);
                }}
                className="w-full min-h-[38px] px-3 rounded-xl bg-emerald-600 text-white text-xs font-extrabold hover:bg-emerald-700 disabled:opacity-50"
              >
                Confirmar Pix recebido
              </button>
            )}
          {order.status === 'RECEBIDO' && canDo(order, 'CONFIRMADO') && (
            <button
              type="button"
              disabled={busy || !alerts.isOnline}
              onClick={() => handleOpenAcceptModal(order)}
              className="flex-1 min-h-[40px] px-3 rounded-xl bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700 disabled:opacity-50"
            >
              Aceitar
            </button>
          )}
          {order.status === 'RECEBIDO' && canDo(order, 'CANCELADO') && (
            <button
              type="button"
              disabled={busy || !alerts.isOnline}
              onClick={() => {
                setCancelReasonInput('');
                setCancelModalOrder(order);
              }}
              className="min-h-[40px] px-3 rounded-xl border border-red-200 dark:border-red-900 text-red-600 dark:text-red-400 text-xs font-semibold hover:bg-red-50 dark:hover:bg-red-950/30 disabled:opacity-50"
            >
              Recusar
            </button>
          )}
          {order.status === 'CONFIRMADO' && canDo(order, 'EM_PREPARO') && (
            <button
              type="button"
              disabled={busy || !alerts.isOnline}
              onClick={() => void runTransition(order, 'EM_PREPARO')}
              className="flex-1 min-h-[40px] px-3 rounded-xl bg-amber-600 text-white text-xs font-bold hover:bg-amber-700 disabled:opacity-50"
            >
              Iniciar preparo
            </button>
          )}
          {order.status === 'EM_PREPARO' && canDo(order, 'PRONTO') && (
            <button
              type="button"
              disabled={busy || !alerts.isOnline}
              onClick={() => void runTransition(order, 'PRONTO')}
              className="flex-1 min-h-[40px] px-3 rounded-xl bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700 disabled:opacity-50"
            >
              Marcar pronto
            </button>
          )}
          {order.status === 'PRONTO' &&
            order.deliveryType === 'delivery' &&
            canDo(order, 'SAIU_PARA_ENTREGA') && (
              <button
                type="button"
                disabled={busy || !alerts.isOnline}
                onClick={() => void runTransition(order, 'SAIU_PARA_ENTREGA')}
                className="flex-1 min-h-[40px] px-3 rounded-xl bg-sky-600 text-white text-xs font-bold hover:bg-sky-700 disabled:opacity-50"
              >
                Saiu p/ entrega
              </button>
            )}
          {order.status === 'PRONTO' &&
            order.deliveryType === 'pickup' &&
            canDo(order, 'RETIRADO') && (
              <button
                type="button"
                disabled={busy || !alerts.isOnline}
                onClick={() => void runTransition(order, 'RETIRADO')}
                className="flex-1 min-h-[40px] px-3 rounded-xl bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 text-xs font-bold disabled:opacity-50"
              >
                Marcar retirado
              </button>
            )}
          {order.status === 'SAIU_PARA_ENTREGA' && canDo(order, 'ENTREGUE') && (
            <button
              type="button"
              disabled={busy || !alerts.isOnline}
              onClick={() => void runTransition(order, 'ENTREGUE')}
              className="flex-1 min-h-[40px] px-3 rounded-xl bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 text-xs font-bold disabled:opacity-50"
            >
              Finalizar entrega
            </button>
          )}
          {isRinging && (
            <button
              type="button"
              onClick={() => alerts.silenceOrder(order.id)}
              title="Silenciar alerta deste pedido"
              className="min-h-[40px] px-2.5 rounded-xl border border-stone-200 dark:border-stone-700 text-stone-600 dark:text-stone-300 text-xs flex items-center justify-center"
            >
              <BellOff className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </article>
    );
  };

  return (
    <>
      <div className="no-print space-y-5">
        {/* Offline Warning */}
        {!alerts.isOnline && (
          <div
            role="alert"
            className="p-4 rounded-2xl bg-red-50 dark:bg-red-950/50 border border-red-300 dark:border-red-900 text-red-800 dark:text-red-200 flex items-center gap-3 text-xs font-semibold"
          >
            <WifiOff className="w-4 h-4 shrink-0" />
            <span>
              Sem conexão com a internet. Atualizações de status estão bloqueadas até a reconexão para evitar perda de sincronização.
            </span>
          </div>
        )}

        {/* Audio Autoplay Unlock Banner */}
        {alerts.audioStatus === 'locked' && (
          <div className="p-4 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <BellRing className="w-5 h-5 text-amber-600 shrink-0" />
              <div className="text-xs">
                <p className="font-bold text-amber-900 dark:text-amber-200">
                  Alertas sonoros bloqueados pelo navegador
                </p>
                <p className="text-amber-800/80 dark:text-amber-300/80">
                  Clique no botão ao lado para liberar a campainha automática de novos pedidos.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void alerts.unlockAudio()}
              className="px-4 py-2.5 min-h-[44px] rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold shrink-0"
            >
              Ativar alertas sonoros
            </button>
          </div>
        )}

        {/* Header & Controls Bar */}
        <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="text-xs text-stone-500 dark:text-stone-400">
                Painel de Pedidos · Tempo real
              </p>
              <h2 className="font-display text-xl font-extrabold flex items-center gap-3">
                Fila ao vivo
                {alerts.unacceptedCount > 0 && (
                  <span className="text-xs font-mono font-bold text-[#EA1D2C]">
                    · {alerts.unacceptedCount} novo(s)
                  </span>
                )}
              </h2>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {canUpdateStatus && (
                <button
                  type="button"
                  onClick={handleSimulateOrder}
                  disabled={
                    simulating ||
                    !alerts.isOnline ||
                    store.status !== 'active' ||
                    store.subscriptionStatus === 'blocked'
                  }
                  title={
                    store.status !== 'active' || store.subscriptionStatus === 'blocked'
                      ? 'Loja inativa ou assinatura bloqueada'
                      : 'Cria um pedido de teste pelo fluxo restrito da equipe'
                  }
                  className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 hover:bg-stone-50 dark:hover:bg-stone-800 text-xs font-semibold disabled:opacity-50"
                >
                  <FlaskConical className="w-4 h-4 text-amber-600" />
                  {simulating ? 'Gerando...' : 'Simular novo pedido'}
                </button>
              )}

              {canUpdateStatus && (
                <button
                  type="button"
                  onClick={() => setShowManualModal(true)}
                  disabled={
                    !alerts.isOnline ||
                    store.status !== 'active' ||
                    store.subscriptionStatus === 'blocked'
                  }
                  className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[44px] rounded-xl bg-[#EA1D2C] text-white text-xs font-bold hover:bg-red-700 disabled:opacity-50"
                >
                  <Plus className="w-4 h-4" />
                  Novo pedido manual
                </button>
              )}
            </div>
          </div>

          {/* Sound, Notifications & Auto-print Controls */}
          <div className="pt-3 border-t border-stone-200 dark:border-stone-800 flex flex-wrap items-center justify-between gap-4 text-xs">
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => {
                  if (!alerts.audioUnlocked && !alerts.soundEnabled) {
                    void alerts.unlockAudio();
                  }
                  alerts.setSoundEnabled(!alerts.soundEnabled);
                }}
                className={`inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-xl border font-semibold ${
                  alerts.audioStatus === 'active'
                    ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300'
                    : alerts.audioStatus === 'muted'
                      ? 'border-stone-200 dark:border-stone-700 text-stone-500'
                      : 'border-amber-300 dark:border-amber-800 text-amber-700 dark:text-amber-300'
                }`}
              >
                {alerts.soundEnabled ? (
                  <Volume2 className="w-4 h-4" />
                ) : (
                  <VolumeX className="w-4 h-4" />
                )}
                {alerts.audioStatus === 'active'
                  ? 'Som ativo'
                  : alerts.audioStatus === 'muted'
                    ? 'Som mudo'
                    : 'Som bloqueado'}
              </button>

              <label className="flex items-center gap-2 text-stone-600 dark:text-stone-400">
                <span>Volume</span>
                <input
                  type="range"
                  min={0.1}
                  max={1}
                  step={0.1}
                  value={alerts.volume}
                  onChange={(e) => alerts.setVolume(Number(e.target.value))}
                  className="w-20 accent-[#EA1D2C]"
                />
              </label>

              <button
                type="button"
                onClick={() => void alerts.testSound('new_order')}
                className="px-3 py-2 min-h-[40px] rounded-xl border border-stone-200 dark:border-stone-700 hover:bg-stone-50 dark:hover:bg-stone-800 font-semibold"
              >
                Testar som
              </button>

              {alerts.unacceptedCount > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    alerts.silenceAllPending(alerts.unacceptedNewOrders.map((o) => o.id))
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-xl border border-red-200 dark:border-red-900 text-red-600 dark:text-red-400 font-semibold"
                >
                  <BellOff className="w-3.5 h-3.5" />
                  Silenciar alerta
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-3">
              {typeof Notification !== 'undefined' && alerts.notificationPermission !== 'granted' && (
                <button
                  type="button"
                  onClick={() => void alerts.requestNotificationPermission()}
                  className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-xl border border-stone-200 dark:border-stone-700 hover:bg-stone-50 dark:hover:bg-stone-800 font-semibold"
                >
                  <Bell className="w-3.5 h-3.5 text-[#EA1D2C]" />
                  Permitir notificações na aba
                </button>
              )}

              {canManageStore && (
                <label className="inline-flex items-center gap-2 cursor-pointer min-h-[40px] px-3 rounded-xl border border-stone-200 dark:border-stone-700">
                  <input
                    type="checkbox"
                    checked={Boolean(store.autoPrintOnAccept)}
                    onChange={() => void handleToggleAutoPrint()}
                    className="w-4 h-4 accent-[#EA1D2C]"
                  />
                  <Printer className="w-3.5 h-3.5 text-stone-500" />
                  <span className="font-semibold">Imprimir ao aceitar</span>
                </label>
              )}
            </div>
          </div>

          {/* Search & Filters */}
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-2.5 pt-2">
            <div className="flex items-center gap-2">
              <div className="relative flex-1 min-w-0">
                <Search className="w-4 h-4 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={searchText}
                  onChange={(e) => setSearchText(e.target.value)}
                  placeholder="Buscar #nº, cliente ou bairro..."
                  className="w-full pl-9 pr-3 py-2 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-950 text-xs"
                />
              </div>
              <MobileFilterDrawer
                title="Filtrar pedidos"
                activeCount={
                  (periodFilter !== 'today' ? 1 : 0) +
                  (typeFilter !== 'all' ? 1 : 0) +
                  (paymentFilter !== 'all' ? 1 : 0)
                }
                onReset={() => {
                  setPeriodFilter('today');
                  setTypeFilter('all');
                  setPaymentFilter('all');
                }}
              >
                <div className="space-y-3">
                  <div>
                    <label className="block text-xs font-bold mb-1">Período</label>
                    <select
                      value={periodFilter}
                      onChange={(e) => setPeriodFilter(e.target.value as 'today' | '7days' | 'all')}
                      className="w-full px-3 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-950 text-sm font-medium"
                    >
                      <option value="today">Hoje + abertos</option>
                      <option value="7days">Últimos 7 dias</option>
                      <option value="all">Todos carregados</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-bold mb-1">Tipo</label>
                    <select
                      value={typeFilter}
                      onChange={(e) =>
                        setTypeFilter(e.target.value as 'all' | DeliveryType | 'scheduled')
                      }
                      className="w-full px-3 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-950 text-sm font-medium"
                    >
                      <option value="all">Todos</option>
                      <option value="delivery">Somente Entrega</option>
                      <option value="pickup">Somente Retirada</option>
                      <option value="scheduled">Somente Agendados</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-bold mb-1">Pagamento</label>
                    <select
                      value={paymentFilter}
                      onChange={(e) => setPaymentFilter(e.target.value as 'all' | PaymentMethod)}
                      className="w-full px-3 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-950 text-sm font-medium"
                    >
                      <option value="all">Todos</option>
                      <option value="PIX_MANUAL">Pix (comprovante)</option>
                      <option value="DINHEIRO">Dinheiro</option>
                      <option value="CARTAO_NA_ENTREGA">Cartão na entrega</option>
                    </select>
                  </div>
                </div>
              </MobileFilterDrawer>
            </div>

            <select
              value={periodFilter}
              onChange={(e) => setPeriodFilter(e.target.value as 'today' | '7days' | 'all')}
              className="hidden md:block px-3 py-2 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-950 text-xs font-medium"
            >
              <option value="today">Período: Hoje + abertos</option>
              <option value="7days">Período: Últimos 7 dias</option>
              <option value="all">Período: Todos carregados</option>
            </select>

            <select
              value={typeFilter}
              onChange={(e) =>
                setTypeFilter(e.target.value as 'all' | DeliveryType | 'scheduled')
              }
              className="hidden md:block px-3 py-2 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-950 text-xs font-medium"
            >
              <option value="all">Tipo: Todos</option>
              <option value="delivery">Somente Entrega</option>
              <option value="pickup">Somente Retirada</option>
              <option value="scheduled">Somente Agendados</option>
            </select>

            <select
              value={paymentFilter}
              onChange={(e) => setPaymentFilter(e.target.value as 'all' | PaymentMethod)}
              className="hidden md:block px-3 py-2 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-950 text-xs font-medium"
            >
              <option value="all">Pagamento: Todos</option>
              <option value="PIX_MANUAL">Pix (comprovante)</option>
              <option value="DINHEIRO">Dinheiro</option>
              <option value="CARTAO_NA_ENTREGA">Cartão na entrega</option>
            </select>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => setOnlyPendingPix((prev) => !prev)}
              className={`inline-flex items-center gap-2 px-3.5 py-2 min-h-[40px] rounded-xl border text-xs font-bold transition-colors ${
                onlyPendingPix
                  ? 'bg-emerald-600 border-emerald-600 text-white'
                  : pendingPixOrders.length > 0
                    ? 'border-amber-400 bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200'
                    : 'border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-950 text-stone-700 dark:text-stone-300'
              }`}
            >
              <Clock className="w-4 h-4" />
              Pagamentos a confirmar ({pendingPixOrders.length})
            </button>

            <button
              type="button"
              onClick={() => setOnlyWithoutCourier((prev) => !prev)}
              className={`inline-flex items-center gap-2 px-3.5 py-2 min-h-[40px] rounded-xl border text-xs font-semibold transition-colors ${
                onlyWithoutCourier
                  ? 'bg-[#EA1D2C] border-[#EA1D2C] text-white'
                  : 'border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-950 text-stone-700 dark:text-stone-300'
              }`}
            >
              <Bike className="w-4 h-4" />
              Sem entregador ({withoutCourierCount})
            </button>
          </div>

          {actionFeedback && (
            <div className="space-y-1">
              <p
                className={`text-xs font-semibold ${
                  actionFeedback.type === 'error'
                    ? 'text-red-600 dark:text-red-400'
                    : 'text-emerald-700 dark:text-emerald-400'
                }`}
              >
                {actionFeedback.text}
              </p>
              <TechnicalErrorDetails
                diagnostic={actionFeedback.diagnostic}
                role={effectiveRole}
                isMaster={isMaster}
              />
            </div>
          )}
        </div>

        {/* Logistics & Dispatch Alerts */}
        {logisticAlerts.filter((a) => !a.key.startsWith('log_')).length > 0 && (
          <div className="p-4 rounded-2xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 space-y-2">
            <p className="text-xs font-bold text-red-800 dark:text-red-200 flex items-center gap-1.5">
              <AlertTriangle className="w-4 h-4" />
              Alertas operacionais de entrega
            </p>
            <div className="flex flex-wrap gap-2">
              {logisticAlerts
                .filter((a) => !a.key.startsWith('log_'))
                .map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => setSelectedOrderId(item.orderId)}
                    className="px-3 py-1.5 rounded-xl bg-white dark:bg-stone-900 border border-red-200 dark:border-red-800 text-xs font-semibold text-red-700 dark:text-red-300"
                  >
                    {item.label}
                  </button>
                ))}
            </div>
          </div>
        )}

        {/* Scheduled Orders Wake-up Highlight */}
        {scheduledUpcoming.length > 0 && (
          <div className="p-4 rounded-2xl bg-sky-50 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-900 space-y-2">
            <div className="flex items-center justify-between gap-2 text-xs font-bold text-sky-900 dark:text-sky-200">
              <span className="inline-flex items-center gap-1.5">
                <Clock className="w-4 h-4" />
                Pedidos agendados ativos ({scheduledUpcoming.length})
              </span>
              {alerts.wakingScheduledOrders.length > 0 && (
                <span className="text-[#EA1D2C]">
                  · {alerts.wakingScheduledOrders.length} próximo(s) do horário de preparo!
                </span>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              {scheduledUpcoming.map((o) => {
                const waking = alerts.wakingScheduledOrders.some((w) => w.id === o.id);
                return (
                  <button
                    key={o.id}
                    type="button"
                    onClick={() => setSelectedOrderId(o.id)}
                    className={`px-3 py-2 rounded-xl border text-xs font-mono ${
                      waking
                        ? 'bg-white dark:bg-stone-900 border-amber-400 font-bold text-amber-700 dark:text-amber-300'
                        : 'bg-white/80 dark:bg-stone-900/70 border-sky-200 dark:border-sky-800'
                    }`}
                  >
                    #{o.orderNumber} · {o.customerDisplayName} ·{' '}
                    {new Date(o.scheduledFor!).toLocaleTimeString('pt-BR', {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Loading skeleton */}
        {loading ? (
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {[1, 2, 3].map((k) => (
              <div
                key={k}
                className="h-48 rounded-2xl bg-stone-200 dark:bg-stone-800 animate-pulse"
              />
            ))}
          </div>
        ) : (
          <>
            {/* Mobile Tabs + List */}
            <div className="lg:hidden space-y-4">
              <div className="flex gap-1.5 overflow-x-auto pb-1">
                {KANBAN_COLUMNS.map((col) => {
                  const active = mobileColumn === col.id;
                  const count = groupedByColumn[col.id].length;
                  return (
                    <button
                      key={col.id}
                      type="button"
                      onClick={() => setMobileColumn(col.id)}
                      className={`px-3.5 py-2 min-h-[44px] rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 border ${
                        active
                          ? 'bg-[#EA1D2C] border-[#EA1D2C] text-white'
                          : 'bg-white dark:bg-stone-900 border-stone-200 dark:border-stone-800'
                      }`}
                    >
                      {col.label} ({count})
                    </button>
                  );
                })}
              </div>

              {groupedByColumn[mobileColumn].length === 0 ? (
                <div className="p-8 text-center rounded-2xl bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 text-xs text-stone-500">
                  Nenhum pedido nesta etapa no momento.
                </div>
              ) : (
                <div className="space-y-3">
                  {groupedByColumn[mobileColumn].map((o) => renderOrderCard(o))}
                </div>
              )}
            </div>

            {/* Desktop 6-Column Kanban */}
            <div className="hidden lg:grid grid-cols-6 gap-3 items-start">
              {KANBAN_COLUMNS.map((col) => {
                const list = groupedByColumn[col.id];
                return (
                  <section
                    key={col.id}
                    className="bg-stone-100/80 dark:bg-stone-900/50 border border-stone-200 dark:border-stone-800 rounded-2xl p-2.5 space-y-2.5 min-h-[420px]"
                  >
                    <header className="px-1.5 py-1 flex items-center justify-between gap-2">
                      <h3 className="font-display text-xs font-bold uppercase tracking-wide text-stone-700 dark:text-stone-300">
                        {col.label}
                      </h3>
                      <span className="font-mono text-xs font-bold tabular-nums text-stone-500">
                        {list.length}
                      </span>
                    </header>

                    {list.length === 0 ? (
                      <p className="text-[11px] text-stone-400 text-center py-8">Vazio</p>
                    ) : (
                      <div className="space-y-2.5">{list.map((o) => renderOrderCard(o))}</div>
                    )}
                  </section>
                );
              })}
            </div>

            {/* Bounded pagination load more */}
            {orders.length >= queryLimit && (
              <div className="flex justify-center pt-2">
                <button
                  type="button"
                  onClick={() => setQueryLimit((prev) => prev + 60)}
                  className="px-5 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 text-xs font-semibold hover:bg-stone-50 dark:hover:bg-stone-800"
                >
                  Carregar pedidos mais antigos
                </button>
              </div>
            )}
          </>
        )}
      </div>

      {/* ORDER DETAIL DRAWER */}
      {selectedOrder && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Detalhes do pedido ${selectedOrder.orderNumber}`}
          className="no-print fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex justify-end max-md:items-end"
          onClick={() => setSelectedOrderId(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xl bg-white dark:bg-stone-900 h-full max-md:h-auto max-md:max-h-[92dvh] max-md:rounded-t-3xl max-md:border-l-0 max-md:border-t max-md:pb-safe overflow-y-auto overscroll-contain border-l border-stone-200 dark:border-stone-800 flex flex-col"
          >
            <div className="md:hidden pt-2.5 pb-1 flex justify-center shrink-0">
              <div className="w-11 h-1.5 rounded-full bg-stone-300 dark:bg-stone-700" />
            </div>
            <div className="sticky top-0 z-10 bg-white dark:bg-stone-900 px-6 max-md:px-4 py-4 max-md:py-3 border-b border-stone-200 dark:border-stone-800 flex items-center justify-between gap-4">
              <div>
                <p className="text-xs text-stone-500">
                  {ORDER_STATUS_META[selectedOrder.status]?.label} ·{' '}
                  {selectedOrder.deliveryType === 'pickup' ? 'Retirada' : 'Entrega'}
                </p>
                <h3 className="font-display text-lg font-extrabold font-mono">
                  Pedido #{selectedOrder.orderNumber}
                </h3>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void triggerThermalPrint(selectedOrder, selectedPrivate)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 text-xs font-semibold hover:bg-stone-50 dark:hover:bg-stone-800"
                >
                  <Printer className="w-4 h-4" />
                  Imprimir
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedOrderId(null)}
                  aria-label="Fechar detalhes"
                  className="p-2 min-h-[44px] min-w-[44px] rounded-xl hover:bg-stone-100 dark:hover:bg-stone-800 flex items-center justify-center"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="p-6 space-y-6">
              {/* Customer & WhatsApp */}
              <div className="p-4 rounded-2xl border border-stone-200 dark:border-stone-800 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-xs text-stone-500">Cliente</p>
                    <p className="text-sm font-bold">
                      {selectedPrivate?.customerName || selectedOrder.customerDisplayName}
                    </p>
                    {loadingPrivate ? (
                      <p className="text-xs text-stone-400">Carregando contato...</p>
                    ) : selectedPrivate?.customerPhone ? (
                      <p className="text-xs font-mono text-stone-600 dark:text-stone-300">
                        {selectedPrivate.customerPhone}
                      </p>
                    ) : (
                      <p className="text-xs text-stone-400">Contato restrito ao perfil</p>
                    )}
                  </div>

                  {selectedPrivate?.customerPhone && (
                    <a
                      href={buildWhatsAppLink(
                        selectedPrivate.customerPhone,
                        `Olá ${selectedPrivate.customerName}! Sobre seu pedido #${selectedOrder.orderNumber} em ${selectedOrder.storeName}:`
                      )}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[44px] rounded-xl bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700"
                    >
                      <MessageCircle className="w-4 h-4" />
                      WhatsApp do cliente
                    </a>
                  )}
                </div>

                {/* Optional WhatsApp Status Update buttons */}
                {selectedPrivate?.customerPhone && (
                  <div className="pt-2 border-t border-stone-100 dark:border-stone-800 space-y-1.5">
                    <p className="text-[11px] font-semibold text-stone-500">
                      Enviar atualização rápida via WhatsApp:
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {(['CONFIRMADO', 'PRONTO', 'SAIU_PARA_ENTREGA'] as const).map((st) => {
                        const msg = renderStatusWhatsAppMessage(
                          selectedOrder,
                          st,
                          store.whatsappStatusTemplates,
                          `${window.location.origin}/pedido/${selectedOrder.id}`
                        );
                        return (
                          <a
                            key={st}
                            href={buildWhatsAppLink(selectedPrivate.customerPhone, msg)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="px-3 py-1.5 rounded-lg border border-stone-200 dark:border-stone-700 hover:bg-stone-50 dark:hover:bg-stone-800 text-[11px] font-semibold"
                          >
                            Avisar: {ORDER_STATUS_META[st].shortLabel}
                          </a>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              {/* Delivery Address + Google Maps */}
              {selectedOrder.deliveryType === 'delivery' ? (
                <div className="space-y-2.5">
                  <h4 className="text-xs font-bold uppercase tracking-wide text-stone-500 flex items-center gap-1.5">
                    <Truck className="w-3.5 h-3.5" />
                    Endereço de entrega
                  </h4>
                  {selectedPrivate?.address && (
                    <div className="text-xs text-stone-700 dark:text-stone-300 space-y-0.5">
                      <p className="font-semibold">
                        {selectedPrivate.address.street}, {selectedPrivate.address.number}
                        {selectedPrivate.address.complement
                          ? ` — ${selectedPrivate.address.complement}`
                          : ''}
                      </p>
                      <p>
                        {selectedPrivate.address.neighborhood} · {selectedPrivate.address.city}/
                        {selectedPrivate.address.state} · CEP {selectedPrivate.address.cep}
                      </p>
                      {selectedPrivate.address.reference && (
                        <p className="text-stone-500">Ref.: {selectedPrivate.address.reference}</p>
                      )}
                    </div>
                  )}
                  <OrderLocationMap
                    address={selectedPrivate?.address}
                    deliverySummary={selectedOrder.deliverySummary}
                  />
                </div>
              ) : (
                <div className="p-3.5 rounded-2xl bg-stone-50 dark:bg-stone-800/50 border border-stone-200 dark:border-stone-800 text-xs flex items-center gap-2">
                  <StoreIcon className="w-4 h-4 text-[#EA1D2C]" />
                  <span>Retirada no balcão da loja</span>
                </div>
              )}

              {/* ETA Adjustment */}
              {!ORDER_STATUS_META[selectedOrder.status]?.isTerminal && canUpdateStatus && (
                <div className="p-4 rounded-2xl border border-stone-200 dark:border-stone-800 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="text-xs font-bold">Previsão de tempo ao cliente</p>
                    <p className="text-[11px] text-stone-500">
                      Exibida ao vivo em /pedido/{selectedOrder.id.slice(0, 8)}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min={5}
                      max={360}
                      value={etaDraft}
                      onChange={(e) => setEtaDraft(Number(e.target.value) || 30)}
                      className="w-20 px-2.5 py-2 min-h-[40px] rounded-xl border border-stone-200 dark:border-stone-700 text-center font-mono text-xs"
                    />
                    <span className="text-xs text-stone-500">min</span>
                    <button
                      type="button"
                      onClick={() => void handleSaveEta()}
                      disabled={actionBusyId === selectedOrder.id || !alerts.isOnline}
                      className="px-3.5 py-2 min-h-[40px] rounded-xl bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 text-xs font-semibold"
                    >
                      Atualizar
                    </button>
                  </div>
                </div>
              )}

              {/* Courier Dispatch & WhatsApp Management (Fase 4) */}
              {selectedOrder.deliveryType === 'delivery' && (
                <div className="p-4 rounded-2xl border border-stone-200 dark:border-stone-800 space-y-3 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Bike className="w-4 h-4 text-[#EA1D2C]" />
                      <div>
                        <p className="font-bold">Entregador responsável</p>
                        <p className="text-stone-500">
                          {selectedOrder.courierName
                            ? `${selectedOrder.courierName} · ${selectedOrder.deliveryStage || 'A_CAMINHO_LOJA'}`
                            : selectedOrder.dispatchStatus === 'SEM_ENTREGADOR'
                              ? 'Sem entregador disponível na fila'
                              : selectedOrder.dispatchStatus === 'OFERTA_ENVIADA'
                                ? 'Oferta pendente com entregador'
                                : 'Aguardando despacho'}
                        </p>
                      </div>
                    </div>
                    {selectedOrder.confirmationCode && (
                      <span className="font-mono font-bold px-2.5 py-1 rounded-lg bg-stone-100 dark:bg-stone-800">
                        Cód: {selectedOrder.confirmationCode}
                      </span>
                    )}
                  </div>

                  {selectedOrder.courierIncident && (
                    <div className="p-2.5 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-red-700 dark:text-red-300 font-semibold">
                      Ocorrência: {selectedOrder.courierIncident.type}
                      {selectedOrder.courierIncident.notes ? ` — ${selectedOrder.courierIncident.notes}` : ''}
                    </div>
                  )}

                  {!ORDER_STATUS_META[selectedOrder.status]?.isTerminal &&
                    (hasPermission('manageCouriers') || canUpdateStatus) && (
                      <div className="space-y-2 pt-1">
                        <div className="flex flex-wrap gap-2">
                          <select
                            value={manualCourierId}
                            onChange={(e) => setManualCourierId(e.target.value)}
                            className="flex-1 min-w-[180px] px-3 py-2 min-h-[40px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-xs"
                          >
                            <option value="">
                              {selectableCouriers.length === 0
                                ? 'Nenhum entregador ONLINE_LIVRE'
                                : 'Selecionar entregador disponível...'}
                            </option>
                            {selectableCouriers.map((c) => (
                              <option key={c.uid} value={c.uid}>
                                {c.name} ({c.affiliationType === 'store' ? 'Próprio' : 'Plataforma'} · {c.vehicleType})
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            disabled={!manualCourierId || dispatchBusy}
                            onClick={async () => {
                              const target = selectableCouriers.find((c) => c.uid === manualCourierId);
                              if (!target) return;
                              setDispatchBusy(true);
                              setHighlightedWhatsappLink(null);
                              try {
                                const res = await manualAssignCourier({
                                  order: selectedOrder,
                                  store,
                                  courier: target,
                                  actorUid,
                                  actorName,
                                });
                                setManualCourierId('');
                                if (res.mode === 'assigned' && store.autoOpenCourierWhatsapp && target.phone) {
                                  const msg = renderCourierWhatsAppMessage({
                                    order: selectedOrder,
                                    customerPrivate: selectedPrivate,
                                    storeAddress: store.address,
                                    trackingUrl: `${window.location.origin}/pedido/${selectedOrder.id}`,
                                    customTemplate: store.courierWhatsappTemplate,
                                  });
                                  setHighlightedWhatsappLink(buildWhatsAppLink(target.phone, msg));
                                }
                                setActionFeedback({
                                  type: 'ok',
                                  text:
                                    res.mode === 'offered'
                                      ? `Oferta enviada para ${target.name}.`
                                      : `${target.name} atribuído ao pedido.`,
                                });
                              } catch (err) {
                                setActionFeedback({
                                  type: 'error',
                                  text: err instanceof Error ? err.message : 'Erro ao atribuir entregador.',
                                });
                              } finally {
                                setDispatchBusy(false);
                              }
                            }}
                            className="px-3.5 py-2 min-h-[40px] rounded-xl bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 font-semibold disabled:opacity-50"
                          >
                            {selectedOrder.courierId ? 'Trocar' : 'Atribuir'}
                          </button>
                        </div>

                        <div className="flex flex-wrap gap-2">
                          {!selectedOrder.courierId && (
                            <button
                              type="button"
                              disabled={dispatchBusy}
                              onClick={async () => {
                                setDispatchBusy(true);
                                try {
                                  const res = await dispatchNextCourier(selectedOrder.id, {
                                    actorUid,
                                    actorName,
                                    preferredStore: store,
                                  });
                                  setActionFeedback({
                                    type: res.status === 'OFFER_SENT' ? 'ok' : 'error',
                                    text:
                                      res.status === 'OFFER_SENT'
                                        ? `Oferta disparada para ${res.courierName}!`
                                        : 'Nenhum entregador elegível online no momento.',
                                  });
                                } finally {
                                  setDispatchBusy(false);
                                }
                              }}
                              className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] rounded-xl border border-stone-200 dark:border-stone-700 hover:bg-stone-50 dark:hover:bg-stone-800 font-semibold"
                            >
                              <Send className="w-3.5 h-3.5 text-[#EA1D2C]" />
                              Disparar automático agora
                            </button>
                          )}

                          {selectedOrder.courierId && (
                            <button
                              type="button"
                              disabled={dispatchBusy}
                              onClick={async () => {
                                setDispatchBusy(true);
                                try {
                                  await unassignOrderCourier({
                                    order: selectedOrder,
                                    actorUid,
                                    actorName,
                                    reason: 'Desvinculado pelo painel da loja',
                                  });
                                  setActionFeedback({ type: 'ok', text: 'Entregador desvinculado.' });
                                } finally {
                                  setDispatchBusy(false);
                                }
                              }}
                              className="px-3 py-2 min-h-[38px] rounded-xl border border-red-200 dark:border-red-900 text-red-600 font-semibold"
                            >
                              Desvincular
                            </button>
                          )}
                        </div>
                      </div>
                    )}

                  {selectedOrder.courierPhone && (
                    <div className="flex flex-wrap gap-2 pt-2 border-t border-stone-100 dark:border-stone-800">
                      <a
                        href={buildWhatsAppLink(
                          selectedOrder.courierPhone,
                          renderCourierWhatsAppMessage({
                            order: selectedOrder,
                            customerPrivate: selectedPrivate,
                            storeAddress: store.address,
                            trackingUrl: `${window.location.origin}/pedido/${selectedOrder.id}`,
                            customTemplate: store.courierWhatsappTemplate,
                          })
                        )}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={`inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-xl font-bold text-white ${
                          highlightedWhatsappLink ? 'bg-emerald-700 ring-2 ring-emerald-400' : 'bg-emerald-600'
                        }`}
                      >
                        <MessageCircle className="w-4 h-4" />
                        Enviar WhatsApp ao entregador
                      </a>
                      <button
                        type="button"
                        onClick={async () => {
                          const msg = renderCourierWhatsAppMessage({
                            order: selectedOrder,
                            customerPrivate: selectedPrivate,
                            storeAddress: store.address,
                            trackingUrl: `${window.location.origin}/pedido/${selectedOrder.id}`,
                            customTemplate: store.courierWhatsappTemplate,
                          });
                          await navigator.clipboard.writeText(msg).catch(() => {});
                          setActionFeedback({ type: 'ok', text: 'Dados da entrega copiados!' });
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-xl border border-stone-200 dark:border-stone-700 font-semibold"
                      >
                        <ClipboardCopy className="w-3.5 h-3.5" />
                        Copiar p/ WhatsApp
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Full Items */}
              <div className="space-y-2">
                <h4 className="text-xs font-bold uppercase tracking-wide text-stone-500">
                  Itens completos ({selectedOrder.items.length})
                </h4>
                <div className="divide-y divide-stone-200 dark:divide-stone-800 border border-stone-200 dark:border-stone-800 rounded-2xl px-4">
                  {selectedOrder.items.map((item, idx) => (
                    <div key={`${item.productId}-${idx}`} className="py-3 flex justify-between gap-3 text-xs">
                      <div className="space-y-0.5">
                        <p className="font-bold text-sm">
                          {item.quantity}x {item.name}
                          {item.variationName ? ` (${item.variationName})` : ''}
                        </p>
                        {item.addons.map((a, aIdx) => (
                          <p key={aIdx} className="text-stone-500">
                            + {a.optionName}
                            {a.price > 0 ? ` (${formatCurrencyBRL(a.price)})` : ''}
                          </p>
                        ))}
                        {item.notes && (
                          <p className="mt-1 px-2 py-1 rounded-lg bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 font-semibold">
                            Obs.: {item.notes}
                          </p>
                        )}
                      </div>
                      <span className="font-mono font-bold tabular-nums shrink-0 text-sm">
                        {formatCurrencyBRL(item.lineTotal)}
                      </span>
                    </div>
                  ))}
                </div>
                {selectedOrder.notes && (
                  <p className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 text-xs font-bold text-amber-900 dark:text-amber-200">
                    Observação geral: {selectedOrder.notes}
                  </p>
                )}
              </div>

              {/* Pix Manual Confirmation Panel inside Drawer */}
              {normalizePaymentMethod(selectedOrder.paymentMethod) === 'PIX_MANUAL' && (
                <div className="p-4 rounded-2xl border-2 border-emerald-500/40 bg-emerald-50/40 dark:bg-emerald-950/20 space-y-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="font-bold text-sm">
                        Pix Manual ·{' '}
                        {PAYMENT_STATUS_LABELS[normalizePaymentStatus(selectedOrder.paymentStatus)]}
                      </p>
                      {selectedOrder.pixProofNotifiedAt && (
                        <p className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                          Cliente clicou em “Já enviei o comprovante” às{' '}
                          {new Date(selectedOrder.pixProofNotifiedAt).toLocaleTimeString('pt-BR', {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </p>
                      )}
                      {selectedOrder.paymentConfirmedByName && (
                        <p className="text-[11px] text-stone-600 dark:text-stone-400">
                          Confirmado por {selectedOrder.paymentConfirmedByName}
                          {selectedOrder.paymentConfirmationNote
                            ? ` · Ref: ${selectedOrder.paymentConfirmationNote}`
                            : ''}
                        </p>
                      )}
                    </div>
                    <strong className="font-mono text-base">
                      {formatCurrencyBRL(selectedOrder.total)}
                    </strong>
                  </div>

                  {normalizePaymentStatus(selectedOrder.paymentStatus) === 'aguardando_comprovante' &&
                    !ORDER_STATUS_META[selectedOrder.status]?.isTerminal &&
                    canConfirmPayments && (
                      <div className="flex flex-wrap gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => {
                            setPixConfirmNote('');
                            setPixConfirmModalOrder(selectedOrder);
                          }}
                          className="flex-1 px-4 py-2.5 min-h-[42px] rounded-xl bg-emerald-600 text-white font-bold hover:bg-emerald-700"
                        >
                          Confirmar pagamento recebido
                        </button>
                        <button
                          type="button"
                          disabled={pixBusy}
                          onClick={async () => {
                            setPixBusy(true);
                            try {
                              await markOrderPixUnpaid({
                                orderId: selectedOrder.id,
                                storeId: store.id,
                                cancelOrder: true,
                                reason: 'Pagamento Pix não recebido / comprovante não confirmado.',
                                actorUid,
                                actorName,
                              });
                              setActionFeedback({
                                type: 'ok',
                                text: `Pedido #${selectedOrder.orderNumber} marcado como não pago e cancelado (estoque/cupom devolvidos).`,
                              });
                            } catch (err) {
                              setActionFeedback({
                                type: 'error',
                                text: err instanceof Error ? err.message : 'Erro ao marcar não pago.',
                              });
                            } finally {
                              setPixBusy(false);
                            }
                          }}
                          className="px-3.5 py-2.5 min-h-[42px] rounded-xl border border-red-300 dark:border-red-800 text-red-600 dark:text-red-400 font-bold"
                        >
                          Não recebido / cancelar
                        </button>
                      </div>
                    )}

                  {normalizePaymentStatus(selectedOrder.paymentStatus) === 'pago' &&
                    canConfirmPayments && (
                      <button
                        type="button"
                        onClick={() => {
                          setPixUnmarkReason('');
                          setPixUnmarkModalOrder(selectedOrder);
                        }}
                        className="text-[11px] font-semibold text-amber-700 dark:text-amber-300 underline"
                      >
                        Desmarcar pagamento (auditado, exige motivo)
                      </button>
                    )}
                </div>
              )}

              {/* Financials */}
              <div className="p-4 rounded-2xl bg-stone-50 dark:bg-stone-800/40 border border-stone-200 dark:border-stone-800 space-y-1.5 text-xs tabular-nums">
                <div className="flex justify-between">
                  <span>Pagamento</span>
                  <strong>{PAYMENT_LABELS[normalizePaymentMethod(selectedOrder.paymentMethod)]}</strong>
                </div>
                {selectedOrder.paymentMethod === 'DINHEIRO' && selectedOrder.changeFor ? (
                  <div className="flex justify-between text-amber-700 dark:text-amber-300">
                    <span>Troco para</span>
                    <strong className="font-mono">
                      {formatCurrencyBRL(selectedOrder.changeFor)} (levar{' '}
                      {formatCurrencyBRL(Math.max(0, selectedOrder.changeFor - selectedOrder.total))})
                    </strong>
                  </div>
                ) : null}
                <div className="flex justify-between text-stone-500 pt-1">
                  <span>Subtotal</span>
                  <span className="font-mono">{formatCurrencyBRL(selectedOrder.subtotal)}</span>
                </div>
                {selectedOrder.discount > 0 && (
                  <div className="flex justify-between text-emerald-700 dark:text-emerald-400">
                    <span>
                      Descontos {selectedOrder.couponCode ? `(${selectedOrder.couponCode})` : ''}
                    </span>
                    <span className="font-mono">-{formatCurrencyBRL(selectedOrder.discount)}</span>
                  </div>
                )}
                <div className="flex justify-between text-stone-500">
                  <span>Entrega</span>
                  <span className="font-mono">
                    {selectedOrder.deliveryFee === 0
                      ? 'Grátis'
                      : formatCurrencyBRL(selectedOrder.deliveryFee)}
                  </span>
                </div>
                <div className="flex justify-between font-bold text-sm pt-2 border-t border-stone-200 dark:border-stone-700">
                  <span>Total</span>
                  <span className="font-mono text-[#EA1D2C]">
                    {formatCurrencyBRL(selectedOrder.total)}
                  </span>
                </div>
                {selectedOrder.financialSnapshot && (
                  <div className="pt-2 mt-2 border-t border-stone-200 dark:border-stone-700 space-y-1 text-[11px] text-stone-500">
                    <div className="flex justify-between">
                      <span>Comissão plataforma ({selectedOrder.financialSnapshot.platformCommissionPercent}%)</span>
                      <span className="font-mono">
                        -{formatCentsBRL(selectedOrder.financialSnapshot.platformCommissionCents)}
                      </span>
                    </div>
                    {selectedOrder.financialSnapshot.courierPayoutCents > 0 && (
                      <div className="flex justify-between">
                        <span>Repasse entregador</span>
                        <span className="font-mono">
                          -{formatCentsBRL(selectedOrder.financialSnapshot.courierPayoutCents)}
                        </span>
                      </div>
                    )}
                    <div className="flex justify-between font-bold text-stone-800 dark:text-stone-200">
                      <span>Líquido estimado da loja</span>
                      <span className="font-mono">
                        {formatCentsBRL(selectedOrder.financialSnapshot.storeNetCents)}
                      </span>
                    </div>
                    {(selectedOrder.financialSnapshot.refundedCents || 0) > 0 && (
                      <div className="flex justify-between font-bold text-red-600">
                        <span>Estornado</span>
                        <span className="font-mono">
                          -{formatCentsBRL(selectedOrder.financialSnapshot.refundedCents)}
                        </span>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Status History */}
              <div className="space-y-2">
                <h4 className="text-xs font-bold uppercase tracking-wide text-stone-500">
                  Histórico de status
                </h4>
                <ol className="space-y-2 text-xs border border-stone-200 dark:border-stone-800 rounded-2xl p-4">
                  {selectedOrder.statusHistory.map((h, i) => (
                    <li key={`${h.status}-${i}`} className="flex items-start justify-between gap-2">
                      <div>
                        <p className="font-bold">
                          {ORDER_STATUS_META[h.status]?.label || h.status}
                        </p>
                        {(h.byName || h.by) && (
                          <p className="text-[11px] text-stone-500">
                            Por: {h.byName || h.by}
                            {h.reason ? ` · Motivo: ${h.reason}` : ''}
                          </p>
                        )}
                      </div>
                      <span className="font-mono text-[11px] text-stone-500 shrink-0">
                        {new Date(h.at).toLocaleTimeString('pt-BR', {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                    </li>
                  ))}
                </ol>
              </div>

              {/* Thermal Preview & Width */}
              <div className="space-y-3 pt-2 border-t border-stone-200 dark:border-stone-800">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="text-xs font-bold uppercase tracking-wide text-stone-500">
                    Prévia da comanda térmica
                  </h4>
                  <div className="flex gap-1.5 text-xs">
                    {(['58mm', '80mm'] as ReceiptWidth[]).map((w) => (
                      <button
                        key={w}
                        type="button"
                        onClick={() => setReceiptWidth(w)}
                        className={`px-2.5 py-1 rounded-lg border font-mono ${
                          receiptWidth === w
                            ? 'bg-stone-900 text-white border-stone-900 dark:bg-stone-100 dark:text-stone-900'
                            : 'border-stone-200 dark:border-stone-700'
                        }`}
                      >
                        {w}
                      </button>
                    ))}
                  </div>
                </div>
                <ThermalReceipt
                  order={selectedOrder}
                  customerPrivate={selectedPrivate}
                  width={receiptWidth}
                />
              </div>

              {/* Cancel & Financial Refund Actions in Drawer */}
              <div className="flex flex-wrap gap-2">
                {!ORDER_STATUS_META[selectedOrder.status]?.isTerminal && canCancel && (
                  <button
                    type="button"
                    onClick={() => {
                      setCancelReasonInput('');
                      setCancelModalOrder(selectedOrder);
                    }}
                    className="flex-1 py-3 min-h-[44px] rounded-xl border border-red-300 dark:border-red-900 text-red-600 dark:text-red-400 text-xs font-bold hover:bg-red-50 dark:hover:bg-red-950/30 flex items-center justify-center gap-2"
                  >
                    <XCircle className="w-4 h-4" />
                    Cancelar pedido
                  </button>
                )}

                {canCancel && (
                  <button
                    type="button"
                    onClick={() => {
                      setRefundType('partial');
                      setRefundAmountReais(
                        String(centsToReais(reaisToCents(selectedOrder.total))).replace('.', ',')
                      );
                      setRefundReasonInput('');
                      setRefundRestoreCoupon(true);
                      setRefundModalOrder(selectedOrder);
                    }}
                    className="flex-1 py-3 min-h-[44px] rounded-xl border border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-300 text-xs font-bold hover:bg-amber-50 dark:hover:bg-amber-950/30 flex items-center justify-center gap-2"
                  >
                    Registrar estorno
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ACCEPT WITH ETA MODAL */}
      {acceptModalOrder && (
        <div
          role="dialog"
          aria-modal="true"
          className="no-print fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center max-md:items-end justify-center p-4 max-md:p-0"
        >
          <form
            onSubmit={handleConfirmAccept}
            className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl max-md:rounded-b-none max-md:max-h-[90dvh] max-md:overflow-y-auto max-md:pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))] p-6 max-md:p-4 w-full max-w-md space-y-4"
          >
            <h3 className="font-display text-lg font-bold">
              Confirmar pedido #{acceptModalOrder.orderNumber}
            </h3>
            <p className="text-xs text-stone-500">
              Informe o tempo estimado que o cliente verá no rastreamento ao vivo:
            </p>
            <div className="flex flex-wrap gap-2">
              {[20, 30, 40, 50, 60].map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setAcceptEtaInput(m)}
                  className={`px-3 py-2 min-h-[40px] rounded-xl border text-xs font-mono font-bold ${
                    acceptEtaInput === m
                      ? 'bg-[#EA1D2C] border-[#EA1D2C] text-white'
                      : 'border-stone-200 dark:border-stone-700'
                  }`}
                >
                  {m} min
                </button>
              ))}
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Minutos personalizados</label>
              <input
                type="number"
                min={5}
                max={360}
                required
                value={acceptEtaInput}
                onChange={(e) => setAcceptEtaInput(Number(e.target.value) || 35)}
                className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 font-mono text-sm"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setAcceptModalOrder(null)}
                className="px-4 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 text-xs font-semibold"
              >
                Voltar
              </button>
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-5 py-2.5 min-h-[44px] rounded-xl bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700"
              >
                <Check className="w-4 h-4" />
                Confirmar pedido
              </button>
            </div>
          </form>
        </div>
      )}

      {/* CANCEL WITH MANDATORY REASON MODAL */}
      {cancelModalOrder && (
        <div
          role="dialog"
          aria-modal="true"
          className="no-print fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center max-md:items-end justify-center p-4 max-md:p-0"
        >
          <form
            onSubmit={handleConfirmCancel}
            className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl max-md:rounded-b-none max-md:max-h-[90dvh] max-md:overflow-y-auto max-md:pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))] p-6 max-md:p-4 w-full max-w-md space-y-4"
          >
            <h3 className="font-display text-lg font-bold text-red-600">
              Cancelar pedido #{cancelModalOrder.orderNumber}
            </h3>
            <p className="text-xs text-stone-500">
              O motivo é obrigatório e ficará visível para o cliente e na auditoria da loja.
            </p>
            <div className="flex flex-wrap gap-1.5">
              {[
                'Ingrediente em falta',
                'Fora do horário / cozinha lotada',
                'Endereço fora da área',
                'Solicitado pelo cliente',
              ].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setCancelReasonInput(preset)}
                  className="px-2.5 py-1.5 rounded-lg border border-stone-200 dark:border-stone-700 text-[11px] hover:bg-stone-50 dark:hover:bg-stone-800"
                >
                  {preset}
                </button>
              ))}
            </div>
            <textarea
              required
              minLength={3}
              maxLength={300}
              rows={3}
              value={cancelReasonInput}
              onChange={(e) => setCancelReasonInput(e.target.value)}
              placeholder="Descreva o motivo do cancelamento..."
              className="w-full p-3 rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-sm"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCancelModalOrder(null)}
                className="px-4 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 text-xs font-semibold"
              >
                Manter pedido
              </button>
              <button
                type="submit"
                className="px-5 py-2.5 min-h-[44px] rounded-xl bg-red-600 text-white text-xs font-bold hover:bg-red-700"
              >
                Confirmar cancelamento
              </button>
            </div>
          </form>
        </div>
      )}

      {/* REFUND MODAL */}
      {refundModalOrder && (
        <div
          role="dialog"
          aria-modal="true"
          className="no-print fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center max-md:items-end justify-center p-4 max-md:p-0"
        >
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setRefundBusy(true);
              try {
                await refundOrderTransaction({
                  orderId: refundModalOrder.id,
                  type: refundType,
                  amountCents: reaisToCents(Number(refundAmountReais.replace(',', '.')) || 0),
                  reason: refundReasonInput,
                  restoreCouponUsage: refundRestoreCoupon,
                  actorUid,
                  actorName,
                });
                setRefundModalOrder(null);
                setActionFeedback({
                  type: 'ok',
                  text: `Estorno registrado no pedido #${refundModalOrder.orderNumber} com trilha de auditoria.`,
                });
              } catch (err) {
                setActionFeedback({
                  type: 'error',
                  text: err instanceof Error ? err.message : 'Erro ao registrar estorno.',
                });
              } finally {
                setRefundBusy(false);
              }
            }}
            className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl max-md:rounded-b-none max-md:max-h-[90dvh] max-md:overflow-y-auto max-md:pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))] p-6 max-md:p-4 w-full max-w-md space-y-4"
          >
            <h3 className="font-display text-lg font-bold">
              Estorno financeiro · #{refundModalOrder.orderNumber}
            </h3>
            <div className="grid grid-cols-2 gap-2 text-xs">
              <button
                type="button"
                onClick={() => setRefundType('partial')}
                className={`py-2.5 rounded-xl border font-bold ${
                  refundType === 'partial'
                    ? 'bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900'
                    : 'border-stone-200 dark:border-stone-700'
                }`}
              >
                Estorno parcial
              </button>
              <button
                type="button"
                onClick={() => setRefundType('total')}
                className={`py-2.5 rounded-xl border font-bold ${
                  refundType === 'total'
                    ? 'bg-red-600 text-white border-red-600'
                    : 'border-stone-200 dark:border-stone-700'
                }`}
              >
                Estorno total + cancelar
              </button>
            </div>
            {refundType === 'partial' && (
              <div>
                <label className="block text-xs font-semibold mb-1">Valor do estorno (R$)</label>
                <input
                  type="text"
                  required
                  value={refundAmountReais}
                  onChange={(e) => setRefundAmountReais(e.target.value)}
                  className="w-full px-3 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 font-mono text-sm"
                />
              </div>
            )}
            <div>
              <label className="block text-xs font-semibold mb-1">Motivo (gravado em auditoria)</label>
              <textarea
                required
                minLength={3}
                rows={2}
                value={refundReasonInput}
                onChange={(e) => setRefundReasonInput(e.target.value)}
                placeholder="Ex: Item faltante na embalagem"
                className="w-full p-2.5 rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-xs"
              />
            </div>
            {refundModalOrder.couponCode && (
              <label className="inline-flex items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  checked={refundRestoreCoupon}
                  onChange={(e) => setRefundRestoreCoupon(e.target.checked)}
                  className="accent-[#EA1D2C]"
                />
                Devolver uso do cupom ({refundModalOrder.couponCode}) ao cliente
              </label>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRefundModalOrder(null)}
                className="px-4 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 text-xs font-semibold"
              >
                Voltar
              </button>
              <button
                type="submit"
                disabled={refundBusy}
                className="px-5 py-2.5 min-h-[44px] rounded-xl bg-amber-600 text-white text-xs font-bold hover:bg-amber-700 disabled:opacity-60"
              >
                {refundBusy ? 'Processando...' : 'Confirmar estorno'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* PIX MANUAL CONFIRMATION MODAL WITH ANTIFRAUD WARNING */}
      {pixConfirmModalOrder && (
        <div
          role="dialog"
          aria-modal="true"
          className="no-print fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center max-md:items-end justify-center p-4 max-md:p-0"
        >
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setPixBusy(true);
              try {
                await confirmOrderPixPayment({
                  orderId: pixConfirmModalOrder.id,
                  storeId: store.id,
                  actorUid,
                  actorName,
                  transactionNote: pixConfirmNote,
                });
                setActionFeedback({
                  type: 'ok',
                  text: `Pagamento Pix do pedido #${pixConfirmModalOrder.orderNumber} confirmado e liberado!`,
                });
                setPixConfirmModalOrder(null);
              } catch (err) {
                setActionFeedback({
                  type: 'error',
                  text: err instanceof Error ? err.message : 'Erro ao confirmar pagamento Pix.',
                });
              } finally {
                setPixBusy(false);
              }
            }}
            className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl max-md:rounded-b-none max-md:max-h-[90dvh] max-md:overflow-y-auto max-md:pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))] p-6 max-md:p-4 w-full max-w-md space-y-4"
          >
            <h3 className="font-display text-lg font-bold text-emerald-700 dark:text-emerald-400">
              Confirmar Pix · Pedido #{pixConfirmModalOrder.orderNumber}
            </h3>
            <p className="font-mono text-2xl font-extrabold">
              {formatCurrencyBRL(pixConfirmModalOrder.total)}
            </p>
            <div className="p-3.5 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2.5">
              <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
              <p className="font-semibold">
                Confira o valor no aplicativo do seu banco. Print de comprovante pode ser falsificado.
              </p>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">
                Observação ou ID/E2E da transação (opcional)
              </label>
              <input
                type="text"
                maxLength={140}
                value={pixConfirmNote}
                onChange={(e) => setPixConfirmNote(e.target.value)}
                placeholder="Ex.: Recebido às 20:14 · Banco Inter"
                className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-xs"
              />
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setPixConfirmModalOrder(null)}
                className="px-4 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 text-xs font-semibold"
              >
                Voltar
              </button>
              <button
                type="submit"
                disabled={pixBusy}
                className="px-5 py-2.5 min-h-[44px] rounded-xl bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700 disabled:opacity-60"
              >
                {pixBusy ? 'Confirmando...' : 'Sim, conferi no banco'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* PIX UNMARK MODAL (MANDATORY REASON + AUDIT) */}
      {pixUnmarkModalOrder && (
        <div
          role="dialog"
          aria-modal="true"
          className="no-print fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center max-md:items-end justify-center p-4 max-md:p-0"
        >
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setPixBusy(true);
              try {
                await unmarkOrderPixPayment({
                  orderId: pixUnmarkModalOrder.id,
                  storeId: store.id,
                  reason: pixUnmarkReason,
                  actorUid,
                  actorName,
                });
                setActionFeedback({
                  type: 'ok',
                  text: `Confirmação de Pix desmarcada no pedido #${pixUnmarkModalOrder.orderNumber} (registrado em auditoria).`,
                });
                setPixUnmarkModalOrder(null);
              } catch (err) {
                setActionFeedback({
                  type: 'error',
                  text: err instanceof Error ? err.message : 'Erro ao desmarcar pagamento.',
                });
              } finally {
                setPixBusy(false);
              }
            }}
            className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl max-md:rounded-b-none max-md:max-h-[90dvh] max-md:overflow-y-auto max-md:pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))] p-6 max-md:p-4 w-full max-w-md space-y-4"
          >
            <h3 className="font-display text-lg font-bold text-amber-700">
              Desmarcar Pix · Pedido #{pixUnmarkModalOrder.orderNumber}
            </h3>
            <p className="text-xs text-stone-500">
              O pedido voltará para "Aguardando comprovante". Esta ação exige motivo e fica gravada em auditLogs.
            </p>
            <textarea
              required
              minLength={3}
              rows={3}
              value={pixUnmarkReason}
              onChange={(e) => setPixUnmarkReason(e.target.value)}
              placeholder="Ex.: Confirmado por engano no pedido errado"
              className="w-full p-3 rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-xs"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPixUnmarkModalOrder(null)}
                className="px-4 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 text-xs font-semibold"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={pixBusy}
                className="px-5 py-2.5 min-h-[44px] rounded-xl bg-amber-600 text-white text-xs font-bold"
              >
                {pixBusy ? 'Salvando...' : 'Desmarcar pagamento'}
              </button>
            </div>
          </form>
        </div>
      )}

      {showManualModal && (
        <ManualOrderModal
          store={store}
          onClose={() => setShowManualModal(false)}
          onCreated={(orderId) => {
            setActionFeedback({
              type: 'ok',
              text: `Pedido manual registrado (${orderId.slice(0, 8)}).`,
            });
          }}
        />
      )}

      {/* DEDICATED PRINT-ONLY RECEIPT ROOT */}
      {printTarget && (
        <div className="hidden thermal-print-only">
          <ThermalReceipt
            order={printTarget.order}
            customerPrivate={printTarget.priv}
            width={receiptWidth}
            className="border-none"
          />
        </div>
      )}
    </>
  );
}
