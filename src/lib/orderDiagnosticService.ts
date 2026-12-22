import {
  deleteDoc,
  doc,
  getDoc,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { getFunctions, httpsCallable } from 'firebase/functions';
import { app, auth, db } from './firebase';
import {
  DiagnosticOperation,
  extractErrorCode,
  extractErrorMessage,
  extractFieldNames,
  OrderDiagnosticReplayContext,
} from './permissionDiagnostics';

export type DiagnosticStepStatus = 'PERMITIDO' | 'NEGADO' | 'IGNORADO';

export interface OrderDiagnosticRow {
  stepId: string;
  label: string;
  path: string;
  operation: DiagnosticOperation;
  status: DiagnosticStepStatus;
  errorCode: string;
  uid: string | null;
  isAnonymous: boolean;
  role: string;
  fieldNames: string[];
  probableRuleConditions: string[];
  exactRuleLine?: string;
}

export interface RulesApiStepReport {
  stepId: string;
  path: string;
  operation: string;
  state: 'ALLOW' | 'DENY' | 'ERROR';
  exactLine?: number;
  exactColumn?: number;
  expression?: string;
  debugMessages?: string[];
}

export interface RulesApiReport {
  available: boolean;
  rulesetName?: string;
  releaseUpdateTime?: string;
  databaseId?: string;
  steps?: RulesApiStepReport[];
  error?: string;
}

export interface OrderDiagnosticRunReport {
  ranAt: string;
  storeId: string;
  orderSource: 'web' | 'manual';
  uid: string | null;
  isAnonymous: boolean;
  emailVerified: boolean;
  role: string;
  rows: OrderDiagnosticRow[];
  cleanup: {
    attempted: number;
    removed: string[];
    failed: { path: string; error: string }[];
  };
  rulesApiReport?: RulesApiReport;
}

const VALID_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;
const VALID_SLUG_RE = /^[a-z0-9-]{2,80}$/;
const VALID_PHONE_HASH_RE = /^[a-f0-9]{64}$/;
const MANUAL_ID_RE = /^manual_[a-zA-Z0-9_-]+$/;

const ORDER_REQUIRED_KEYS = [
  'id',
  'orderNumber',
  'storeId',
  'storeName',
  'storeSlug',
  'storeWhatsapp',
  'customerId',
  'customerDisplayName',
  'status',
  'statusHistory',
  'items',
  'deliveryType',
  'subtotal',
  'deliveryFee',
  'discount',
  'total',
  'paymentMethod',
  'paymentStatus',
  'idempotencyKey',
  'createdAt',
  'updatedAt',
];

const ORDER_ALLOWED_KEYS = new Set([
  ...ORDER_REQUIRED_KEYS,
  'customerPhoneHash',
  'scheduledFor',
  'estimatedMinutes',
  'estimatedReadyAt',
  'cancelReason',
  'kdsItemDone',
  'source',
  'pixExpiresAt',
  'pixProofNotifiedAt',
  'pixKitchenReleased',
  'paymentConfirmedByUid',
  'paymentConfirmedByName',
  'paymentConfirmedAt',
  'paymentConfirmationNote',
  'paymentReconciled',
  'paymentReconciledAt',
  'paymentReconciledByUid',
  'changeFor',
  'couponCode',
  'courierId',
  'courierName',
  'courierPhone',
  'courierVehicle',
  'courierPlate',
  'courierPhotoUrl',
  'courierLat',
  'courierLng',
  'courierLocationUpdatedAt',
  'courierPayout',
  'courierPayoutStatus',
  'dispatchStatus',
  'deliveryStage',
  'currentOfferId',
  'triedCourierIds',
  'dispatchRound',
  'confirmationCode',
  'proofPhotoUrl',
  'courierIncident',
  'courierOfflineAlert',
  'deliverySummary',
  'notes',
  'financialSnapshot',
  'refunds',
  'cashCollectedReconciled',
  'courierPayoutBatchId',
]);

const PRIVATE_REQUIRED_KEYS = [
  'orderId',
  'storeId',
  'customerId',
  'customerName',
  'customerPhone',
  'createdAt',
];
const PRIVATE_ALLOWED_KEYS = new Set([...PRIVATE_REQUIRED_KEYS, 'address']);
const IDEMP_KEYS = ['key', 'orderId', 'customerId', 'createdAt'];
const COUNTER_KEYS = ['storeId', 'nextOrderNumber', 'updatedAt'];
const COUPON_USAGE_REQUIRED_KEYS = [
  'id',
  'couponId',
  'storeId',
  'code',
  'orderId',
  'customerId',
  'discountCents',
  'status',
  'createdAt',
  'updatedAt',
];
const COUPON_USAGE_ALLOWED_KEYS = new Set([...COUPON_USAGE_REQUIRED_KEYS, 'customerPhone']);
const ADDRESS_REQUIRED_KEYS = [
  'id',
  'uid',
  'label',
  'cep',
  'street',
  'number',
  'neighborhood',
  'city',
  'state',
  'createdAt',
  'updatedAt',
];
const ADDRESS_ALLOWED_KEYS = new Set([
  ...ADDRESS_REQUIRED_KEYS,
  'complement',
  'cityId',
  'reference',
  'lat',
  'lng',
]);
const RATE_LIMIT_REQUIRED_KEYS = [
  'id',
  'scope',
  'windowStart',
  'unconfirmedCount',
  'lastOrderId',
  'updatedAt',
];
const RATE_LIMIT_ALLOWED_KEYS = new Set([...RATE_LIMIT_REQUIRED_KEYS, 'lastReleasedOrderId']);

/**
 * Pure field-by-field contract comparator against the published firestore.rules.
 * Never returns PII values — only rule names, field names, and mismatch reasons.
 */
export function analyzeRuleConditions(params: {
  target:
    | 'order'
    | 'private_customer'
    | 'idempotency'
    | 'store_counter'
    | 'rate_limit'
    | 'coupon_usage'
    | 'coupon_update'
    | 'address'
    | 'atomic_tx';
  payload: Record<string, unknown>;
  docId: string;
  authState: {
    uid: string | null;
    isAnonymous: boolean;
    emailVerified: boolean;
    hasPhone: boolean;
    role: string;
  };
  isolated?: boolean;
  orderSource?: 'web' | 'manual';
}): string[] {
  const { target, payload, docId, authState, isolated, orderSource } = params;
  const issues: string[] = [];
  const keys = extractFieldNames(payload);
  const isSignedIn = Boolean(authState.uid);
  const isVerified = isSignedIn && (authState.emailVerified || authState.hasPhone);

  if (!isSignedIn) {
    issues.push('isSignedIn() falhou: usuário não autenticado (request.auth == null).');
  }

  if (target === 'order' || target === 'atomic_tx') {
    if (!VALID_ID_RE.test(docId)) {
      issues.push('isValidId(orderId) falhou: formato do ID fora de ^[a-zA-Z0-9_-]{1,128}$.');
    }
    const missing = ORDER_REQUIRED_KEYS.filter((k) => !(k in payload) || payload[k] === undefined);
    if (missing.length > 0) {
      issues.push(`isValidOrder.hasAll falhou — campos ausentes: ${missing.join(', ')}.`);
    }
    const extra = keys.filter((k) => !ORDER_ALLOWED_KEYS.has(k));
    if (extra.length > 0) {
      issues.push(`isValidOrder.hasOnly falhou — campos não permitidos: ${extra.join(', ')}.`);
    }
    if (payload.id !== docId) {
      issues.push('isValidOrder: incoming().id != orderId.');
    }
    if (typeof payload.storeSlug !== 'string' || !VALID_SLUG_RE.test(payload.storeSlug)) {
      issues.push('isValidOrder: storeSlug não atende isValidSlug (^[a-z0-9-]{2,80}$).');
    }
    if (
      typeof payload.storeWhatsapp !== 'string' ||
      payload.storeWhatsapp.length < 10 ||
      payload.storeWhatsapp.length > 20
    ) {
      issues.push('isValidOrder: storeWhatsapp deve ter entre 10 e 20 caracteres.');
    }
    const src = payload.source === 'manual' ? 'manual' : 'web';
    if (src === 'web') {
      if (payload.customerId !== authState.uid) {
        issues.push(
          'orders.create (web): isCustomerSelf(customerId) falhou — customerId deve ser exatamente request.auth.uid (incl. Auth Anônimo).'
        );
      }
      if (
        typeof payload.customerPhoneHash !== 'string' ||
        !VALID_PHONE_HASH_RE.test(payload.customerPhoneHash)
      ) {
        issues.push(
          'orders.create (web): customerPhoneHash ausente ou fora do formato SHA-256 hex (64 chars).'
        );
      }
      for (const forbidden of [
        'courierId',
        'courierPayout',
        'courierPayoutStatus',
        'cancelReason',
        'estimatedReadyAt',
        'paymentConfirmedByUid',
        'paymentConfirmedAt',
        'paymentReconciled',
      ]) {
        if (forbidden in payload && payload[forbidden] !== undefined) {
          issues.push(`orders.create (web): campo restrito não permitido no checkout web: ${forbidden}.`);
        }
      }
      if (isolated) {
        issues.push(
          'Dependência atômica esperada no modo isolado: orders.create exige existsAfter(orderIdempotency/{key}) e hasValidWebPrivateAndRateLimits (getAfter em private/customer e orderRateLimits) na mesma transação.'
        );
      }
    } else {
      if (!isVerified) {
        issues.push(
          'orders.create (manual): isVerifiedUser() falhou — pedido manual exige e-mail verificado ou telefone verificado.'
        );
      }
      if (
        typeof payload.customerId === 'string' &&
        !MANUAL_ID_RE.test(payload.customerId) &&
        authState.role !== 'MASTER' &&
        authState.role !== 'DONO'
      ) {
        issues.push('orders.create (manual): customerId não segue ^manual_[a-zA-Z0-9_-]+$.');
      }
      if (isolated) {
        issues.push(
          'Dependência atômica esperada no modo isolado: orders.create (manual) exige existsAfter(orderIdempotency/{key}) e existsAfter(orders/{id}/private/customer) na mesma transação.'
        );
      }
    }
  } else if (target === 'private_customer') {
    const missing = PRIVATE_REQUIRED_KEYS.filter((k) => !(k in payload) || payload[k] === undefined);
    if (missing.length > 0) {
      issues.push(`isValidOrderPrivateCustomer.hasAll — campos ausentes: ${missing.join(', ')}.`);
    }
    const extra = keys.filter((k) => !PRIVATE_ALLOWED_KEYS.has(k));
    if (extra.length > 0) {
      issues.push(`isValidOrderPrivateCustomer.hasOnly — campos extras: ${extra.join(', ')}.`);
    }
    if (
      typeof payload.customerPhone !== 'string' ||
      payload.customerPhone.length < 8 ||
      payload.customerPhone.length > 24
    ) {
      issues.push('isValidOrderPrivateCustomer: customerPhone deve ter entre 8 e 24 caracteres.');
    }
    if (orderSource === 'web' && typeof payload.customerId === 'string' && payload.customerId !== authState.uid) {
      issues.push('private/customer.create (web): customerId != request.auth.uid (isCustomerSelf falhou).');
    }
    if (orderSource === 'manual' && !isVerified) {
      issues.push('private/customer.create (manual): isVerifiedUser() falhou.');
    }
  } else if (target === 'idempotency') {
    const missing = IDEMP_KEYS.filter((k) => !(k in payload) || payload[k] === undefined);
    if (missing.length > 0) {
      issues.push(`isValidOrderIdempotency.hasAll — campos ausentes: ${missing.join(', ')}.`);
    }
    const extra = keys.filter((k) => !IDEMP_KEYS.includes(k));
    if (extra.length > 0) {
      issues.push(`isValidOrderIdempotency.hasOnly — campos extras: ${extra.join(', ')}.`);
    }
    if (orderSource === 'web' && typeof payload.customerId === 'string' && payload.customerId !== authState.uid) {
      issues.push('orderIdempotency.create (web): customerId != request.auth.uid (isCustomerSelf falhou).');
    }
  } else if (target === 'store_counter') {
    const extra = keys.filter((k) => !COUNTER_KEYS.includes(k));
    if (extra.length > 0) {
      issues.push(`isValidStoreCounter.hasOnly — campos extras: ${extra.join(', ')}.`);
    }
    if (typeof payload.nextOrderNumber !== 'number' || payload.nextOrderNumber < 1) {
      issues.push('isValidStoreCounter: nextOrderNumber deve ser number >= 1.');
    }
  } else if (target === 'rate_limit') {
    const missing = RATE_LIMIT_REQUIRED_KEYS.filter(
      (k) => !(k in payload) || payload[k] === undefined
    );
    if (missing.length > 0) {
      issues.push(`isValidOrderRateLimit.hasAll — campos ausentes: ${missing.join(', ')}.`);
    }
    const extra = keys.filter((k) => !RATE_LIMIT_ALLOWED_KEYS.has(k));
    if (extra.length > 0) {
      issues.push(`isValidOrderRateLimit.hasOnly — campos extras: ${extra.join(', ')}.`);
    }
    if (typeof payload.unconfirmedCount === 'number' && payload.unconfirmedCount > 3) {
      issues.push('orderRateLimits: unconfirmedCount > 3 (limite de 3 pedidos não confirmados/hora).');
    }
    if (isolated) {
      issues.push(
        'Dependência atômica esperada no modo isolado: orderRateLimits exige matchesRateLimitOrderCreation -> getAfter(orders/{lastOrderId}/private/customer) na mesma transação.'
      );
    }
  } else if (target === 'coupon_usage') {
    const missing = COUPON_USAGE_REQUIRED_KEYS.filter(
      (k) => !(k in payload) || payload[k] === undefined
    );
    if (missing.length > 0) {
      issues.push(`isValidCouponUsage.hasAll — campos ausentes: ${missing.join(', ')}.`);
    }
    const extra = keys.filter((k) => !COUPON_USAGE_ALLOWED_KEYS.has(k));
    if (extra.length > 0) {
      issues.push(`isValidCouponUsage.hasOnly — campos extras: ${extra.join(', ')}.`);
    }
    if (isolated) {
      issues.push(
        'Dependência atômica esperada no modo isolado: couponUsages.create exige matchesCreatedOrderActor -> getAfter(orders/{orderId}).'
      );
    }
  } else if (target === 'coupon_update') {
    const extra = keys.filter((k) => k !== 'usedCount' && k !== 'updatedAt');
    if (extra.length > 0) {
      issues.push(
        `coupons.update (checkout): affectedKeys().hasOnly(['usedCount','updatedAt']) falhou — extras: ${extra.join(', ')}.`
      );
    }
  } else if (target === 'address') {
    const missing = ADDRESS_REQUIRED_KEYS.filter((k) => !(k in payload) || payload[k] === undefined);
    if (missing.length > 0) {
      issues.push(`isValidCustomerAddress.hasAll — campos ausentes: ${missing.join(', ')}.`);
    }
    const extra = keys.filter((k) => !ADDRESS_ALLOWED_KEYS.has(k));
    if (extra.length > 0) {
      issues.push(`isValidCustomerAddress.hasOnly — campos extras: ${extra.join(', ')}.`);
    }
  }

  if (issues.length === 0) {
    issues.push(
      `Payload compatível com o schema local (${orderSource || 'web'}). Se NEGADO no servidor, verifique se as regras publicadas no banco estão sincronizadas ou se um get()/getAfter() de loja/produto/staff falhou.`
    );
  }
  return issues;
}

function replaceTimestampSentinels(obj: Record<string, unknown>, ts: unknown): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined) continue;
    if (k === 'createdAt' || k === 'updatedAt' || k === 'windowStart') {
      out[k] = ts;
    } else {
      out[k] = v;
    }
  }
  return out;
}

/**
 * DEV + MASTER ONLY diagnostic runner.
 * Replays the exact failed order payload using safe `diag_*` IDs step-by-step (isolated + atomic tx),
 * compares any denied write field-by-field against published firestore.rules, and cleans up all test docs.
 */
export async function runOrderRuleDiagnostics(params: {
  context: OrderDiagnosticReplayContext;
  isMaster: boolean;
  role: string;
  callRulesTestApi?: boolean;
}): Promise<OrderDiagnosticRunReport> {
  if (!import.meta.env.DEV || !params.isMaster) {
    throw new Error('Ferramenta de diagnóstico disponível apenas em ambiente DEV para usuário Master.');
  }

  const user = auth.currentUser;
  const authState = {
    uid: user?.uid || null,
    isAnonymous: Boolean(user?.isAnonymous),
    emailVerified: Boolean(user?.emailVerified),
    hasPhone: Boolean(user?.phoneNumber),
    role: params.role || 'MASTER',
  };

  const { context } = params;
  const ts = Date.now();
  const diagOrderId = `diag_ord_${ts}`;
  const diagIdempKey = `diag_idemp_${ts}`;
  const diagUsageId = `diag_usage_${ts}`;
  const diagAddrId = `diag_addr_${ts}`;
  const diagCustomerId =
    context.orderSource === 'manual' ? `manual_diag_${ts}` : authState.uid || `diag_uid_${ts}`;

  const baseOrderPayload = replaceTimestampSentinels(
    {
      ...context.orderPayload,
      id: diagOrderId,
      customerId: diagCustomerId,
      idempotencyKey: diagIdempKey,
    },
    serverTimestamp()
  );

  const basePrivatePayload = replaceTimestampSentinels(
    {
      ...context.privatePayload,
      orderId: diagOrderId,
      customerId: diagCustomerId,
    },
    serverTimestamp()
  );

  const baseIdempPayload = replaceTimestampSentinels(
    {
      ...context.idempotencyPayload,
      key: diagIdempKey,
      orderId: diagOrderId,
      customerId: diagCustomerId,
    },
    serverTimestamp()
  );

  const rows: OrderDiagnosticRow[] = [];
  const createdPathsToClean: string[] = [];

  const pushRow = (row: Omit<OrderDiagnosticRow, 'uid' | 'isAnonymous' | 'role'>) => {
    rows.push({
      ...row,
      uid: authState.uid,
      isAnonymous: authState.isAnonymous,
      role: authState.role,
    });
  };

  // STEP A: Isolated create orders/{diagOrderId}
  const isolatedOrderPath = `orders/${diagOrderId}_iso`;
  const isolatedOrderPayload = {
    ...baseOrderPayload,
    id: `${diagOrderId}_iso`,
    idempotencyKey: `${diagIdempKey}_iso`,
  };
  try {
    await setDoc(doc(db, 'orders', `${diagOrderId}_iso`), isolatedOrderPayload);
    createdPathsToClean.push(isolatedOrderPath);
    pushRow({
      stepId: 'isolated_order',
      label: 'a) orders/{orderId} (isolado)',
      path: isolatedOrderPath,
      operation: 'create',
      status: 'PERMITIDO',
      errorCode: 'ok',
      fieldNames: extractFieldNames(isolatedOrderPayload),
      probableRuleConditions: [],
    });
  } catch (err) {
    pushRow({
      stepId: 'isolated_order',
      label: 'a) orders/{orderId} (isolado)',
      path: isolatedOrderPath,
      operation: 'create',
      status: 'NEGADO',
      errorCode: extractErrorCode(err),
      fieldNames: extractFieldNames(isolatedOrderPayload),
      probableRuleConditions: analyzeRuleConditions({
        target: 'order',
        payload: isolatedOrderPayload,
        docId: `${diagOrderId}_iso`,
        authState,
        isolated: true,
        orderSource: context.orderSource,
      }),
    });
  }

  // STEP B: Isolated create orders/{diagOrderId}/private/customer
  const isolatedPrivPath = `orders/${diagOrderId}_iso/private/customer`;
  const isolatedPrivPayload = {
    ...basePrivatePayload,
    orderId: `${diagOrderId}_iso`,
  };
  try {
    await setDoc(doc(db, 'orders', `${diagOrderId}_iso`, 'private', 'customer'), isolatedPrivPayload);
    createdPathsToClean.push(isolatedPrivPath);
    pushRow({
      stepId: 'isolated_private',
      label: 'b) orders/{orderId}/private/customer (isolado)',
      path: isolatedPrivPath,
      operation: 'create',
      status: 'PERMITIDO',
      errorCode: 'ok',
      fieldNames: extractFieldNames(isolatedPrivPayload),
      probableRuleConditions: [],
    });
  } catch (err) {
    pushRow({
      stepId: 'isolated_private',
      label: 'b) orders/{orderId}/private/customer (isolado)',
      path: isolatedPrivPath,
      operation: 'create',
      status: 'NEGADO',
      errorCode: extractErrorCode(err),
      fieldNames: extractFieldNames(isolatedPrivPayload),
      probableRuleConditions: analyzeRuleConditions({
        target: 'private_customer',
        payload: isolatedPrivPayload,
        docId: `${diagOrderId}_iso`,
        authState,
        isolated: true,
        orderSource: context.orderSource,
      }),
    });
  }

  // STEP C: Isolated create orderIdempotency/{diagKey}
  const isolatedIdempPath = `orderIdempotency/${diagIdempKey}_iso`;
  const isolatedIdempPayload = {
    ...baseIdempPayload,
    key: `${diagIdempKey}_iso`,
    orderId: `${diagOrderId}_iso`,
  };
  try {
    await setDoc(doc(db, 'orderIdempotency', `${diagIdempKey}_iso`), isolatedIdempPayload);
    createdPathsToClean.push(isolatedIdempPath);
    pushRow({
      stepId: 'isolated_idempotency',
      label: 'c) orderIdempotency/{key} (isolado)',
      path: isolatedIdempPath,
      operation: 'create',
      status: 'PERMITIDO',
      errorCode: 'ok',
      fieldNames: extractFieldNames(isolatedIdempPayload),
      probableRuleConditions: [],
    });
  } catch (err) {
    pushRow({
      stepId: 'isolated_idempotency',
      label: 'c) orderIdempotency/{key} (isolado)',
      path: isolatedIdempPath,
      operation: 'create',
      status: 'NEGADO',
      errorCode: extractErrorCode(err),
      fieldNames: extractFieldNames(isolatedIdempPayload),
      probableRuleConditions: analyzeRuleConditions({
        target: 'idempotency',
        payload: isolatedIdempPayload,
        docId: `${diagIdempKey}_iso`,
        authState,
        isolated: true,
        orderSource: context.orderSource,
      }),
    });
  }

  // STEP D: storeCounters/{storeId} (read + safe create probe if counter doesn't exist yet, cleaned up after)
  const counterPath = `storeCounters/${context.storeId}`;
  const counterRef = doc(db, 'storeCounters', context.storeId);
  let counterCreatedByDiag = false;
  try {
    const snap = await getDoc(counterRef);
    if (!snap.exists()) {
      const counterPayload = {
        storeId: context.storeId,
        nextOrderNumber: 1,
        updatedAt: serverTimestamp(),
      };
      try {
        await setDoc(counterRef, counterPayload);
        counterCreatedByDiag = true;
        createdPathsToClean.push(counterPath);
        pushRow({
          stepId: 'isolated_counter',
          label: 'd) storeCounters/{storeId} (create isolado)',
          path: counterPath,
          operation: 'create',
          status: 'PERMITIDO',
          errorCode: 'ok',
          fieldNames: extractFieldNames(counterPayload),
          probableRuleConditions: [],
        });
      } catch (writeErr) {
        pushRow({
          stepId: 'isolated_counter',
          label: 'd) storeCounters/{storeId} (create isolado)',
          path: counterPath,
          operation: 'create',
          status: 'NEGADO',
          errorCode: extractErrorCode(writeErr),
          fieldNames: extractFieldNames(counterPayload),
          probableRuleConditions: analyzeRuleConditions({
            target: 'store_counter',
            payload: counterPayload,
            docId: context.storeId,
            authState,
            isolated: true,
          }),
        });
      }
    } else {
      const curData = snap.data() || {};
      const nextNum = Number(curData.nextOrderNumber || 0) + 1;
      const counterUpdateFields = {
        ...(!curData.storeId ? { storeId: context.storeId } : {}),
        nextOrderNumber: nextNum,
        updatedAt: serverTimestamp(),
      };
      pushRow({
        stepId: 'isolated_counter',
        label: 'd) storeCounters/{storeId} (leitura + contrato update)',
        path: counterPath,
        operation: 'get',
        status: 'PERMITIDO',
        errorCode: 'ok',
        fieldNames: extractFieldNames(counterUpdateFields),
        probableRuleConditions: [],
      });
    }
  } catch (readErr) {
    pushRow({
      stepId: 'isolated_counter',
      label: 'd) storeCounters/{storeId} (leitura isolada)',
      path: counterPath,
      operation: 'get',
      status: 'NEGADO',
      errorCode: extractErrorCode(readErr),
      fieldNames: ['storeId', 'nextOrderNumber', 'updatedAt'],
      probableRuleConditions: [
        'storeCounters.get falhou: verifique isSignedIn(), isValidId(storeId) e exists(stores/{storeId}).',
      ],
    });
  }

  // STEP E: Coupon usage + coupon update (if coupon was part of failed payload)
  if (context.couponUsage && context.couponUpdate) {
    const usagePath = `couponUsages/${diagUsageId}`;
    const usagePayload = replaceTimestampSentinels(
      {
        ...context.couponUsage.payload,
        id: diagUsageId,
        orderId: `${diagOrderId}_iso`,
        customerId: diagCustomerId,
      },
      serverTimestamp()
    );
    try {
      await setDoc(doc(db, 'couponUsages', diagUsageId), usagePayload);
      createdPathsToClean.push(usagePath);
      pushRow({
        stepId: 'isolated_coupon_usage',
        label: 'e1) couponUsages/{id} (isolado)',
        path: usagePath,
        operation: 'create',
        status: 'PERMITIDO',
        errorCode: 'ok',
        fieldNames: extractFieldNames(usagePayload),
        probableRuleConditions: [],
      });
    } catch (err) {
      pushRow({
        stepId: 'isolated_coupon_usage',
        label: 'e1) couponUsages/{id} (isolado)',
        path: usagePath,
        operation: 'create',
        status: 'NEGADO',
        errorCode: extractErrorCode(err),
        fieldNames: extractFieldNames(usagePayload),
        probableRuleConditions: analyzeRuleConditions({
          target: 'coupon_usage',
          payload: usagePayload,
          docId: diagUsageId,
          authState,
          isolated: true,
        }),
      });
    }

    const couponPath = `coupons/${context.couponUpdate.couponId}`;
    const couponRef = doc(db, 'coupons', context.couponUpdate.couponId);
    try {
      const cSnap = await getDoc(couponRef);
      if (cSnap.exists()) {
        const currentUsed = Number(cSnap.data()?.usedCount || 0);
        const updPayload = { usedCount: currentUsed + 1, updatedAt: serverTimestamp() };
        try {
          await updateDoc(couponRef, updPayload);
          // Immediately revert usedCount
          await updateDoc(couponRef, { usedCount: currentUsed, updatedAt: serverTimestamp() }).catch(
            () => {}
          );
          pushRow({
            stepId: 'isolated_coupon_update',
            label: 'e2) coupons/{id} (update +1 / revert)',
            path: couponPath,
            operation: 'update',
            status: 'PERMITIDO',
            errorCode: 'ok',
            fieldNames: extractFieldNames(updPayload),
            probableRuleConditions: [],
          });
        } catch (updErr) {
          pushRow({
            stepId: 'isolated_coupon_update',
            label: 'e2) coupons/{id} (update +1)',
            path: couponPath,
            operation: 'update',
            status: 'NEGADO',
            errorCode: extractErrorCode(updErr),
            fieldNames: extractFieldNames(updPayload),
            probableRuleConditions: analyzeRuleConditions({
              target: 'coupon_update',
              payload: updPayload,
              docId: context.couponUpdate.couponId,
              authState,
              isolated: true,
            }),
          });
        }
      }
    } catch (err) {
      pushRow({
        stepId: 'isolated_coupon_update',
        label: 'e2) coupons/{id} (get)',
        path: couponPath,
        operation: 'get',
        status: 'NEGADO',
        errorCode: extractErrorCode(err),
        fieldNames: ['usedCount', 'updatedAt'],
        probableRuleConditions: ['coupons.get negado para este cupom.'],
      });
    }
  } else {
    pushRow({
      stepId: 'isolated_coupon_usage',
      label: 'e) couponUsages/{id} + coupons/{id}',
      path: 'coupons/* (sem cupom no pedido)',
      operation: 'create',
      status: 'IGNORADO',
      errorCode: 'n/a',
      fieldNames: [],
      probableRuleConditions: [],
    });
  }

  // STEP F: users/{uid}/addresses/{diagAddrId} (if address exists and user is signed in)
  const privateAddr = context.privatePayload.address as Record<string, unknown> | undefined;
  const addrSource = context.addressPayload || privateAddr;
  if (addrSource && authState.uid) {
    const addrPath = `users/${authState.uid}/addresses/${diagAddrId}`;
    const addrPayload: Record<string, unknown> = {
      id: diagAddrId,
      uid: authState.uid,
      label: 'Diag Teste',
      cep: String(addrSource.cep || '01413-000'),
      street: String(addrSource.street || 'Rua Teste'),
      number: String(addrSource.number || '100'),
      neighborhood: String(addrSource.neighborhood || 'Centro'),
      city: String(addrSource.city || 'São Paulo'),
      state: String(addrSource.state || 'SP').slice(0, 4),
      ...(addrSource.cityId ? { cityId: String(addrSource.cityId).slice(0, 16) } : {}),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    try {
      await setDoc(doc(db, 'users', authState.uid, 'addresses', diagAddrId), addrPayload);
      createdPathsToClean.push(addrPath);
      pushRow({
        stepId: 'isolated_address',
        label: 'f) users/{uid}/addresses/{id} (isolado)',
        path: addrPath,
        operation: 'create',
        status: 'PERMITIDO',
        errorCode: 'ok',
        fieldNames: extractFieldNames(addrPayload),
        probableRuleConditions: [],
      });
    } catch (err) {
      pushRow({
        stepId: 'isolated_address',
        label: 'f) users/{uid}/addresses/{id} (isolado)',
        path: addrPath,
        operation: 'create',
        status: 'NEGADO',
        errorCode: extractErrorCode(err),
        fieldNames: extractFieldNames(addrPayload),
        probableRuleConditions: analyzeRuleConditions({
          target: 'address',
          payload: addrPayload,
          docId: diagAddrId,
          authState,
          isolated: true,
        }),
      });
    }
  } else {
    pushRow({
      stepId: 'isolated_address',
      label: 'f) users/{uid}/addresses/{id}',
      path: 'users/{uid}/addresses/* (retirada / sem endereço)',
      operation: 'create',
      status: 'IGNORADO',
      errorCode: 'n/a',
      fieldNames: [],
      probableRuleConditions: [],
    });
  }

  // STEP G: Full atomic transaction probe with `diag_*` IDs (satisfies existsAfter/getAfter cross-doc rules)
  const txOrderPath = `orders/${diagOrderId}`;
  const txPrivPath = `orders/${diagOrderId}/private/customer`;
  const txIdempPath = `orderIdempotency/${diagIdempKey}`;
  try {
    await runTransaction(db, async (tx) => {
      const tsNow = serverTimestamp();
      const txOrder = replaceTimestampSentinels(baseOrderPayload, tsNow);
      const txPriv = replaceTimestampSentinels(basePrivatePayload, tsNow);
      const txIdemp = replaceTimestampSentinels(baseIdempPayload, tsNow);

      if (context.orderSource === 'web' && context.rateLimitWrites) {
        const uidRlId = context.rateLimitWrites.uid.docId;
        const phoneRlId = context.rateLimitWrites.phone.docId;
        const uidRlRef = doc(db, 'orderRateLimits', uidRlId);
        const phoneRlRef = doc(db, 'orderRateLimits', phoneRlId);
        const [uidSnap, phoneSnap] = await Promise.all([tx.get(uidRlRef), tx.get(phoneRlRef)]);
        if (!uidSnap.exists()) {
          tx.set(uidRlRef, {
            id: uidRlId,
            scope: 'device',
            windowStart: tsNow,
            unconfirmedCount: 1,
            lastOrderId: diagOrderId,
            updatedAt: tsNow,
          });
          createdPathsToClean.push(`orderRateLimits/${uidRlId}`);
        } else {
          const prevCount = Number(uidSnap.data()?.unconfirmedCount || 0);
          tx.update(uidRlRef, {
            unconfirmedCount: Math.min(3, prevCount + 1),
            lastOrderId: diagOrderId,
            updatedAt: tsNow,
          });
        }
        if (!phoneSnap.exists()) {
          tx.set(phoneRlRef, {
            id: phoneRlId,
            scope: 'phone',
            windowStart: tsNow,
            unconfirmedCount: 1,
            lastOrderId: diagOrderId,
            updatedAt: tsNow,
          });
          createdPathsToClean.push(`orderRateLimits/${phoneRlId}`);
        } else {
          const prevCount = Number(phoneSnap.data()?.unconfirmedCount || 0);
          tx.update(phoneRlRef, {
            unconfirmedCount: Math.min(3, prevCount + 1),
            lastOrderId: diagOrderId,
            updatedAt: tsNow,
          });
        }
      }

      tx.set(doc(db, 'orders', diagOrderId), txOrder);
      tx.set(doc(db, 'orders', diagOrderId, 'private', 'customer'), txPriv);
      tx.set(doc(db, 'orderIdempotency', diagIdempKey), txIdemp);
    });
    createdPathsToClean.push(txPrivPath, txOrderPath, txIdempPath);
    pushRow({
      stepId: 'atomic_transaction_probe',
      label: 'g) Transação atômica completa (diag_*)',
      path: `${txOrderPath} + private/customer + ${txIdempPath}`,
      operation: 'transaction',
      status: 'PERMITIDO',
      errorCode: 'ok',
      fieldNames: extractFieldNames(baseOrderPayload),
      probableRuleConditions: [],
    });
  } catch (err) {
    pushRow({
      stepId: 'atomic_transaction_probe',
      label: 'g) Transação atômica completa (diag_*)',
      path: `${txOrderPath} + private/customer + ${txIdempPath}`,
      operation: 'transaction',
      status: 'NEGADO',
      errorCode: extractErrorCode(err),
      fieldNames: extractFieldNames(baseOrderPayload),
      probableRuleConditions: analyzeRuleConditions({
        target: 'atomic_tx',
        payload: baseOrderPayload,
        docId: diagOrderId,
        authState,
        isolated: false,
        orderSource: context.orderSource,
      }),
    });
  }

  // Automatic Cleanup of all created diag_* documents (reverse order)
  const removed: string[] = [];
  const failed: { path: string; error: string }[] = [];
  const uniqueCleanPaths = Array.from(new Set(createdPathsToClean)).reverse();
  for (const docPath of uniqueCleanPaths) {
    // Never delete storeCounters unless this diagnostic run itself created it from scratch
    if (docPath === counterPath && !counterCreatedByDiag) continue;
    try {
      const segments = docPath.split('/');
      await deleteDoc(doc(db, segments[0], ...segments.slice(1)));
      removed.push(docPath);
    } catch (cleanErr) {
      failed.push({ path: docPath, error: extractErrorMessage(cleanErr) });
    }
  }

  // Optional Firebase Rules API (firebaserules testRuleset) via Master Cloud Function
  let rulesApiReport: RulesApiReport | undefined;
  if (params.callRulesTestApi) {
    try {
      const functions = getFunctions(app);
      const fn = httpsCallable<
        {
          storeId: string;
          orderSource: 'web' | 'manual';
          orderFieldNames: string[];
          customerId: string;
          hasPhoneHash: boolean;
        },
        RulesApiReport
      >(functions, 'diagnoseOrderRules');
      const res = await fn({
        storeId: context.storeId,
        orderSource: context.orderSource,
        orderFieldNames: extractFieldNames(baseOrderPayload),
        customerId: diagCustomerId,
        hasPhoneHash: Boolean(baseOrderPayload.customerPhoneHash),
      });
      rulesApiReport = res.data;
      if (rulesApiReport?.steps) {
        for (const apiStep of rulesApiReport.steps) {
          const matchRow = rows.find((r) => r.stepId === apiStep.stepId);
          if (matchRow && apiStep.exactLine) {
            matchRow.exactRuleLine = `L${apiStep.exactLine}${apiStep.exactColumn ? `:${apiStep.exactColumn}` : ''}${apiStep.expression ? ` (${apiStep.expression})` : ''}`;
          }
        }
      }
    } catch (apiErr) {
      rulesApiReport = {
        available: false,
        error: extractErrorMessage(apiErr),
      };
    }
  }

  return {
    ranAt: new Date().toISOString(),
    storeId: context.storeId,
    orderSource: context.orderSource,
    uid: authState.uid,
    isAnonymous: authState.isAnonymous,
    emailVerified: authState.emailVerified,
    role: authState.role,
    rows,
    cleanup: {
      attempted: uniqueCleanPaths.length,
      removed,
      failed,
    },
    ...(rulesApiReport ? { rulesApiReport } : {}),
  };
}
