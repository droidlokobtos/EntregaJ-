import {
  collection,
  deleteField,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { getFunctions, httpsCallable } from 'firebase/functions';
import { calculateDistanceKm } from './deliveryCalc';
import { app, db } from './firebase';
import { canTransitionOrder, getTimestampMillis } from './orderStateMachine';
import { sanitizeText } from './validators';
import {
  Courier,
  CourierRegistrationStatus,
  DeliveryStage,
  DispatchLog,
  DispatchOffer,
  Order,
  OrderPrivateCustomer,
  OrderStatusHistoryEntry,
  PlatformDispatchConfig,
  Store,
} from '../types/domain';

export const DEFAULT_PLATFORM_DISPATCH_CONFIG: PlatformDispatchConfig = {
  id: 'dispatch',
  keepQueueOnRefusal: false,
  defaultOfferTimeoutSeconds: 30,
  maxDispatchLoops: 2,
  heartbeatTimeoutSeconds: 120,
};

function roundCurrency(val: number): number {
  return Math.round(val * 100) / 100;
}

export function getCourierRegistrationStatus(courier: Courier): CourierRegistrationStatus {
  if (courier.registrationStatus) return courier.registrationStatus;
  return courier.approved ? 'APROVADO' : 'PENDENTE';
}

export function isCourierEligibleForDispatch(
  courier: Courier,
  store: Store,
  heartbeatCutoffMs: number
): boolean {
  const regStatus = getCourierRegistrationStatus(courier);
  if (!courier.approved || regStatus !== 'APROVADO') return false;
  if (courier.status !== 'ONLINE_LIVRE') return false;
  if (courier.currentOrderId) return false;

  const hb = courier.lastHeartbeatAt ?? courier.onlineSince ?? 0;
  if (hb > 0 && hb < heartbeatCutoffMs) return false;

  const mode = store.courierMode || 'both_own_first';
  if (mode === 'own_only') {
    return courier.affiliationType === 'store' && courier.storeId === store.id;
  }
  if (mode === 'platform_only') {
    return courier.affiliationType === 'platform';
  }
  return (
    courier.affiliationType === 'platform' ||
    (courier.affiliationType === 'store' && courier.storeId === store.id)
  );
}

export function sortCouriersByFifoPriority(couriers: Courier[], store: Store): Courier[] {
  const mode = store.courierMode || 'both_own_first';
  return [...couriers].sort((a, b) => {
    if (mode === 'both_own_first') {
      const aOwn = a.affiliationType === 'store' && a.storeId === store.id ? 0 : 1;
      const bOwn = b.affiliationType === 'store' && b.storeId === store.id ? 0 : 1;
      if (aOwn !== bOwn) return aOwn - bOwn;
    }
    const aQ = a.queueSince ?? a.onlineSince ?? 0;
    const bQ = b.queueSince ?? b.onlineSince ?? 0;
    return aQ - bQ;
  });
}

export function calculateCourierPayout(store: Store, distanceKm?: number): number {
  const dist = typeof distanceKm === 'number' && !Number.isNaN(distanceKm) ? Math.max(0, distanceKm) : 2.5;
  const mode = store.courierPayoutMode || 'fixed';
  if (mode === 'per_km') {
    const base = Number(store.courierBaseFee ?? 4);
    const perKm = Number(store.courierPerKmFee ?? 1.5);
    return roundCurrency(base + dist * perKm);
  }
  if (mode === 'tiers' && Array.isArray(store.courierPayoutTiers) && store.courierPayoutTiers.length > 0) {
    const sorted = [...store.courierPayoutTiers].sort((a, b) => a.upToKm - b.upToKm);
    const match = sorted.find((t) => dist <= t.upToKm) || sorted[sorted.length - 1];
    return roundCurrency(Number(match.fee ?? 6));
  }
  return roundCurrency(Number(store.courierFixedFee ?? 6));
}

export async function getPlatformDispatchConfig(): Promise<PlatformDispatchConfig> {
  try {
    const snap = await getDoc(doc(db, 'platformConfig', 'dispatch'));
    if (snap.exists()) {
      return snap.data() as PlatformDispatchConfig;
    }
  } catch {
    // Fallback cleanly to defaults if doc not yet initialized
  }
  return DEFAULT_PLATFORM_DISPATCH_CONFIG;
}

async function writeDispatchLog(entry: Omit<DispatchLog, 'id' | 'createdAt'>): Promise<void> {
  const ref = doc(collection(db, 'dispatchLogs'));
  await setDoc(ref, {
    id: ref.id,
    ...entry,
    createdAt: serverTimestamp(),
  });
}

export async function toggleCourierOnlineStatus(
  courier: Courier,
  goOnline: boolean
): Promise<{ ok: boolean; dispatchedOrderId?: string }> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error('Sem conexão com a internet. Reconecte para alterar sua disponibilidade na fila.');
  }
  const regStatus = getCourierRegistrationStatus(courier);
  if (goOnline && (!courier.approved || regStatus !== 'APROVADO')) {
    throw new Error(
      regStatus === 'BLOQUEADO'
        ? 'Sua conta está bloqueada pelo administrador.'
        : regStatus === 'REPROVADO'
          ? 'Seu cadastro foi reprovado. Entre em contato com o suporte.'
          : 'Seu cadastro aguarda aprovação para entrar na fila.'
    );
  }
  if (!goOnline && courier.status === 'EM_ENTREGA') {
    throw new Error('Finalize sua entrega atual antes de ficar offline.');
  }

  const now = Date.now();
  const nextStatus = goOnline ? 'ONLINE_LIVRE' : 'OFFLINE';

  await updateDoc(doc(db, 'couriers', courier.uid), {
    status: nextStatus,
    ...(goOnline ? { onlineSince: now, queueSince: now, lastHeartbeatAt: now } : { currentOfferId: '' }),
    updatedAt: serverTimestamp(),
  });

  await setDoc(
    doc(db, 'courierQueue', courier.uid),
    {
      uid: courier.uid,
      affiliationType: courier.affiliationType,
      ...(courier.storeId ? { storeId: courier.storeId } : {}),
      registrationStatus: regStatus,
      status: nextStatus,
      queueSince: goOnline ? now : Number(courier.queueSince ?? 0),
      lastHeartbeatAt: goOnline ? now : Number(courier.lastHeartbeatAt ?? 0),
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );

  if (goOnline) {
    const waitingOrderId = await dispatchOldestWaitingOrderForCourier(courier.uid);
    return { ok: true, dispatchedOrderId: waitingOrderId || undefined };
  }
  return { ok: true };
}

export async function sendCourierHeartbeat(courier: Courier): Promise<void> {
  if (courier.status === 'OFFLINE') return;
  const now = Date.now();
  await updateDoc(doc(db, 'couriers', courier.uid), {
    lastHeartbeatAt: now,
    updatedAt: serverTimestamp(),
  });
  await setDoc(
    doc(db, 'courierQueue', courier.uid),
    {
      uid: courier.uid,
      affiliationType: courier.affiliationType,
      ...(courier.storeId ? { storeId: courier.storeId } : {}),
      registrationStatus: getCourierRegistrationStatus(courier),
      status: courier.status,
      queueSince: courier.queueSince ?? courier.onlineSince ?? now,
      lastHeartbeatAt: now,
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );
}

export async function updateCourierGpsLocation(params: {
  courier: Courier;
  orderId: string;
  lat: number;
  lng: number;
}): Promise<boolean> {
  const { courier, orderId, lat, lng } = params;
  if (courier.status !== 'EM_ENTREGA') return false;
  const now = Date.now();
  if (typeof courier.lastGpsAt === 'number' && now - courier.lastGpsAt < 8500) {
    return false;
  }

  await updateDoc(doc(db, 'couriers', courier.uid), {
    lat,
    lng,
    lastGpsAt: now,
    lastHeartbeatAt: now,
    updatedAt: serverTimestamp(),
  });

  await updateDoc(doc(db, 'orders', orderId), {
    courierLat: lat,
    courierLng: lng,
    courierLocationUpdatedAt: now,
    updatedAt: serverTimestamp(),
  });
  return true;
}

export async function dispatchNextCourier(
  orderId: string,
  options?: { actorUid?: string; actorName?: string; preferredStore?: Store }
): Promise<{ status: 'OFFER_SENT' | 'NO_COURIER_FOUND' | 'SKIPPED'; courierName?: string; offerId?: string }> {
  if (import.meta.env.VITE_USE_CLOUD_FUNCTIONS === 'true') {
    const fn = httpsCallable<{ orderId: string }, { status: 'OFFER_SENT' | 'NO_COURIER_FOUND' | 'SKIPPED'; offerId?: string }>(
      getFunctions(app),
      'dispatchNextCourier'
    );
    const res = await fn({ orderId });
    return res.data;
  }

  const [platformCfg, orderSnap] = await Promise.all([
    getPlatformDispatchConfig(),
    getDoc(doc(db, 'orders', orderId)),
  ]);
  if (!orderSnap.exists()) return { status: 'SKIPPED' };
  const initialOrder = orderSnap.data() as Order;
  if (
    initialOrder.deliveryType !== 'delivery' ||
    initialOrder.courierId ||
    initialOrder.status === 'ENTREGUE' ||
    initialOrder.status === 'RETIRADO' ||
    initialOrder.status === 'CANCELADO'
  ) {
    return { status: 'SKIPPED' };
  }

  const store =
    options?.preferredStore ||
    ((await getDoc(doc(db, 'stores', initialOrder.storeId))).data() as Store | undefined);
  if (!store) return { status: 'SKIPPED' };

  const maxLoops = Number(store.maxDispatchLoops ?? platformCfg.maxDispatchLoops ?? 2);
  const timeoutSec = Number(store.offerTimeoutSeconds ?? platformCfg.defaultOfferTimeoutSeconds ?? 30);
  const heartbeatCutoff =
    Date.now() - Number(platformCfg.heartbeatTimeoutSeconds ?? 120) * 1000;

  // Query candidate couriers allowed by rules (store own + platform)
  const candidates: Courier[] = [];
  const mode = store.courierMode || 'both_own_first';
  if (mode === 'own_only' || mode === 'both_own_first') {
    const ownSnap = await getDocs(
      query(
        collection(db, 'couriers'),
        where('storeId', '==', store.id),
        where('affiliationType', '==', 'store'),
        limit(50)
      )
    );
    ownSnap.forEach((d) => candidates.push(d.data() as Courier));
  }
  if (mode === 'platform_only' || mode === 'both_own_first') {
    const platSnap = await getDocs(
      query(collection(db, 'couriers'), where('affiliationType', '==', 'platform'), limit(80))
    );
    platSnap.forEach((d) => {
      if (!candidates.some((c) => c.uid === d.id)) {
        candidates.push(d.data() as Courier);
      }
    });
  }

  const eligible = sortCouriersByFifoPriority(
    candidates.filter((c) => isCourierEligibleForDispatch(c, store, heartbeatCutoff)),
    store
  );

  // Read private address only to compute distanceKm + payout + neighborhood (never expose street in offer)
  let addrNeighborhood = initialOrder.deliverySummary?.split('·')[0]?.trim() || 'Bairro cliente';
  let distanceKm = 2.5;
  try {
    const privSnap = await getDoc(doc(db, 'orders', orderId, 'private', 'customer'));
    if (privSnap.exists()) {
      const priv = privSnap.data() as OrderPrivateCustomer;
      if (priv.address?.neighborhood) addrNeighborhood = priv.address.neighborhood;
      if (
        typeof store.lat === 'number' &&
        typeof store.lng === 'number' &&
        typeof priv.address?.lat === 'number' &&
        typeof priv.address?.lng === 'number'
      ) {
        distanceKm =
          Math.round(
            calculateDistanceKm(store.lat, store.lng, priv.address.lat, priv.address.lng) * 10
          ) / 10;
      }
    }
  } catch {
    // Non-fatal fallback
  }

  const payoutAmount = calculateCourierPayout(store, distanceKm);

  return runTransaction(db, async (tx) => {
    const orderRef = doc(db, 'orders', orderId);
    const freshOrderSnap = await tx.get(orderRef);
    if (!freshOrderSnap.exists()) return { status: 'SKIPPED' as const };
    const order = freshOrderSnap.data() as Order;
    if (
      order.courierId ||
      order.status === 'ENTREGUE' ||
      order.status === 'RETIRADO' ||
      order.status === 'CANCELADO'
    ) {
      return { status: 'SKIPPED' as const };
    }

    let round = Number(order.dispatchRound || 1);
    let tried = Array.isArray(order.triedCourierIds) ? [...order.triedCourierIds] : [];
    let chosen = eligible.find((c) => !tried.includes(c.uid));

    if (!chosen && round < maxLoops && eligible.length > 0) {
      round += 1;
      tried = [];
      chosen = eligible[0];
    }

    if (!chosen) {
      tx.update(orderRef, {
        dispatchStatus: 'SEM_ENTREGADOR',
        dispatchRound: round,
        triedCourierIds: tried,
        updatedAt: serverTimestamp(),
      });
      const logRef = doc(collection(db, 'dispatchLogs'));
      tx.set(logRef, {
        id: logRef.id,
        orderId,
        orderNumber: order.orderNumber,
        storeId: order.storeId,
        event: 'NO_COURIER_FOUND',
        ...(options?.actorUid ? { actorUid: options.actorUid } : {}),
        ...(options?.actorName ? { actorName: options.actorName } : {}),
        details: `Nenhum entregador online disponível (rodada ${round}/${maxLoops}).`,
        createdAt: serverTimestamp(),
      });
      return { status: 'NO_COURIER_FOUND' as const };
    }

    const courierRef = doc(db, 'couriers', chosen.uid);
    const freshCourierSnap = await tx.get(courierRef);
    if (!freshCourierSnap.exists()) return { status: 'NO_COURIER_FOUND' as const };
    const freshCourier = freshCourierSnap.data() as Courier;
    if (freshCourier.status !== 'ONLINE_LIVRE' || freshCourier.currentOrderId) {
      return { status: 'SKIPPED' as const };
    }

    const offerRef = doc(collection(db, 'dispatchOffers'));
    const expiresAt = Date.now() + timeoutSec * 1000;
    const amountToCollect =
      order.paymentMethod === 'DINHEIRO' || order.paymentMethod === 'CARTAO_NA_ENTREGA'
        ? Number(order.total || 0)
        : 0;

    const offerPayload: DispatchOffer = {
      id: offerRef.id,
      orderId,
      orderNumber: order.orderNumber,
      storeId: store.id,
      storeName: store.name,
      ...(store.address ? { storeNeighborhood: store.address.slice(0, 100) } : {}),
      courierId: freshCourier.uid,
      courierName: freshCourier.name,
      affiliationMode: freshCourier.affiliationType,
      status: 'PENDENTE',
      round,
      payoutAmount,
      distanceKm,
      deliveryNeighborhood: addrNeighborhood || 'Bairro do cliente',
      paymentMethod: order.paymentMethod,
      amountToCollect,
      expiresAt,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    tx.set(offerRef, offerPayload);
    tx.update(courierRef, {
      status: 'OFERTA_PENDENTE',
      currentOfferId: offerRef.id,
      updatedAt: serverTimestamp(),
    });
    tx.set(
      doc(db, 'courierQueue', freshCourier.uid),
      {
        uid: freshCourier.uid,
        affiliationType: freshCourier.affiliationType,
        ...(freshCourier.storeId ? { storeId: freshCourier.storeId } : {}),
        registrationStatus: getCourierRegistrationStatus(freshCourier),
        status: 'OFERTA_PENDENTE',
        queueSince: freshCourier.queueSince ?? freshCourier.onlineSince ?? Date.now(),
        lastHeartbeatAt: freshCourier.lastHeartbeatAt ?? Date.now(),
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
    tx.update(orderRef, {
      dispatchStatus: 'OFERTA_ENVIADA',
      currentOfferId: offerRef.id,
      dispatchRound: round,
      triedCourierIds: [...tried, freshCourier.uid],
      updatedAt: serverTimestamp(),
    });

    const logRef = doc(collection(db, 'dispatchLogs'));
    tx.set(logRef, {
      id: logRef.id,
      orderId,
      orderNumber: order.orderNumber,
      storeId: store.id,
      courierId: freshCourier.uid,
      courierName: freshCourier.name,
      offerId: offerRef.id,
      event: 'OFFER_SENT',
      ...(options?.actorUid ? { actorUid: options.actorUid } : {}),
      ...(options?.actorName ? { actorName: options.actorName } : {}),
      details: `Oferta enviada (rodada ${round}/${maxLoops}) · ${distanceKm} km · R$ ${payoutAmount.toFixed(2)}`,
      createdAt: serverTimestamp(),
    });

    return { status: 'OFFER_SENT' as const, courierName: freshCourier.name, offerId: offerRef.id };
  });
}

export async function respondDispatchOffer(params: {
  offerId: string;
  courierUid: string;
  action: 'ACEITA' | 'RECUSADA' | 'EXPIRADA';
  reason?: string;
}): Promise<{ accepted: boolean; orderId: string }> {
  const { offerId, courierUid, action, reason } = params;

  if (import.meta.env.VITE_USE_CLOUD_FUNCTIONS === 'true' && action !== 'EXPIRADA') {
    const fn = httpsCallable<
      { offerId: string; action: 'ACEITA' | 'RECUSADA'; reason?: string },
      { accepted: boolean; orderId: string }
    >(getFunctions(app), 'respondDispatchOffer');
    const res = await fn({ offerId, action, reason });
    return res.data;
  }

  const platformCfg = await getPlatformDispatchConfig();
  const keepQueueOnRefusal = platformCfg.keepQueueOnRefusal;

  const txOutcome = await runTransaction(db, async (tx) => {
    const offerRef = doc(db, 'dispatchOffers', offerId);
    const offerSnap = await tx.get(offerRef);
    if (!offerSnap.exists()) throw new Error('Oferta não encontrada.');
    const offer = offerSnap.data() as DispatchOffer;
    if (offer.courierId !== courierUid) {
      throw new Error('Esta oferta pertence a outro entregador.');
    }
    if (offer.status !== 'PENDENTE') {
      throw new Error('Esta oferta já foi encerrada.');
    }

    const courierRef = doc(db, 'couriers', courierUid);
    const courierSnap = await tx.get(courierRef);
    if (!courierSnap.exists()) throw new Error('Cadastro de entregador não encontrado.');
    const courier = courierSnap.data() as Courier;

    const orderRef = doc(db, 'orders', offer.orderId);
    const orderSnap = await tx.get(orderRef);
    if (!orderSnap.exists()) throw new Error('Pedido não encontrado.');
    const order = orderSnap.data() as Order;

    const now = Date.now();
    if (action === 'ACEITA') {
      if (now > offer.expiresAt) {
        throw new Error('Tempo limite da oferta esgotado.');
      }
      if (courier.currentOrderId || courier.status === 'EM_ENTREGA') {
        throw new Error('Você já possui uma entrega em andamento.');
      }
      if (order.courierId) {
        throw new Error('Este pedido já foi assumido por outro entregador.');
      }

      tx.update(offerRef, {
        status: 'ACEITA',
        respondedAt: now,
        updatedAt: serverTimestamp(),
      });
      tx.update(courierRef, {
        status: 'EM_ENTREGA',
        currentOrderId: order.id,
        currentOfferId: '',
        lastHeartbeatAt: now,
        updatedAt: serverTimestamp(),
      });
      tx.set(
        doc(db, 'courierQueue', courierUid),
        {
          uid: courierUid,
          affiliationType: courier.affiliationType,
          ...(courier.storeId ? { storeId: courier.storeId } : {}),
          registrationStatus: getCourierRegistrationStatus(courier),
          status: 'EM_ENTREGA',
          queueSince: courier.queueSince ?? courier.onlineSince ?? now,
          lastHeartbeatAt: now,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
      tx.update(orderRef, {
        courierId: courier.uid,
        courierName: courier.name,
        courierPhone: courier.phone,
        courierVehicle: courier.vehicleType,
        ...(courier.vehiclePlate ? { courierPlate: courier.vehiclePlate } : {}),
        ...(courier.photoUrl ? { courierPhotoUrl: courier.photoUrl } : {}),
        courierPayout: offer.payoutAmount,
        courierPayoutStatus: 'pending',
        dispatchStatus: 'ATRIBUIDO',
        deliveryStage: 'A_CAMINHO_LOJA',
        currentOfferId: '',
        updatedAt: serverTimestamp(),
      });

      const logRef = doc(collection(db, 'dispatchLogs'));
      tx.set(logRef, {
        id: logRef.id,
        orderId: order.id,
        orderNumber: order.orderNumber,
        storeId: order.storeId,
        courierId: courier.uid,
        courierName: courier.name,
        offerId,
        event: 'OFFER_ACCEPTED',
        actorUid: courier.uid,
        actorName: courier.name,
        details: `Oferta aceita · Ganhos: R$ ${offer.payoutAmount.toFixed(2)}`,
        createdAt: serverTimestamp(),
      });

      return { accepted: true, orderId: order.id };
    }

    // RECUSADA or EXPIRADA -> return courier to queue (end of queue unless keepQueueOnRefusal)
    const nextQueueSince = keepQueueOnRefusal
      ? Number(courier.queueSince ?? courier.onlineSince ?? now)
      : now;

    tx.update(offerRef, {
      status: action,
      respondedAt: now,
      ...(reason ? { reason: sanitizeText(reason, 200) } : {}),
      updatedAt: serverTimestamp(),
    });
    tx.update(courierRef, {
      status: courier.currentOrderId ? 'EM_ENTREGA' : 'ONLINE_LIVRE',
      queueSince: nextQueueSince,
      currentOfferId: '',
      ...(action === 'RECUSADA'
        ? { totalRefusals: Number(courier.totalRefusals || 0) + 1 }
        : { totalExpirations: Number(courier.totalExpirations || 0) + 1 }),
      updatedAt: serverTimestamp(),
    });
    tx.set(
      doc(db, 'courierQueue', courierUid),
      {
        uid: courierUid,
        affiliationType: courier.affiliationType,
        ...(courier.storeId ? { storeId: courier.storeId } : {}),
        registrationStatus: getCourierRegistrationStatus(courier),
        status: courier.currentOrderId ? 'EM_ENTREGA' : 'ONLINE_LIVRE',
        queueSince: nextQueueSince,
        lastHeartbeatAt: courier.lastHeartbeatAt ?? now,
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
    if (!order.courierId) {
      tx.update(orderRef, {
        dispatchStatus: 'BUSCANDO',
        currentOfferId: '',
        updatedAt: serverTimestamp(),
      });
    }

    const logRef = doc(collection(db, 'dispatchLogs'));
    tx.set(logRef, {
      id: logRef.id,
      orderId: order.id,
      orderNumber: order.orderNumber,
      storeId: order.storeId,
      courierId: courier.uid,
      courierName: courier.name,
      offerId,
      event: action === 'RECUSADA' ? 'OFFER_REFUSED' : 'OFFER_EXPIRED',
      actorUid: courier.uid,
      actorName: courier.name,
      ...(reason ? { reason: sanitizeText(reason, 200) } : {}),
      details:
        action === 'RECUSADA'
          ? 'Entregador recusou a corrida; passando para o próximo da fila.'
          : 'Oferta expirou sem resposta; passando para o próximo da fila.',
      createdAt: serverTimestamp(),
    });

    return { accepted: false, orderId: order.id };
  });

  if (!txOutcome.accepted) {
    try {
      await dispatchNextCourier(txOutcome.orderId);
    } catch {
      // Non-fatal if order is already cancelled/assigned
    }
  }
  return txOutcome;
}

export async function manualAssignCourier(params: {
  order: Order;
  store: Store;
  courier: Courier;
  actorUid: string;
  actorName: string;
  reason?: string;
  sendOfferOnly?: boolean;
}): Promise<{ mode: 'assigned' | 'offered'; offerId?: string }> {
  const { order, store, courier, actorUid, actorName, reason, sendOfferOnly } = params;
  const regStatus = getCourierRegistrationStatus(courier);
  if (!courier.approved || regStatus !== 'APROVADO') {
    throw new Error('Somente entregadores aprovados podem ser vinculados.');
  }
  if (courier.status === 'EM_ENTREGA' && courier.currentOrderId !== order.id) {
    throw new Error('Este entregador já está em outra entrega ativa (limite de 1 por vez).');
  }

  let distanceKm = 2.5;
  let deliveryNeighborhood = order.deliverySummary?.split('·')[0]?.trim() || 'Bairro cliente';
  try {
    const privSnap = await getDoc(doc(db, 'orders', order.id, 'private', 'customer'));
    if (privSnap.exists()) {
      const priv = privSnap.data() as OrderPrivateCustomer;
      if (priv.address?.neighborhood) deliveryNeighborhood = priv.address.neighborhood;
      if (
        typeof store.lat === 'number' &&
        typeof store.lng === 'number' &&
        typeof priv.address?.lat === 'number' &&
        typeof priv.address?.lng === 'number'
      ) {
        distanceKm =
          Math.round(
            calculateDistanceKm(store.lat, store.lng, priv.address.lat, priv.address.lng) * 10
          ) / 10;
      }
    }
  } catch {
    // fallback
  }

  const payoutAmount = calculateCourierPayout(store, distanceKm);
  const mustOffer = sendOfferOnly ?? Boolean(store.requireCourierAccept);

  return runTransaction(db, async (tx) => {
    const orderRef = doc(db, 'orders', order.id);
    const freshOrderSnap = await tx.get(orderRef);
    if (!freshOrderSnap.exists()) throw new Error('Pedido não encontrado.');
    const freshOrder = freshOrderSnap.data() as Order;

    const courierRef = doc(db, 'couriers', courier.uid);
    const freshCourierSnap = await tx.get(courierRef);
    if (!freshCourierSnap.exists()) throw new Error('Entregador não encontrado.');
    const freshCourier = freshCourierSnap.data() as Courier;
    if (freshCourier.status === 'EM_ENTREGA' && freshCourier.currentOrderId !== order.id) {
      throw new Error('Entregador acabou de iniciar outra entrega.');
    }

    const previousCourierId = freshOrder.courierId;
    if (previousCourierId && previousCourierId !== courier.uid) {
      const prevRef = doc(db, 'couriers', previousCourierId);
      const prevSnap = await tx.get(prevRef);
      if (prevSnap.exists()) {
        const now = Date.now();
        tx.update(prevRef, {
          status: 'ONLINE_LIVRE',
          currentOrderId: '',
          queueSince: now,
          updatedAt: serverTimestamp(),
        });
        tx.set(
          doc(db, 'courierQueue', previousCourierId),
          { status: 'ONLINE_LIVRE', queueSince: now, updatedAt: serverTimestamp() },
          { merge: true }
        );
      }
    }

    if (mustOffer) {
      if (freshCourier.status !== 'ONLINE_LIVRE') {
        throw new Error('O entregador precisa estar ONLINE_LIVRE para receber oferta manual.');
      }
      const offerRef = doc(collection(db, 'dispatchOffers'));
      const timeoutSec = Number(store.offerTimeoutSeconds ?? 30);
      const amountToCollect =
        freshOrder.paymentMethod === 'DINHEIRO' || freshOrder.paymentMethod === 'CARTAO_NA_ENTREGA'
          ? Number(freshOrder.total || 0)
          : 0;
      tx.set(offerRef, {
        id: offerRef.id,
        orderId: freshOrder.id,
        orderNumber: freshOrder.orderNumber,
        storeId: store.id,
        storeName: store.name,
        courierId: freshCourier.uid,
        courierName: freshCourier.name,
        affiliationMode: freshCourier.affiliationType,
        status: 'PENDENTE',
        round: Number(freshOrder.dispatchRound || 1),
        payoutAmount,
        distanceKm,
        deliveryNeighborhood,
        paymentMethod: freshOrder.paymentMethod,
        amountToCollect,
        expiresAt: Date.now() + timeoutSec * 1000,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      tx.update(courierRef, {
        status: 'OFERTA_PENDENTE',
        currentOfferId: offerRef.id,
        updatedAt: serverTimestamp(),
      });
      tx.set(
        doc(db, 'courierQueue', freshCourier.uid),
        { status: 'OFERTA_PENDENTE', updatedAt: serverTimestamp() },
        { merge: true }
      );
      tx.update(orderRef, {
        ...(previousCourierId ? { courierId: deleteField() } : {}),
        dispatchStatus: 'OFERTA_ENVIADA',
        currentOfferId: offerRef.id,
        updatedAt: serverTimestamp(),
      });
      const logRef = doc(collection(db, 'dispatchLogs'));
      tx.set(logRef, {
        id: logRef.id,
        orderId: freshOrder.id,
        orderNumber: freshOrder.orderNumber,
        storeId: store.id,
        courierId: freshCourier.uid,
        courierName: freshCourier.name,
        offerId: offerRef.id,
        event: previousCourierId ? 'MANUAL_REASSIGN' : 'MANUAL_ASSIGN',
        actorUid,
        actorName,
        ...(reason ? { reason: sanitizeText(reason, 200) } : {}),
        details: `Oferta manual enviada para ${freshCourier.name}.`,
        createdAt: serverTimestamp(),
      });
      return { mode: 'offered' as const, offerId: offerRef.id };
    }

    // Direct assignment without courier accept gate
    tx.update(courierRef, {
      status: 'EM_ENTREGA',
      currentOrderId: freshOrder.id,
      currentOfferId: '',
      updatedAt: serverTimestamp(),
    });
    tx.set(
      doc(db, 'courierQueue', freshCourier.uid),
      { status: 'EM_ENTREGA', updatedAt: serverTimestamp() },
      { merge: true }
    );
    tx.update(orderRef, {
      courierId: freshCourier.uid,
      courierName: freshCourier.name,
      courierPhone: freshCourier.phone,
      courierVehicle: freshCourier.vehicleType,
      ...(freshCourier.vehiclePlate ? { courierPlate: freshCourier.vehiclePlate } : {}),
      ...(freshCourier.photoUrl ? { courierPhotoUrl: freshCourier.photoUrl } : {}),
      courierPayout: payoutAmount,
      courierPayoutStatus: 'pending',
      dispatchStatus: 'MANUAL',
      deliveryStage: 'A_CAMINHO_LOJA',
      currentOfferId: '',
      courierOfflineAlert: false,
      updatedAt: serverTimestamp(),
    });
    const logRef = doc(collection(db, 'dispatchLogs'));
    tx.set(logRef, {
      id: logRef.id,
      orderId: freshOrder.id,
      orderNumber: freshOrder.orderNumber,
      storeId: store.id,
      courierId: freshCourier.uid,
      courierName: freshCourier.name,
      event: previousCourierId ? 'MANUAL_REASSIGN' : 'MANUAL_ASSIGN',
      actorUid,
      actorName,
      ...(reason ? { reason: sanitizeText(reason, 200) } : {}),
      details: `Atribuição direta pela loja para ${freshCourier.name}.`,
      createdAt: serverTimestamp(),
    });

    return { mode: 'assigned' as const };
  });
}

export async function unassignOrderCourier(params: {
  order: Order;
  actorUid: string;
  actorName: string;
  reason?: string;
}): Promise<void> {
  const { order, actorUid, actorName, reason } = params;
  await runTransaction(db, async (tx) => {
    const oRef = doc(db, 'orders', order.id);
    const oSnap = await tx.get(oRef);
    if (!oSnap.exists()) return;
    const fresh = oSnap.data() as Order;
    const oldCourierId = fresh.courierId;
    if (oldCourierId) {
      const cRef = doc(db, 'couriers', oldCourierId);
      const cSnap = await tx.get(cRef);
      if (cSnap.exists()) {
        const now = Date.now();
        tx.update(cRef, {
          status: 'ONLINE_LIVRE',
          currentOrderId: '',
          queueSince: now,
          updatedAt: serverTimestamp(),
        });
        tx.set(
          doc(db, 'courierQueue', oldCourierId),
          { status: 'ONLINE_LIVRE', queueSince: now, updatedAt: serverTimestamp() },
          { merge: true }
        );
      }
    }
    tx.update(oRef, {
      courierId: deleteField(),
      courierName: deleteField(),
      courierPhone: deleteField(),
      courierVehicle: deleteField(),
      courierPlate: deleteField(),
      courierPhotoUrl: deleteField(),
      courierLat: deleteField(),
      courierLng: deleteField(),
      courierLocationUpdatedAt: deleteField(),
      deliveryStage: deleteField(),
      dispatchStatus: 'AGUARDANDO',
      courierOfflineAlert: false,
      updatedAt: serverTimestamp(),
    });
    const logRef = doc(collection(db, 'dispatchLogs'));
    tx.set(logRef, {
      id: logRef.id,
      orderId: fresh.id,
      orderNumber: fresh.orderNumber,
      storeId: fresh.storeId,
      ...(oldCourierId ? { courierId: oldCourierId } : {}),
      event: 'MANUAL_REASSIGN',
      actorUid,
      actorName,
      ...(reason ? { reason: sanitizeText(reason, 200) } : {}),
      details: 'Entregador desvinculado pela loja.',
      createdAt: serverTimestamp(),
    });
  });
}

export async function advanceDeliveryStage(params: {
  order: Order;
  courier: Courier;
  nextStage: DeliveryStage;
  store?: Store | null;
  confirmationCodeInput?: string;
  proofPhotoUrl?: string;
}): Promise<{ dispatchedNextOrderId?: string }> {
  const { order, courier, nextStage, store, confirmationCodeInput, proofPhotoUrl } = params;
  if (order.courierId !== courier.uid) {
    throw new Error('Este pedido não está atribuído a você.');
  }

  if (nextStage === 'ENTREGUE') {
    const confirmMode = store?.deliveryConfirmMode || 'code';
    if (confirmMode === 'code' && order.confirmationCode) {
      if ((confirmationCodeInput || '').trim() !== order.confirmationCode) {
        throw new Error('Código de 4 dígitos inválido. Peça o código ao cliente em /pedido.');
      }
    }
    if (confirmMode === 'photo' && !proofPhotoUrl) {
      throw new Error('Tire ou anexe a foto comprovante da entrega.');
    }
  }

  const now = Date.now();
  await runTransaction(db, async (tx) => {
    const oRef = doc(db, 'orders', order.id);
    const oSnap = await tx.get(oRef);
    if (!oSnap.exists()) throw new Error('Pedido não encontrado.');
    const fresh = oSnap.data() as Order;

    const cRef = doc(db, 'couriers', courier.uid);
    const orderPatch: Record<string, unknown> = {
      deliveryStage: nextStage,
      updatedAt: serverTimestamp(),
    };

    if (nextStage === 'COLETEI' && fresh.status === 'PRONTO' && canTransitionOrder('PRONTO', 'SAIU_PARA_ENTREGA', fresh.deliveryType)) {
      const histEntry: OrderStatusHistoryEntry = {
        status: 'SAIU_PARA_ENTREGA',
        at: now,
        by: courier.uid,
        byUid: courier.uid,
        byName: courier.name,
      };
      orderPatch.status = 'SAIU_PARA_ENTREGA';
      orderPatch.statusHistory = [...(fresh.statusHistory || []), histEntry];
    } else if (nextStage === 'ENTREGUE') {
      const histEntries: OrderStatusHistoryEntry[] = [...(fresh.statusHistory || [])];
      if (fresh.status === 'PRONTO') {
        histEntries.push({
          status: 'SAIU_PARA_ENTREGA',
          at: now - 1000,
          by: courier.uid,
          byUid: courier.uid,
          byName: courier.name,
        });
      }
      if (fresh.status !== 'ENTREGUE') {
        histEntries.push({
          status: 'ENTREGUE',
          at: now,
          by: courier.uid,
          byUid: courier.uid,
          byName: courier.name,
        });
      }
      orderPatch.status = 'ENTREGUE';
      orderPatch.statusHistory = histEntries;
      if (proofPhotoUrl) orderPatch.proofPhotoUrl = proofPhotoUrl;
      // LGPD: Remove GPS coordinates automatically upon completion
      orderPatch.courierLat = deleteField();
      orderPatch.courierLng = deleteField();
      orderPatch.courierLocationUpdatedAt = deleteField();

      tx.update(cRef, {
        status: 'ONLINE_LIVRE',
        currentOrderId: '',
        queueSince: now,
        lastHeartbeatAt: now,
        completedDeliveries: Number(courier.completedDeliveries || 0) + 1,
        updatedAt: serverTimestamp(),
      });
      tx.set(
        doc(db, 'courierQueue', courier.uid),
        {
          uid: courier.uid,
          affiliationType: courier.affiliationType,
          ...(courier.storeId ? { storeId: courier.storeId } : {}),
          registrationStatus: getCourierRegistrationStatus(courier),
          status: 'ONLINE_LIVRE',
          queueSince: now,
          lastHeartbeatAt: now,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
    }

    tx.update(oRef, orderPatch);

    const logRef = doc(collection(db, 'dispatchLogs'));
    tx.set(logRef, {
      id: logRef.id,
      orderId: fresh.id,
      orderNumber: fresh.orderNumber,
      storeId: fresh.storeId,
      courierId: courier.uid,
      courierName: courier.name,
      event: 'DELIVERY_STAGE',
      actorUid: courier.uid,
      actorName: courier.name,
      details: `Etapa atualizada para ${nextStage}`,
      createdAt: serverTimestamp(),
    });
  });

  if (nextStage === 'ENTREGUE') {
    const nextOrder = await dispatchOldestWaitingOrderForCourier(courier.uid);
    return { dispatchedNextOrderId: nextOrder || undefined };
  }
  return {};
}

export async function reportCourierIncident(params: {
  order: Order;
  courier: Courier;
  incidentType: string;
  notes?: string;
  returnToDispatch: boolean;
}): Promise<void> {
  const { order, courier, incidentType, notes, returnToDispatch } = params;
  const now = Date.now();
  await runTransaction(db, async (tx) => {
    const oRef = doc(db, 'orders', order.id);
    const patch: Record<string, unknown> = {
      courierIncident: {
        type: sanitizeText(incidentType, 80),
        ...(notes ? { notes: sanitizeText(notes, 250) } : {}),
        at: now,
        courierId: courier.uid,
      },
      updatedAt: serverTimestamp(),
    };
    if (returnToDispatch) {
      patch.courierId = deleteField();
      patch.courierName = deleteField();
      patch.courierPhone = deleteField();
      patch.courierVehicle = deleteField();
      patch.courierPlate = deleteField();
      patch.courierPhotoUrl = deleteField();
      patch.courierLat = deleteField();
      patch.courierLng = deleteField();
      patch.courierLocationUpdatedAt = deleteField();
      patch.deliveryStage = deleteField();
      patch.dispatchStatus = 'BUSCANDO';

      tx.update(doc(db, 'couriers', courier.uid), {
        status: 'ONLINE_LIVRE',
        currentOrderId: '',
        queueSince: now,
        updatedAt: serverTimestamp(),
      });
      tx.set(
        doc(db, 'courierQueue', courier.uid),
        { status: 'ONLINE_LIVRE', queueSince: now, updatedAt: serverTimestamp() },
        { merge: true }
      );
    }
    tx.update(oRef, patch);

    const logRef = doc(collection(db, 'dispatchLogs'));
    tx.set(logRef, {
      id: logRef.id,
      orderId: order.id,
      orderNumber: order.orderNumber,
      storeId: order.storeId,
      courierId: courier.uid,
      courierName: courier.name,
      event: 'INCIDENT_REPORTED',
      actorUid: courier.uid,
      actorName: courier.name,
      reason: sanitizeText(incidentType, 80),
      details: notes ? sanitizeText(notes, 300) : 'Ocorrência reportada pelo entregador.',
      createdAt: serverTimestamp(),
    });
  });

  if (returnToDispatch) {
    try {
      await dispatchNextCourier(order.id);
    } catch {
      // non-fatal
    }
  }
}

export async function dispatchOldestWaitingOrderForCourier(courierUid: string): Promise<string | null> {
  try {
    const waitingSnap = await getDocs(
      query(
        collection(db, 'orders'),
        where('deliveryType', '==', 'delivery'),
        where('dispatchStatus', 'in', ['AGUARDANDO', 'BUSCANDO']),
        limit(20)
      )
    );
    const waiting = waitingSnap.docs
      .map((d) => d.data() as Order)
      .filter(
        (o) =>
          !o.courierId &&
          (o.status === 'CONFIRMADO' || o.status === 'PRONTO')
      )
      .sort((a, b) => getTimestampMillis(a.createdAt) - getTimestampMillis(b.createdAt));

    for (const o of waiting) {
      const storeSnap = await getDoc(doc(db, 'stores', o.storeId));
      if (!storeSnap.exists()) continue;
      const store = storeSnap.data() as Store;
      if (store.dispatchMode !== 'auto') continue;
      const reqStatus = store.dispatchTriggerStatus === 'confirmed' ? 'CONFIRMADO' : 'PRONTO';
      if (store.dispatchTriggerStatus === 'ready' && o.status !== 'PRONTO') continue;
      if (reqStatus === 'CONFIRMADO' && o.status !== 'CONFIRMADO' && o.status !== 'PRONTO') continue;

      const res = await dispatchNextCourier(o.id, { preferredStore: store });
      if (res.status === 'OFFER_SENT') {
        return o.id;
      }
    }
  } catch {
    // Non-fatal if courier has no permission yet
  }
  return null;
}

export async function sweepExpiredOffersAndHeartbeats(storeId?: string): Promise<{
  expiredOffers: number;
  offlinedCouriers: number;
}> {
  const now = Date.now();
  const cfg = await getPlatformDispatchConfig();
  const hbCutoff = now - cfg.heartbeatTimeoutSeconds * 1000;
  let expiredOffers = 0;
  let offlinedCouriers = 0;

  try {
    const offersQuery = storeId
      ? query(collection(db, 'dispatchOffers'), where('storeId', '==', storeId), limit(40))
      : query(collection(db, 'dispatchOffers'), where('status', '==', 'PENDENTE'), limit(40));

    const offersSnap = await getDocs(offersQuery);
    const pendingExpired = offersSnap.docs
      .map((d) => d.data() as DispatchOffer)
      .filter((o) => o.status === 'PENDENTE' && o.expiresAt <= now);

    for (const offer of pendingExpired) {
      try {
        await respondDispatchOffer({
          offerId: offer.id,
          courierUid: offer.courierId,
          action: 'EXPIRADA',
          reason: 'Tempo da oferta esgotado',
        });
        expiredOffers += 1;
      } catch {
        // Already handled concurrently
      }
    }
  } catch {
    // Ignore read error when unauthorized
  }

  if (storeId) {
    try {
      const [ownSnap, platSnap] = await Promise.all([
        getDocs(
          query(
            collection(db, 'couriers'),
            where('storeId', '==', storeId),
            where('affiliationType', '==', 'store'),
            limit(40)
          )
        ),
        getDocs(
          query(collection(db, 'couriers'), where('affiliationType', '==', 'platform'), limit(50))
        ),
      ]);
      const all = [...ownSnap.docs, ...platSnap.docs].map((d) => d.data() as Courier);
      for (const c of all) {
        if (c.status === 'OFFLINE') continue;
        const lastHb = c.lastHeartbeatAt ?? 0;
        if (lastHb > 0 && lastHb < hbCutoff) {
          if (c.status === 'EM_ENTREGA' && c.currentOrderId) {
            await updateDoc(doc(db, 'orders', c.currentOrderId), {
              courierOfflineAlert: true,
              updatedAt: serverTimestamp(),
            }).catch(() => {});
          } else {
            await updateDoc(doc(db, 'couriers', c.uid), {
              status: 'OFFLINE',
              currentOfferId: '',
              updatedAt: serverTimestamp(),
            }).catch(() => {});
            await setDoc(
              doc(db, 'courierQueue', c.uid),
              {
                uid: c.uid,
                affiliationType: c.affiliationType,
                ...(c.storeId ? { storeId: c.storeId } : {}),
                registrationStatus: getCourierRegistrationStatus(c),
                status: 'OFFLINE',
                queueSince: c.queueSince ?? 0,
                lastHeartbeatAt: lastHb,
                updatedAt: serverTimestamp(),
              },
              { merge: true }
            ).catch(() => {});
            offlinedCouriers += 1;
          }
        }
      }
    } catch {
      // Non-fatal
    }
  }

  return { expiredOffers, offlinedCouriers };
}

export async function advanceOfferClockForDemo(storeId: string): Promise<number> {
  const offersSnap = await getDocs(
    query(collection(db, 'dispatchOffers'), where('storeId', '==', storeId), limit(30))
  );
  const pending = offersSnap.docs
    .map((d) => d.data() as DispatchOffer)
    .filter((o) => o.status === 'PENDENTE');

  let advanced = 0;
  for (const offer of pending) {
    try {
      await respondDispatchOffer({
        offerId: offer.id,
        courierUid: offer.courierId,
        action: 'EXPIRADA',
        reason: 'Relógio avançado pelo painel de simulação',
      });
      advanced += 1;
    } catch {
      // Fallback: mark offer expired via store operator rule if courier transaction failed
      try {
        await updateDoc(doc(db, 'dispatchOffers', offer.id), {
          status: 'EXPIRADA',
          respondedAt: Date.now(),
          reason: 'Relógio avançado pelo painel de simulação',
          updatedAt: serverTimestamp(),
        });
        await updateDoc(doc(db, 'couriers', offer.courierId), {
          status: 'ONLINE_LIVRE',
          queueSince: Date.now(),
          currentOfferId: '',
          totalExpirations: 1,
          updatedAt: serverTimestamp(),
        });
        await updateDoc(doc(db, 'orders', offer.orderId), {
          dispatchStatus: 'BUSCANDO',
          currentOfferId: '',
          updatedAt: serverTimestamp(),
        });
        await dispatchNextCourier(offer.orderId);
        advanced += 1;
      } catch {
        // ignore
      }
    }
  }
  return advanced;
}

export async function submitCourierRating(params: {
  order: Order;
  customerId: string;
  stars: number;
  comment?: string;
}): Promise<void> {
  const { order, customerId, stars, comment } = params;
  if (!order.courierId) throw new Error('Pedido sem entregador vinculado.');
  const cleanStars = Math.max(1, Math.min(5, Math.round(stars)));
  await setDoc(doc(db, 'courierRatings', order.id), {
    id: order.id,
    orderId: order.id,
    storeId: order.storeId,
    courierId: order.courierId,
    customerId,
    stars: cleanStars,
    ...(comment?.trim() ? { comment: sanitizeText(comment, 300) } : {}),
    createdAt: serverTimestamp(),
  });
}

export async function triggerAutoDispatchIfEligible(order: Order): Promise<void> {
  if (order.deliveryType !== 'delivery' || order.courierId) return;
  try {
    const storeSnap = await getDoc(doc(db, 'stores', order.storeId));
    if (!storeSnap.exists()) return;
    const store = storeSnap.data() as Store;
    if (store.dispatchMode !== 'auto') return;
    const triggerStatus = store.dispatchTriggerStatus === 'confirmed' ? 'CONFIRMADO' : 'PRONTO';
    if (order.status === triggerStatus) {
      await dispatchNextCourier(order.id, { preferredStore: store });
    }
  } catch {
    // Non-fatal
  }
}

export async function listStoreDispatchLogs(storeId: string): Promise<DispatchLog[]> {
  const snap = await getDocs(
    query(
      collection(db, 'dispatchLogs'),
      where('storeId', '==', storeId),
      orderBy('createdAt', 'desc'),
      limit(40)
    )
  );
  return snap.docs.map((d) => d.data() as DispatchLog);
}

export async function markOrderCourierPayoutPaid(orderId: string): Promise<void> {
  await updateDoc(doc(db, 'orders', orderId), {
    courierPayoutStatus: 'paid',
    updatedAt: serverTimestamp(),
  });
}
