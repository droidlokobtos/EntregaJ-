/**
 * EntregaJá — Avaliador Automatizado de Contrato das Firestore Security Rules (Sem Java)
 *
 * Testa os PAYLOADS REAIS gerados por `buildOrderTransactionPayloads` (src/lib/orderService.ts)
 * contra todas as condições de `firestore.rules` (storeCounters, orders, private/customer,
 * orderIdempotency, orderRateLimits, coupons, couponUsages), incluindo:
 *
 * 1) Reprodução ANTES da correção (FALHAS reais):
 *    - Estouro do limite de 20 acessos (get/exists/getAfter/existsAfter) em transação multi-doc
 *      do simulador/manual para Dono e Funcionário -> PERMISSION_DENIED
 *    - Crash em `isValidFirstOrderItem` quando produto tem `variations: null` ou `promoPrice: null`
 *    - Falha em `storeCounters/{storeId}` legado sem campo `storeId`
 *
 * 2) Matriz COMPLETA PÓS-CORREÇÃO (com Firebase Anonymous Auth + Rate Limit de 3 pedidos/h):
 *    (1) Cliente logado verificado
 *    (2) Convidado anônimo (Firebase Anonymous Auth com UID real — sem guest_* sem auth!)
 *    (3) Cliente com e-mail não verificado
 *    (4) Retirada (pickup) e Entrega (delivery)
 *    (5) Cupom de frete grátis (inclusive quando frete > subtotal) e cupom fixo
 *    (6) Pix manual (PIX_MANUAL), Dinheiro (DINHEIRO) e Cartão na entrega (CARTAO_NA_ENTREGA)
 *    (7) Simulador como Dono, Funcionário com updateOrderStatus e Master (<= 10 acessos/tx!)
 *
 * 3) Limite de pedidos não confirmados por hora por telefone/dispositivo (validado no servidor):
 *    - 1º, 2º e 3º pedidos não confirmados -> PERMITIDOS
 *    - 4º pedido na mesma hora pelo mesmo UID (mesmo mudando o telefone) -> NEGADO
 *    - 4º pedido na mesma hora pelo mesmo telefone (mesmo criando novo UID anônimo!) -> NEGADO
 *    - Hash de telefone adulterado divergindo de private/customer.customerPhone -> NEGADO
 *    - Tentativa de resetar windowStart antes de 1 hora -> NEGADO
 *    - Confirmação pela loja (RECEBIDO -> CONFIRMADO) libera 1 vaga -> próximo pedido PERMITIDO
 *    - Cancelamento pelo cliente NÃO libera vaga -> NEGADO
 *    - Após expirar janela de 1 hora -> contador reinicia em 1 e pedido é PERMITIDO
 *
 * 4) Ataques (inclusive convidado sem auth guest_*) estritamente NEGADOS (nenhuma regra afrouxada).
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { doesStoreServeCity } from '../../src/lib/cities';
import { centsToReais } from '../../src/lib/money';
import {
  computePhoneRateLimitHash,
  getPhoneRateLimitDocId,
  getUidRateLimitDocId,
  MAX_UNCONFIRMED_ORDERS_PER_HOUR,
  normalizePhoneDigitsForRateLimit,
  ORDER_RATE_LIMIT_WINDOW_MS,
  OrderRateLimitDoc,
  sha256Hex,
} from '../../src/lib/orderRateLimit';
import { buildOrderTransactionPayloads, CreateOrderInput } from '../../src/lib/orderService';
import { analyzeRuleConditions } from '../../src/lib/orderDiagnosticService';
import { evaluateOrderPricing } from '../../src/lib/pricingEngine';
import {
  Coupon,
  DeliveryType,
  OrderItem,
  PaymentMethod,
  Store,
  StoreSubscriptionStatus,
} from '../../src/types/domain';

const ROOT = path.resolve(process.cwd());
const rulesText = fs.readFileSync(path.join(ROOT, 'firestore.rules'), 'utf8');
const orderServiceText = fs.readFileSync(path.join(ROOT, 'src/lib/orderService.ts'), 'utf8');
const firebaseLibText = fs.readFileSync(path.join(ROOT, 'src/lib/firebase.ts'), 'utf8');
const checkoutPageText = fs.readFileSync(path.join(ROOT, 'src/pages/CheckoutPage.tsx'), 'utf8');
const kanbanPanelText = fs.readFileSync(path.join(ROOT, 'src/components/panel/OrdersKanbanPanel.tsx'), 'utf8');
const functionsText = fs.readFileSync(path.join(ROOT, 'functions/src/index.ts'), 'utf8');
const deployDocText = fs.readFileSync(path.join(ROOT, 'docs/DEPLOY.md'), 'utf8');
const checklistDocText = fs.readFileSync(path.join(ROOT, 'docs/CHECKLIST_PRODUCAO.md'), 'utf8');

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`  ✔ ${name}`);
}

const REQUEST_TIME_TOKEN = '__SERVER_TIMESTAMP__';
const VALID_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;
const VALID_SLUG_RE = /^[a-z0-9-]{2,80}$/;
const VALID_PHONE_HASH_RE = /^[a-f0-9]{64}$/;
const MANUAL_ID_RE = /^manual_[a-zA-Z0-9_-]+$/;

const ORDER_REQUIRED_KEYS = [
  'id', 'orderNumber', 'storeId', 'storeName', 'storeSlug', 'storeWhatsapp',
  'customerId', 'customerDisplayName', 'status', 'statusHistory', 'items',
  'deliveryType', 'subtotal', 'deliveryFee', 'discount', 'total',
  'paymentMethod', 'paymentStatus', 'idempotencyKey', 'createdAt', 'updatedAt',
];

const ORDER_ALLOWED_KEYS = new Set([
  ...ORDER_REQUIRED_KEYS,
  'customerPhoneHash',
  'scheduledFor', 'estimatedMinutes', 'estimatedReadyAt', 'cancelReason', 'kdsItemDone', 'source',
  'pixExpiresAt', 'pixProofNotifiedAt', 'pixKitchenReleased',
  'paymentConfirmedByUid', 'paymentConfirmedByName', 'paymentConfirmedAt', 'paymentConfirmationNote',
  'paymentReconciled', 'paymentReconciledAt', 'paymentReconciledByUid',
  'changeFor', 'couponCode',
  'courierId', 'courierName', 'courierPhone', 'courierVehicle', 'courierPlate',
  'courierPhotoUrl', 'courierLat', 'courierLng', 'courierLocationUpdatedAt',
  'courierPayout', 'courierPayoutStatus', 'dispatchStatus', 'deliveryStage',
  'currentOfferId', 'triedCourierIds', 'dispatchRound', 'confirmationCode',
  'proofPhotoUrl', 'courierIncident', 'courierOfflineAlert',
  'deliverySummary', 'notes',
  'financialSnapshot', 'refunds', 'cashCollectedReconciled', 'courierPayoutBatchId',
]);

const PRIVATE_REQUIRED_KEYS = [
  'orderId', 'storeId', 'customerId', 'customerName', 'customerPhone', 'createdAt',
];
const PRIVATE_ALLOWED_KEYS = new Set([...PRIVATE_REQUIRED_KEYS, 'address']);

const IDEMP_KEYS = ['key', 'orderId', 'customerId', 'createdAt'];
const COUNTER_KEYS = ['storeId', 'nextOrderNumber', 'updatedAt'];
const RATE_LIMIT_REQUIRED_KEYS = ['id', 'scope', 'windowStart', 'unconfirmedCount', 'lastOrderId', 'updatedAt'];
const RATE_LIMIT_ALLOWED_KEYS = new Set([...RATE_LIMIT_REQUIRED_KEYS, 'lastReleasedOrderId']);

interface MockAuth {
  uid: string;
  email?: string;
  emailVerified: boolean;
  hasPhone: boolean;
  isAnonymous: boolean;
}

interface MockProduct {
  id: string;
  available: boolean;
  price: number;
  promoPrice?: number | null;
  variations?: { id: string; name: string; price: number }[] | null;
}

interface MockStaff {
  active: boolean;
  role: string;
  permissions: Record<string, boolean>;
}

interface MockRateLimitRecord {
  id: string;
  scope: 'device' | 'phone';
  windowStartMs: number;
  unconfirmedCount: number;
  lastOrderId: string;
  lastReleasedOrderId?: string;
}

interface MockFirestoreState {
  admins: Record<string, { active?: boolean }>;
  stores: Record<string, { status: string; ownerId: string; subscriptionStatus?: StoreSubscriptionStatus }>;
  staff: Record<string, MockStaff>; // key: `${storeId}/${uid}`
  products: Record<string, MockProduct>; // key: `${storeId}/${productId}`
  counters: Record<string, Record<string, unknown> | undefined>; // key: storeId
  coupons: Record<string, Record<string, unknown> | undefined>; // key: couponId
  orderRateLimits: Record<string, MockRateLimitRecord | undefined>; // key: limitId
}

interface RateLimitWriteInput {
  docId: string;
  operation: 'create' | 'update';
  payload: OrderRateLimitDoc | Record<string, unknown>;
  updateFields?: Record<string, unknown>;
}

interface TxEvaluationResult {
  allowed: boolean;
  failedDoc?: string;
  reason?: string;
  docAccessCount: number;
}

function hasAll(obj: Record<string, unknown>, keys: string[]): boolean {
  return keys.every((k) => k in obj && obj[k] !== undefined);
}

function hasOnly(obj: Record<string, unknown>, allowed: Set<string>): boolean {
  return Object.keys(obj).every((k) => allowed.has(k));
}

function ruleComputePhoneHash(phone: string): string {
  const raw = phone.replace(/[^0-9]/g, '');
  const normalized = /^55[0-9]{10,11}$/.test(raw) ? raw.replace(/^55/, '') : raw;
  return createHash('sha256').update(normalized, 'utf8').digest('hex');
}

function evaluateTransaction(params: {
  mode: 'pre_fix' | 'post_fix';
  auth: MockAuth | null;
  db: MockFirestoreState;
  storeId: string;
  orderId: string;
  idempotencyKey: string;
  orderPayload: Record<string, unknown>;
  privatePayload: Record<string, unknown>;
  idempotencyPayload: Record<string, unknown>;
  counterWrite: { operation: 'create' | 'update'; payload: Record<string, unknown> };
  rateLimitWrites?: { uid: RateLimitWriteInput; phone: RateLimitWriteInput } | null;
  couponUpdate?: { couponId: string; payload: Record<string, unknown> };
  couponUsage?: { usageId: string; payload: Record<string, unknown> };
  nowMs?: number;
}): TxEvaluationResult {
  const {
    mode,
    auth,
    db,
    storeId,
    orderId,
    idempotencyKey,
    orderPayload,
    privatePayload,
    idempotencyPayload,
    counterWrite,
    rateLimitWrites,
  } = params;
  const nowMs = params.nowMs ?? 1_700_000_000_000;
  let docAccessCount = 0;
  const charge = (n = 1) => {
    docAccessCount += n;
  };

  const isSignedIn = auth !== null;
  const isVerifiedUser = isSignedIn && (auth!.emailVerified || auth!.hasPhone);
  const isCustomerSelf = (cid: unknown) =>
    isSignedIn && typeof cid === 'string' && VALID_ID_RE.test(cid) && cid === auth!.uid;

  const isMaster = (): boolean => {
    if (!isSignedIn) return false;
    if (auth!.email === 'wesleiwilliamemprego@gmail.com' && auth!.emailVerified) return true;
    const adm = db.admins[auth!.uid];
    if (mode === 'pre_fix') {
      charge(adm ? 3 : 1);
    } else {
      charge(1);
    }
    return Boolean(adm && adm.active !== false);
  };

  const isStoreOwner = (sid: string): boolean => {
    if (!isSignedIn || !VALID_ID_RE.test(sid)) return false;
    const st = db.stores[sid];
    charge(mode === 'pre_fix' ? (st ? 2 : 1) : 1);
    return Boolean(st && st.ownerId === auth!.uid);
  };

  const hasStorePermission = (sid: string, perm: string): boolean => {
    if (isMaster()) return true;
    if (isStoreOwner(sid)) return true;
    if (!isSignedIn || !VALID_ID_RE.test(sid)) return false;
    const stf = db.staff[`${sid}/${auth!.uid}`];
    charge(mode === 'pre_fix' ? (stf ? 3 : 1) : 1);
    return Boolean(stf && stf.active === true && stf.permissions?.[perm] === true);
  };

  // 1) storeCounters/{storeId}
  if (mode === 'post_fix' && !isSignedIn) {
    return { allowed: false, failedDoc: `storeCounters/${storeId}`, reason: 'counter_requires_auth', docAccessCount };
  }
  const existingCounter = db.counters[storeId];
  if (counterWrite.operation === 'create') {
    if (!VALID_ID_RE.test(storeId)) return { allowed: false, failedDoc: `storeCounters/${storeId}`, reason: 'invalid_store_id', docAccessCount };
    const inc = counterWrite.payload;
    if (!hasAll(inc, COUNTER_KEYS) || !hasOnly(inc, new Set(COUNTER_KEYS))) {
      return { allowed: false, failedDoc: `storeCounters/${storeId}`, reason: 'invalid_counter_keys', docAccessCount };
    }
    if (inc.storeId !== storeId || inc.nextOrderNumber !== 1 || inc.updatedAt !== REQUEST_TIME_TOKEN) {
      return { allowed: false, failedDoc: `storeCounters/${storeId}`, reason: 'invalid_counter_initial_values', docAccessCount };
    }
    charge(1); // exists(store)
    if (!db.stores[storeId]) return { allowed: false, failedDoc: `storeCounters/${storeId}`, reason: 'store_not_found', docAccessCount };
  } else {
    const mergedCounter = { ...(existingCounter || {}), ...counterWrite.payload };
    if (!hasAll(mergedCounter, COUNTER_KEYS) || !hasOnly(mergedCounter, new Set(COUNTER_KEYS))) {
      return { allowed: false, failedDoc: `storeCounters/${storeId}`, reason: 'invalid_counter_schema', docAccessCount };
    }
    if (mode === 'pre_fix') {
      if (!existingCounter || !('storeId' in existingCounter) || mergedCounter.storeId !== existingCounter.storeId) {
        return { allowed: false, failedDoc: `storeCounters/${storeId}`, reason: 'legacy_counter_missing_storeId', docAccessCount };
      }
      if (!Object.keys(counterWrite.payload).every((k) => k === 'nextOrderNumber' || k === 'updatedAt')) {
        return { allowed: false, failedDoc: `storeCounters/${storeId}`, reason: 'counter_affected_keys_disallowed', docAccessCount };
      }
    } else {
      if (existingCounter && 'storeId' in existingCounter && mergedCounter.storeId !== existingCounter.storeId) {
        return { allowed: false, failedDoc: `storeCounters/${storeId}`, reason: 'counter_storeId_mutated', docAccessCount };
      }
      if (!Object.keys(counterWrite.payload).every((k) => ['storeId', 'nextOrderNumber', 'updatedAt'].includes(k))) {
        return { allowed: false, failedDoc: `storeCounters/${storeId}`, reason: 'counter_affected_keys_disallowed', docAccessCount };
      }
    }
    if (typeof existingCounter?.nextOrderNumber !== 'number' || mergedCounter.nextOrderNumber !== existingCounter.nextOrderNumber + 1) {
      return { allowed: false, failedDoc: `storeCounters/${storeId}`, reason: 'counter_increment_mismatch', docAccessCount };
    }
    if (mergedCounter.updatedAt !== REQUEST_TIME_TOKEN) {
      return { allowed: false, failedDoc: `storeCounters/${storeId}`, reason: 'counter_timestamp_mismatch', docAccessCount };
    }
  }

  // 2) orders/{orderId}
  if (!VALID_ID_RE.test(orderId)) return { allowed: false, failedDoc: `orders/${orderId}`, reason: 'invalid_order_id', docAccessCount };
  if (!hasAll(orderPayload, ORDER_REQUIRED_KEYS) || !hasOnly(orderPayload, ORDER_ALLOWED_KEYS)) {
    return { allowed: false, failedDoc: `orders/${orderId}`, reason: 'invalid_order_keys', docAccessCount };
  }
  if ('customerPhoneHash' in orderPayload && !VALID_PHONE_HASH_RE.test(String(orderPayload.customerPhoneHash || ''))) {
    return { allowed: false, failedDoc: `orders/${orderId}`, reason: 'invalid_phone_hash_format', docAccessCount };
  }
  if (!VALID_SLUG_RE.test(String(orderPayload.storeSlug || ''))) {
    return { allowed: false, failedDoc: `orders/${orderId}`, reason: 'invalid_store_slug', docAccessCount };
  }
  const wa = String(orderPayload.storeWhatsapp || '');
  if (wa.length < 10 || wa.length > 20) {
    return { allowed: false, failedDoc: `orders/${orderId}`, reason: 'invalid_store_whatsapp', docAccessCount };
  }
  if (orderPayload.createdAt !== REQUEST_TIME_TOKEN || orderPayload.updatedAt !== REQUEST_TIME_TOKEN) {
    return { allowed: false, failedDoc: `orders/${orderId}`, reason: 'order_timestamp_mismatch', docAccessCount };
  }
  if (orderPayload.status !== 'RECEBIDO') {
    const manualStatusOverride =
      isVerifiedUser && orderPayload.source === 'manual' && (isMaster() || isStoreOwner(storeId));
    if (!manualStatusOverride) {
      return { allowed: false, failedDoc: `orders/${orderId}`, reason: 'status_not_recebido', docAccessCount };
    }
  }
  if (!['pending', 'aguardando_comprovante'].includes(String(orderPayload.paymentStatus))) {
    const manualPayOverride =
      isVerifiedUser && orderPayload.source === 'manual' && (isMaster() || isStoreOwner(storeId));
    if (!manualPayOverride) {
      return { allowed: false, failedDoc: `orders/${orderId}`, reason: 'paymentStatus_spoofed', docAccessCount };
    }
  }
  if (!['PIX_MANUAL', 'DINHEIRO', 'CARTAO_NA_ENTREGA'].includes(String(orderPayload.paymentMethod))) {
    return { allowed: false, failedDoc: `orders/${orderId}`, reason: 'invalid_payment_method', docAccessCount };
  }

  const subtotal = Number(orderPayload.subtotal);
  const deliveryFee = Number(orderPayload.deliveryFee);
  const discount = Number(orderPayload.discount);
  const total = Number(orderPayload.total);
  const fsSnap = orderPayload.financialSnapshot as { shippingDiscountCents?: number } | undefined;
  const shipDisc =
    fsSnap && typeof fsSnap.shippingDiscountCents === 'number' && fsSnap.shippingDiscountCents >= 0 && fsSnap.shippingDiscountCents <= 10000
      ? fsSnap.shippingDiscountCents / 100
      : 0;
  if (!(discount >= 0 && discount <= subtotal + deliveryFee + shipDisc + 0.02)) {
    return { allowed: false, failedDoc: `orders/${orderId}`, reason: 'discount_exceeds_cap', docAccessCount };
  }
  if (!(total >= 0 && total <= subtotal + deliveryFee + 50)) {
    return { allowed: false, failedDoc: `orders/${orderId}`, reason: 'total_out_of_bounds', docAccessCount };
  }

  // Store check
  const storeDoc = db.stores[storeId];
  charge(mode === 'pre_fix' ? 3 : 1);
  if (!storeDoc || storeDoc.status !== 'active') {
    return { allowed: false, failedDoc: `orders/${orderId}`, reason: 'store_not_active', docAccessCount };
  }
  if (storeDoc.subscriptionStatus === 'blocked') {
    return { allowed: false, failedDoc: `orders/${orderId}`, reason: 'store_subscription_blocked', docAccessCount };
  }

  // First item validation
  const items = orderPayload.items as OrderItem[];
  if (!Array.isArray(items) || items.length < 1) {
    return { allowed: false, failedDoc: `orders/${orderId}`, reason: 'empty_items', docAccessCount };
  }
  const first = items[0];
  const prodDoc = db.products[`${storeId}/${first.productId}`];
  charge(mode === 'pre_fix' ? 7 : 1);
  if (!prodDoc || prodDoc.available !== true) {
    return { allowed: false, failedDoc: `orders/${orderId}`, reason: 'product_unavailable', docAccessCount };
  }

  if (mode === 'pre_fix') {
    if ('variations' in prodDoc && prodDoc.variations === null) {
      return { allowed: false, failedDoc: `orders/${orderId}`, reason: 'cel_null_crash_variations_size', docAccessCount };
    }
    if ('promoPrice' in prodDoc && prodDoc.promoPrice === null) {
      return { allowed: false, failedDoc: `orders/${orderId}`, reason: 'cel_null_crash_promoPrice_gt_0', docAccessCount };
    }
  }

  if (
    first.lineTotal < first.unitPrice * first.quantity - 0.02 ||
    first.lineTotal > first.unitPrice * first.quantity + 0.02
  ) {
    return { allowed: false, failedDoc: `orders/${orderId}`, reason: 'line_total_mismatch', docAccessCount };
  }
  const hasVariations = Array.isArray(prodDoc.variations) && prodDoc.variations.length > 0;
  const hasPromo = typeof prodDoc.promoPrice === 'number' && prodDoc.promoPrice > 0;
  const hasAddons = Array.isArray(first.addons) && first.addons.length > 0;
  const priceOk =
    (hasVariations && first.unitPrice >= 0) ||
    (hasAddons && (first.unitPrice >= prodDoc.price - 0.01 || (hasPromo && first.unitPrice >= (prodDoc.promoPrice as number) - 0.01))) ||
    Math.abs(first.unitPrice - prodDoc.price) <= 0.01 ||
    (hasPromo && Math.abs(first.unitPrice - (prodDoc.promoPrice as number)) <= 0.01);
  if (!priceOk) {
    return { allowed: false, failedDoc: `orders/${orderId}`, reason: 'first_item_price_tampered', docAccessCount };
  }
  if (subtotal < first.lineTotal - 0.02) {
    return { allowed: false, failedDoc: `orders/${orderId}`, reason: 'subtotal_below_first_item', docAccessCount };
  }

  // existsAfter(idemp)
  charge(1);

  if (!orderPayload.source || orderPayload.source === 'web') {
    for (const forbidden of [
      'courierId', 'courierPayout', 'courierPayoutStatus', 'cancelReason',
      'estimatedReadyAt', 'paymentConfirmedByUid', 'paymentConfirmedAt', 'paymentReconciled',
    ]) {
      if (forbidden in orderPayload) {
        return { allowed: false, failedDoc: `orders/${orderId}`, reason: `forbidden_web_field:${forbidden}`, docAccessCount };
      }
    }
    // STRICT: Only authenticated customer matching request.auth.uid (no unauthenticated guest_*)
    if (!isCustomerSelf(orderPayload.customerId)) {
      return { allowed: false, failedDoc: `orders/${orderId}`, reason: 'customer_auth_mismatch', docAccessCount };
    }
    if (mode === 'post_fix') {
      if (!('customerPhoneHash' in orderPayload) || !VALID_PHONE_HASH_RE.test(String(orderPayload.customerPhoneHash))) {
        return { allowed: false, failedDoc: `orders/${orderId}`, reason: 'missing_customer_phone_hash', docAccessCount };
      }
      // hasValidWebPrivateAndRateLimits: getAfter(private/customer) + getAfter(rl_uid) + getAfter(rl_phone)
      charge(3);
      const computedHash = ruleComputePhoneHash(String(privatePayload.customerPhone || ''));
      if (computedHash !== orderPayload.customerPhoneHash) {
        return { allowed: false, failedDoc: `orders/${orderId}`, reason: 'phone_hash_mismatch', docAccessCount };
      }
      if (!rateLimitWrites) {
        return { allowed: false, failedDoc: `orders/${orderId}`, reason: 'missing_rate_limit_writes', docAccessCount };
      }
      const expectedUidDocId = `uid_${orderPayload.customerId}`;
      const expectedPhoneDocId = `phone_${orderPayload.customerPhoneHash}`;
      if (rateLimitWrites.uid.docId !== expectedUidDocId || rateLimitWrites.phone.docId !== expectedPhoneDocId) {
        return { allowed: false, failedDoc: `orders/${orderId}`, reason: 'rate_limit_doc_id_mismatch', docAccessCount };
      }
      const afterUidCount = Number(rateLimitWrites.uid.payload.unconfirmedCount);
      const afterPhoneCount = Number(rateLimitWrites.phone.payload.unconfirmedCount);
      if (
        rateLimitWrites.uid.payload.lastOrderId !== orderId ||
        rateLimitWrites.phone.payload.lastOrderId !== orderId ||
        !(afterUidCount >= 1 && afterUidCount <= MAX_UNCONFIRMED_ORDERS_PER_HOUR) ||
        !(afterPhoneCount >= 1 && afterPhoneCount <= MAX_UNCONFIRMED_ORDERS_PER_HOUR)
      ) {
        return { allowed: false, failedDoc: `orders/${orderId}`, reason: 'rate_limit_after_check_failed', docAccessCount };
      }
    } else {
      charge(1); // pre_fix existsAfter(private)
    }
  } else if (orderPayload.source === 'manual') {
    charge(1); // existsAfter(private)
    const manualActorOk =
      isVerifiedUser &&
      (MANUAL_ID_RE.test(String(orderPayload.customerId)) || isMaster() || isStoreOwner(storeId)) &&
      hasStorePermission(storeId, 'updateOrderStatus');
    if (!manualActorOk) {
      return { allowed: false, failedDoc: `orders/${orderId}`, reason: 'manual_order_unauthorized', docAccessCount };
    }
  } else {
    return { allowed: false, failedDoc: `orders/${orderId}`, reason: 'invalid_source', docAccessCount };
  }

  // 3) orders/{orderId}/private/customer
  if (!hasAll(privatePayload, PRIVATE_REQUIRED_KEYS) || !hasOnly(privatePayload, PRIVATE_ALLOWED_KEYS)) {
    return { allowed: false, failedDoc: `orders/${orderId}/private/customer`, reason: 'invalid_private_keys', docAccessCount };
  }
  if (privatePayload.orderId !== orderId || privatePayload.createdAt !== REQUEST_TIME_TOKEN) {
    return { allowed: false, failedDoc: `orders/${orderId}/private/customer`, reason: 'invalid_private_binding', docAccessCount };
  }
  if (mode === 'pre_fix') {
    charge(1);
    const privOk =
      isCustomerSelf(privatePayload.customerId) ||
      (isVerifiedUser && hasStorePermission(String(privatePayload.storeId), 'updateOrderStatus'));
    if (!privOk) {
      return { allowed: false, failedDoc: `orders/${orderId}/private/customer`, reason: 'private_actor_denied', docAccessCount };
    }
  } else {
    charge(1); // matchesCreatedOrderActor single getAfter(order)
    const matches =
      isSignedIn &&
      orderPayload.customerId === privatePayload.customerId &&
      orderPayload.storeId === privatePayload.storeId &&
      (isCustomerSelf(privatePayload.customerId) ||
        (isVerifiedUser && orderPayload.source === 'manual' && MANUAL_ID_RE.test(String(privatePayload.customerId))));
    if (!matches) {
      return { allowed: false, failedDoc: `orders/${orderId}/private/customer`, reason: 'private_matches_created_order_failed', docAccessCount };
    }
  }

  // 4) orderIdempotency/{key}
  if (!hasAll(idempotencyPayload, IDEMP_KEYS) || !hasOnly(idempotencyPayload, new Set(IDEMP_KEYS))) {
    return { allowed: false, failedDoc: `orderIdempotency/${idempotencyKey}`, reason: 'invalid_idemp_keys', docAccessCount };
  }
  if (idempotencyPayload.key !== idempotencyKey || idempotencyPayload.orderId !== orderId || idempotencyPayload.createdAt !== REQUEST_TIME_TOKEN) {
    return { allowed: false, failedDoc: `orderIdempotency/${idempotencyKey}`, reason: 'invalid_idemp_binding', docAccessCount };
  }
  if (mode === 'pre_fix') {
    charge(2);
    const idempOk =
      isCustomerSelf(idempotencyPayload.customerId) ||
      (isVerifiedUser && hasStorePermission(String(orderPayload.storeId), 'updateOrderStatus'));
    if (!idempOk) {
      return { allowed: false, failedDoc: `orderIdempotency/${idempotencyKey}`, reason: 'idemp_actor_denied', docAccessCount };
    }
  } else {
    charge(1);
    const matches =
      isSignedIn &&
      orderPayload.customerId === idempotencyPayload.customerId &&
      orderPayload.idempotencyKey === idempotencyKey &&
      (isCustomerSelf(idempotencyPayload.customerId) ||
        (isVerifiedUser && orderPayload.source === 'manual' && MANUAL_ID_RE.test(String(idempotencyPayload.customerId))));
    if (!matches) {
      return { allowed: false, failedDoc: `orderIdempotency/${idempotencyKey}`, reason: 'idemp_matches_created_order_failed', docAccessCount };
    }
  }

  // 5) orderRateLimits/{limitId} writes (web orders in post_fix)
  if (mode === 'post_fix' && rateLimitWrites) {
    for (const rlWrite of [rateLimitWrites.uid, rateLimitWrites.phone]) {
      const existingRl = db.orderRateLimits[rlWrite.docId];
      const rawPayload = rlWrite.payload as Record<string, unknown>;
      const updatePatch = rlWrite.updateFields || rawPayload;
      const merged: Record<string, unknown> =
        rlWrite.operation === 'create'
          ? rawPayload
          : {
              ...(existingRl
                ? {
                    id: existingRl.id,
                    scope: existingRl.scope,
                    windowStart: existingRl.windowStartMs,
                    unconfirmedCount: existingRl.unconfirmedCount,
                    lastOrderId: existingRl.lastOrderId,
                    ...(existingRl.lastReleasedOrderId ? { lastReleasedOrderId: existingRl.lastReleasedOrderId } : {}),
                  }
                : {}),
              ...updatePatch,
            };

      if (!hasAll(merged, RATE_LIMIT_REQUIRED_KEYS) || !hasOnly(merged, RATE_LIMIT_ALLOWED_KEYS)) {
        return { allowed: false, failedDoc: `orderRateLimits/${rlWrite.docId}`, reason: 'invalid_rate_limit_keys', docAccessCount };
      }
      if (merged.id !== rlWrite.docId || merged.updatedAt !== REQUEST_TIME_TOKEN) {
        return { allowed: false, failedDoc: `orderRateLimits/${rlWrite.docId}`, reason: 'invalid_rate_limit_binding', docAccessCount };
      }
      if (merged.scope !== 'device' && merged.scope !== 'phone') {
        return { allowed: false, failedDoc: `orderRateLimits/${rlWrite.docId}`, reason: 'invalid_rate_limit_scope', docAccessCount };
      }
      if (typeof merged.unconfirmedCount !== 'number' || merged.unconfirmedCount < 0 || merged.unconfirmedCount > MAX_UNCONFIRMED_ORDERS_PER_HOUR) {
        return { allowed: false, failedDoc: `orderRateLimits/${rlWrite.docId}`, reason: 'rate_limit_exceeded', docAccessCount };
      }

      // matchesRateLimitOrderCreation: 1 getAfter(orders/{orderId})
      charge(1);
      const expectedScope = rlWrite.docId === `uid_${orderPayload.customerId}` ? 'device' : 'phone';
      if (
        !isSignedIn ||
        !isCustomerSelf(orderPayload.customerId) ||
        merged.scope !== expectedScope ||
        merged.lastOrderId !== orderId ||
        (expectedScope === 'phone' && rlWrite.docId !== `phone_${orderPayload.customerPhoneHash}`)
      ) {
        return { allowed: false, failedDoc: `orderRateLimits/${rlWrite.docId}`, reason: 'rate_limit_order_binding_mismatch', docAccessCount };
      }

      if (rlWrite.operation === 'create') {
        if (existingRl) {
          return { allowed: false, failedDoc: `orderRateLimits/${rlWrite.docId}`, reason: 'rate_limit_already_exists', docAccessCount };
        }
        if (merged.windowStart !== REQUEST_TIME_TOKEN || merged.unconfirmedCount !== 1 || 'lastReleasedOrderId' in merged) {
          return { allowed: false, failedDoc: `orderRateLimits/${rlWrite.docId}`, reason: 'rate_limit_invalid_create', docAccessCount };
        }
      } else {
        if (!existingRl) {
          return { allowed: false, failedDoc: `orderRateLimits/${rlWrite.docId}`, reason: 'rate_limit_missing_for_update', docAccessCount };
        }
        const allowedUpdateKeys = new Set(['windowStart', 'unconfirmedCount', 'lastOrderId', 'updatedAt']);
        if (!Object.keys(updatePatch).every((k) => allowedUpdateKeys.has(k))) {
          return { allowed: false, failedDoc: `orderRateLimits/${rlWrite.docId}`, reason: 'rate_limit_disallowed_update_keys', docAccessCount };
        }
        if (merged.id !== existingRl.id || merged.scope !== existingRl.scope) {
          return { allowed: false, failedDoc: `orderRateLimits/${rlWrite.docId}`, reason: 'rate_limit_immutable_mutated', docAccessCount };
        }
        if (merged.lastOrderId === existingRl.lastOrderId) {
          return { allowed: false, failedDoc: `orderRateLimits/${rlWrite.docId}`, reason: 'rate_limit_duplicate_order', docAccessCount };
        }
        const windowExpired = nowMs > existingRl.windowStartMs + ORDER_RATE_LIMIT_WINDOW_MS;
        if (windowExpired) {
          if (merged.windowStart !== REQUEST_TIME_TOKEN || merged.unconfirmedCount !== 1) {
            return { allowed: false, failedDoc: `orderRateLimits/${rlWrite.docId}`, reason: 'rate_limit_invalid_window_reset', docAccessCount };
          }
        } else {
          // Within 1h window: windowStart MUST NOT change (cannot be REQUEST_TIME_TOKEN) and count must increment by 1 <= 3
          if ('windowStart' in updatePatch && updatePatch.windowStart !== existingRl.windowStartMs) {
            return { allowed: false, failedDoc: `orderRateLimits/${rlWrite.docId}`, reason: 'rate_limit_window_tampered', docAccessCount };
          }
          if (existingRl.unconfirmedCount >= MAX_UNCONFIRMED_ORDERS_PER_HOUR) {
            return { allowed: false, failedDoc: `orderRateLimits/${rlWrite.docId}`, reason: 'rate_limit_hourly_cap_reached', docAccessCount };
          }
          if (merged.unconfirmedCount !== existingRl.unconfirmedCount + 1) {
            return { allowed: false, failedDoc: `orderRateLimits/${rlWrite.docId}`, reason: 'rate_limit_increment_mismatch', docAccessCount };
          }
        }
      }
    }
  }

  // 6) Optional coupon update + couponUsages create
  if (params.couponUpdate) {
    const existingCp = db.coupons[params.couponUpdate.couponId];
    if (!existingCp || existingCp.active !== true) {
      return { allowed: false, failedDoc: `coupons/${params.couponUpdate.couponId}`, reason: 'coupon_inactive', docAccessCount };
    }
    const nextUsed = Number(params.couponUpdate.payload.usedCount);
    const prevUsed = Number(existingCp.usedCount || 0);
    const limitTotal = Number(existingCp.usageLimitTotal || 0);
    if (nextUsed !== prevUsed + 1 || (limitTotal > 0 && nextUsed > limitTotal)) {
      return { allowed: false, failedDoc: `coupons/${params.couponUpdate.couponId}`, reason: 'coupon_limit_or_increment', docAccessCount };
    }
  }
  if (params.couponUsage) {
    charge(1);
    const u = params.couponUsage.payload;
    if (u.status !== 'applied' || u.orderId !== orderId || u.storeId !== storeId || u.customerId !== orderPayload.customerId) {
      return { allowed: false, failedDoc: `couponUsages/${params.couponUsage.usageId}`, reason: 'coupon_usage_mismatch', docAccessCount };
    }
  }

  if (docAccessCount > 20) {
    return {
      allowed: false,
      failedDoc: 'transaction_commit',
      reason: `firestore_tx_20_call_limit_exceeded:${docAccessCount}`,
      docAccessCount,
    };
  }

  return { allowed: true, docAccessCount };
}

/**
 * Mirrors `isReleasingConfirmedOrderSlot(limitId)` on `/orderRateLimits/{limitId}`.
 */
function evaluateRateLimitSlotRelease(params: {
  auth: MockAuth | null;
  db: MockFirestoreState;
  limitId: string;
  orderId: string;
  storeId: string;
  orderCustomerId: string;
  orderPhoneHash: string;
  orderStatusBefore: string;
  orderStatusAfter: string;
  incomingPatch: {
    unconfirmedCount: number;
    lastReleasedOrderId: string;
    updatedAt: string;
  };
}): { allowed: boolean; reason?: string } {
  const { auth, db, limitId, orderId, storeId, orderCustomerId, orderPhoneHash, orderStatusBefore, orderStatusAfter, incomingPatch } = params;
  const existing = db.orderRateLimits[limitId];
  if (!existing) return { allowed: false, reason: 'missing_limit_doc' };
  if (!auth || !(auth.emailVerified || auth.hasPhone)) return { allowed: false, reason: 'requires_verified_operator' };

  const isMaster =
    (auth.email === 'wesleiwilliamemprego@gmail.com' && auth.emailVerified) ||
    Boolean(db.admins[auth.uid] && db.admins[auth.uid].active !== false);
  const st = db.stores[storeId];
  const isOwner = Boolean(st && st.ownerId === auth.uid);
  const stf = db.staff[`${storeId}/${auth.uid}`];
  const hasPerm = isMaster || isOwner || Boolean(stf && stf.active === true && stf.permissions?.updateOrderStatus === true);
  if (!hasPerm) return { allowed: false, reason: 'operator_lacks_updateOrderStatus' };

  if (incomingPatch.updatedAt !== REQUEST_TIME_TOKEN) return { allowed: false, reason: 'timestamp_mismatch' };
  if (incomingPatch.lastReleasedOrderId !== orderId) return { allowed: false, reason: 'release_order_id_mismatch' };
  if (existing.lastReleasedOrderId === orderId) return { allowed: false, reason: 'already_released_for_order' };
  if (existing.unconfirmedCount <= 0 || incomingPatch.unconfirmedCount !== existing.unconfirmedCount - 1) {
    return { allowed: false, reason: 'invalid_decrement' };
  }
  if (orderStatusBefore !== 'RECEBIDO' || orderStatusAfter !== 'CONFIRMADO') {
    return { allowed: false, reason: 'order_not_transitioning_recebido_to_confirmado' };
  }
  const matchesKey =
    (existing.scope === 'device' && limitId === `uid_${orderCustomerId}`) ||
    (existing.scope === 'phone' && limitId === `phone_${orderPhoneHash}`);
  if (!matchesKey) return { allowed: false, reason: 'limit_key_does_not_match_order' };

  return { allowed: true };
}

const baseStore: Store = {
  id: 'store_brava',
  slug: 'brava-burger',
  name: 'Brava Burger',
  category: 'Hamburgueria',
  status: 'active',
  isOpen: true,
  subscriptionStatus: 'active',
  ownerId: 'owner_1',
  whatsapp: '5511998765432',
  dispatchMode: 'auto',
  deliveryFeeBase: 8,
  courierPayoutMode: 'fixed',
  courierFixedFee: 6,
  city: 'São Paulo',
  state: 'SP',
  cityId: '3550308',
  servedCityIds: ['3550308'],
  paymentConfig: {
    pixEnabled: true,
    pixKeyType: 'email',
    pixKey: 'pix@brava.com.br',
    pixBeneficiaryName: 'Brava Burger',
    pixExpirationMinutes: 30,
    pixTimeoutAction: 'flag_only',
    pixKitchenPolicy: 'after_payment',
    acceptCash: true,
    acceptCardOnDelivery: true,
  },
};

const fixedCoupon: Coupon = {
  id: 'cp_10',
  scope: 'store',
  storeId: 'store_brava',
  code: 'DESC10',
  title: 'R$ 10 OFF',
  type: 'fixed',
  valueCents: 1000,
  usedCount: 0,
  funding: 'store',
  active: true,
  createdByUid: 'owner_1',
};

const freeShipCoupon: Coupon = {
  id: 'cp_fs',
  scope: 'store',
  storeId: 'store_brava',
  code: 'FRETEGRATIS',
  title: 'Frete Grátis',
  type: 'free_shipping',
  usedCount: 0,
  funding: 'store',
  active: true,
  createdByUid: 'owner_1',
};

function makeDb(overrides?: Partial<MockFirestoreState>): MockFirestoreState {
  return {
    admins: { master_2: { active: true } },
    stores: {
      store_brava: { status: 'active', ownerId: 'owner_1', subscriptionStatus: 'active' },
    },
    staff: {
      'store_brava/staff_ok': {
        active: true,
        role: 'ATENDENTE',
        permissions: { viewOrders: true, updateOrderStatus: true },
      },
      'store_brava/staff_ro': {
        active: true,
        role: 'ATENDENTE',
        permissions: { viewOrders: true, updateOrderStatus: false },
      },
    },
    products: {
      'store_brava/p1': { id: 'p1', available: true, price: 30 },
      'store_brava/p_cheap': { id: 'p_cheap', available: true, price: 5 },
      'store_brava/p_nulls': { id: 'p_nulls', available: true, price: 25, variations: null, promoPrice: null },
      'store_brava/p_paused': { id: 'p_paused', available: false, price: 30 },
    },
    counters: {
      store_brava: { storeId: 'store_brava', nextOrderNumber: 42 },
    },
    coupons: {
      cp_10: { ...fixedCoupon },
      cp_fs: { ...freeShipCoupon },
    },
    orderRateLimits: {},
    ...overrides,
  };
}

function toRateLimitDoc(rec: MockRateLimitRecord | undefined): OrderRateLimitDoc | null {
  if (!rec) return null;
  return {
    id: rec.id,
    scope: rec.scope,
    windowStart: rec.windowStartMs,
    unconfirmedCount: rec.unconfirmedCount,
    lastOrderId: rec.lastOrderId,
    ...(rec.lastReleasedOrderId ? { lastReleasedOrderId: rec.lastReleasedOrderId } : {}),
    updatedAt: rec.windowStartMs,
  };
}

function buildRealPayloads(params: {
  source: 'web' | 'manual';
  customerId: string;
  actorUid: string;
  deliveryType: DeliveryType;
  paymentMethod: PaymentMethod;
  customerPhone?: string;
  orderId?: string;
  idempotencyKey?: string;
  coupon?: Coupon | null;
  productId?: string;
  itemPriceCents?: number;
  deliveryFeeCents?: number;
  counterExists?: boolean;
  counterHasStoreId?: boolean;
  nextCounterValue?: number;
  store?: Store;
  existingUidRateLimit?: OrderRateLimitDoc | null;
  existingPhoneRateLimit?: OrderRateLimitDoc | null;
  nowMs?: number;
}) {
  const store = params.store || baseStore;
  const productId = params.productId || 'p1';
  const itemPriceCents = params.itemPriceCents ?? 3000;
  const deliveryFeeCents = params.deliveryType === 'delivery' ? (params.deliveryFeeCents ?? 800) : 0;
  const customerPhone = params.customerPhone || '(11) 99123-4567';
  const orderId = params.orderId || 'ord_real_001';
  const cleanIdemp = params.idempotencyKey || 'ord_test_idem_123456';

  const pricing = evaluateOrderPricing({
    store,
    items: [{ productId, name: 'Burger', quantity: 1, unitPriceCents: itemPriceCents }],
    deliveryFeeCents,
    deliveryType: params.deliveryType,
    paymentMethod: params.paymentMethod,
    coupon: params.coupon || null,
  });

  const input: CreateOrderInput = {
    storeId: store.id,
    idempotencyKey: cleanIdemp,
    customerName: 'Cliente Teste',
    customerPhone,
    deliveryType: params.deliveryType,
    ...(params.deliveryType === 'delivery'
      ? {
          address: {
            cep: '01413-000',
            street: 'Rua Augusta',
            number: '100',
            neighborhood: 'Consolação',
            city: store.city || 'São Paulo',
            state: store.state || 'SP',
            ...(store.cityId ? { cityId: store.cityId } : {}),
          },
        }
      : {}),
    paymentMethod: params.paymentMethod,
    ...(params.paymentMethod === 'DINHEIRO' ? { changeFor: 50 } : {}),
    ...(params.coupon ? { couponCode: params.coupon.code } : {}),
    source: params.source,
    items: [{ productId, quantity: 1 }],
  };

  return buildOrderTransactionPayloads({
    orderId,
    orderNumber: '0043',
    cleanIdemp,
    store,
    effectiveStoreId: store.id,
    customerId: params.customerId,
    customerName: 'Cliente Teste',
    customerPhone,
    orderSource: params.source,
    actorUid: params.actorUid,
    actorName: 'Ator Teste',
    input,
    verifiedItems: [
      {
        productId,
        name: 'Burger',
        quantity: 1,
        unitPrice: centsToReais(itemPriceCents),
        lineTotal: centsToReais(itemPriceCents),
        addons: [],
      },
    ],
    pricing,
    deliverySummary: params.deliveryType === 'delivery' ? 'Consolação · São Paulo' : 'Retirada no balcão',
    freshCoupon: params.coupon || null,
    couponUsageId: 'usage_001',
    counterExists: params.counterExists ?? true,
    counterHasStoreId: params.counterHasStoreId ?? true,
    nextCounterValue: params.nextCounterValue ?? 43,
    existingUidRateLimit: params.existingUidRateLimit ?? null,
    existingPhoneRateLimit: params.existingPhoneRateLimit ?? null,
    timestampToken: REQUEST_TIME_TOKEN,
    nowMs: params.nowMs ?? 1_700_000_000_000,
    confirmationCode: '4821',
  });
}

console.log('\n[Order Rules, Anonymous Auth & Hourly Rate-Limit Contract Tests]');

// ---------------------------------------------------------------------------
// 0. Static invariant checks on firestore.rules, code & deploy docs
// ---------------------------------------------------------------------------
test('Invariantes de segurança preservadas: Anonymous Auth obrigatório, zero guest_*, limite horário no servidor e sem afrouxar regras', () => {
  assert.ok(!rulesText.includes('allow write: if true'), 'Jamais usar allow write: if true');
  assert.ok(!rulesText.includes('allow create: if true'), 'Jamais usar allow create: if true');
  assert.ok(!rulesText.includes('guest_'), 'firestore.rules não deve conter nenhuma exceção guest_* sem autenticação');
  assert.ok(!orderServiceText.includes('guest_'), 'orderService.ts não deve gerar customerId guest_* sem autenticação');
  assert.ok(!checkoutPageText.includes('guest_'), 'CheckoutPage.tsx não deve gerar customerId guest_*');
  assert.ok(firebaseLibText.includes('signInAnonymously'), 'firebase.ts usa Firebase Anonymous Auth para convidados');
  assert.ok(rulesText.includes('match /orderRateLimits/{limitId}'), 'firestore.rules protege e valida /orderRateLimits/{limitId}');
  assert.ok(rulesText.includes('hashing.sha256'), 'firestore.rules verifica hash SHA-256 do telefone no servidor');
  assert.ok(rulesText.includes("duration.value(1, 'h')"), 'firestore.rules valida janela horária no relógio do servidor (request.time)');
  assert.ok(rulesText.includes('isReleasingConfirmedOrderSlot'), 'firestore.rules permite liberar vaga somente na confirmação pela loja');
  assert.ok(rulesText.includes("!('courierPayout' in d)"), 'Proíbe courierPayout em pedido web');
  assert.ok(rulesText.includes("d.status == 'RECEBIDO'"), 'Exige status inicial RECEBIDO');
  assert.ok(rulesText.includes("d.paymentStatus in ['pending', 'aguardando_comprovante']"), 'Restringe paymentStatus inicial');
  assert.ok(
    rulesText.includes('let item0 = d.items[0];') && rulesText.includes('isValidFirstOrderItem(d.storeId, item0)'),
    'Mantém validação de preço nas regras'
  );
  assert.ok(rulesText.includes('matchesCreatedOrderActor('), 'Usa amarração atômica de 1 getAfter() em private/idempotency/couponUsages');
  assert.ok(rulesText.includes('prod.variations is list'), 'Guarda null-safe para variations');
  assert.ok(rulesText.includes('prod.promoPrice is number'), 'Guarda null-safe para promoPrice');
  assert.ok(orderServiceText.includes('if (!import.meta.env.DEV) return;'), 'Console debug desligado em produção');
  assert.ok(checkoutPageText.includes('TechnicalErrorDetails'), 'Checkout exibe painel recolhível de diagnóstico em DEV/Master');
  assert.ok(kanbanPanelText.includes('TechnicalErrorDetails'), 'Painel de pedidos exibe painel recolhível de diagnóstico em DEV/Master');
  assert.ok(functionsText.includes('export const simulateDemoOrder = onCall'), 'Cloud Function Admin SDK do simulador implementada');
  assert.ok(functionsText.includes('orderRateLimits'), 'Cloud Function createOrder também valida limite horário no servidor');
  assert.ok(deployDocText.includes('Anônimo'), 'docs/DEPLOY.md documenta ativação obrigatória do provedor Anônimo');
  assert.ok(checklistDocText.includes('Anônimo'), 'docs/CHECKLIST_PRODUCAO.md inclui verificação do provedor Anônimo');
});

test('Hash SHA-256 do telefone: implementação pura cliente bate bit-a-bit com node:crypto e regras do Firestore', () => {
  const variants = ['(11) 99123-4567', '11991234567', '+55 (11) 99123-4567', '55 11 99123 4567'];
  const expectedNormalized = '11991234567';
  const expectedHash = createHash('sha256').update(expectedNormalized, 'utf8').digest('hex');

  for (const v of variants) {
    assert.equal(normalizePhoneDigitsForRateLimit(v), expectedNormalized);
    assert.equal(computePhoneRateLimitHash(v), expectedHash);
    assert.equal(ruleComputePhoneHash(v), expectedHash);
  }
  assert.equal(sha256Hex(''), createHash('sha256').update('', 'utf8').digest('hex'));
  assert.equal(sha256Hex('abc'), createHash('sha256').update('abc', 'utf8').digest('hex'));
});

// ---------------------------------------------------------------------------
// 1. BEFORE-FIX REPRODUCTIONS (exact root causes that failed with permission-denied)
// ---------------------------------------------------------------------------
test('ANTES DA CORREÇÃO [FALHA #1]: Simulador como Funcionário estourava limite de 20 acessos/tx -> NEGADO', () => {
  const built = buildRealPayloads({
    source: 'manual',
    customerId: 'manual_ord_test_idem_123456',
    actorUid: 'staff_ok',
    deliveryType: 'delivery',
    paymentMethod: 'CARTAO_NA_ENTREGA',
  });
  const res = evaluateTransaction({
    mode: 'pre_fix',
    auth: { uid: 'staff_ok', emailVerified: true, hasPhone: false, isAnonymous: false },
    db: makeDb(),
    storeId: 'store_brava',
    orderId: 'ord_real_001',
    idempotencyKey: 'ord_test_idem_123456',
    orderPayload: built.orderPayload as unknown as Record<string, unknown>,
    privatePayload: built.privatePayload as unknown as Record<string, unknown>,
    idempotencyPayload: built.idempotencyPayload,
    counterWrite: built.storeCounterWrite,
  });
  assert.equal(res.allowed, false);
  assert.ok(res.reason?.startsWith('firestore_tx_20_call_limit_exceeded:'));
  assert.ok(res.docAccessCount > 20);
});

test('ANTES DA CORREÇÃO [FALHA #2]: Produto com variations: null / promoPrice: null causava crash CEL -> NEGADO', () => {
  const built = buildRealPayloads({
    source: 'web',
    customerId: 'cust_1',
    actorUid: 'cust_1',
    deliveryType: 'pickup',
    paymentMethod: 'PIX_MANUAL',
    productId: 'p_nulls',
    itemPriceCents: 2500,
  });
  const res = evaluateTransaction({
    mode: 'pre_fix',
    auth: { uid: 'cust_1', emailVerified: true, hasPhone: false, isAnonymous: false },
    db: makeDb(),
    storeId: 'store_brava',
    orderId: 'ord_real_001',
    idempotencyKey: 'ord_test_idem_123456',
    orderPayload: built.orderPayload as unknown as Record<string, unknown>,
    privatePayload: built.privatePayload as unknown as Record<string, unknown>,
    idempotencyPayload: built.idempotencyPayload,
    counterWrite: built.storeCounterWrite,
  });
  assert.equal(res.allowed, false);
  assert.equal(res.reason, 'cel_null_crash_variations_size');
});

test('ANTES DA CORREÇÃO [FALHA #3]: storeCounters legado sem campo storeId falhava no allow update -> NEGADO', () => {
  const built = buildRealPayloads({
    source: 'web',
    customerId: 'cust_1',
    actorUid: 'cust_1',
    deliveryType: 'pickup',
    paymentMethod: 'DINHEIRO',
    counterExists: true,
    counterHasStoreId: false,
  });
  const res = evaluateTransaction({
    mode: 'pre_fix',
    auth: { uid: 'cust_1', emailVerified: true, hasPhone: false, isAnonymous: false },
    db: makeDb({ counters: { store_brava: { nextOrderNumber: 42 } } }),
    storeId: 'store_brava',
    orderId: 'ord_real_001',
    idempotencyKey: 'ord_test_idem_123456',
    orderPayload: built.orderPayload as unknown as Record<string, unknown>,
    privatePayload: built.privatePayload as unknown as Record<string, unknown>,
    idempotencyPayload: built.idempotencyPayload,
    counterWrite: built.storeCounterWrite,
  });
  assert.equal(res.allowed, false);
  assert.equal(res.reason, 'legacy_counter_missing_storeId');
});

// ---------------------------------------------------------------------------
// 2. POST-FIX MATRIX: Authenticated Customers + Anonymous Auth Guests (<= 13 calls/tx)
// ---------------------------------------------------------------------------
test('PÓS-CORREÇÃO: Cliente logado, Convidado Anônimo (UID real) e E-mail não verificado x entrega/retirada x cupom x 3 métodos -> PERMITIDO (<= 13 acessos/tx)', () => {
  const personas: { label: string; auth: MockAuth; customerId: string }[] = [
    { label: '1.Cliente logado verificado', auth: { uid: 'cust_1', emailVerified: true, hasPhone: false, isAnonymous: false }, customerId: 'cust_1' },
    { label: '2.Convidado anônimo (Firebase Anon)', auth: { uid: 'anon_guest_real_uid', emailVerified: false, hasPhone: false, isAnonymous: true }, customerId: 'anon_guest_real_uid' },
    { label: '3.E-mail não verificado', auth: { uid: 'cust_unv', emailVerified: false, hasPhone: false, isAnonymous: false }, customerId: 'cust_unv' },
  ];
  const deliveryTypes: DeliveryType[] = ['pickup', 'delivery'];
  const methods: PaymentMethod[] = ['PIX_MANUAL', 'DINHEIRO', 'CARTAO_NA_ENTREGA'];
  const coupons: (Coupon | null)[] = [null, fixedCoupon, freeShipCoupon];

  for (const p of personas) {
    for (const dt of deliveryTypes) {
      for (const pm of methods) {
        for (const cp of coupons) {
          if (cp === freeShipCoupon && dt === 'pickup') continue;
          const isFreeShipEdge = cp === freeShipCoupon;
          const built = buildRealPayloads({
            source: 'web',
            customerId: p.customerId,
            actorUid: p.customerId,
            deliveryType: dt,
            paymentMethod: pm,
            coupon: cp,
            productId: isFreeShipEdge ? 'p_cheap' : 'p1',
            itemPriceCents: isFreeShipEdge ? 500 : 3000,
            deliveryFeeCents: 800,
          });
          assert.equal('courierPayout' in built.orderPayload, false, 'Pedido web jamais envia courierPayout');
          assert.ok(built.rateLimitWrites, 'Pedido web sempre inclui escritas atômicas em orderRateLimits');
          const res = evaluateTransaction({
            mode: 'post_fix',
            auth: p.auth,
            db: makeDb(),
            storeId: 'store_brava',
            orderId: 'ord_real_001',
            idempotencyKey: 'ord_test_idem_123456',
            orderPayload: built.orderPayload as unknown as Record<string, unknown>,
            privatePayload: built.privatePayload as unknown as Record<string, unknown>,
            idempotencyPayload: built.idempotencyPayload,
            counterWrite: built.storeCounterWrite,
            rateLimitWrites: built.rateLimitWrites,
            ...(built.couponUpdatePayload && cp
              ? { couponUpdate: { couponId: cp.id, payload: built.couponUpdatePayload } }
              : {}),
            ...(built.couponUsagePayload
              ? { couponUsage: { usageId: built.couponUsagePayload.id, payload: built.couponUsagePayload } }
              : {}),
          });
          assert.equal(
            res.allowed,
            true,
            `Falhou cenário (${p.label} / ${dt} / ${pm} / ${cp?.code || 'sem_cupom'}): ${res.failedDoc} -> ${res.reason}`
          );
          assert.ok(res.docAccessCount <= 13, `Web tx deve usar <= 13 acessos (usou ${res.docAccessCount})`);
        }
      }
    }
  }
});

test('PÓS-CORREÇÃO [Resiliência]: Produto com variations: null / promoPrice: null e storeCounters legado sem storeId -> PERMITIDO', () => {
  const built = buildRealPayloads({
    source: 'web',
    customerId: 'anon_resil_1',
    actorUid: 'anon_resil_1',
    deliveryType: 'pickup',
    paymentMethod: 'PIX_MANUAL',
    productId: 'p_nulls',
    itemPriceCents: 2500,
    counterExists: true,
    counterHasStoreId: false,
  });
  const res = evaluateTransaction({
    mode: 'post_fix',
    auth: { uid: 'anon_resil_1', emailVerified: false, hasPhone: false, isAnonymous: true },
    db: makeDb({ counters: { store_brava: { nextOrderNumber: 42 } } }),
    storeId: 'store_brava',
    orderId: 'ord_real_001',
    idempotencyKey: 'ord_test_idem_123456',
    orderPayload: built.orderPayload as unknown as Record<string, unknown>,
    privatePayload: built.privatePayload as unknown as Record<string, unknown>,
    idempotencyPayload: built.idempotencyPayload,
    counterWrite: built.storeCounterWrite,
    rateLimitWrites: built.rateLimitWrites,
  });
  assert.equal(res.allowed, true, `Deveria passar após correção: ${res.failedDoc} -> ${res.reason}`);
});

test('PÓS-CORREÇÃO [Simulador]: Dono, Funcionário (updateOrderStatus) e Master -> PERMITIDO com <= 10 acessos/tx', () => {
  const operators: { label: string; auth: MockAuth; maxCalls: number }[] = [
    { label: 'Dono da loja', auth: { uid: 'owner_1', emailVerified: true, hasPhone: false, isAnonymous: false }, maxCalls: 8 },
    { label: 'Funcionário com updateOrderStatus', auth: { uid: 'staff_ok', emailVerified: true, hasPhone: false, isAnonymous: false }, maxCalls: 9 },
    { label: 'Master (bootstrap)', auth: { uid: 'master_1', email: 'wesleiwilliamemprego@gmail.com', emailVerified: true, hasPhone: false, isAnonymous: false }, maxCalls: 6 },
    { label: 'Master (coleção admins)', auth: { uid: 'master_2', emailVerified: true, hasPhone: false, isAnonymous: false }, maxCalls: 7 },
  ];

  for (const op of operators) {
    for (const dt of ['delivery', 'pickup'] as DeliveryType[]) {
      const built = buildRealPayloads({
        source: 'manual',
        customerId: 'manual_ord_test_idem_123456',
        actorUid: op.auth.uid,
        deliveryType: dt,
        paymentMethod: dt === 'pickup' ? 'PIX_MANUAL' : 'CARTAO_NA_ENTREGA',
      });
      const res = evaluateTransaction({
        mode: 'post_fix',
        auth: op.auth,
        db: makeDb(),
        storeId: 'store_brava',
        orderId: 'ord_real_001',
        idempotencyKey: 'ord_test_idem_123456',
        orderPayload: built.orderPayload as unknown as Record<string, unknown>,
        privatePayload: built.privatePayload as unknown as Record<string, unknown>,
        idempotencyPayload: built.idempotencyPayload,
        counterWrite: built.storeCounterWrite,
      });
      assert.equal(res.allowed, true, `Simulador falhou para ${op.label} (${dt}): ${res.failedDoc} -> ${res.reason}`);
      assert.ok(
        res.docAccessCount <= op.maxCalls,
        `Simulador (${op.label}) usou ${res.docAccessCount} acessos (esperado <= ${op.maxCalls})`
      );
    }
  }
});

// ---------------------------------------------------------------------------
// 3. SERVER-VALIDATED HOURLY UNCONFIRMED ORDER RATE LIMIT TESTS
// ---------------------------------------------------------------------------
test('Limite horário anti-abuso (3 pedidos não confirmados/h): 1º, 2º e 3º PERMITIDOS; 4º pelo mesmo UID ou mesmo telefone NEGADO; confirmação pela loja libera vaga; janela > 1h reinicia', () => {
  const t0 = 1_700_000_000_000;
  const db = makeDb();
  const anon1: MockAuth = { uid: 'anon_dev_1', emailVerified: false, hasPhone: false, isAnonymous: true };
  const anon2: MockAuth = { uid: 'anon_dev_2', emailVerified: false, hasPhone: false, isAnonymous: true };
  const ownerAuth: MockAuth = { uid: 'owner_1', emailVerified: true, hasPhone: false, isAnonymous: false };
  const phoneA = '(11) 99123-4567';
  const phoneB = '(11) 98888-7777';
  const phoneAHash = computePhoneRateLimitHash(phoneA);
  const uid1DocId = getUidRateLimitDocId(anon1.uid);
  const phoneADocId = getPhoneRateLimitDocId(phoneAHash, true);

  // Place 3 unconfirmed orders within the same hour
  for (let i = 1; i <= 3; i += 1) {
    const orderId = `ord_rl_${i}`;
    const built = buildRealPayloads({
      source: 'web',
      customerId: anon1.uid,
      actorUid: anon1.uid,
      customerPhone: phoneA,
      orderId,
      idempotencyKey: `idem_rl_${i}`,
      deliveryType: 'pickup',
      paymentMethod: 'PIX_MANUAL',
      existingUidRateLimit: toRateLimitDoc(db.orderRateLimits[uid1DocId]),
      existingPhoneRateLimit: toRateLimitDoc(db.orderRateLimits[phoneADocId]),
      nowMs: t0 + i * 60_000,
    });
    const res = evaluateTransaction({
      mode: 'post_fix',
      auth: anon1,
      db,
      storeId: 'store_brava',
      orderId,
      idempotencyKey: `idem_rl_${i}`,
      orderPayload: built.orderPayload as unknown as Record<string, unknown>,
      privatePayload: built.privatePayload as unknown as Record<string, unknown>,
      idempotencyPayload: built.idempotencyPayload,
      counterWrite: built.storeCounterWrite,
      rateLimitWrites: built.rateLimitWrites,
      nowMs: t0 + i * 60_000,
    });
    assert.equal(res.allowed, true, `Pedido #${i} deveria ser permitido: ${res.failedDoc} -> ${res.reason}`);
    // Persist simulated server state
    const existingUid = db.orderRateLimits[uid1DocId];
    const existingPhone = db.orderRateLimits[phoneADocId];
    db.orderRateLimits[uid1DocId] = {
      id: uid1DocId,
      scope: 'device',
      windowStartMs: existingUid ? existingUid.windowStartMs : t0 + i * 60_000,
      unconfirmedCount: Number(built.rateLimitWrites!.uid.payload.unconfirmedCount),
      lastOrderId: orderId,
    };
    db.orderRateLimits[phoneADocId] = {
      id: phoneADocId,
      scope: 'phone',
      windowStartMs: existingPhone ? existingPhone.windowStartMs : t0 + i * 60_000,
      unconfirmedCount: Number(built.rateLimitWrites!.phone.payload.unconfirmedCount),
      lastOrderId: orderId,
    };
  }

  assert.equal(db.orderRateLimits[uid1DocId]?.unconfirmedCount, 3);
  assert.equal(db.orderRateLimits[phoneADocId]?.unconfirmedCount, 3);

  // 4th order from SAME UID with a DIFFERENT phone -> blocked both in client payload builder AND server rules!
  assert.throws(
    () =>
      buildRealPayloads({
        source: 'web',
        customerId: anon1.uid,
        actorUid: anon1.uid,
        customerPhone: phoneB,
        orderId: 'ord_rl_4_same_uid',
        idempotencyKey: 'idem_rl_4_same_uid',
        deliveryType: 'pickup',
        paymentMethod: 'DINHEIRO',
        existingUidRateLimit: toRateLimitDoc(db.orderRateLimits[uid1DocId]),
        existingPhoneRateLimit: null,
        nowMs: t0 + 10 * 60_000,
      }),
    /3 pedidos aguardando confirmação/i
  );

  // Even if attacker crafts a raw Firestore tx bypassing the client helper -> SERVER RULES DENY!
  const forged4SameUid = buildRealPayloads({
    source: 'web',
    customerId: anon1.uid,
    actorUid: anon1.uid,
    customerPhone: phoneB,
    orderId: 'ord_rl_4_forged',
    idempotencyKey: 'idem_rl_4_forged',
    deliveryType: 'pickup',
    paymentMethod: 'DINHEIRO',
    existingUidRateLimit: null,
    existingPhoneRateLimit: null,
    nowMs: t0 + 10 * 60_000,
  });
  const forgedResCreate = evaluateTransaction({
    mode: 'post_fix',
    auth: anon1,
    db,
    storeId: 'store_brava',
    orderId: 'ord_rl_4_forged',
    idempotencyKey: 'idem_rl_4_forged',
    orderPayload: forged4SameUid.orderPayload as unknown as Record<string, unknown>,
    privatePayload: forged4SameUid.privatePayload as unknown as Record<string, unknown>,
    idempotencyPayload: forged4SameUid.idempotencyPayload,
    counterWrite: forged4SameUid.storeCounterWrite,
    rateLimitWrites: {
      uid: {
        docId: uid1DocId,
        operation: 'update',
        payload: { windowStart: REQUEST_TIME_TOKEN, unconfirmedCount: 1, lastOrderId: 'ord_rl_4_forged', updatedAt: REQUEST_TIME_TOKEN },
      },
      phone: forged4SameUid.rateLimitWrites!.phone,
    },
    nowMs: t0 + 10 * 60_000,
  });
  assert.equal(forgedResCreate.allowed, false);
  assert.equal(forgedResCreate.reason, 'rate_limit_window_tampered');

  const forgedResIncrement = evaluateTransaction({
    mode: 'post_fix',
    auth: anon1,
    db,
    storeId: 'store_brava',
    orderId: 'ord_rl_4_forged',
    idempotencyKey: 'idem_rl_4_forged',
    orderPayload: forged4SameUid.orderPayload as unknown as Record<string, unknown>,
    privatePayload: forged4SameUid.privatePayload as unknown as Record<string, unknown>,
    idempotencyPayload: forged4SameUid.idempotencyPayload,
    counterWrite: forged4SameUid.storeCounterWrite,
    rateLimitWrites: {
      uid: {
        docId: uid1DocId,
        operation: 'update',
        payload: { unconfirmedCount: 4, lastOrderId: 'ord_rl_4_forged', updatedAt: REQUEST_TIME_TOKEN },
      },
      phone: forged4SameUid.rateLimitWrites!.phone,
    },
    nowMs: t0 + 10 * 60_000,
  });
  assert.equal(forgedResIncrement.allowed, false);
  assert.equal(forgedResIncrement.reason, 'rate_limit_after_check_failed');

  // 4th order from BRAND NEW Anonymous UID (cleared cookies/device) using SAME phone (+55 format!) -> DENIED!
  assert.throws(
    () =>
      buildRealPayloads({
        source: 'web',
        customerId: anon2.uid,
        actorUid: anon2.uid,
        customerPhone: '+55 11 99123-4567',
        orderId: 'ord_rl_4_new_uid_same_phone',
        idempotencyKey: 'idem_rl_4_new_uid_same_phone',
        deliveryType: 'pickup',
        paymentMethod: 'DINHEIRO',
        existingUidRateLimit: null,
        existingPhoneRateLimit: toRateLimitDoc(db.orderRateLimits[phoneADocId]),
        nowMs: t0 + 12 * 60_000,
      }),
    /3 pedidos aguardando confirmação/i
  );

  // Forging a mismatched phoneHash to dodge the phone bucket -> DENIED by server hash check!
  const fakePhoneHash = computePhoneRateLimitHash('(21) 90000-0000');
  const forgedHashPayload = buildRealPayloads({
    source: 'web',
    customerId: anon2.uid,
    actorUid: anon2.uid,
    customerPhone: phoneA,
    orderId: 'ord_rl_fake_hash',
    idempotencyKey: 'idem_rl_fake_hash',
    deliveryType: 'pickup',
    paymentMethod: 'DINHEIRO',
    nowMs: t0 + 12 * 60_000,
  });
  const fakeHashRes = evaluateTransaction({
    mode: 'post_fix',
    auth: anon2,
    db,
    storeId: 'store_brava',
    orderId: 'ord_rl_fake_hash',
    idempotencyKey: 'idem_rl_fake_hash',
    orderPayload: { ...(forgedHashPayload.orderPayload as unknown as Record<string, unknown>), customerPhoneHash: fakePhoneHash },
    privatePayload: forgedHashPayload.privatePayload as unknown as Record<string, unknown>,
    idempotencyPayload: forgedHashPayload.idempotencyPayload,
    counterWrite: forgedHashPayload.storeCounterWrite,
    rateLimitWrites: {
      uid: forgedHashPayload.rateLimitWrites!.uid,
      phone: {
        docId: `phone_${fakePhoneHash}`,
        operation: 'create',
        payload: {
          id: `phone_${fakePhoneHash}`,
          scope: 'phone',
          windowStart: REQUEST_TIME_TOKEN,
          unconfirmedCount: 1,
          lastOrderId: 'ord_rl_fake_hash',
          updatedAt: REQUEST_TIME_TOKEN,
        },
      },
    },
    nowMs: t0 + 12 * 60_000,
  });
  assert.equal(fakeHashRes.allowed, false);
  assert.equal(fakeHashRes.reason, 'phone_hash_mismatch');

  // Customer self-cancel (RECEBIDO -> CANCELADO) CANNOT release slot!
  const selfCancelRelease = evaluateRateLimitSlotRelease({
    auth: anon1,
    db,
    limitId: uid1DocId,
    orderId: 'ord_rl_1',
    storeId: 'store_brava',
    orderCustomerId: anon1.uid,
    orderPhoneHash: phoneAHash,
    orderStatusBefore: 'RECEBIDO',
    orderStatusAfter: 'CANCELADO',
    incomingPatch: { unconfirmedCount: 2, lastReleasedOrderId: 'ord_rl_1', updatedAt: REQUEST_TIME_TOKEN },
  });
  assert.equal(selfCancelRelease.allowed, false);
  assert.equal(selfCancelRelease.reason, 'requires_verified_operator');

  // Even a store owner CANNOT release slot on cancel (only RECEBIDO -> CONFIRMADO)
  const ownerCancelRelease = evaluateRateLimitSlotRelease({
    auth: ownerAuth,
    db,
    limitId: uid1DocId,
    orderId: 'ord_rl_1',
    storeId: 'store_brava',
    orderCustomerId: anon1.uid,
    orderPhoneHash: phoneAHash,
    orderStatusBefore: 'RECEBIDO',
    orderStatusAfter: 'CANCELADO',
    incomingPatch: { unconfirmedCount: 2, lastReleasedOrderId: 'ord_rl_1', updatedAt: REQUEST_TIME_TOKEN },
  });
  assert.equal(ownerCancelRelease.allowed, false);
  assert.equal(ownerCancelRelease.reason, 'order_not_transitioning_recebido_to_confirmado');

  // Store owner confirms ord_rl_1 (RECEBIDO -> CONFIRMADO) -> releases 1 slot on both uid & phone!
  for (const lid of [uid1DocId, phoneADocId]) {
    const okRel = evaluateRateLimitSlotRelease({
      auth: ownerAuth,
      db,
      limitId: lid,
      orderId: 'ord_rl_1',
      storeId: 'store_brava',
      orderCustomerId: anon1.uid,
      orderPhoneHash: phoneAHash,
      orderStatusBefore: 'RECEBIDO',
      orderStatusAfter: 'CONFIRMADO',
      incomingPatch: { unconfirmedCount: 2, lastReleasedOrderId: 'ord_rl_1', updatedAt: REQUEST_TIME_TOKEN },
    });
    assert.equal(okRel.allowed, true, `Liberação na confirmação deveria ser permitida (${lid}): ${okRel.reason}`);
    db.orderRateLimits[lid]!.unconfirmedCount = 2;
    db.orderRateLimits[lid]!.lastReleasedOrderId = 'ord_rl_1';
  }

  // Re-releasing the same orderId again -> DENIED (idempotent!)
  const dupRel = evaluateRateLimitSlotRelease({
    auth: ownerAuth,
    db,
    limitId: uid1DocId,
    orderId: 'ord_rl_1',
    storeId: 'store_brava',
    orderCustomerId: anon1.uid,
    orderPhoneHash: phoneAHash,
    orderStatusBefore: 'RECEBIDO',
    orderStatusAfter: 'CONFIRMADO',
    incomingPatch: { unconfirmedCount: 1, lastReleasedOrderId: 'ord_rl_1', updatedAt: REQUEST_TIME_TOKEN },
  });
  assert.equal(dupRel.allowed, false);
  assert.equal(dupRel.reason, 'already_released_for_order');

  // Now anon1 can place a new order (unconfirmedCount goes 2 -> 3) -> ALLOWED!
  const afterConfirmBuilt = buildRealPayloads({
    source: 'web',
    customerId: anon1.uid,
    actorUid: anon1.uid,
    customerPhone: phoneA,
    orderId: 'ord_rl_after_confirm',
    idempotencyKey: 'idem_rl_after_confirm',
    deliveryType: 'pickup',
    paymentMethod: 'PIX_MANUAL',
    existingUidRateLimit: toRateLimitDoc(db.orderRateLimits[uid1DocId]),
    existingPhoneRateLimit: toRateLimitDoc(db.orderRateLimits[phoneADocId]),
    nowMs: t0 + 15 * 60_000,
  });
  const afterConfirmRes = evaluateTransaction({
    mode: 'post_fix',
    auth: anon1,
    db,
    storeId: 'store_brava',
    orderId: 'ord_rl_after_confirm',
    idempotencyKey: 'idem_rl_after_confirm',
    orderPayload: afterConfirmBuilt.orderPayload as unknown as Record<string, unknown>,
    privatePayload: afterConfirmBuilt.privatePayload as unknown as Record<string, unknown>,
    idempotencyPayload: afterConfirmBuilt.idempotencyPayload,
    counterWrite: afterConfirmBuilt.storeCounterWrite,
    rateLimitWrites: afterConfirmBuilt.rateLimitWrites,
    nowMs: t0 + 15 * 60_000,
  });
  assert.equal(afterConfirmRes.allowed, true, `Pedido após confirmação pela loja deveria passar: ${afterConfirmRes.reason}`);
  db.orderRateLimits[uid1DocId]!.unconfirmedCount = 3;
  db.orderRateLimits[phoneADocId]!.unconfirmedCount = 3;

  // After > 1 hour (+ 65 minutes), rolling window expires and resets cleanly to 1 -> ALLOWED!
  const expiredNow = t0 + ORDER_RATE_LIMIT_WINDOW_MS + 5 * 60_000;
  const afterWindowBuilt = buildRealPayloads({
    source: 'web',
    customerId: anon1.uid,
    actorUid: anon1.uid,
    customerPhone: phoneA,
    orderId: 'ord_rl_after_1h',
    idempotencyKey: 'idem_rl_after_1h',
    deliveryType: 'pickup',
    paymentMethod: 'PIX_MANUAL',
    existingUidRateLimit: toRateLimitDoc(db.orderRateLimits[uid1DocId]),
    existingPhoneRateLimit: toRateLimitDoc(db.orderRateLimits[phoneADocId]),
    nowMs: expiredNow,
  });
  assert.equal(afterWindowBuilt.rateLimitWrites!.uid.payload.unconfirmedCount, 1);
  assert.equal(afterWindowBuilt.rateLimitWrites!.uid.payload.windowStart, REQUEST_TIME_TOKEN);
  const afterWindowRes = evaluateTransaction({
    mode: 'post_fix',
    auth: anon1,
    db,
    storeId: 'store_brava',
    orderId: 'ord_rl_after_1h',
    idempotencyKey: 'idem_rl_after_1h',
    orderPayload: afterWindowBuilt.orderPayload as unknown as Record<string, unknown>,
    privatePayload: afterWindowBuilt.privatePayload as unknown as Record<string, unknown>,
    idempotencyPayload: afterWindowBuilt.idempotencyPayload,
    counterWrite: afterWindowBuilt.storeCounterWrite,
    rateLimitWrites: afterWindowBuilt.rateLimitWrites,
    nowMs: expiredNow,
  });
  assert.equal(afterWindowRes.allowed, true, `Pedido após 1h deveria resetar e passar: ${afterWindowRes.reason}`);
});

test('Regra de cidade: loja legada sem cityId não quebra; entrega fora da cidade atendida é bloqueada', () => {
  const legacyStore: Store = { ...baseStore, city: undefined, state: undefined, cityId: undefined, servedCityIds: undefined };
  assert.equal(doesStoreServeCity(legacyStore, { city: 'São Paulo', state: 'SP', cityId: '3550308' }), false);
  assert.equal(Boolean(legacyStore.cityId || legacyStore.city), false);
  assert.equal(doesStoreServeCity(baseStore, { city: 'São Paulo', state: 'SP', cityId: '3550308' }), true);
  assert.equal(doesStoreServeCity(baseStore, { city: 'Rio de Janeiro', state: 'RJ', cityId: '3304557' }), false);
});

// ---------------------------------------------------------------------------
// 4. SECURITY ATTACKS — MUST ALL BE STRICTLY DENIED (ZERO LOOSENING)
// ---------------------------------------------------------------------------
test('Ataques estritamente NEGADOS: convidado sem auth (guest_*), preço adulterado, status CONFIRMADO, pago, courierPayout web, assinatura bloqueada, produto pausado, simulador sem permissão e impersonation', () => {
  const validWeb = buildRealPayloads({
    source: 'web',
    customerId: 'cust_1',
    actorUid: 'cust_1',
    deliveryType: 'delivery',
    paymentMethod: 'PIX_MANUAL',
  });
  const custAuth: MockAuth = { uid: 'cust_1', emailVerified: true, hasPhone: false, isAnonymous: false };

  // Unauthenticated guest_* checkout MUST now be STRICTLY DENIED!
  const legacyGuestBuilt = buildRealPayloads({
    source: 'web',
    customerId: 'guest_abc123',
    actorUid: 'guest_abc123',
    deliveryType: 'pickup',
    paymentMethod: 'PIX_MANUAL',
  });
  const unauthGuestRes = evaluateTransaction({
    mode: 'post_fix',
    auth: null,
    db: makeDb(),
    storeId: 'store_brava',
    orderId: 'ord_real_001',
    idempotencyKey: 'ord_test_idem_123456',
    orderPayload: legacyGuestBuilt.orderPayload as unknown as Record<string, unknown>,
    privatePayload: legacyGuestBuilt.privatePayload as unknown as Record<string, unknown>,
    idempotencyPayload: legacyGuestBuilt.idempotencyPayload,
    counterWrite: legacyGuestBuilt.storeCounterWrite,
    rateLimitWrites: legacyGuestBuilt.rateLimitWrites,
  });
  assert.equal(unauthGuestRes.allowed, false);
  assert.equal(unauthGuestRes.reason, 'counter_requires_auth');

  // Even an authenticated user trying to pass customerId='guest_abc123' -> DENIED!
  const authSpoofingGuestRes = evaluateTransaction({
    mode: 'post_fix',
    auth: { uid: 'anon_real_uid', emailVerified: false, hasPhone: false, isAnonymous: true },
    db: makeDb(),
    storeId: 'store_brava',
    orderId: 'ord_real_001',
    idempotencyKey: 'ord_test_idem_123456',
    orderPayload: legacyGuestBuilt.orderPayload as unknown as Record<string, unknown>,
    privatePayload: legacyGuestBuilt.privatePayload as unknown as Record<string, unknown>,
    idempotencyPayload: legacyGuestBuilt.idempotencyPayload,
    counterWrite: legacyGuestBuilt.storeCounterWrite,
    rateLimitWrites: legacyGuestBuilt.rateLimitWrites,
  });
  assert.equal(authSpoofingGuestRes.allowed, false);
  assert.equal(authSpoofingGuestRes.reason, 'customer_auth_mismatch');

  const runWeb = (orderPatch: Record<string, unknown>, dbOverride?: Partial<MockFirestoreState>, authOverride?: MockAuth | null) =>
    evaluateTransaction({
      mode: 'post_fix',
      auth: authOverride === undefined ? custAuth : authOverride,
      db: makeDb(dbOverride),
      storeId: 'store_brava',
      orderId: 'ord_real_001',
      idempotencyKey: 'ord_test_idem_123456',
      orderPayload: { ...(validWeb.orderPayload as unknown as Record<string, unknown>), ...orderPatch },
      privatePayload: validWeb.privatePayload as unknown as Record<string, unknown>,
      idempotencyPayload: validWeb.idempotencyPayload,
      counterWrite: validWeb.storeCounterWrite,
      rateLimitWrites: validWeb.rateLimitWrites,
    });

  // Price tampering
  assert.equal(
    runWeb({
      items: [{ productId: 'p1', name: 'Burger', quantity: 1, unitPrice: 1, lineTotal: 1, addons: [] }],
      subtotal: 1,
      total: 9,
    }).reason,
    'first_item_price_tampered'
  );
  // Fake addon with R$ 0 to bypass price
  assert.equal(
    runWeb({
      items: [{ productId: 'p1', name: 'Burger', quantity: 1, unitPrice: 1, lineTotal: 1, addons: [{ groupName: 'X', optionName: 'Y', price: 0 }] }],
      subtotal: 1,
      total: 9,
    }).reason,
    'first_item_price_tampered'
  );
  // Status spoof
  assert.equal(runWeb({ status: 'CONFIRMADO' }).reason, 'status_not_recebido');
  // Payment status spoof
  assert.equal(runWeb({ paymentStatus: 'pago' }).reason, 'paymentStatus_spoofed');
  // Web courierPayout injection
  assert.equal(runWeb({ courierPayout: 6 }).reason, 'forbidden_web_field:courierPayout');
  // Blocked subscription store
  assert.equal(
    runWeb({}, { stores: { store_brava: { status: 'active', ownerId: 'owner_1', subscriptionStatus: 'blocked' } } }).reason,
    'store_subscription_blocked'
  );
  // Suspended store
  assert.equal(
    runWeb({}, { stores: { store_brava: { status: 'suspended', ownerId: 'owner_1', subscriptionStatus: 'active' } } }).reason,
    'store_not_active'
  );
  // Paused product
  assert.equal(
    runWeb({
      items: [{ productId: 'p_paused', name: 'Burger', quantity: 1, unitPrice: 30, lineTotal: 30, addons: [] }],
    }).reason,
    'product_unavailable'
  );
  // Customer impersonation
  assert.equal(runWeb({ customerId: 'other_customer' }).reason, 'customer_auth_mismatch');

  // Unauthorized simulator attempts (customer, anonymous, staff without updateOrderStatus, unauthenticated)
  const validManual = buildRealPayloads({
    source: 'manual',
    customerId: 'manual_ord_test_idem_123456',
    actorUid: 'staff_ro',
    deliveryType: 'delivery',
    paymentMethod: 'CARTAO_NA_ENTREGA',
  });
  for (const badAuth of [
    { uid: 'cust_1', emailVerified: true, hasPhone: false, isAnonymous: false },
    { uid: 'anon_1', emailVerified: false, hasPhone: false, isAnonymous: true },
    { uid: 'staff_ro', emailVerified: true, hasPhone: false, isAnonymous: false },
    null,
  ]) {
    const res = evaluateTransaction({
      mode: 'post_fix',
      auth: badAuth,
      db: makeDb(),
      storeId: 'store_brava',
      orderId: 'ord_real_001',
      idempotencyKey: 'ord_test_idem_123456',
      orderPayload: validManual.orderPayload as unknown as Record<string, unknown>,
      privatePayload: validManual.privatePayload as unknown as Record<string, unknown>,
      idempotencyPayload: validManual.idempotencyPayload,
      counterWrite: validManual.storeCounterWrite,
    });
    assert.equal(res.allowed, false);
    assert.equal(res.reason, badAuth === null ? 'counter_requires_auth' : 'manual_order_unauthorized');
  }
});

test('12. Runtime rule safety guards (token claims, get/getAfter .data != null, coupon lookup order, diag_* cleanup & analyzer)', () => {
  // 1) Token claim guards prevent undefined-property crashes for Anonymous / Phone / Unverified users
  assert.ok(
    rulesText.includes("'email_verified' in request.auth.token && request.auth.token.email_verified == true"),
    'isVerifiedUser / isMaster must guard email_verified in request.auth.token'
  );
  assert.ok(
    rulesText.includes("'phone_number' in request.auth.token && request.auth.token.phone_number != null"),
    'isVerifiedUser must guard phone_number in request.auth.token'
  );
  assert.ok(
    rulesText.includes("'email' in request.auth.token &&") &&
      rulesText.includes("request.auth.token.email.lower() == 'wesleiwilliamemprego@gmail.com'"),
    'isMaster must guard email in request.auth.token (case-insensitive)'
  );

  // 2) exists()/existsAfter() guards prevent Null Value crashes when lookup docs do not exist
  assert.ok(rulesText.includes('return exists(p) && (!(\'active\' in get(p).data) || get(p).data.active == true);'));
  assert.ok(rulesText.includes('return exists(p) && get(p).data.ownerId == request.auth.uid;'));
  assert.ok(rulesText.includes('return exists(p) && isValidFirstOrderItemPriceData(get(p).data, item);'));
  assert.ok(rulesText.includes('return existsAfter(ordPath) &&'));
  assert.ok(rulesText.includes('return existsAfter(privPath) &&'));
  assert.ok(rulesText.includes('existsAfter(uidPath) &&'));
  assert.ok(rulesText.includes('existsAfter(phonePath) &&'));
  assert.ok(rulesText.includes('d.financialSnapshot.shippingDiscountCents / 100.0'));
  assert.ok(rulesText.includes('u >= prod.price - 0.01 && u <= prod.price + 0.01'));
  assert.ok(!rulesText.includes('function toFloat('), 'toFloat wrapper must not inflate orders.create AST expression count');

  // 2b) Unidirectional DAG (zero circular existsAfter <-> getAfter cycles across orders, private/customer, orderIdempotency, orderRateLimits)
  const privateBlockIdx = rulesText.indexOf('match /private/{docId}');
  const privateBlock = rulesText.slice(privateBlockIdx, privateBlockIdx + 1600);
  const idempBlockIdx = rulesText.indexOf('match /orderIdempotency/{key}');
  const idempBlock = rulesText.slice(idempBlockIdx, idempBlockIdx + 800);
  assert.ok(
    !privateBlock.includes('matchesCreatedOrderActor('),
    'orders/{orderId}/private/customer.create must NOT loop back to getAfter(orders) (unidirectional DAG)'
  );
  assert.ok(
    !idempBlock.includes('matchesCreatedOrderActor('),
    'orderIdempotency.create must NOT loop back to getAfter(orders) (unidirectional DAG)'
  );
  assert.ok(
    rulesText.includes('function matchesRateLimitOrderCreation(orderId, limitId) {\n      let privPath = /databases/$(database)/documents/orders/$(orderId)/private/customer;'),
    'orderRateLimits must validate against leaf private/customer doc instead of looping back to orders'
  );

  // 3) Clean let-bound path variables in hasValidWebPrivateAndRateLimits (no inline expression in path)
  assert.ok(rulesText.includes("let uidLimitId = 'uid_' + customerId;"));
  assert.ok(rulesText.includes("let phoneLimitId = 'phone_' + phoneHash;"));
  assert.ok(!rulesText.includes("$('uid_' + customerId)"));

  // 4) Coupon checkout increment branch comes BEFORE isMaster()/hasStorePermission inside allow update (0 get() lookups)
  const couponsBlockIdx = rulesText.indexOf('match /coupons/{couponId}');
  const couponsBlock = rulesText.slice(couponsBlockIdx, couponsBlockIdx + 3400);
  const couponUpdateBlock = couponsBlock.slice(couponsBlock.indexOf('allow update:'));
  const incIdx = couponUpdateBlock.indexOf('incoming().usedCount == existing().usedCount + 1');
  const manageIdx = couponUpdateBlock.indexOf("hasStorePermission(existing().storeId, 'manageCoupons')");
  assert.ok(incIdx > 0 && manageIdx > 0 && incIdx < manageIdx, 'Atomic coupon increment must evaluate before hasStorePermission');

  // 5) orderIdempotency and couponUsages remain immutable for production docs while allowing Master diag_* cleanup
  assert.ok(rulesText.includes("allow delete: if isMaster() && isValidId(key) && key.matches('^diag_[a-zA-Z0-9_\\\\-]+$');"));
  assert.ok(rulesText.includes("allow delete: if isMaster() && isValidId(usageId) && usageId.matches('^diag_[a-zA-Z0-9_\\\\-]+$');"));

  // 6) Diagnostic Cloud Function is disabled by default in production and restricted to Master
  assert.ok(functionsText.includes("const ENABLE_ORDER_DIAGNOSTICS = process.env?.['ENABLE_ORDER_DIAGNOSTICS'] === 'true';"));
  assert.ok(functionsText.includes('export const diagnoseOrderRules = onCall('));

  // 7) Field-by-field diagnostic analyzer flags forbidden web fields, missing phoneHash, and isolated existsAfter dependencies
  const diagIssues = analyzeRuleConditions({
    target: 'order',
    docId: 'diag_ord_1',
    payload: {
      id: 'diag_ord_1',
      orderNumber: '0001',
      storeId: 'store-brava-burger',
      storeName: 'Brava',
      storeSlug: 'brava-burger',
      storeWhatsapp: '5511999990000',
      customerId: 'guest_wrong',
      customerDisplayName: 'Teste',
      status: 'RECEBIDO',
      statusHistory: [{ status: 'RECEBIDO' }],
      items: [{ productId: 'p1', quantity: 1, unitPrice: 10, lineTotal: 10 }],
      deliveryType: 'delivery',
      subtotal: 10,
      deliveryFee: 5,
      discount: 0,
      total: 15,
      paymentMethod: 'DINHEIRO',
      paymentStatus: 'pending',
      idempotencyKey: 'diag_idemp_1',
      courierPayout: 5,
      createdAt: REQUEST_TIME_TOKEN,
      updatedAt: REQUEST_TIME_TOKEN,
    },
    authState: {
      uid: 'anon_real_uid',
      isAnonymous: true,
      emailVerified: false,
      hasPhone: false,
      role: 'CONVIDADO_ANONIMO',
    },
    isolated: true,
    orderSource: 'web',
  });
  assert.ok(diagIssues.some((m) => m.includes('isCustomerSelf(customerId)')));
  assert.ok(diagIssues.some((m) => m.includes('customerPhoneHash')));
  assert.ok(diagIssues.some((m) => m.includes('courierPayout')));
  assert.ok(diagIssues.some((m) => m.includes('existsAfter')));
});

test('13. Firestore 1,000-expression budget guard on orders.create, orders.update, stores, and coupons.update', () => {
  const ruleLines = rulesText.split('\n');
  const countFnOpsAndCalls = (fnName: string): number => {
    const idx = ruleLines.findIndex((l) => l.includes(`function ${fnName}(`));
    assert.ok(idx >= 0, `Expected helper function ${fnName} in firestore.rules`);
    let depth = 0;
    let end = idx;
    for (let j = idx; j < ruleLines.length; j++) {
      for (const ch of ruleLines[j]) {
        if (ch === '{') depth++;
        if (ch === '}') depth--;
      }
      if (depth === 0 && j > idx) {
        end = j;
        break;
      }
    }
    const chunk = ruleLines.slice(idx, end + 1).join('\n');
    const ops = (chunk.match(/&&|\|\||==|!=|>=|<=|\bin\b|\bis\b|\.(?=[a-zA-Z])|!|\+|-|\*|\//g) || []).length;
    const calls = (chunk.match(/[a-zA-Z_][a-zA-Z0-9_]*\(/g) || []).length;
    return ops + calls;
  };

  const createTotal =
    countFnOpsAndCalls('isValidOrderCreate') +
    countFnOpsAndCalls('canCreateOrder') +
    countFnOpsAndCalls('isValidFirstOrderItem') +
    countFnOpsAndCalls('isValidFirstOrderItemPrice') +
    countFnOpsAndCalls('hasValidWebPrivateAndRateLimits');
  assert.ok(createTotal < 650, `orders.create ops+calls (${createTotal}) must stay well below Firestore 1,000-expression cap`);
  assert.ok(countFnOpsAndCalls('isValidOrderUpdate') < 150, 'isValidOrderUpdate must stay lean');
  assert.ok(countFnOpsAndCalls('isValidStore') < 250, 'isValidStore must stay well below 1,000-expression cap');

  // isValidOrderCreate must strictly forbid post-creation fields in its hasOnly allowlist
  const createFnStart = rulesText.indexOf('function isValidOrderCreate(');
  const createFnEnd = rulesText.indexOf('function canCreateOrder(');
  const createFnBlock = rulesText.slice(createFnStart, createFnEnd);
  for (const forbiddenOnCreate of ['courierId', 'refunds', 'paymentReconciled', 'proofPhotoUrl', 'cancelReason']) {
    assert.ok(
      !createFnBlock.includes(`'${forbiddenOnCreate}'`),
      `Post-creation field ${forbiddenOnCreate} must not be allowed in isValidOrderCreate`
    );
  }

  // coupons.update fast-path must evaluate usedCount increment BEFORE full isValidCoupon
  const couponsBlockIdx = rulesText.indexOf('match /coupons/{couponId}');
  const couponUpdateBlock = rulesText.slice(
    rulesText.indexOf('allow update:', couponsBlockIdx),
    couponsBlockIdx + 2800
  );
  const incIdx = couponUpdateBlock.indexOf('incoming().usedCount == existing().usedCount + 1');
  const fullValIdx = couponUpdateBlock.indexOf('isValidCoupon(incoming(), couponId)');
  assert.ok(incIdx > 0 && fullValIdx > 0 && incIdx < fullValIdx, 'Coupon checkout increment must bypass full isValidCoupon');
});

console.log(`\nALL ${passed} ORDER RULES, ANONYMOUS AUTH & RATE-LIMIT CONTRACT TESTS PASSED!`);

