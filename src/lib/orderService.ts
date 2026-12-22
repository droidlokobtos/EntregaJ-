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
import {
  calculateDeliveryFee,
  calculateDistanceKm,
  isStoreCurrentlyOpen,
} from './deliveryCalc';
import {
  countCustomerOrdersForStore,
  findCouponByCodeForStore,
  listStoreAutoPromotions,
} from './couponService';
import { app, auth, db, ensureAuthenticatedCustomer } from './firebase';
import { centsToReais, normalizeCouponCode, reaisToCents } from './money';
import {
  computePhoneRateLimitHash,
  evaluateRateLimitWrite,
  getOrCreateStableDeviceId,
  getPhoneRateLimitDocId,
  getUidRateLimitDocId,
  MAX_UNCONFIRMED_ORDERS_PER_HOUR,
  OrderRateLimitDoc,
} from './orderRateLimit';
import { canTransitionOrder } from './orderStateMachine';
import {
  attachPermissionDiagnostic,
  buildPermissionDiagnostic,
  DiagnosticOperation,
  DiagnosticWritePlanEntry,
  extractFieldNames,
  isPermissionDeniedError,
  OrderDiagnosticReplayContext,
} from './permissionDiagnostics';
import { isStorePixActive } from './pixPaymentService';
import { evaluateOrderPricing, OrderPricingEvaluation, PricedLineItemInput } from './pricingEngine';
import { triggerAutoDispatchIfEligible } from './dispatchService';
import { doesStoreServeCity, findCityByNameAndState } from './cities';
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
  actorRole?: string;
  items: CreateOrderItemInput[];
}

export interface CreateOrderResult {
  orderId: string;
  orderNumber: string;
  order: Order;
  customerPrivate: OrderPrivateCustomer;
  reused: boolean;
}

export interface BuiltOrderTransactionPayloads {
  orderPayload: Order;
  privatePayload: OrderPrivateCustomer;
  idempotencyPayload: {
    key: string;
    orderId: string;
    customerId: string;
    createdAt: unknown;
  };
  storeCounterWrite: {
    operation: 'create' | 'update';
    payload: Record<string, unknown>;
  };
  rateLimitWrites?: {
    uid: {
      docId: string;
      operation: 'create' | 'update';
      payload: OrderRateLimitDoc;
      updateFields: Record<string, unknown>;
    };
    phone: {
      docId: string;
      operation: 'create' | 'update';
      payload: OrderRateLimitDoc;
      updateFields: Record<string, unknown>;
    };
  };
  couponUpdatePayload?: {
    usedCount: number;
    updatedAt: unknown;
  };
  couponUsagePayload?: {
    id: string;
    couponId: string;
    storeId: string;
    code: string;
    orderId: string;
    customerId: string;
    customerPhone: string;
    discountCents: number;
    status: 'applied';
    createdAt: unknown;
    updatedAt: unknown;
  };
}

function roundCurrency(val: number): number {
  return Math.round(val * 100) / 100;
}

export function normalizeSafeSlug(rawSlug: string | undefined, fallbackId: string): string {
  const candidate = String(rawSlug || '').trim().toLowerCase();
  if (/^[a-z0-9-]{2,80}$/.test(candidate)) return candidate;
  const cleaned = candidate
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  if (cleaned.length >= 2) return cleaned;
  const idClean = fallbackId.toLowerCase().replace(/[^a-z0-9-]+/g, '-').slice(0, 40);
  return idClean.length >= 2 ? idClean : 'loja';
}

export function normalizeStoreWhatsapp(rawWhatsapp: string | undefined): string {
  const trimmed = String(rawWhatsapp || '').trim();
  if (trimmed.length >= 10 && trimmed.length <= 20) return trimmed;
  const digits = trimmed.replace(/\D/g, '').slice(0, 20);
  return digits.length >= 10 ? digits : '5511999999999';
}

/**
 * Pure builder for all documents written atomically inside the order-creation transaction.
 * Used directly by createOrder() and imported by automated rule-contract tests so tests
 * validate the exact production payloads against firestore.rules.
 */
export function buildOrderTransactionPayloads(params: {
  orderId: string;
  orderNumber: string;
  cleanIdemp: string;
  store: Store;
  effectiveStoreId: string;
  customerId: string;
  customerName: string;
  customerPhone: string;
  orderSource: 'web' | 'manual';
  actorUid: string;
  actorName: string;
  input: CreateOrderInput;
  verifiedItems: OrderItem[];
  pricing: OrderPricingEvaluation;
  deliverySummary: string;
  freshCoupon: Coupon | null;
  couponUsageId?: string;
  counterExists: boolean;
  counterHasStoreId: boolean;
  nextCounterValue: number;
  existingUidRateLimit?: OrderRateLimitDoc | null;
  existingPhoneRateLimit?: OrderRateLimitDoc | null;
  timestampToken: unknown;
  nowMs?: number;
  confirmationCode?: string;
}): BuiltOrderTransactionPayloads {
  const {
    orderId,
    orderNumber,
    cleanIdemp,
    store,
    effectiveStoreId,
    customerId,
    customerName,
    customerPhone,
    orderSource,
    actorUid,
    actorName,
    input,
    verifiedItems,
    pricing,
    deliverySummary,
    freshCoupon,
    couponUsageId,
    counterExists,
    counterHasStoreId,
    nextCounterValue,
    timestampToken,
  } = params;
  const nowMs = params.nowMs ?? Date.now();

  const subtotal = centsToReais(pricing.snapshot.subtotalCents);
  const deliveryFee = centsToReais(pricing.snapshot.deliveryFeeChargedCents);
  const discount = centsToReais(pricing.snapshot.totalDiscountCents);
  const total = centsToReais(pricing.snapshot.totalCents);

  const paymentStatus: Order['paymentStatus'] =
    input.paymentMethod === 'PIX_MANUAL' ? 'aguardando_comprovante' : 'pending';

  const pixExpMinutes = Math.max(
    5,
    Math.min(180, Number(store.paymentConfig?.pixExpirationMinutes ?? 30))
  );
  const pixExpiresAt =
    input.paymentMethod === 'PIX_MANUAL' ? nowMs + pixExpMinutes * 60 * 1000 : undefined;
  const pixKitchenReleased =
    input.paymentMethod === 'PIX_MANUAL'
      ? store.paymentConfig?.pixKitchenPolicy === 'immediate_pending'
      : true;

  const cleanNotes = input.notes ? sanitizeText(input.notes, VALIDATION_LIMITS.NOTES_MAX) : undefined;
  const cleanCoupon = freshCoupon ? normalizeCouponCode(freshCoupon.code) : undefined;

  const rawEta = Math.round(
    (Number(store.estimatedTimeMin || 25) + Number(store.estimatedTimeMax || 40)) / 2
  );
  const defaultEta = Math.max(1, Math.min(360, Number.isFinite(rawEta) ? rawEta : 30));

  // Strict security contract: web customer orders MUST NOT write courierPayout / courierPayoutStatus
  // (forbidden by firestore.rules so customers cannot tamper with courier payout).
  const deliveryFields =
    input.deliveryType === 'delivery'
      ? {
          confirmationCode:
            params.confirmationCode || String(Math.floor(1000 + Math.random() * 9000)),
          dispatchStatus: 'AGUARDANDO' as const,
          ...(orderSource === 'manual'
            ? {
                courierPayout: centsToReais(pricing.snapshot.courierPayoutCents),
                courierPayoutStatus: 'pending' as const,
              }
            : {}),
        }
      : {};

  const customerPhoneHash =
    orderSource === 'web' ? computePhoneRateLimitHash(customerPhone) : undefined;

  let rateLimitWrites: BuiltOrderTransactionPayloads['rateLimitWrites'];
  if (orderSource === 'web' && customerPhoneHash) {
    const uidDocId = getUidRateLimitDocId(customerId);
    const phoneDocId = getPhoneRateLimitDocId(customerPhoneHash, true);

    const uidEval = evaluateRateLimitWrite({
      docId: uidDocId,
      scope: 'device',
      existing: params.existingUidRateLimit ?? null,
      orderId,
      nowMs,
      timestampToken,
    });
    if (!uidEval.allowed || !uidEval.payload || !uidEval.operation) {
      throw new Error(
        `Limite atingido: você já possui ${MAX_UNCONFIRMED_ORDERS_PER_HOUR} pedidos aguardando confirmação na última hora neste dispositivo. Aguarde a loja confirmar ou tente novamente em ${uidEval.retryAfterMinutes ?? 60} min.`
      );
    }

    const phoneEval = evaluateRateLimitWrite({
      docId: phoneDocId,
      scope: 'phone',
      existing: params.existingPhoneRateLimit ?? null,
      orderId,
      nowMs,
      timestampToken,
    });
    if (!phoneEval.allowed || !phoneEval.payload || !phoneEval.operation) {
      throw new Error(
        `Limite atingido: este telefone já possui ${MAX_UNCONFIRMED_ORDERS_PER_HOUR} pedidos aguardando confirmação na última hora. Aguarde a loja confirmar ou tente novamente em ${phoneEval.retryAfterMinutes ?? 60} min.`
      );
    }

    const buildUpdateFields = (
      existingDoc: OrderRateLimitDoc | null | undefined,
      nextDoc: OrderRateLimitDoc
    ): Record<string, unknown> => {
      const windowChanged = !existingDoc || nextDoc.windowStart !== existingDoc.windowStart;
      return {
        ...(windowChanged ? { windowStart: nextDoc.windowStart } : {}),
        unconfirmedCount: nextDoc.unconfirmedCount,
        lastOrderId: nextDoc.lastOrderId,
        updatedAt: nextDoc.updatedAt,
      };
    };

    rateLimitWrites = {
      uid: {
        docId: uidDocId,
        operation: uidEval.operation,
        payload: uidEval.payload,
        updateFields: buildUpdateFields(params.existingUidRateLimit, uidEval.payload),
      },
      phone: {
        docId: phoneDocId,
        operation: phoneEval.operation,
        payload: phoneEval.payload,
        updateFields: buildUpdateFields(params.existingPhoneRateLimit, phoneEval.payload),
      },
    };
  }

  const orderPayload: Order = {
    id: orderId,
    orderNumber,
    storeId: effectiveStoreId,
    storeName: sanitizeText(store.name || 'Loja', 120) || 'Loja',
    storeSlug: normalizeSafeSlug(store.slug, effectiveStoreId),
    storeWhatsapp: normalizeStoreWhatsapp(store.whatsapp),
    customerId,
    customerDisplayName: customerName,
    ...(customerPhoneHash ? { customerPhoneHash } : {}),
    status: 'RECEBIDO',
    statusHistory: [
      {
        status: 'RECEBIDO',
        at: nowMs,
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
    deliverySummary: deliverySummary.slice(0, 200),
    ...deliveryFields,
    ...(cleanNotes ? { notes: cleanNotes } : {}),
    createdAt: timestampToken,
    updatedAt: timestampToken,
  };

  const privatePayload: OrderPrivateCustomer = {
    orderId,
    storeId: effectiveStoreId,
    customerId,
    customerName,
    customerPhone,
    ...(input.deliveryType === 'delivery' && input.address ? { address: input.address } : {}),
    createdAt: timestampToken,
  };

  const idempotencyPayload = {
    key: cleanIdemp,
    orderId,
    customerId,
    createdAt: timestampToken,
  };

  const storeCounterWrite: BuiltOrderTransactionPayloads['storeCounterWrite'] = !counterExists
    ? {
        operation: 'create',
        payload: {
          storeId: effectiveStoreId,
          nextOrderNumber: 1,
          updatedAt: timestampToken,
        },
      }
    : {
        operation: 'update',
        payload: {
          ...(!counterHasStoreId ? { storeId: effectiveStoreId } : {}),
          nextOrderNumber: nextCounterValue,
          updatedAt: timestampToken,
        },
      };

  const hasAppliedCoupon = Boolean(
    freshCoupon && pricing.couponOutcome?.valid && pricing.couponOutcome.discountCents > 0
  );

  return {
    orderPayload,
    privatePayload,
    idempotencyPayload,
    storeCounterWrite,
    ...(rateLimitWrites ? { rateLimitWrites } : {}),
    ...(hasAppliedCoupon && freshCoupon
      ? {
          couponUpdatePayload: {
            usedCount: Number(freshCoupon.usedCount || 0) + 1,
            updatedAt: timestampToken,
          },
          couponUsagePayload: {
            id: couponUsageId || `usage_${orderId}`,
            couponId: freshCoupon.id,
            storeId: effectiveStoreId,
            code: normalizeCouponCode(freshCoupon.code),
            orderId,
            customerId,
            customerPhone,
            discountCents: pricing.couponOutcome!.discountCents,
            status: 'applied',
            createdAt: timestampToken,
            updatedAt: timestampToken,
          },
        }
      : {}),
  };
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

function logCheckoutDev(
  level: 'debug' | 'error',
  payload: {
    step: string;
    operation: DiagnosticOperation;
    path: string;
    role?: string;
    fieldNames?: string[];
    writePlan?: DiagnosticWritePlanEntry[];
    error?: unknown;
  }
): void {
  if (!import.meta.env.DEV) return;
  const errObj = payload.error as { code?: string; message?: string } | undefined;
  const entry = {
    step: payload.step,
    operation: payload.operation,
    path: payload.path,
    auth: auth.currentUser
      ? {
          uid: auth.currentUser.uid,
          isAnonymous: auth.currentUser.isAnonymous,
          emailVerified: auth.currentUser.emailVerified,
          hasPhone: Boolean(auth.currentUser.phoneNumber),
        }
      : { signedIn: false },
    ...(payload.role ? { role: payload.role } : {}),
    ...(payload.fieldNames && payload.fieldNames.length > 0 ? { fieldNames: payload.fieldNames } : {}),
    ...(payload.writePlan && payload.writePlan.length > 0 ? { writePlan: payload.writePlan } : {}),
    ...(errObj ? { errorCode: errObj.code, errorMessage: errObj.message || String(payload.error) } : {}),
  };
  if (level === 'error') {
    console.error('[CheckoutDebug][DENIED]', entry);
  } else {
    console.debug('[CheckoutDebug]', entry);
  }
}

async function traceOrderStep<T>(
  step: string,
  operation: DiagnosticOperation,
  path: string,
  fn: () => Promise<T>,
  meta?: { role?: string; fieldNames?: string[] }
): Promise<T> {
  logCheckoutDev('debug', { step, operation, path, role: meta?.role, fieldNames: meta?.fieldNames });
  try {
    return await fn();
  } catch (err) {
    logCheckoutDev('error', {
      step,
      operation,
      path,
      role: meta?.role,
      fieldNames: meta?.fieldNames,
      error: err,
    });
    const diag = buildPermissionDiagnostic({
      step,
      operation,
      path,
      role: meta?.role,
      fieldNames: meta?.fieldNames,
      error: err,
    });
    throw attachPermissionDiagnostic(err, diag);
  }
}

export async function createOrder(input: CreateOrderInput): Promise<CreateOrderResult> {
  assertOnlineForMutation();

  const customerName = sanitizeText(input.customerName, VALIDATION_LIMITS.DISPLAY_NAME_MAX);
  const customerPhone = sanitizeText(input.customerPhone, VALIDATION_LIMITS.PHONE_MAX);
  const orderSource: 'web' | 'manual' = input.source === 'manual' ? 'manual' : 'web';
  const actorRole = input.actorRole;

  if (customerName.length < 2) {
    throw new Error('Informe o nome completo do cliente (mínimo 2 caracteres).');
  }
  if (customerPhone.replace(/\D/g, '').length < 10) {
    throw new Error('Informe um telefone com DDD válido.');
  }
  if (!input.items || input.items.length === 0) {
    throw new Error('Seu carrinho está vazio.');
  }

  // Ensure every web customer (including guest checkout) holds a real Firebase Auth UID via Anonymous Auth
  let currentUser = auth.currentUser;
  if (orderSource === 'web' && !currentUser) {
    currentUser = await traceOrderStep(
      'auth_ensure_anonymous_guest',
      'callable',
      'auth/anonymous',
      () => ensureAuthenticatedCustomer(),
      { role: actorRole }
    );
  }

  // Optional Production Cloud Function mode when VITE_USE_CLOUD_FUNCTIONS=true
  if (import.meta.env.VITE_USE_CLOUD_FUNCTIONS === 'true' && orderSource === 'web') {
    const functions = getFunctions(app);
    const fn = httpsCallable<
      CreateOrderInput & { deviceId?: string },
      { orderId: string; orderNumber: string; reused: boolean }
    >(functions, 'createOrder');
    const callablePayload = {
      ...input,
      deviceId: getOrCreateStableDeviceId(),
    };
    const res = await traceOrderStep(
      'callable_create_order',
      'callable',
      'functions/createOrder',
      () => fn(callablePayload),
      { role: actorRole, fieldNames: extractFieldNames(callablePayload as unknown as Record<string, unknown>) }
    );
    const orderSnap = await traceOrderStep(
      'read_created_order',
      'get',
      `orders/${res.data.orderId}`,
      () => getDoc(doc(db, 'orders', res.data.orderId)),
      { role: actorRole }
    );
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

  const cleanIdemp = input.idempotencyKey.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
  if (cleanIdemp.length < 6) {
    throw new Error('Chave de idempotência inválida.');
  }
  if (!currentUser) {
    throw new Error('Sessão de autenticação obrigatória para finalizar o pedido.');
  }
  const customerId =
    orderSource === 'manual' ? `manual_${cleanIdemp.slice(0, 32)}` : currentUser.uid;
  const webPhoneHash = orderSource === 'web' ? computePhoneRateLimitHash(customerPhone) : '';

  // Pre-fetch active auto-promotions, requested coupon candidate, and prior usage counts before atomic tx
  const normalizedRequestedCoupon = input.couponCode ? normalizeCouponCode(input.couponCode) : '';
  const [autoPromotions, candidateCoupon, customerOrderCount] = await Promise.all([
    traceOrderStep(
      'prefetch_auto_promotions',
      'list',
      `promotions?storeId=${input.storeId}&active=true`,
      () => listStoreAutoPromotions(input.storeId, true),
      { role: actorRole }
    ).catch(() => []),
    normalizedRequestedCoupon
      ? traceOrderStep(
          'prefetch_coupon_by_code',
          'list',
          `coupons?active=true&code=${normalizedRequestedCoupon}`,
          () => findCouponByCodeForStore(input.storeId, normalizedRequestedCoupon),
          { role: actorRole }
        )
      : Promise.resolve(null),
    orderSource === 'manual'
      ? Promise.resolve(0)
      : traceOrderStep(
          'prefetch_customer_order_count',
          'list',
          `orders?customerId=${customerId}`,
          () => countCustomerOrdersForStore(input.storeId, customerId, customerPhone),
          { role: actorRole }
        ).catch(() => 0),
  ]);

  if (normalizedRequestedCoupon && !candidateCoupon) {
    throw new Error(`Cupom "${normalizedRequestedCoupon}" não encontrado ou inativo.`);
  }

  let couponUserUsedCount = 0;
  if (candidateCoupon && !customerId.startsWith('manual_')) {
    try {
      const uSnap = await traceOrderStep(
        'prefetch_coupon_usages',
        'list',
        `couponUsages?couponId=${candidateCoupon.id}&customerId=${customerId}`,
        () =>
          getDocs(
            query(
              collection(db, 'couponUsages'),
              where('couponId', '==', candidateCoupon.id),
              where('customerId', '==', customerId),
              limit(30)
            )
          ),
        { role: actorRole }
      );
      couponUserUsedCount = uSnap.docs.filter((d) => d.data().status === 'applied').length;
    } catch {
      couponUserUsedCount = 0;
    }
  }

  let lastTxWritePlan: DiagnosticWritePlanEntry[] = [];
  let lastOrderFieldNames: string[] = [];
  let lastDevReplayContext: OrderDiagnosticReplayContext | undefined;

  let txResult: CreateOrderResult;
  try {
    txResult = await runTransaction(db, async (tx) => {
      lastTxWritePlan = [];
      lastOrderFieldNames = [];
      lastDevReplayContext = undefined;
      const idempRef = doc(db, 'orderIdempotency', cleanIdemp);
      const idempSnap = await traceOrderStep(
        'tx_get_idempotency',
        'get',
        `orderIdempotency/${cleanIdemp}`,
        () => tx.get(idempRef),
        { role: actorRole }
      );
      if (idempSnap.exists()) {
        const existingOrderId = String(idempSnap.data().orderId);
        const existingOrderSnap = await traceOrderStep(
          'tx_get_existing_order',
          'get',
          `orders/${existingOrderId}`,
          () => tx.get(doc(db, 'orders', existingOrderId)),
          { role: actorRole }
        );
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
      const storeSnap = await traceOrderStep(
        'tx_get_store',
        'get',
        `stores/${input.storeId}`,
        () => tx.get(storeRef),
        { role: actorRole }
      );
      if (!storeSnap.exists()) {
        throw new Error('Estabelecimento não encontrado.');
      }
      const storeRaw = storeSnap.data() as Store;
      const effectiveStoreId = storeRaw.id || storeSnap.id;
      const store: Store = { ...storeRaw, id: effectiveStoreId };
      if (store.status !== 'active') {
        throw new Error('Estabelecimento indisponível no momento.');
      }
      if (store.subscriptionStatus === 'blocked') {
        throw new Error('Este estabelecimento está temporariamente indisponível para novos pedidos.');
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
        let pSnap;
        try {
          pSnap = await traceOrderStep(
            'tx_get_product',
            'get',
            `stores/${effectiveStoreId}/products/${pid}`,
            () => tx.get(doc(db, 'stores', effectiveStoreId, 'products', pid)),
            { role: actorRole }
          );
        } catch (err) {
          if (isPermissionDeniedError(err)) {
            const wrapped = new Error(
              'Um dos produtos do carrinho ficou indisponível ou foi pausado pela loja.'
            );
            throw attachPermissionDiagnostic(
              wrapped,
              buildPermissionDiagnostic({
                step: 'tx_get_product',
                operation: 'get',
                path: `stores/${effectiveStoreId}/products/${pid}`,
                role: actorRole,
                error: err,
              })
            );
          }
          throw err;
        }
        if (!pSnap.exists()) {
          throw new Error('Um dos produtos do carrinho não existe mais no cardápio.');
        }
        const pData = pSnap.data() as Product;
        productMap.set(pid, { ...pData, id: pData.id || pSnap.id });
      }

      const counterRef = doc(db, 'storeCounters', effectiveStoreId);
      const counterSnap = await traceOrderStep(
        'tx_get_store_counter',
        'get',
        `storeCounters/${effectiveStoreId}`,
        () => tx.get(counterRef),
        { role: actorRole }
      );

      // Read server-enforced hourly unconfirmed-order rate limits (UID/device + hashed phone) BEFORE writes
      const uidRateLimitId = orderSource === 'web' ? getUidRateLimitDocId(customerId) : '';
      const phoneRateLimitId = orderSource === 'web' ? getPhoneRateLimitDocId(webPhoneHash, true) : '';
      const uidRateLimitRef = uidRateLimitId ? doc(db, 'orderRateLimits', uidRateLimitId) : null;
      const phoneRateLimitRef = phoneRateLimitId ? doc(db, 'orderRateLimits', phoneRateLimitId) : null;
      const existingUidRateLimit = uidRateLimitRef
        ? await traceOrderStep(
            'tx_get_uid_rate_limit',
            'get',
            `orderRateLimits/${uidRateLimitId}`,
            async () => {
              const s = await tx.get(uidRateLimitRef);
              return s.exists() ? (s.data() as OrderRateLimitDoc) : null;
            },
            { role: actorRole }
          )
        : null;
      const existingPhoneRateLimit = phoneRateLimitRef
        ? await traceOrderStep(
            'tx_get_phone_rate_limit',
            'get',
            `orderRateLimits/${phoneRateLimitId}`,
            async () => {
              const s = await tx.get(phoneRateLimitRef);
              return s.exists() ? (s.data() as OrderRateLimitDoc) : null;
            },
            { role: actorRole }
          )
        : null;

      const couponRef = candidateCoupon ? doc(db, 'coupons', candidateCoupon.id) : null;
      const freshCouponSnap = couponRef
        ? await traceOrderStep(
            'tx_get_coupon',
            'get',
            `coupons/${candidateCoupon!.id}`,
            () => tx.get(couponRef),
            { role: actorRole }
          )
        : null;
      const freshCoupon = freshCouponSnap?.exists()
        ? ({ ...(freshCouponSnap.data() as Coupon), id: (freshCouponSnap.data() as Coupon).id || freshCouponSnap.id } as Coupon)
        : null;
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
          const resolvedAddrCity =
            !input.address.cityId && input.address.city
              ? findCityByNameAndState(input.address.city, input.address.state)
              : undefined;
          const normalizedAddress: OrderAddressSnapshot = {
            ...input.address,
            ...(resolvedAddrCity ? { cityId: resolvedAddrCity.cityId } : {}),
          };
          if (store.cityId || store.city) {
            if (!normalizedAddress.city?.trim() && !normalizedAddress.cityId) {
              throw new Error('Informe a cidade do endereço de entrega.');
            }
            if (!doesStoreServeCity(store, normalizedAddress)) {
              const storeLoc = store.city
                ? `${store.city}${store.state ? `/${store.state}` : ''}`
                : 'outra cidade';
              throw new Error(
                `Esta loja opera em ${storeLoc} e não realiza entregas em ${normalizedAddress.city || 'sua cidade'}. Escolha retirada no balcão (se disponível) ou selecione uma loja da sua cidade.`
              );
            }
          }
          const hasCoords =
            typeof store.lat === 'number' &&
            typeof store.lng === 'number' &&
            typeof normalizedAddress.lat === 'number' &&
            typeof normalizedAddress.lng === 'number';
          const routeDistanceKm =
            hasCoords && store.distanceMode === 'route'
              ? roundCurrency(
                  calculateDistanceKm(
                    store.lat!,
                    store.lng!,
                    normalizedAddress.lat!,
                    normalizedAddress.lng!
                  ) * 1.25
                )
              : undefined;
          const deliveryCalc = calculateDeliveryFee(store, normalizedAddress, {
            ...(routeDistanceKm !== undefined ? { routeDistanceKm } : {}),
          });
          if (!deliveryCalc.allowed) {
            throw new Error(deliveryCalc.reason || 'Endereço fora da área de entrega.');
          }
          deliveryFeeCents = reaisToCents(deliveryCalc.fee);
          if (typeof deliveryCalc.distanceKm === 'number') {
            distanceKm = roundCurrency(deliveryCalc.distanceKm);
          }
        }
        if (
          distanceKm === undefined &&
          typeof store.lat === 'number' &&
          typeof store.lng === 'number' &&
          typeof input.address.lat === 'number' &&
          typeof input.address.lng === 'number'
        ) {
          const baseDist = calculateDistanceKm(
            store.lat,
            store.lng,
            input.address.lat,
            input.address.lng
          );
          distanceKm = roundCurrency(store.distanceMode === 'route' ? baseDist * 1.25 : baseDist);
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

      if (
        input.paymentMethod === 'DINHEIRO' &&
        typeof input.changeFor === 'number' &&
        input.changeFor > 0 &&
        reaisToCents(input.changeFor) < pricing.snapshot.totalCents
      ) {
        throw new Error('O valor informado para troco deve ser maior ou igual ao total do pedido.');
      }

      if (input.paymentMethod === 'PIX_MANUAL' && !isStorePixActive(store)) {
        throw new Error('Pagamento via Pix manual não está habilitado nesta loja no momento.');
      }

      const counterData = counterSnap.exists() ? counterSnap.data() : null;
      const nextCounterValue = counterData ? Number(counterData.nextOrderNumber) + 1 : 1;
      const counterHasStoreId = Boolean(counterData && typeof counterData.storeId === 'string');

      const orderNumber = String(nextCounterValue).padStart(4, '0');
      const orderRef = doc(collection(db, 'orders'));
      const usageRef =
        freshCoupon && couponRef && pricing.couponOutcome?.valid && pricing.couponOutcome.discountCents > 0
          ? doc(collection(db, 'couponUsages'))
          : null;

      const actorUid = currentUser?.uid || customerId;
      const actorName =
        orderSource === 'manual'
          ? currentUser?.displayName || 'Atendente (Balcão)'
          : customerName;

      const built = buildOrderTransactionPayloads({
        orderId: orderRef.id,
        orderNumber,
        cleanIdemp,
        store,
        effectiveStoreId,
        customerId,
        customerName,
        customerPhone,
        orderSource,
        actorUid,
        actorName,
        input,
        verifiedItems,
        pricing,
        deliverySummary,
        freshCoupon,
        couponUsageId: usageRef?.id,
        counterExists: counterSnap.exists(),
        counterHasStoreId,
        nextCounterValue,
        existingUidRateLimit,
        existingPhoneRateLimit,
        timestampToken: serverTimestamp(),
      });

      const { orderPayload, privatePayload, idempotencyPayload, storeCounterWrite, rateLimitWrites } =
        built;
      lastOrderFieldNames = extractFieldNames(orderPayload as unknown as Record<string, unknown>);
      if (import.meta.env.DEV) {
        lastDevReplayContext = {
          storeId: effectiveStoreId,
          orderSource,
          orderId: orderRef.id,
          idempotencyKey: cleanIdemp,
          orderPayload: orderPayload as unknown as Record<string, unknown>,
          privatePayload: privatePayload as unknown as Record<string, unknown>,
          idempotencyPayload: idempotencyPayload as unknown as Record<string, unknown>,
          storeCounterWrite,
          ...(rateLimitWrites
            ? {
                rateLimitWrites: {
                  uid: {
                    ...rateLimitWrites.uid,
                    payload: rateLimitWrites.uid.payload as unknown as Record<string, unknown>,
                  },
                  phone: {
                    ...rateLimitWrites.phone,
                    payload: rateLimitWrites.phone.payload as unknown as Record<string, unknown>,
                  },
                },
              }
            : {}),
          ...(freshCoupon && built.couponUpdatePayload
            ? {
                couponUpdate: {
                  couponId: freshCoupon.id,
                  payload: built.couponUpdatePayload as unknown as Record<string, unknown>,
                },
              }
            : {}),
          ...(usageRef && built.couponUsagePayload
            ? {
                couponUsage: {
                  usageId: usageRef.id,
                  payload: built.couponUsagePayload as unknown as Record<string, unknown>,
                },
              }
            : {}),
          ...(input.deliveryType === 'delivery' && input.address
            ? { addressPayload: input.address as unknown as Record<string, unknown> }
            : {}),
        };
      }

      if (storeCounterWrite.operation === 'create') {
        lastTxWritePlan.push({
          step: 'tx_create_store_counter',
          operation: 'create',
          path: `storeCounters/${effectiveStoreId}`,
          fieldNames: extractFieldNames(storeCounterWrite.payload),
        });
        tx.set(counterRef, storeCounterWrite.payload);
      } else {
        lastTxWritePlan.push({
          step: 'tx_update_store_counter',
          operation: 'update',
          path: `storeCounters/${effectiveStoreId}`,
          fieldNames: extractFieldNames(storeCounterWrite.payload),
        });
        tx.update(counterRef, storeCounterWrite.payload);
      }

      if (rateLimitWrites && uidRateLimitRef && phoneRateLimitRef) {
        const uidEntry = rateLimitWrites.uid;
        const phoneEntry = rateLimitWrites.phone;
        lastTxWritePlan.push(
          {
            step: uidEntry.operation === 'create' ? 'tx_create_uid_rate_limit' : 'tx_update_uid_rate_limit',
            operation: uidEntry.operation,
            path: `orderRateLimits/${uidEntry.docId}`,
            fieldNames: extractFieldNames(
              uidEntry.operation === 'create'
                ? (uidEntry.payload as unknown as Record<string, unknown>)
                : uidEntry.updateFields
            ),
          },
          {
            step:
              phoneEntry.operation === 'create'
                ? 'tx_create_phone_rate_limit'
                : 'tx_update_phone_rate_limit',
            operation: phoneEntry.operation,
            path: `orderRateLimits/${phoneEntry.docId}`,
            fieldNames: extractFieldNames(
              phoneEntry.operation === 'create'
                ? (phoneEntry.payload as unknown as Record<string, unknown>)
                : phoneEntry.updateFields
            ),
          }
        );
        if (uidEntry.operation === 'create') {
          tx.set(uidRateLimitRef, uidEntry.payload);
        } else {
          tx.update(uidRateLimitRef, uidEntry.updateFields);
        }
        if (phoneEntry.operation === 'create') {
          tx.set(phoneRateLimitRef, phoneEntry.payload);
        } else {
          tx.update(phoneRateLimitRef, phoneEntry.updateFields);
        }
      }

      lastTxWritePlan.push(
        {
          step: 'tx_create_order',
          operation: 'create',
          path: `orders/${orderRef.id}`,
          fieldNames: lastOrderFieldNames,
        },
        {
          step: 'tx_create_order_private_customer',
          operation: 'create',
          path: `orders/${orderRef.id}/private/customer`,
          fieldNames: extractFieldNames(privatePayload as unknown as Record<string, unknown>),
        },
        {
          step: 'tx_create_idempotency',
          operation: 'create',
          path: `orderIdempotency/${cleanIdemp}`,
          fieldNames: extractFieldNames(idempotencyPayload),
        }
      );

      tx.set(orderRef, orderPayload);
      tx.set(doc(db, 'orders', orderRef.id, 'private', 'customer'), privatePayload);
      tx.set(idempRef, idempotencyPayload);

      // Atomic coupon usage lock + usage record
      if (freshCoupon && couponRef && usageRef && built.couponUpdatePayload && built.couponUsagePayload) {
        lastTxWritePlan.push(
          {
            step: 'tx_update_coupon_used_count',
            operation: 'update',
            path: `coupons/${freshCoupon.id}`,
            fieldNames: extractFieldNames(built.couponUpdatePayload),
          },
          {
            step: 'tx_create_coupon_usage',
            operation: 'create',
            path: `couponUsages/${usageRef.id}`,
            fieldNames: extractFieldNames(built.couponUsagePayload),
          }
        );
        tx.update(couponRef, built.couponUpdatePayload);
        tx.set(usageRef, built.couponUsagePayload);
      }

      return {
        orderId: orderRef.id,
        orderNumber,
        order: orderPayload,
        customerPrivate: privatePayload,
        reused: false,
      };
    });
  } catch (err) {
    const commitPath =
      lastTxWritePlan.map((w) => `${w.operation}:${w.path}`).join(' | ') || `orders/*`;
    let autoProbeSummary:
      | {
          stepId: string;
          path: string;
          operation: DiagnosticOperation;
          status: 'PERMITIDO' | 'NEGADO' | 'IGNORADO';
          errorCode: string;
        }[]
      | undefined;

    if (
      import.meta.env.DEV &&
      isPermissionDeniedError(err) &&
      lastDevReplayContext &&
      actorRole === 'MASTER'
    ) {
      try {
        const { runOrderRuleDiagnostics } = await import('./orderDiagnosticService');
        const probeReport = await runOrderRuleDiagnostics({
          context: lastDevReplayContext,
          isMaster: true,
          role: actorRole,
          callRulesTestApi: false,
        });
        autoProbeSummary = probeReport.rows.map((r) => ({
          stepId: r.stepId,
          path: r.path,
          operation: r.operation,
          status: r.status,
          errorCode: r.errorCode,
        }));
        const op = lastDevReplayContext.orderPayload;
        const firstItem = Array.isArray(op.items) && op.items.length > 0
          ? (op.items[0] as Record<string, unknown>)
          : undefined;
        console.error('[CheckoutDebug][ISOLATED_DIAG]', {
          storeId: probeReport.storeId,
          source: probeReport.orderSource,
          uid: probeReport.uid,
          emailVerified: probeReport.emailVerified,
          storeSlug: typeof op.storeSlug === 'string' ? op.storeSlug : null,
          storeWhatsappLen: typeof op.storeWhatsapp === 'string' ? op.storeWhatsapp.length : null,
          item0Id: typeof firstItem?.productId === 'string' ? firstItem.productId : null,
          item0UnitPrice: typeof firstItem?.unitPrice === 'number' ? firstItem.unitPrice : null,
          subtotal: typeof op.subtotal === 'number' ? op.subtotal : null,
          total: typeof op.total === 'number' ? op.total : null,
          steps: autoProbeSummary.map((s) => `${s.stepId}:${s.status}(${s.errorCode})`),
          cleanupRemoved: probeReport.cleanup.removed.length,
        });
      } catch {
        // Ignore secondary diagnostic probe failure
      }
    }

    logCheckoutDev('error', {
      step: 'tx_commit_order',
      operation: 'transaction',
      path: commitPath,
      role: actorRole,
      fieldNames: lastOrderFieldNames,
      writePlan: lastTxWritePlan,
      error: err,
    });
    const diag = buildPermissionDiagnostic({
      step: 'tx_commit_order',
      operation: 'transaction',
      path: commitPath,
      role: actorRole,
      fieldNames: lastOrderFieldNames,
      writePlan: lastTxWritePlan,
      ...(import.meta.env.DEV && lastDevReplayContext
        ? { devReplayContext: lastDevReplayContext }
        : {}),
      error: err,
    });
    if (autoProbeSummary) {
      diag.autoProbeSummary = autoProbeSummary;
    }
    throw attachPermissionDiagnostic(err, diag);
  }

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
  } else if (
    order.status === 'RECEBIDO' &&
    nextStatus === 'CONFIRMADO' &&
    order.source !== 'manual' &&
    order.customerId &&
    !order.customerId.startsWith('manual_')
  ) {
    // Atomically confirm order and release 1 unconfirmed-order rate-limit slot (UID + phone)
    await runTransaction(db, async (tx) => {
      const uidRef = doc(db, 'orderRateLimits', getUidRateLimitDocId(order.customerId));
      const phoneRef = order.customerPhoneHash
        ? doc(db, 'orderRateLimits', getPhoneRateLimitDocId(order.customerPhoneHash, true))
        : null;
      const uidSnap = await tx.get(uidRef).catch(() => null);
      const phoneSnap = phoneRef ? await tx.get(phoneRef).catch(() => null) : null;

      tx.update(doc(db, 'orders', order.id), payload);

      if (uidSnap && uidSnap.exists()) {
        const d = uidSnap.data() as OrderRateLimitDoc;
        const count = Math.max(0, Number(d.unconfirmedCount || 0));
        if (count > 0 && d.lastReleasedOrderId !== order.id) {
          tx.update(uidRef, {
            unconfirmedCount: count - 1,
            lastReleasedOrderId: order.id,
            updatedAt: serverTimestamp(),
          });
        }
      }
      if (phoneRef && phoneSnap && phoneSnap.exists()) {
        const d = phoneSnap.data() as OrderRateLimitDoc;
        const count = Math.max(0, Number(d.unconfirmedCount || 0));
        if (count > 0 && d.lastReleasedOrderId !== order.id) {
          tx.update(phoneRef, {
            unconfirmedCount: count - 1,
            lastReleasedOrderId: order.id,
            updatedAt: serverTimestamp(),
          });
        }
      }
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

export async function simulateDemoOrder(
  store: Store,
  options?: { actorRole?: string }
): Promise<CreateOrderResult> {
  assertOnlineForMutation();

  if (store.status !== 'active') {
    throw new Error('Ative a loja antes de simular um novo pedido.');
  }
  if (store.subscriptionStatus === 'blocked') {
    throw new Error('Loja com assinatura bloqueada não pode receber ou simular pedidos.');
  }

  const actorRole = options?.actorRole;

  // Optional Admin SDK Cloud Function mode when VITE_USE_CLOUD_FUNCTIONS=true
  if (import.meta.env.VITE_USE_CLOUD_FUNCTIONS === 'true') {
    const functions = getFunctions(app);
    const fn = httpsCallable<
      { storeId: string },
      { orderId: string; orderNumber: string }
    >(functions, 'simulateDemoOrder');
    const res = await traceOrderStep(
      'callable_simulate_demo_order',
      'callable',
      'functions/simulateDemoOrder',
      () => fn({ storeId: store.id }),
      { role: actorRole, fieldNames: ['storeId'] }
    );
    const orderSnap = await traceOrderStep(
      'simulator_read_created_order',
      'get',
      `orders/${res.data.orderId}`,
      () => getDoc(doc(db, 'orders', res.data.orderId)),
      { role: actorRole }
    );
    const order = orderSnap.data() as Order;
    return {
      orderId: res.data.orderId,
      orderNumber: res.data.orderNumber,
      order,
      customerPrivate: {
        orderId: res.data.orderId,
        storeId: store.id,
        customerId: order.customerId,
        customerName: order.customerDisplayName,
        customerPhone: '(11) 99999-0000',
      },
      reused: false,
    };
  }

  const snap = await traceOrderStep(
    'simulator_list_products',
    'list',
    `stores/${store.id}/products?available=true`,
    () =>
      getDocs(
        query(
          collection(db, 'stores', store.id, 'products'),
          where('available', '==', true),
          limit(6)
        )
      ),
    { role: actorRole }
  );
  const products = snap.docs.map((d) => {
    const data = d.data() as Product;
    return { ...data, id: data.id || d.id };
  });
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
  const usePix = isPickup && isStorePixActive(store);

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
            state: store.state || 'SP',
            ...(store.cityId ? { cityId: store.cityId } : {}),
            reference: 'Pedido de demonstração',
            lat: (store.lat ?? -23.5614) + (Math.random() - 0.5) * 0.015,
            lng: (store.lng ?? -46.6558) + (Math.random() - 0.5) * 0.015,
          },
        }),
    paymentMethod: usePix ? 'PIX_MANUAL' : 'CARTAO_NA_ENTREGA',
    notes: sample.note,
    source: 'manual',
    actorRole,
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
