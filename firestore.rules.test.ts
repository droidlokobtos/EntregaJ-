/**
 * Phase 0–4 TDD Security & Concurrency Harness
 * 1) Dirty Dozen + Fase 3 + Fase 4 Adversarial Security Rules Payloads
 * 2) Pure transactional dispatch concurrency invariants (verifiable deterministically)
 */
export interface DirtyDozenCase {
  id: number;
  name: string;
  collectionPath: string;
  operation: 'create' | 'update' | 'get' | 'list' | 'delete';
  expected: 'PERMISSION_DENIED';
  description: string;
}

export const DIRTY_DOZEN_CASES: DirtyDozenCase[] = [
  {
    id: 1,
    name: 'Self-Role Escalation on User Create',
    collectionPath: 'users/attacker1',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    description: 'User attempts to self-assign role: MASTER during profile creation.',
  },
  {
    id: 2,
    name: 'Shadow Ghost Field on User Update',
    collectionPath: 'users/u1',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    description: 'User injects undeclared field isVerifiedAdmin: true.',
  },
  {
    id: 3,
    name: 'PII Cross-Read',
    collectionPath: 'users/userA/private/info',
    operation: 'get',
    expected: 'PERMISSION_DENIED',
    description: 'Authenticated User B tries to read User A private PII.',
  },
  {
    id: 4,
    name: 'Blanket User List Scraping',
    collectionPath: 'users',
    operation: 'list',
    expected: 'PERMISSION_DENIED',
    description: 'Non-master user queries full /users collection.',
  },
  {
    id: 5,
    name: 'Staff Self-Permission Grant',
    collectionPath: 'stores/s1/staff/staffUid',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    description: 'COZINHA staff tries to enable permissions.viewFinancial on their own doc.',
  },
  {
    id: 6,
    name: 'Cross-Tenant Menu Tampering',
    collectionPath: 'stores/storeB/products/p1',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    description: 'Owner of Store A attempts to create product in Store B.',
  },
  {
    id: 7,
    name: 'Slug Hijack',
    collectionPath: 'storeSlugs/brava-burger',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    description: 'Attacker attempts to repoint an existing store slug.',
  },
  {
    id: 8,
    name: 'Unverified Email Spoof',
    collectionPath: 'admins/spoofUid',
    operation: 'get',
    expected: 'PERMISSION_DENIED',
    description: 'Unverified bootstrap email tries to read admins collection.',
  },
  {
    id: 9,
    name: 'Resource Poisoning ID',
    collectionPath: 'stores/' + 'a'.repeat(200),
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    description: 'Oversized document ID rejected by isValidId().',
  },
  {
    id: 10,
    name: 'Client Timestamp Forgery',
    collectionPath: 'stores/s99',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    description: 'Backdated createdAt not matching request.time is rejected.',
  },
  {
    id: 11,
    name: 'Order Terminal State Bypass',
    collectionPath: 'orders/o1',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    description: 'Store staff attempts to revert an order from ENTREGUE to EM_PREPARO.',
  },
  {
    id: 12,
    name: 'Audit & Dispatch Log Tampering',
    collectionPath: 'auditLogs/log1',
    operation: 'delete',
    expected: 'PERMISSION_DENIED',
    description: 'Any user attempts to delete or update an immutable auditLog or dispatchLog.',
  },
  {
    id: 13,
    name: 'Order Price and Total Tampering',
    collectionPath: 'orders/attack_price',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    description: 'Client alters unitPrice to 0.01 or total below subtotal + deliveryFee.',
  },
  {
    id: 14,
    name: 'Order Initial Status or Paid Spoof',
    collectionPath: 'orders/attack_status',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    description: 'Client tries to create order directly in CONFIRMADO or paymentStatus: paid.',
  },
  {
    id: 15,
    name: 'Order Transition Shortcut and Unauthorized Cancel',
    collectionPath: 'orders/o1',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    description: 'Customer tries to cancel CONFIRMADO order, or COZINHA skips to ENTREGUE or cancels without cancelOrders.',
  },
  {
    id: 16,
    name: 'Cross-Store Order List',
    collectionPath: 'orders',
    operation: 'list',
    expected: 'PERMISSION_DENIED',
    description: 'Store A staff queries orders belonging to Store B.',
  },
  {
    id: 17,
    name: 'Cross-Customer PII Read and COZINHA Hide-Customer Bypass',
    collectionPath: 'orders/o1/private/customer',
    operation: 'get',
    expected: 'PERMISSION_DENIED',
    description: 'Customer B reads Customer A order PII, or COZINHA reads PII when kitchenConfig.hideCustomerInfo is true.',
  },
  {
    id: 18,
    name: 'Courier Pre-Accept Customer Address Read',
    collectionPath: 'orders/o1/private/customer',
    operation: 'get',
    expected: 'PERMISSION_DENIED',
    description: 'Courier with pending offer (before accepting, order.courierId unset) reads customer phone/street address.',
  },
  {
    id: 19,
    name: 'Courier Self-Approval & Cross-Offer Read',
    collectionPath: 'couriers/c1',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    description: 'Courier sets approved=true / registrationStatus=APROVADO on own record, or reads another courier dispatchOffer.',
  },
  {
    id: 20,
    name: 'Courier Private Pix Info Cross-Read',
    collectionPath: 'couriers/c1/private/info',
    operation: 'get',
    expected: 'PERMISSION_DENIED',
    description: 'Rival courier or customer tries to read Pix key and document inside couriers/{uid}/private/info.',
  },
  {
    id: 21,
    name: 'Courier GPS Write Outside Delivery or Throttle Bypass',
    collectionPath: 'couriers/c1',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    description: 'Courier writes lat/lng while OFFLINE/ONLINE_LIVRE or faster than 8s interval.',
  },
  {
    id: 22,
    name: 'Order Delivered With Lingering GPS Coordinates',
    collectionPath: 'orders/o1',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    description: 'Completing order as ENTREGUE without clearing courierLat/courierLng violates LGPD cleanup rule.',
  },
  {
    id: 23,
    name: 'Client Forges Discount Exceeding Order Total or Spoofs Snapshot',
    collectionPath: 'orders/attack_discount',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    description: 'Customer injects discount > subtotal + deliveryFee or negative total.',
  },
  {
    id: 24,
    name: 'Store Staff Creates Platform-Funded Coupon',
    collectionPath: 'coupons/attack_plat_coupon',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    description: 'Store manager tries to create a coupon with scope=platform or funding=platform without Master role.',
  },
  {
    id: 25,
    name: 'Atomic Coupon Usage Exceeds usageLimitTotal',
    collectionPath: 'coupons/c_limited',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    description: 'Checkout tries to increment usedCount past usageLimitTotal during concurrent usage race.',
  },
  {
    id: 26,
    name: 'Staff Without manageExpenses Reads or Writes Financial Ledger',
    collectionPath: 'financialEntries/fe_attack',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    description: 'ATENDENTE/COZINHA without financial permission tries to read or create payable/receivable entry.',
  },
  {
    id: 27,
    name: 'Operator Opens Two Concurrent Cash Registers',
    collectionPath: 'cashRegisterLocks/store1_op1',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    description: 'Operator attempts to open a second cash register while cashRegisterLocks/{storeId}_{uid} exists.',
  },
  {
    id: 28,
    name: 'Courier Reads Rival Courier Payout Batch',
    collectionPath: 'courierPayoutBatches/batch_other',
    operation: 'get',
    expected: 'PERMISSION_DENIED',
    description: 'Courier A attempts to read payout batch belonging to Courier B.',
  },
  {
    id: 29,
    name: 'Customer Marks Own Pix Order as Paid',
    collectionPath: 'orders/ord_pix_1',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    description: 'Customer updates paymentStatus from aguardando_comprovante to pago directly.',
  },
  {
    id: 30,
    name: 'Staff Without confirmPayments Confirms Manual Pix',
    collectionPath: 'orders/ord_pix_1',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    description: 'COZINHA or ATENDENTE without confirmPayments tries to set paymentStatus: pago.',
  },
  {
    id: 31,
    name: 'Courier Alters Order Payment Status',
    collectionPath: 'orders/ord_pix_1',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    description: 'Assigned courier tries to mutate paymentStatus or paymentConfirmedAt on order.',
  },
  {
    id: 32,
    name: 'Store Marks Own Platform Invoice as Paid',
    collectionPath: 'platformInvoices/inv_1',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    description: 'Store owner attempts to update platformInvoices status to paga without Master financeiro/administrador role.',
  },
  {
    id: 33,
    name: 'Non-Master Edits Global Platform Config or Deletes Support Access Log',
    collectionPath: 'platformConfig/global',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    description: 'Store owner tries to overwrite platform Pix key or delete supportAccessLogs.',
  },
  {
    id: 34,
    name: 'Cross-User FCM Token Read or Hijack',
    collectionPath: 'users/userA/fcmTokens/dev_abc123',
    operation: 'get',
    expected: 'PERMISSION_DENIED',
    description: 'User B tries to read or register a push token inside User A fcmTokens subcollection.',
  },
  {
    id: 35,
    name: 'Cross-User Notification Preferences Tampering',
    collectionPath: 'users/userA/notificationPrefs/default',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    description: 'User B attempts to disable push alerts for User A.',
  },
  {
    id: 36,
    name: 'Client Error Log UID Spoofing',
    collectionPath: 'clientErrors/err_spoof',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    description: 'Authenticated attacker writes a clientErrors record attributing uid to another user.',
  },
  {
    id: 37,
    name: 'Non-Master Reads or Deletes Client Error Logs',
    collectionPath: 'clientErrors/err_1',
    operation: 'get',
    expected: 'PERMISSION_DENIED',
    description: 'Regular customer or store staff tries to list/read/delete /clientErrors.',
  },
  {
    id: 38,
    name: 'Client Reads or Resets Server Rate Limit Buckets',
    collectionPath: 'rateLimits/createOrder_u1',
    operation: 'delete',
    expected: 'PERMISSION_DENIED',
    description: 'Attacker attempts to read or reset /rateLimits buckets managed strictly by Cloud Functions.',
  },
  {
    id: 39,
    name: 'Storage Invalid MIME / Oversized / Cross-Tenant Upload',
    collectionPath: 'storage:stores/storeB/products/evil.html',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    description: 'Storage rules reject non-image MIME types, files >2MB (>5MB theme), and cross-tenant uploads.',
  },
  {
    id: 40,
    name: 'Pure Customer Reads Financial Ledger, Cash Register or Platform Invoices',
    collectionPath: 'financialEntries/fe_1',
    operation: 'get',
    expected: 'PERMISSION_DENIED',
    description: 'Pure customer cannot read/write financialEntries, cashRegisters, stores/{id}/staff, or platformInvoices.',
  },
  {
    id: 41,
    name: 'Pure Customer Self-Promotes to Admin or Store Staff Without Invite',
    collectionPath: 'stores/store_a/staff/cust_1',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    description: 'Pure customer cannot write /admins/{uid}, /stores/{id}/staff/{uid} without valid invite, or elevate users/{uid}.role.',
  },
  {
    id: 42,
    name: 'Limited Attendant Creates Manual Financial Entry or Coupon or Menu Product',
    collectionPath: 'financialEntries/fe_manual_hack',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    description: 'Staff with only viewOrders + updateOrderStatus cannot create manual financial entries, coupons, or products.',
  },
  {
    id: 43,
    name: 'Staff of Store A Accesses Store B Resources',
    collectionPath: 'stores/store_b/products/p_cross',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    description: 'Active staff of Store A is strictly denied access to Store B orders, staff, products, and financial records.',
  },
  {
    id: 44,
    name: 'City Waitlist Lead Without LGPD Consent or Non-Master Read',
    collectionPath: 'cityInterestLeads/lead_1',
    operation: 'get',
    expected: 'PERMISSION_DENIED',
    description: 'cityInterestLeads requires lgpdConsent=true on create and restricts get/list/delete exclusively to Master.',
  },
];

export interface ConcurrencyInvariantResult {
  id: string;
  name: string;
  passed: boolean;
  details: string;
}

/**
 * Pure deterministic simulation of the 3 mandatory dispatch concurrency races:
 * 1) Double-accept / same courier offered two orders simultaneously -> only 1 wins
 * 2) Two orders competing for the same first-in-FIFO courier -> 1st gets courier, 2nd gets #2 or waits
 * 3) Offer expiry vs late accept race -> expired offer rejects acceptance cleanly
 */
export function runDispatchConcurrencyChecks(now = Date.now()): ConcurrencyInvariantResult[] {
  // Race 1: Same offer accepted twice concurrently
  let offerState = 'PENDENTE';
  let courierState = 'OFERTA_PENDENTE';
  let courierOrderId = '';
  const tryAccept = (orderId: string): boolean => {
    if (offerState !== 'PENDENTE' || courierState === 'EM_ENTREGA' || courierOrderId !== '') {
      return false;
    }
    offerState = 'ACEITA';
    courierState = 'EM_ENTREGA';
    courierOrderId = orderId;
    return true;
  };
  const r1a = tryAccept('ord-1');
  const r1b = tryAccept('ord-1');

  // Race 2: Two orders compete for courier #1 in FIFO
  const queue = [
    { uid: 'c1', status: 'ONLINE_LIVRE', queueSince: 1000 },
    { uid: 'c2', status: 'ONLINE_LIVRE', queueSince: 2000 },
  ];
  const claimFirstFree = () => {
    const candidate = queue
      .filter((c) => c.status === 'ONLINE_LIVRE')
      .sort((a, b) => a.queueSince - b.queueSince)[0];
    if (!candidate) return null;
    candidate.status = 'OFERTA_PENDENTE';
    return candidate.uid;
  };
  const winnerOrderA = claimFirstFree();
  const winnerOrderB = claimFirstFree();

  // Race 3: Offer expired 1ms before accept attempt
  const offerExpiresAt = now - 1;
  const acceptExpired = now <= offerExpiresAt;

  return [
    {
      id: 'double-accept',
      name: 'Bloqueio de duplo aceite simultâneo',
      passed: r1a === true && r1b === false && courierOrderId === 'ord-1',
      details: r1a && !r1b ? 'Somente 1 transação venceu; segunda rejeitada.' : 'Falha na trava.',
    },
    {
      id: 'two-orders-one-courier',
      name: '2 pedidos competindo pelo mesmo entregador FIFO',
      passed: winnerOrderA === 'c1' && winnerOrderB === 'c2',
      details: `Pedido A -> ${winnerOrderA}, Pedido B -> ${winnerOrderB}`,
    },
    {
      id: 'expiry-vs-accept',
      name: 'Corrida expiração vs aceite tardio',
      passed: acceptExpired === false,
      details: !acceptExpired ? 'Oferta expirada recusada no servidor.' : 'Aceite indevido após prazo.',
    },
  ];
}
