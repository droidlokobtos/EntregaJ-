import {
  collection,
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
  writeBatch,
} from 'firebase/firestore';
import { db } from './firebase';
import { getOrderEffectiveMillis } from './financialService';
import {
  buildMonthlySubscriptionInvoice,
  DAY_MS,
  DEFAULT_PLATFORM_GLOBAL_CONFIG,
  evaluateDelinquencyRuler,
  isStoreExempt,
  isStoreInActiveTrial,
} from './subscriptionEngine';
import { normalizePaymentMethod, normalizePaymentStatus } from './pixPaymentService';
import { sanitizeText } from './validators';
import {
  buildServedCityIds,
  inferStoreCityFromLegacy,
  isStoreMissingCity,
} from './cities';
import {
  CityInterestLead,
  MasterAdminMember,
  MasterAdminPermissions,
  MasterAdminRole,
  Order,
  PlatformGlobalConfig,
  PlatformInvoice,
  Store,
  StoreSubscriptionConditions,
  StoreSubscriptionStatus,
  SupportAccessLog,
  SupportTicket,
  SupportTicketStatus,
  SupportTicketType,
} from '../types/domain';

export const MASTER_ROLE_PERMISSIONS: Record<MasterAdminRole, MasterAdminPermissions> = {
  administrador: {
    manageStores: true,
    managePlansAndBilling: true,
    manageMarketplace: true,
    manageSupport: true,
    manageGlobalConfig: true,
    manageMasterTeam: true,
    viewAudit: true,
  },
  financeiro: {
    manageStores: false,
    managePlansAndBilling: true,
    manageMarketplace: false,
    manageSupport: false,
    manageGlobalConfig: false,
    manageMasterTeam: false,
    viewAudit: true,
  },
  suporte: {
    manageStores: true,
    managePlansAndBilling: false,
    manageMarketplace: true,
    manageSupport: true,
    manageGlobalConfig: false,
    manageMasterTeam: false,
    viewAudit: true,
  },
};

export async function getPlatformGlobalConfig(): Promise<PlatformGlobalConfig> {
  try {
    const snap = await getDoc(doc(db, 'platformConfig', 'global'));
    if (snap.exists()) {
      return {
        ...DEFAULT_PLATFORM_GLOBAL_CONFIG,
        ...(snap.data() as Partial<PlatformGlobalConfig>),
        featureFlags: {
          ...DEFAULT_PLATFORM_GLOBAL_CONFIG.featureFlags,
          ...((snap.data() as Partial<PlatformGlobalConfig>).featureFlags || {}),
        },
      };
    }
  } catch {
    // fallback to defaults
  }
  return DEFAULT_PLATFORM_GLOBAL_CONFIG;
}

export async function savePlatformGlobalConfig(
  config: PlatformGlobalConfig,
  actorUid: string,
  actorName: string
): Promise<void> {
  await setDoc(
    doc(db, 'platformConfig', 'global'),
    {
      ...config,
      id: 'global',
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );

  const auditRef = doc(collection(db, 'auditLogs'));
  await setDoc(auditRef, {
    id: auditRef.id,
    actorUid,
    actorName,
    action: 'PLATFORM_GLOBAL_CONFIG_UPDATED',
    targetCollection: 'platformConfig',
    targetId: 'global',
    details: `Configurações globais da plataforma atualizadas (versão legal ${config.legalTermsVersion})`,
    createdAt: serverTimestamp(),
  });
}

export async function listPlatformInvoices(storeId?: string): Promise<PlatformInvoice[]> {
  const q = storeId
    ? query(
        collection(db, 'platformInvoices'),
        where('storeId', '==', storeId),
        limit(100)
      )
    : query(collection(db, 'platformInvoices'), orderBy('dueAt', 'desc'), limit(200));

  const snap = await getDocs(q);
  return snap.docs
    .map((d) => d.data() as PlatformInvoice)
    .sort((a, b) => (b.dueAt || 0) - (a.dueAt || 0));
}

/**
 * Generates a monthly manual Pix subscription invoice (flat fee, custom store price, or exempt/trial).
 * Zero commission and zero per-order fee.
 */
export async function generateStoreManualInvoice(params: {
  store: Store;
  periodKey: string; // YYYY-MM
  dueDate?: string; // optional override YYYY-MM-DD
  orders?: Order[];
  globalConfig?: PlatformGlobalConfig;
  actorUid: string;
  actorName: string;
}): Promise<PlatformInvoice> {
  const cfg = params.globalConfig || (await getPlatformGlobalConfig());
  const periodOrders = (params.orders || []).filter((o) => {
    if (o.storeId !== params.store.id || o.status === 'CANCELADO') return false;
    const dt = new Date(getOrderEffectiveMillis(o));
    const key = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
    return key === params.periodKey;
  });

  const invoice = buildMonthlySubscriptionInvoice({
    store: params.store,
    periodKey: params.periodKey,
    dueDate: params.dueDate,
    globalConfig: cfg,
    orderCount: periodOrders.length,
    actorUid: params.actorUid,
  });

  await setDoc(doc(db, 'platformInvoices', invoice.id), {
    ...invoice,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  const auditRef = doc(collection(db, 'auditLogs'));
  await setDoc(auditRef, {
    id: auditRef.id,
    actorUid: params.actorUid,
    actorName: params.actorName,
    action: 'PLATFORM_INVOICE_GENERATED',
    targetCollection: 'platformInvoices',
    targetId: invoice.id,
    storeId: params.store.id,
    details: `Fatura mensal ${params.periodKey} (${invoice.status}) gerada para ${params.store.name}`,
    after: {
      amountCents: invoice.amountCents,
      status: invoice.status,
      priceLabel: invoice.priceLabel || 'Mensalidade única',
      dueDate: invoice.dueDate,
    },
    createdAt: serverTimestamp(),
  });

  return invoice;
}

/**
 * Store notifies Master that Pix proof was sent via WhatsApp (advisory only).
 */
export async function notifyInvoiceProofSent(invoiceId: string): Promise<void> {
  await updateDoc(doc(db, 'platformInvoices', invoiceId), {
    proofNotifiedAt: Date.now(),
    updatedAt: serverTimestamp(),
  });
}

/**
 * Master manually confirms invoice receipt -> immediately marks invoice 'paga',
 * unlocks store subscriptionStatus -> 'active' and status -> 'active', and writes auditLog.
 */
export async function confirmPlatformInvoicePayment(params: {
  invoiceId: string;
  actorUid: string;
  actorName: string;
  note?: string;
}): Promise<void> {
  const cleanNote = params.note ? sanitizeText(params.note, 200) : '';
  const now = Date.now();
  const invRef = doc(db, 'platformInvoices', params.invoiceId);

  await runTransaction(db, async (tx) => {
    const invSnap = await tx.get(invRef);
    if (!invSnap.exists()) throw new Error('Fatura não encontrada.');
    const inv = invSnap.data() as PlatformInvoice;
    if (inv.status === 'paga') throw new Error('Esta fatura já foi confirmada como paga.');

    const storeRef = doc(db, 'stores', inv.storeId);
    const storeSnap = await tx.get(storeRef);

    tx.update(invRef, {
      status: 'paga',
      paidAt: now,
      confirmedByUid: params.actorUid,
      confirmedByName: params.actorName,
      ...(cleanNote ? { confirmationNote: cleanNote } : {}),
      updatedAt: serverTimestamp(),
    });

    if (storeSnap.exists()) {
      const storeData = storeSnap.data() as Store;
      const shouldUnblock =
        storeData.status === 'blocked' ||
        storeData.subscriptionStatus === 'blocked' ||
        storeData.subscriptionStatus === 'grace_period';
      if (shouldUnblock) {
        tx.update(storeRef, {
          status: storeData.status === 'blocked' ? 'active' : storeData.status,
          subscriptionStatus: 'active',
          overdueDays: 0,
          updatedAt: serverTimestamp(),
        });
      }
    }

    const auditRef = doc(collection(db, 'auditLogs'));
    tx.set(auditRef, {
      id: auditRef.id,
      actorUid: params.actorUid,
      actorName: params.actorName,
      action: 'PLATFORM_INVOICE_PAID',
      targetCollection: 'platformInvoices',
      targetId: params.invoiceId,
      storeId: inv.storeId,
      details: `Pagamento Pix da mensalidade ${inv.periodKey} confirmado manualmente pelo Master (${inv.storeName})`,
      before: { status: inv.status },
      after: { status: 'paga', paidAt: now, note: cleanNote || null },
      reason: cleanNote || 'Confirmado no extrato Pix da plataforma',
      createdAt: serverTimestamp(),
    });
  });
}

/**
 * Runs configurable delinquency ruler across all stores based on open/overdue invoices.
 */
export async function applyDelinquencyRulerToStores(params: {
  stores: Store[];
  invoices: PlatformInvoice[];
  config: PlatformGlobalConfig;
  actorUid: string;
  actorName: string;
}): Promise<number> {
  let updated = 0;
  const now = Date.now();
  for (const store of params.stores) {
    const exempt = isStoreExempt(store, now);
    const trial = isStoreInActiveTrial(store, now);

    const openInvoices = params.invoices.filter(
      (i) => i.storeId === store.id && (i.status === 'aberta' || i.status === 'vencida')
    );

    // Mark past-due open invoices as 'vencida'
    for (const inv of openInvoices) {
      if (inv.status === 'aberta' && inv.dueAt < now) {
        await updateDoc(doc(db, 'platformInvoices', inv.id), {
          status: 'vencida',
          updatedAt: serverTimestamp(),
        });
      }
    }

    const overdueInvoices = openInvoices.filter((i) => i.dueAt < now);
    const oldestDue =
      overdueInvoices.length > 0 ? Math.min(...overdueInvoices.map((i) => i.dueAt)) : undefined;

    const evalRes = evaluateDelinquencyRuler({
      oldestOpenDueAt: oldestDue,
      isExempt: exempt,
      isTrial: trial,
      nowMs: now,
      notifyBeforeDays: params.config.delinquencyNotifyBeforeDays,
      graceDays: params.config.delinquencyGraceDays,
      blockDays: params.config.delinquencyBlockDays,
    });

    if (
      store.subscriptionStatus !== evalRes.recommendedStatus ||
      (store.overdueDays || 0) !== evalRes.overdueDays
    ) {
      await updateDoc(doc(db, 'stores', store.id), {
        subscriptionStatus: evalRes.recommendedStatus,
        overdueDays: evalRes.overdueDays,
        ...(oldestDue ? { delinquentSince: oldestDue } : {}),
        ...(evalRes.shouldBlockPublicStore ? { status: 'blocked', isOpen: false } : {}),
        updatedAt: serverTimestamp(),
      });

      const auditRef = doc(collection(db, 'auditLogs'));
      await setDoc(auditRef, {
        id: auditRef.id,
        actorUid: params.actorUid,
        actorName: params.actorName,
        action: 'DELINQUENCY_RULER_APPLIED',
        targetCollection: 'stores',
        targetId: store.id,
        storeId: store.id,
        details: `Régua de inadimplência aplicada em ${store.name}: ${evalRes.recommendedStatus} (${evalRes.overdueDays} dias em atraso)`,
        before: { subscriptionStatus: store.subscriptionStatus || 'active', status: store.status },
        after: {
          subscriptionStatus: evalRes.recommendedStatus,
          status: evalRes.shouldBlockPublicStore ? 'blocked' : store.status,
        },
        createdAt: serverTimestamp(),
      });
      updated++;
    }
  }
  return updated;
}

/**
 * Updates per-store subscription conditions (trial, custom price, exemption/courtesy,
 * billing day, billing start date) with full audit logging.
 */
export async function updateStoreSubscriptionConditions(params: {
  store: Store;
  conditions: StoreSubscriptionConditions;
  subscriptionStatus?: StoreSubscriptionStatus;
  reason?: string;
  actorUid: string;
  actorName: string;
}): Promise<void> {
  const c = params.conditions;
  if (c.isExempt && (!c.exemptReason || c.exemptReason.trim().length < 3)) {
    throw new Error('Informe o motivo da isenção/cortesia (mínimo 3 caracteres).');
  }

  const now = Date.now();
  const cleanSub: StoreSubscriptionConditions = {};
  if (typeof c.trialDays === 'number' && c.trialDays >= 0) {
    cleanSub.trialDays = Math.min(365, Math.round(c.trialDays));
  }
  if (typeof c.trialEndsAt === 'number' && c.trialEndsAt > 0) {
    cleanSub.trialEndsAt = c.trialEndsAt;
  } else if (typeof c.trialDays === 'number' && c.trialDays > 0 && params.subscriptionStatus === 'trial') {
    cleanSub.trialEndsAt = now + Math.round(c.trialDays) * DAY_MS;
  }
  if (c.billingStartDate && /^\d{4}-\d{2}-\d{2}$/.test(c.billingStartDate)) {
    cleanSub.billingStartDate = c.billingStartDate;
  }
  const billingDay = Math.min(28, Math.max(1, Math.round(c.billingDay || params.store.billingDay || 10)));
  cleanSub.billingDay = billingDay;

  if (typeof c.customPriceCents === 'number' && c.customPriceCents >= 0) {
    cleanSub.customPriceCents = Math.round(c.customPriceCents);
    if (c.customPriceLabel?.trim()) {
      cleanSub.customPriceLabel = sanitizeText(c.customPriceLabel, 80);
    }
    if (typeof c.customPriceMonths === 'number' && c.customPriceMonths > 0) {
      cleanSub.customPriceMonths = Math.min(60, Math.round(c.customPriceMonths));
      cleanSub.customPriceEndsAt =
        c.customPriceEndsAt && c.customPriceEndsAt > now
          ? c.customPriceEndsAt
          : now + cleanSub.customPriceMonths * 30 * DAY_MS;
    }
  }

  if (c.isExempt) {
    cleanSub.isExempt = true;
    cleanSub.exemptReason = sanitizeText(c.exemptReason || '', 200);
    if (typeof c.exemptUntil === 'number' && c.exemptUntil > now) {
      cleanSub.exemptUntil = c.exemptUntil;
    }
  } else {
    cleanSub.isExempt = false;
  }

  const nextStatus: StoreSubscriptionStatus = cleanSub.isExempt
    ? 'exempt'
    : params.subscriptionStatus ||
      (cleanSub.trialEndsAt && cleanSub.trialEndsAt > now ? 'trial' : 'active');

  await updateDoc(doc(db, 'stores', params.store.id), {
    subscription: cleanSub,
    subscriptionStatus: nextStatus,
    billingDay,
    commissionRate: 0,
    orderFixedFeeCents: 0,
    ...(cleanSub.trialEndsAt ? { trialEndsAt: cleanSub.trialEndsAt } : {}),
    ...(nextStatus === 'active' || nextStatus === 'exempt' || nextStatus === 'trial'
      ? {
          overdueDays: 0,
          ...(params.store.status === 'blocked' ? { status: 'active' } : {}),
        }
      : {}),
    updatedAt: serverTimestamp(),
  });

  const auditRef = doc(collection(db, 'auditLogs'));
  await setDoc(auditRef, {
    id: auditRef.id,
    actorUid: params.actorUid,
    actorName: params.actorName,
    action: 'STORE_SUBSCRIPTION_CONDITIONS_UPDATED',
    targetCollection: 'stores',
    targetId: params.store.id,
    storeId: params.store.id,
    details: `Condições de assinatura de ${params.store.name} atualizadas (status: ${nextStatus})`,
    before: {
      subscriptionStatus: params.store.subscriptionStatus || 'active',
      subscription: params.store.subscription || null,
    },
    after: {
      subscriptionStatus: nextStatus,
      subscription: cleanSub,
    },
    reason: sanitizeText(params.reason || cleanSub.exemptReason || 'Ajuste comercial Master', 240),
    createdAt: serverTimestamp(),
  });
}

// =========================================================================
// SUPPORT TICKETS & MASTER SUPPORT ACCESS WITH CONSENT
// =========================================================================

export async function listSupportTickets(): Promise<SupportTicket[]> {
  const snap = await getDocs(query(collection(db, 'supportTickets'), limit(150)));
  return snap.docs.map((d) => d.data() as SupportTicket);
}

export async function createSupportTicket(params: {
  type: SupportTicketType;
  priority: 'baixa' | 'media' | 'alta';
  reporterUid: string;
  reporterName: string;
  reporterRole: string;
  storeId?: string;
  storeName?: string;
  orderId?: string;
  courierId?: string;
  title: string;
  description: string;
}): Promise<SupportTicket> {
  const ref = doc(collection(db, 'supportTickets'));
  const ticket: SupportTicket = {
    id: ref.id,
    type: params.type,
    status: 'aberto',
    priority: params.priority,
    reporterUid: params.reporterUid,
    reporterName: sanitizeText(params.reporterName, 100),
    reporterRole: sanitizeText(params.reporterRole, 32),
    ...(params.storeId ? { storeId: params.storeId } : {}),
    ...(params.storeName ? { storeName: sanitizeText(params.storeName, 120) } : {}),
    ...(params.orderId ? { orderId: params.orderId } : {}),
    ...(params.courierId ? { courierId: params.courierId } : {}),
    title: sanitizeText(params.title, 140),
    description: sanitizeText(params.description, 800),
  };
  await setDoc(ref, {
    ...ticket,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  return ticket;
}

export async function updateSupportTicketStatus(params: {
  ticketId: string;
  status: SupportTicketStatus;
  resolutionNotes?: string;
  actorUid: string;
  actorName: string;
}): Promise<void> {
  const cleanNotes = params.resolutionNotes ? sanitizeText(params.resolutionNotes, 500) : '';
  await updateDoc(doc(db, 'supportTickets', params.ticketId), {
    status: params.status,
    ...(cleanNotes ? { resolutionNotes: cleanNotes } : {}),
    ...(params.status === 'resolvido' || params.status === 'arquivado'
      ? { resolvedByUid: params.actorUid, resolvedAt: Date.now() }
      : {}),
    updatedAt: serverTimestamp(),
  });

  const auditRef = doc(collection(db, 'auditLogs'));
  await setDoc(auditRef, {
    id: auditRef.id,
    actorUid: params.actorUid,
    actorName: params.actorName,
    action: 'SUPPORT_TICKET_UPDATED',
    targetCollection: 'supportTickets',
    targetId: params.ticketId,
    details: `Chamado #${params.ticketId.slice(-6)} atualizado para ${params.status}`,
    reason: cleanNotes || undefined,
    createdAt: serverTimestamp(),
  });
}

export async function recordMasterSupportAccess(params: {
  masterUid: string;
  masterName: string;
  store: Store;
  reason: string;
}): Promise<SupportAccessLog> {
  if (!params.store.supportAccessConsent) {
    throw new Error(
      'Esta loja ainda não concedeu consentimento para acesso de suporte. Peça ao proprietário para ativar "Autorizar acesso de suporte Master" em /painel.'
    );
  }
  const cleanReason = sanitizeText(params.reason, 240);
  if (cleanReason.length < 5) {
    throw new Error('Informe o motivo do acesso de suporte (mínimo 5 caracteres).');
  }
  const ref = doc(collection(db, 'supportAccessLogs'));
  const entry: SupportAccessLog = {
    id: ref.id,
    masterUid: params.masterUid,
    masterName: params.masterName,
    storeId: params.store.id,
    storeName: params.store.name,
    reason: cleanReason,
    consentGranted: true,
    startedAt: Date.now(),
  };
  await setDoc(ref, { ...entry, createdAt: serverTimestamp() });

  const auditRef = doc(collection(db, 'auditLogs'));
  await setDoc(auditRef, {
    id: auditRef.id,
    actorUid: params.masterUid,
    actorName: params.masterName,
    action: 'MASTER_SUPPORT_ACCESS',
    targetCollection: 'stores',
    targetId: params.store.id,
    storeId: params.store.id,
    details: `Acesso de suporte autorizado na loja ${params.store.name}`,
    reason: cleanReason,
    createdAt: serverTimestamp(),
  });

  return entry;
}

// =========================================================================
// MASTER INTERNAL TEAM PROFILES (suporte, financeiro, administrador)
// =========================================================================

export async function listMasterTeamMembers(): Promise<MasterAdminMember[]> {
  const snap = await getDocs(query(collection(db, 'admins'), limit(50)));
  return snap.docs.map((d) => {
    const data = d.data() as Partial<MasterAdminMember>;
    const role: MasterAdminRole = data.role || 'administrador';
    return {
      uid: d.id,
      name: data.name || data.email || d.id,
      email: data.email || '',
      role,
      permissions: data.permissions || MASTER_ROLE_PERMISSIONS[role],
      active: data.active !== false,
    };
  });
}

export async function saveMasterTeamMember(params: {
  uid: string;
  name: string;
  email: string;
  role: MasterAdminRole;
  active: boolean;
  actorUid: string;
  actorName: string;
}): Promise<void> {
  const cleanUid = params.uid.trim();
  if (!/^[a-zA-Z0-9_-]{3,128}$/.test(cleanUid)) {
    throw new Error('UID inválido para membro Master.');
  }
  const permissions = MASTER_ROLE_PERMISSIONS[params.role];
  await setDoc(
    doc(db, 'admins', cleanUid),
    {
      uid: cleanUid,
      name: sanitizeText(params.name, 100),
      email: sanitizeText(params.email, 160).toLowerCase(),
      role: params.role,
      permissions,
      active: params.active,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );

  const auditRef = doc(collection(db, 'auditLogs'));
  await setDoc(auditRef, {
    id: auditRef.id,
    actorUid: params.actorUid,
    actorName: params.actorName,
    action: 'MASTER_TEAM_MEMBER_SAVED',
    targetCollection: 'admins',
    targetId: cleanUid,
    details: `Membro Master ${params.name} definido como ${params.role} (${params.active ? 'ativo' : 'inativo'})`,
    createdAt: serverTimestamp(),
  });
}

/**
 * Migrates any legacy orders in Firestore from older phases (PIX / CARTAO_ENTREGA / removed methods / paid)
 * to the strict 3-method schema (PIX_MANUAL, DINHEIRO, CARTAO_NA_ENTREGA).
 */
export async function migrateLegacyOrdersPaymentMethods(
  actorUid: string,
  actorName: string
): Promise<number> {
  const snap = await getDocs(query(collection(db, 'orders'), limit(400)));
  const toMigrate = snap.docs.filter((d) => {
    const data = d.data() as { paymentMethod?: string; paymentStatus?: string };
    const validMethods = ['PIX_MANUAL', 'DINHEIRO', 'CARTAO_NA_ENTREGA'];
    const validStatuses = ['pending', 'aguardando_comprovante', 'pago', 'nao_pago', 'estornado'];
    return (
      !validMethods.includes(String(data.paymentMethod)) ||
      !validStatuses.includes(String(data.paymentStatus))
    );
  });

  if (toMigrate.length === 0) return 0;

  let migrated = 0;
  for (let i = 0; i < toMigrate.length; i += 200) {
    const chunk = toMigrate.slice(i, i + 200);
    const batch = writeBatch(db);
    for (const d of chunk) {
      const raw = d.data() as { paymentMethod?: string; paymentStatus?: string };
      const nextMethod = normalizePaymentMethod(raw.paymentMethod);
      const nextStatus =
        raw.paymentStatus === 'paid'
          ? 'pago'
          : !['pending', 'aguardando_comprovante', 'pago', 'nao_pago', 'estornado'].includes(
                String(raw.paymentStatus)
              )
            ? nextMethod === 'PIX_MANUAL'
              ? 'aguardando_comprovante'
              : 'pending'
            : normalizePaymentStatus(raw.paymentStatus);

      batch.update(d.ref, {
        paymentMethod: nextMethod,
        paymentStatus: nextStatus,
        updatedAt: serverTimestamp(),
      });
      migrated++;
    }
    await batch.commit();
  }

  const auditRef = doc(collection(db, 'auditLogs'));
  await setDoc(auditRef, {
    id: auditRef.id,
    actorUid,
    actorName,
    action: 'LEGACY_PAYMENT_MIGRATION',
    targetCollection: 'orders',
    targetId: 'batch_migration',
    details: `${migrated} pedido(s) antigos migrados para o padrão PIX_MANUAL / DINHEIRO / CARTAO_NA_ENTREGA.`,
    createdAt: serverTimestamp(),
  });

  return migrated;
}

// =========================================================================
// CITY WAITLIST / INTEREST LEADS & LEGACY STORE CITY MIGRATION
// =========================================================================

export async function submitCityInterestLead(params: {
  cityId: string;
  city: string;
  state: string;
  name: string;
  contact: string;
  lgpdConsent: boolean;
  uid?: string;
}): Promise<CityInterestLead> {
  if (!params.lgpdConsent) {
    throw new Error('É necessário marcar o consentimento LGPD para enviar seu interesse.');
  }
  const cleanName = sanitizeText(params.name, 100);
  const cleanContact = sanitizeText(params.contact, 120);
  if (cleanName.length < 2) {
    throw new Error('Informe seu nome (mínimo 2 caracteres).');
  }
  if (cleanContact.length < 5) {
    throw new Error('Informe um e-mail ou WhatsApp válido.');
  }

  const ref = doc(collection(db, 'cityInterestLeads'));
  const lead: CityInterestLead = {
    id: ref.id,
    cityId: params.cityId.trim(),
    city: sanitizeText(params.city, 80),
    state: params.state.trim().toUpperCase().slice(0, 2),
    name: cleanName,
    contact: cleanContact,
    lgpdConsent: true,
    ...(params.uid ? { uid: params.uid } : {}),
  };

  await setDoc(ref, {
    ...lead,
    createdAt: serverTimestamp(),
  });
  return lead;
}

export async function listCityInterestLeads(maxItems = 200): Promise<CityInterestLead[]> {
  const snap = await getDocs(
    query(collection(db, 'cityInterestLeads'), orderBy('createdAt', 'desc'), limit(maxItems))
  );
  return snap.docs.map((d) => d.data() as CityInterestLead);
}

export async function migrateStoresMissingCity(params: {
  stores: Store[];
  actorUid: string;
  actorName: string;
}): Promise<number> {
  const candidates = params.stores.filter((s) => isStoreMissingCity(s));
  if (candidates.length === 0) return 0;

  let migrated = 0;
  const batch = writeBatch(db);
  for (const s of candidates) {
    const inferred = inferStoreCityFromLegacy(s);
    if (!inferred) continue;
    batch.update(doc(db, 'stores', s.id), {
      city: inferred.city,
      state: inferred.state,
      cityId: inferred.cityId,
      servedCityIds: buildServedCityIds(inferred.cityId, s.servedCityIds),
      updatedAt: serverTimestamp(),
    });
    migrated++;
  }

  if (migrated === 0) return 0;
  await batch.commit();

  const auditRef = doc(collection(db, 'auditLogs'));
  await setDoc(auditRef, {
    id: auditRef.id,
    actorUid: params.actorUid,
    actorName: params.actorName,
    action: 'LEGACY_STORES_CITY_MIGRATION',
    targetCollection: 'stores',
    targetId: 'batch_city_migration',
    details: `${migrated} loja(s) migrada(s) automaticamente para cidade/UF/IBGE estruturados.`,
    createdAt: serverTimestamp(),
  });

  return migrated;
}

