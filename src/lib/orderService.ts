import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  runTransaction,
  serverTimestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { getFunctions, httpsCallable } from 'firebase/functions';
import { calculateDeliveryFee, calculateDistanceKm, isStoreCurrentlyOpen } from './deliveryCalc';
import {
  countCustomerOrdersForStore,
  findCouponByCodeForStore,
  listStoreAutoPromotions,
} from './couponService';
import { app, auth, db } from './firebase';
import { centsToReais, normalizeCouponCode, reaisToCents } from './money';
import { canTransitionOrder } from './orderStateMachine';
import { evaluateOrderPricing, PricedLineItemInput } from './pricingEngine';
import { triggerAutoDispatchIfEligible } from './dispatchService';
import { sanitizeText } from './validators';
import {
  Coupon,
  DeliveryType,
  Order,
  OrderAddressSnapshot,
  OrderItem,
  OrderPrivateCustomer,
  OrderStatus,
  OrderStatusHistoryEntry,
  PaymentMethod,
  Product,
  Store,
  VALIDATION_LIMITS,
} from '../types/domain';

export interface CreateOrderItemInput {
  productId: string;
  quantity: number;
  variationId?: string;
  selectedAddons?: { groupId: string; optionIds: string[] }[];
  notes?: string;
}

export interface CreateOrderInput {
  storeId: string;
  idempotencyKey: string;
  customerName: string;
  customerPhone: string;
  deliveryType: DeliveryType;
  scheduledFor?: string;
  address?: OrderAddressSnapshot;
  paymentMethod: PaymentMethod;
  changeFor?: number;
  couponCode?: string;
  notes?: string;
  source?: 'web' | 'manual';
  items: CreateOrderItemInput[];
}

export interface CreateOrderResult {
  orderId: string;
  orderNumber: string;
  order: Order;
  customerPrivate: OrderPrivateCustomer;
  reused: boolean;
}

function roundCurrency(val: number): number {
  return Math.round(val * 100) / 100;
}

export function generateIdempotencyKey(): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '')
      : `${Date.now()}_${Math.random().toString(36).slice(2, 12)}`;
  return `ord_${rand}`.slice(0, 64);
}

function assertOnlineForMutation(): void {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error('Você está sem conexão com a internet. Reconecte para atualizar o pedido.');
  }
}

export async function createOrder(input: CreateOrderInput): Promise<CreateOrderResult> {
  assertOnlineForMutation();

  const customerName = sanitizeText(input.customerName, VALIDATION_LIMITS.DISPLAY_NAME_MAX);
  const customerPhone = sanitizeText(input.customerPhone, VALIDATION_LIMITS.PHONE_MAX);
  const orderSource: 'web' | 'manual' = input.source === 'manual' ? 'manual' : 'web';

  if (customerName.length < 2) {
    throw new Error('Informe o nome completo do cliente (mínimo 2 caracteres).');
  }
  if (customerPhone.replace(/\D/g, '').length < 10) {
    throw new Error('Informe um telefone com DDD válido.');
  }
  if (!input.items || input.items.length === 0) {
    throw new Error('Seu carrinho está vazio.');
  }

  // Optional Production Cloud Function mode when VITE_USE_CLOUD_FUNCTIONS=true
  if (import.meta.env.VITE_USE_CLOUD_FUNCTIONS === 'true' && orderSource === 'web') {
    const functions = getFunctions(app);
    const fn = httpsCallable<CreateOrderInput, { orderId: string; orderNumber: string; reused: boolean }>(
      functions,
      'createOrder'
    );
    const res = await fn(input);
    const orderSnap = await getDoc(doc(db, 'orders', res.data.orderId));
    const order = orderSnap.data() as Order;
    return {
      orderId: res.data.orderId,
      orderNumber: res.data.orderNumber,
      order,
      customerPrivate: {
        orderId: res.data.orderId,
        storeId: input.storeId,
        customerId: order.customerId,
        customerName,
        customerPhone,
        ...(input.deliveryType === 'delivery' && input.address ? { address: input.address } : {}),
      },
      reused: res.data.reused,
    };
  }

  const currentUser = auth.currentUser;
  const cleanIdemp = input.idempotencyKey.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
  if (cleanIdemp.length < 6) {
    throw new Error('Chave de idempotência inválida.');
  }
  const customerId =
    orderSource === 'manual'
      ? `manual_${cleanIdemp.slice(0, 32)}`
      : currentUser
        ? currentUser.uid
        : `guest_${cleanIdemp.slice(0, 32)}`;

  // Pre-fetch active auto-promotions, requested coupon candidate, and prior usage counts before atomic tx
  const normalizedRequestedCoupon = input.couponCode ? normalizeCouponCode(input.couponCode) : '';
  const [autoPromotions, candidateCoupon, customerOrderCount] = await Promise.all([
    listStoreAutoPromotions(input.storeId, true).catch(() => []),
    normalizedRequestedCoupon
      ? findCouponByCodeForStore(input.storeId, normalizedRequestedCoupon)
      : Promise.resolve(null),
    countCustomerOrdersForStore(input.storeId, customerId, customerPhone).catch(() => 0),
  ]);

  if (normalizedRequestedCoupon && !candidateCoupon) {
    throw new Error(`Cupom "${normalizedRequestedCoupon}" não encontrado ou inativo.`);
  }

  let couponUserUsedCount = 0;
  if (candidateCoupon && !customerId.startsWith('guest_') && !customerId.startsWith('manual_')) {
    try {
      const uSnap = await getDocs(
        query(
          collection(db, 'couponUsages'),
          where('couponId', '==', candidateCoupon.id),
          where('customerId', '==', customerId),
          limit(30)
        )
      );
      couponUserUsedCount = uSnap.docs.filter((d) => d.data().status === 'applied').length;
    } catch {
      couponUserUsedCount = 0;
    }
  }

  const txResult = await runTransaction(db, async (tx) => {
    const idempRef = doc(db, 'orderIdempotency', cleanIdemp);
    const idempSnap = await tx.get(idempRef);
    if (idempSnap.exists()) {
      const existingOrderId = String(idempSnap.data().orderId);
      const existingOrderSnap = await tx.get(doc(db, 'orders', existingOrderId));
      if (existingOrderSnap.exists()) {
        const existingOrder = existingOrderSnap.data() as Order;
        return {
          orderId: existingOrderId,
          orderNumber: existingOrder.orderNumber,
          order: existingOrder,
          customerPrivate: {
            orderId: existingOrderId,
            storeId: existingOrder.storeId,
            customerId: existingOrder.customerId,
            customerName,
            customerPhone,
            ...(input.deliveryType === 'delivery' && input.address ? { address: input.address } : {}),
          },
          reused: true,
        };
      }
    }

    const storeRef = doc(db, 'stores', input.storeId);
    const storeSnap = await tx.get(storeRef);
    if (!storeSnap.exists()) {
      throw new Error('Estabelecimento não encontrado.');
    }
    const store = storeSnap.data() as Store;
    if (store.status !== 'active') {
      throw new Error('Estabelecimento indisponível no momento.');
    }

    if (orderSource === 'web') {
      const openState = isStoreCurrentlyOpen(store);
      if (!openState.open && !(store.allowScheduledOrders && input.scheduledFor)) {
        throw new Error(`A loja está fechada agora (${openState.reason}).`);
      }
    }

    // Read all products and counter + optional coupon BEFORE any writes in the transaction
    const uniqueProductIds = Array.from(new Set(input.items.map((item) => item.productId)));
    const productMap = new Map<string, Product>();
    for (const pid of uniqueProductIds) {
      const pSnap = await tx.get(doc(db, 'stores', input.storeId, 'products', pid));
      if (!pSnap.exists()) {
        throw new Error('Um dos produtos do carrinho não existe mais no cardápio.');
      }
      productMap.set(pid, pSnap.data() as Product);
    }

    const counterRef = doc(db, 'storeCounters', input.storeId);
    const counterSnap = await tx.get(counterRef);

    const couponRef = candidateCoupon ? doc(db, 'coupons', candidateCoupon.id) : null;
    const freshCouponSnap = couponRef ? await tx.get(couponRef) : null;
    const freshCoupon = freshCouponSnap?.exists() ? (freshCouponSnap.data() as Coupon) : null;
    if (normalizedRequestedCoupon && !freshCoupon) {
      throw new Error(`Cupom "${normalizedRequestedCoupon}" não encontrado.`);
    }

    let subtotalCents = 0;
    const verifiedItems: OrderItem[] = [];
    const pricedItems: PricedLineItemInput[] = [];
    const requestedQtyByProduct = new Map<string, number>();

    for (const reqItem of input.items) {
      const prod = productMap.get(reqItem.productId)!;
      if (!prod.available) {
        throw new Error(`O produto "${prod.name}" está pausado ou esgotado no momento.`);
      }

      const qty = Math.max(1, Math.min(99, Math.floor(Number(reqItem.quantity) || 1)));
      const totalRequestedForProduct = (requestedQtyByProduct.get(prod.id) || 0) + qty;
      requestedQtyByProduct.set(prod.id, totalRequestedForProduct);

      if (prod.stockEnabled && Number(prod.stockCount ?? 0) < totalRequestedForProduct) {
        throw new Error(
          `Estoque insuficiente para "${prod.name}" (disponível: ${prod.stockCount ?? 0}).`
        );
      }

      const hasPromoPrice =
        typeof prod.promoPrice === 'number' && prod.promoPrice > 0 && prod.promoPrice < prod.price;
      let basePriceCents = hasPromoPrice ? reaisToCents(prod.promoPrice) : reaisToCents(prod.price);
      let variationName: string | undefined;

      const variations = prod.variations || [];
      if (variations.length > 0) {
        const chosen = variations.find((v) => v.id === reqItem.variationId);
        if (!chosen) {
          throw new Error(`Selecione uma variação válida para "${prod.name}".`);
        }
        basePriceCents = reaisToCents(chosen.price);
        variationName = chosen.name;
      }

      let addonsTotalCents = 0;
      const verifiedAddons: OrderItem['addons'] = [];
      const addonGroups = prod.addonGroups || [];
      for (const group of addonGroups) {
        const selectedIds =
          reqItem.selectedAddons?.find((g) => g.groupId === group.id)?.optionIds || [];
        const uniqueSelected = Array.from(new Set(selectedIds));
        const minReq = group.required ? Math.max(1, Number(group.min || 1)) : Number(group.min || 0);
        const maxAllowed = Number(group.max || 99);
        if (uniqueSelected.length < minReq || uniqueSelected.length > maxAllowed) {
          throw new Error(
            `Quantidade inválida em "${group.name}" para "${prod.name}" (mínimo ${minReq}, máximo ${maxAllowed}).`
          );
        }

        for (const optId of uniqueSelected) {
          const opt = group.options.find((o) => o.id === optId);
          if (!opt) {
            throw new Error(`Complemento selecionado em "${prod.name}" não está mais disponível.`);
          }
          const optPriceCents = reaisToCents(opt.price || 0);
          addonsTotalCents += optPriceCents;
          verifiedAddons.push({
            groupName: group.name,
            optionName: opt.name,
            price: centsToReais(optPriceCents),
          });
        }
      }

      const unitPriceCents = basePriceCents + addonsTotalCents;
      const lineTotalCents = unitPriceCents * qty;
      subtotalCents += lineTotalCents;

      const cleanNote = reqItem.notes
        ? sanitizeText(reqItem.notes, VALIDATION_LIMITS.ITEM_NOTES_MAX)
        : undefined;

      verifiedItems.push({
        productId: prod.id,
        categoryId: prod.categoryId,
        name: prod.name,
        quantity: qty,
        unitPrice: centsToReais(unitPriceCents),
        lineTotal: centsToReais(lineTotalCents),
        ...(variationName ? { variationName } : {}),
        addons: verifiedAddons,
        ...(cleanNote ? { notes: cleanNote } : {}),
      });

      pricedItems.push({
        productId: prod.id,
        categoryId: prod.categoryId,
        name: prod.name,
        quantity: qty,
        unitPriceCents,
        isPromoPrice: Boolean(hasPromoPrice && variations.length === 0),
      });
    }

    const subtotal = centsToReais(subtotalCents);
    if (orderSource === 'web') {
      const minOrderCents = reaisToCents(store.minOrderValue ?? 0);
      if (subtotalCents < minOrderCents) {
        throw new Error(
          `O pedido mínimo da loja é R$ ${centsToReais(minOrderCents).toFixed(2).replace('.', ',')}.`
        );
      }
    }

    let deliveryFeeCents = 0;
    let deliverySummary = 'Retirada no balcão';
    let distanceKm = 2.5;
    if (input.deliveryType === 'delivery') {
      if (!input.address?.street || !input.address?.number || !input.address?.neighborhood) {
        throw new Error('Preencha endereço completo (rua, número e bairro) para entrega.');
      }
      if (orderSource === 'manual') {
        deliveryFeeCents = reaisToCents(store.deliveryFeeBase ?? 0);
      } else {
        const deliveryCalc = calculateDeliveryFee(store, input.address);
        if (!deliveryCalc.allowed) {
          throw new Error(deliveryCalc.reason || 'Endereço fora da área de entrega.');
        }
        deliveryFeeCents = reaisToCents(deliveryCalc.fee);
      }
      if (
        typeof store.lat === 'number' &&
        typeof store.lng === 'number' &&
        typeof input.address.lat === 'number' &&
        typeof input.address.lng === 'number'
      ) {
        distanceKm = roundCurrency(
          calculateDistanceKm(store.lat, store.lng, input.address.lat, input.address.lng)
        );
      }
      deliverySummary = `${input.address.neighborhood} · ${input.address.city || store.city || ''}`
        .trim()
        .slice(0, 200);
    }

    // Server-side / atomic transaction integer-cent pricing + coupon + auto-promotions
    const pricing = evaluateOrderPricing({
      store,
      items: pricedItems,
      deliveryFeeCents,
      deliveryType: input.deliveryType,
      paymentMethod: input.paymentMethod,
      coupon: freshCoupon,
      autoPromotions,
      context: {
        nowMs: Date.now(),
        customerOrderCount,
        customerPhone,
        couponTotalUsed: freshCoupon?.usedCount ?? 0,
        couponUserUsed: couponUserUsedCount,
        distanceKm,
      },
    });

    if (freshCoupon && !pricing.couponOutcome?.valid) {
      throw new Error(pricing.couponOutcome?.reason || 'Cupom não válido para este pedido.');
    }

    const deliveryFee = centsToReais(pricing.snapshot.deliveryFeeChargedCents);
    const discount = centsToReais(pricing.snapshot.totalDiscountCents);
    const total = centsToReais(pricing.snapshot.totalCents);

    if (
      input.paymentMethod === 'DINHEIRO' &&
      typeof input.changeFor === 'number' &&
      input.changeFor > 0 &&
      reaisToCents(input.changeFor) < pricing.snapshot.totalCents
    ) {
      throw new Error('O valor informado para troco deve ser maior ou igual ao total do pedido.');
    }

    const nextCounterValue = counterSnap.exists()
      ? Number(counterSnap.data().nextOrderNumber) + 1
      : 1;

    if (!counterSnap.exists()) {
      tx.set(counterRef, {
        storeId: store.id,
        nextOrderNumber: 1,
        updatedAt: serverTimestamp(),
      });
    } else {
      tx.update(counterRef, {
        nextOrderNumber: nextCounterValue,
        updatedAt: serverTimestamp(),
      });
    }

    const orderNumber = String(nextCounterValue).padStart(4, '0');
    const orderRef = doc(collection(db, 'orders'));

    if (store.subscriptionStatus === 'blocked') {
      throw new Error('Este estabelecimento está temporariamente indisponível para novos pedidos.');
    }

    if (input.paymentMethod === 'PIX_MANUAL') {
      const pCfg = store.paymentConfig;
      if (!pCfg?.pixEnabled || !pCfg.pixKey || pCfg.pixKey.trim().length < 5) {
        throw new Error('Pagamento via Pix manual não está habilitado nesta loja no momento.');
      }
    }

    const paymentStatus: Order['paymentStatus'] =
      input.paymentMethod === 'PIX_MANUAL' ? 'aguardando_comprovante' : 'pending';

    const pixExpMinutes = Math.max(5, Math.min(180, Number(store.paymentConfig?.pixExpirationMinutes ?? 30)));
    const pixExpiresAt =
      input.paymentMethod === 'PIX_MANUAL' ? Date.now() + pixExpMinutes * 60 * 1000 : undefined;
    const pixKitchenReleased =
      input.paymentMethod === 'PIX_MANUAL'
        ? store.paymentConfig?.pixKitchenPolicy === 'immediate_pending'
        : true;

    const cleanNotes = input.notes ? sanitizeText(input.notes, VALIDATION_LIMITS.NOTES_MAX) : undefined;
    const cleanCoupon = freshCoupon ? normalizeCouponCode(freshCoupon.code) : undefined;

    const actorUid = currentUser?.uid || customerId;
    const actorName =
      orderSource === 'manual'
        ? currentUser?.displayName || 'Atendente (Balcão)'
        : customerName;

    const defaultEta = Math.round(
      ((Number(store.estimatedTimeMin || 25) + Number(store.estimatedTimeMax || 40)) / 2)
    );

    const orderPayload: Order = {
      id: orderRef.id,
      orderNumber,
      storeId: store.id,
      storeName: store.name,
      storeSlug: store.slug,
      storeWhatsapp: store.whatsapp,
      customerId,
      customerDisplayName: customerName,
      status: 'RECEBIDO',
      statusHistory: [
        {
          status: 'RECEBIDO',
          at: Date.now(),
          by: actorUid,
          byUid: actorUid,
          byName: actorName,
        },
      ],
      items: verifiedItems,
      deliveryType: input.deliveryType,
      ...(input.scheduledFor ? { scheduledFor: input.scheduledFor.slice(0, 60) } : {}),
      estimatedMinutes: defaultEta,
      source: orderSource,
      subtotal,
      deliveryFee,
      discount,
      total,
      financialSnapshot: {
        ...pricing.snapshot,
        paymentMethod: input.paymentMethod,
      },
      paymentMethod: input.paymentMethod,
      paymentStatus,
      ...(pixExpiresAt ? { pixExpiresAt } : {}),
      pixKitchenReleased,
      ...(input.paymentMethod === 'DINHEIRO' &&
      typeof input.changeFor === 'number' &&
      input.changeFor > 0
        ? { changeFor: Number(input.changeFor) }
        : {}),
      ...(cleanCoupon ? { couponCode: cleanCoupon } : {}),
      idempotencyKey: cleanIdemp,
      deliverySummary,
      ...(input.deliveryType === 'delivery'
        ? {
            confirmationCode: String(Math.floor(1000 + Math.random() * 9000)),
            dispatchStatus: 'AGUARDANDO' as const,
            courierPayout: centsToReais(pricing.snapshot.courierPayoutCents),
            courierPayoutStatus: 'pending' as const,
          }
        : {}),
      ...(cleanNotes ? { notes: cleanNotes } : {}),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    const privatePayload: OrderPrivateCustomer = {
      orderId: orderRef.id,
      storeId: store.id,
      customerId,
      customerName,
      customerPhone,
      ...(input.deliveryType === 'delivery' && input.address ? { address: input.address } : {}),
      createdAt: serverTimestamp(),
    };

    tx.set(orderRef, orderPayload);
    tx.set(doc(db, 'orders', orderRef.id, 'private', 'customer'), privatePayload);
    tx.set(idempRef, {
      key: cleanIdemp,
      orderId: orderRef.id,
      customerId,
      createdAt: serverTimestamp(),
    });

    // Atomic coupon usage lock + usage record
    if (freshCoupon && couponRef && pricing.couponOutcome?.valid && pricing.couponOutcome.discountCents > 0) {
      tx.update(couponRef, {
        usedCount: Number(freshCoupon.usedCount || 0) + 1,
        updatedAt: serverTimestamp(),
      });
      const usageRef = doc(collection(db, 'couponUsages'));
      tx.set(usageRef, {
        id: usageRef.id,
        couponId: freshCoupon.id,
        storeId: store.id,
        code: normalizeCouponCode(freshCoupon.code),
        orderId: orderRef.id,
        customerId,
        customerPhone,
        discountCents: pricing.couponOutcome.discountCents,
        status: 'applied',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    return {
      orderId: orderRef.id,
      orderNumber,
      order: orderPayload,
      customerPrivate: privatePayload,
      reused: false,
    };
  });

  return txResult;
}

export async function transitionOrderStatus(params: {
  order: Order;
  nextStatus: OrderStatus;
  actorUid: string;
  actorName: string;
  estimatedMinutes?: number;
  cancelReason?: string;
}): Promise<void> {
  assertOnlineForMutation();
  const { order, nextStatus, actorUid, actorName, estimatedMinutes, cancelReason } = params;

  if (!canTransitionOrder(order.status, nextStatus, order.deliveryType)) {
    throw new Error(`Transição não permitida: ${order.status} -> ${nextStatus}.`);
  }

  let cleanReason: string | undefined;
  if (nextStatus === 'CANCELADO') {
    cleanReason = sanitizeText(cancelReason || '', 300);
    if (cleanReason.length < 3) {
      throw new Error('Informe o motivo do cancelamento (mínimo 3 caracteres).');
    }
  }

  const nextHistoryEntry: OrderStatusHistoryEntry = {
    status: nextStatus,
    at: Date.now(),
    by: actorUid,
    byUid: actorUid,
    byName: sanitizeText(actorName || 'Equipe', 80),
    ...(cleanReason ? { reason: cleanReason } : {}),
  };

  const payload: Record<string, unknown> = {
    status: nextStatus,
    statusHistory: [...(order.statusHistory || []), nextHistoryEntry],
    updatedAt: serverTimestamp(),
  };

  if (cleanReason) {
    payload.cancelReason = cleanReason;
  }

  if (typeof estimatedMinutes === 'number' && estimatedMinutes >= 1) {
    const clamped = Math.min(360, Math.round(estimatedMinutes));
    payload.estimatedMinutes = clamped;
    payload.estimatedReadyAt = Date.now() + clamped * 60_000;
  } else if (nextStatus === 'CONFIRMADO' && !order.estimatedReadyAt) {
    const fallbackMins = order.estimatedMinutes || 35;
    payload.estimatedMinutes = fallbackMins;
    payload.estimatedReadyAt = Date.now() + fallbackMins * 60_000;
  }

  // If cancelling an order with an applied coupon, atomically restore usage when configured
  if (nextStatus === 'CANCELADO' && order.couponCode) {
    const usageSnap = await getDocs(
      query(collection(db, 'couponUsages'), where('orderId', '==', order.id), limit(5))
    ).catch(() => null);

    await runTransaction(db, async (tx) => {
      if (usageSnap && !usageSnap.empty) {
        for (const uDoc of usageSnap.docs) {
          const uData = uDoc.data();
          if (uData.status === 'applied') {
            const cRef = doc(db, 'coupons', String(uData.couponId));
            const cSnap = await tx.get(cRef);
            if (cSnap.exists() && cSnap.data().restoreUsageOnCancel !== false) {
              if (Number(cSnap.data().usedCount || 0) > 0) {
                tx.update(cRef, {
                  usedCount: Number(cSnap.data().usedCount) - 1,
                  updatedAt: serverTimestamp(),
                });
              }
              tx.update(uDoc.ref, { status: 'restored', updatedAt: serverTimestamp() });
            }
          }
        }
      }
      tx.update(doc(db, 'orders', order.id), payload);
    });
  } else {
    await updateDoc(doc(db, 'orders', order.id), payload);
  }

  void triggerAutoDispatchIfEligible({ ...order, status: nextStatus });
}

export async function updateOrderEstimate(order: Order, estimatedMinutes: number): Promise<void> {
  assertOnlineForMutation();
  const clamped = Math.max(5, Math.min(360, Math.round(estimatedMinutes)));
  await updateDoc(doc(db, 'orders', order.id), {
    estimatedMinutes: clamped,
    estimatedReadyAt: Date.now() + clamped * 60_000,
    updatedAt: serverTimestamp(),
  });
}

export async function toggleOrderKdsItem(
  order: Order,
  itemKey: string,
  done: boolean
): Promise<void> {
  assertOnlineForMutation();
  const nextMap = {
    ...(order.kdsItemDone || {}),
    [itemKey]: done,
  };
  await updateDoc(doc(db, 'orders', order.id), {
    kdsItemDone: nextMap,
    updatedAt: serverTimestamp(),
  });
}

export async function simulateDemoOrder(store: Store): Promise<CreateOrderResult> {
  assertOnlineForMutation();
  const snap = await getDocs(
    query(
      collection(db, 'stores', store.id, 'products'),
      where('available', '==', true),
      limit(6)
    )
  );
  const products = snap.docs.map((d) => d.data() as Product);
  if (products.length === 0) {
    throw new Error('Cadastre pelo menos 1 produto ativo no cardápio antes de simular um pedido.');
  }

  // Pick a simple or configured product (prefer without required addons first for clean one-click sim)
  const simpleProd =
    products.find(
      (p) =>
        (!p.variations || p.variations.length === 0) &&
        (!p.addonGroups || p.addonGroups.every((g) => !g.required))
    ) || products[0];

  const chosenVariation =
    simpleProd.variations && simpleProd.variations.length > 0
      ? simpleProd.variations[0]
      : undefined;

  const requiredAddons =
    simpleProd.addonGroups
      ?.filter((g) => g.required && g.options.length > 0)
      .map((g) => ({ groupId: g.id, optionIds: [g.options[0].id] })) || [];

  const demoCustomers = [
    { name: 'Beatriz Mendes (Teste)', phone: '(11) 99123-4567', street: 'Rua Oscar Freire', number: '420', neighborhood: 'Jardins', note: 'Sem cebola, alergia severa a amendoim' },
    { name: 'Carlos Eduardo (Teste)', phone: '(11) 98456-7890', street: 'Rua Augusta', number: '1150', neighborhood: 'Consolação', note: 'Portaria deixa subir' },
    { name: 'Juliana Costa (Teste)', phone: '(11) 97788-1122', street: 'Alameda Santos', number: '890', neighborhood: 'Bela Vista', note: 'Mandar sachês extras' },
  ];
  const sample = demoCustomers[Math.floor(Math.random() * demoCustomers.length)];
  const isPickup = Math.random() < 0.25;

  return createOrder({
    storeId: store.id,
    idempotencyKey: generateIdempotencyKey(),
    customerName: sample.name,
    customerPhone: sample.phone,
    deliveryType: isPickup ? 'pickup' : 'delivery',
    ...(isPickup
      ? {}
      : {
          address: {
            cep: '01413-000',
            street: sample.street,
            number: sample.number,
            neighborhood: sample.neighborhood,
            city: store.city || 'São Paulo',
            state: 'SP',
            reference: 'Pedido de demonstração Fase 3',
            lat: (store.lat ?? -23.5614) + (Math.random() - 0.5) * 0.015,
            lng: (store.lng ?? -46.6558) + (Math.random() - 0.5) * 0.015,
          },
        }),
    paymentMethod: isPickup && store.paymentConfig?.pixEnabled ? 'PIX_MANUAL' : 'CARTAO_NA_ENTREGA',
    notes: sample.note,
    source: 'manual',
    items: [
      {
        productId: simpleProd.id,
        quantity: 2,
        ...(chosenVariation ? { variationId: chosenVariation.id } : {}),
        ...(requiredAddons.length > 0 ? { selectedAddons: requiredAddons } : {}),
        notes: 'Ponto bem selado',
      },
    ],
  });
}
