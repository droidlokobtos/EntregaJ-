import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db } from './firebase';
import {
  buildServedCityIds,
  DEFAULT_PLATFORM_CITIES,
  isValidCityId,
} from './cities';
import { getDevE2EData } from './e2eHarness';
import { validateIbgeCityTriplet } from './ibgeCatalog';
import {
  computeMigratedStoreRadiusKm,
  DEFAULT_CITY_MAX_RADIUS_KM,
  HARD_PLATFORM_MAX_RADIUS_KM,
  MIN_STORE_RADIUS_KM,
} from './deliveryCalc';
import { reaisToCents } from './money';
import { sanitizeText } from './validators';
import {
  CityInterestLead,
  Courier,
  Order,
  PlatformCity,
  PlatformCityStatus,
  Store,
} from '../types/domain';

export interface CityMetricsSummary {
  cityId: string;
  activeStoresCount: number;
  totalStoresCount: number;
  waitlistCount: number;
  activeWaitlistCount: number;
  ordersCount: number;
  gmvCents: number;
  onlineCouriersCount: number;
}

/**
 * Fetches all cities managed in the Firestore `cities` collection.
 * Falls back gracefully to DEFAULT_PLATFORM_CITIES only when the collection is completely empty.
 */
export async function listPlatformCities(fallbackIfEmpty = true): Promise<PlatformCity[]> {
  try {
    const snap = await getDocs(query(collection(db, 'cities'), orderBy('name', 'asc'), limit(300)));
    if (snap.empty) {
      return fallbackIfEmpty ? [...DEFAULT_PLATFORM_CITIES] : [];
    }
    return snap.docs.map((d) => d.data() as PlatformCity);
  } catch {
    return fallbackIfEmpty ? [...DEFAULT_PLATFORM_CITIES] : [];
  }
}

export async function listActivePlatformCities(): Promise<PlatformCity[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'cities'), where('status', '==', 'ATIVA'), limit(200))
    );
    if (snap.empty) {
      const all = await listPlatformCities(true);
      return all.filter((c) => c.status === 'ATIVA').sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
    }
    return snap.docs
      .map((d) => d.data() as PlatformCity)
      .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  } catch {
    return DEFAULT_PLATFORM_CITIES.filter((c) => c.status === 'ATIVA');
  }
}

export async function getPlatformCity(cityId: string): Promise<PlatformCity | null> {
  if (!isValidCityId(cityId)) return null;
  try {
    const snap = await getDoc(doc(db, 'cities', cityId));
    if (snap.exists()) return snap.data() as PlatformCity;
  } catch {
    // ignore
  }
  return DEFAULT_PLATFORM_CITIES.find((c) => c.cityId === cityId) || null;
}

/**
 * Keeps `platformConfig/global.activeCityIds` and `servedCities` synchronized with `cities` collection
 * for backward compatibility with older components/queries.
 */
async function syncGlobalActiveCityIdsFromCollection(): Promise<void> {
  try {
    const snap = await getDocs(query(collection(db, 'cities'), limit(300)));
    if (snap.empty) return;
    const all = snap.docs.map((d) => d.data() as PlatformCity);
    const active = all.filter((c) => c.status === 'ATIVA');
    const activeCityIds = active.map((c) => c.cityId);
    const servedCities = active.map((c) => c.name);
    await setDoc(
      doc(db, 'platformConfig', 'global'),
      {
        id: 'global',
        activeCityIds,
        servedCities,
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
  } catch {
    // Non-blocking sync; `cities` is the authoritative collection
  }
}

export function validatePlatformCityPayload(params: {
  cityId: string;
  name: string;
  state: string;
  status: PlatformCityStatus;
  lat: number;
  lng: number;
  maxRadiusKm: number;
  timezone: string;
  launchDate?: string;
  comingSoonMessage?: string;
  comingSoonImageUrl?: string;
}): string | null {
  if (!isValidCityId(params.cityId)) {
    return 'Código IBGE inválido (deve conter exatamente 7 dígitos).';
  }
  if (!params.name || params.name.trim().length < 2) {
    return 'Informe o nome oficial da cidade.';
  }
  if (!/^[A-Z]{2}$/.test(params.state.trim().toUpperCase())) {
    return 'UF inválida (informe 2 letras, ex.: SP).';
  }
  if (!['ATIVA', 'EM_BREVE', 'INATIVA'].includes(params.status)) {
    return 'Status inválido.';
  }
  if (!Number.isFinite(params.lat) || params.lat < -35 || params.lat > 6) {
    return 'Latitude fora dos limites do Brasil.';
  }
  if (!Number.isFinite(params.lng) || params.lng < -75 || params.lng > -32) {
    return 'Longitude fora dos limites do Brasil.';
  }
  if (
    !Number.isFinite(params.maxRadiusKm) ||
    params.maxRadiusKm < MIN_STORE_RADIUS_KM ||
    params.maxRadiusKm > HARD_PLATFORM_MAX_RADIUS_KM
  ) {
    return `O raio máximo permitido deve estar entre ${MIN_STORE_RADIUS_KM} km e ${HARD_PLATFORM_MAX_RADIUS_KM} km.`;
  }
  if (!params.timezone || params.timezone.trim().length < 3) {
    return 'Selecione o fuso horário da cidade.';
  }
  if (params.launchDate && !/^\d{4}-\d{2}-\d{2}$/.test(params.launchDate.trim())) {
    return 'Data de lançamento deve estar no formato AAAA-MM-DD.';
  }
  if (
    params.comingSoonImageUrl &&
    params.comingSoonImageUrl.trim() &&
    !/^https?:\/\//i.test(params.comingSoonImageUrl.trim())
  ) {
    return 'A URL da imagem da tela "Em breve" deve começar com http:// ou https://.';
  }
  return null;
}

export async function createPlatformCity(params: {
  cityId: string;
  name: string;
  state: string;
  status: PlatformCityStatus;
  lat: number;
  lng: number;
  maxRadiusKm: number;
  timezone: string;
  launchDate?: string;
  comingSoonMessage?: string;
  comingSoonImageUrl?: string;
  actorUid: string;
  actorName: string;
}): Promise<PlatformCity> {
  // Mandatory authoritative IBGE triplet validation (7-digit code + official name + UF)
  const ibgeCheck = await validateIbgeCityTriplet({
    cityId: params.cityId,
    name: params.name,
    state: params.state,
    queryApi: true,
  });
  if (!ibgeCheck.valid || !ibgeCheck.official) {
    throw new Error(
      ibgeCheck.error || 'Código IBGE, nome e UF não conferem com o catálogo oficial do IBGE.'
    );
  }

  const official = ibgeCheck.official;
  const err = validatePlatformCityPayload({
    ...params,
    cityId: official.cityId,
    name: official.city,
    state: official.state,
  });
  if (err) throw new Error(err);

  const cleanId = official.cityId;
  const cleanLaunch = params.launchDate?.trim() || undefined;
  const cleanMsg = params.comingSoonMessage?.trim()
    ? sanitizeText(params.comingSoonMessage, 400)
    : undefined;
  const cleanImg = params.comingSoonImageUrl?.trim()
    ? params.comingSoonImageUrl.trim().slice(0, 600)
    : undefined;

  const cityDoc: PlatformCity = {
    id: cleanId,
    cityId: cleanId,
    name: official.city,
    state: official.state,
    status: params.status,
    lat: Math.round(params.lat * 1_000_000) / 1_000_000,
    lng: Math.round(params.lng * 1_000_000) / 1_000_000,
    maxRadiusKm: Math.round(params.maxRadiusKm * 10) / 10,
    timezone: sanitizeText(params.timezone, 50),
    ...(cleanLaunch ? { launchDate: cleanLaunch } : {}),
    ...(cleanMsg ? { comingSoonMessage: cleanMsg } : {}),
    ...(cleanImg ? { comingSoonImageUrl: cleanImg } : {}),
    updatedByUid: params.actorUid,
  };

  // DEV-only E2E harness path (tree-shaken in production builds)
  const devData = getDevE2EData();
  if (devData) {
    const existingList = devData.cities || [];
    if (existingList.some((c) => c.cityId === cleanId)) {
      throw new Error(`A cidade ${official.city} - ${official.state} (IBGE ${cleanId}) já está cadastrada.`);
    }
    const nextCities = [...existingList, cityDoc];
    devData.cities = nextCities;
    if (typeof window !== 'undefined') {
      try {
        (window as unknown as Record<string, unknown>).__ENTREGAJA_E2E_DATA__ = devData;
        window.sessionStorage.setItem('__entregaja_e2e_data__', JSON.stringify(devData));
      } catch {
        // ignore
      }
    }
    return cityDoc;
  }

  const cityRef = doc(db, 'cities', cleanId);
  const existingSnap = await getDoc(cityRef);
  if (existingSnap.exists()) {
    throw new Error(`A cidade ${official.city} - ${official.state} (IBGE ${cleanId}) já está cadastrada.`);
  }

  await setDoc(cityRef, {
    ...cityDoc,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  await syncGlobalActiveCityIdsFromCollection();

  const auditRef = doc(collection(db, 'auditLogs'));
  await setDoc(auditRef, {
    id: auditRef.id,
    actorUid: params.actorUid,
    actorName: params.actorName,
    action: 'CITY_CREATED',
    targetCollection: 'cities',
    targetId: cleanId,
    details: `Cidade ${cityDoc.name} - ${cityDoc.state} (IBGE ${cleanId}) cadastrada com status ${cityDoc.status} e raio máx. ${cityDoc.maxRadiusKm} km.`,
    after: {
      status: cityDoc.status,
      maxRadiusKm: cityDoc.maxRadiusKm,
      timezone: cityDoc.timezone,
      launchDate: cityDoc.launchDate || null,
    },
    createdAt: serverTimestamp(),
  });

  return cityDoc;
}

export async function updatePlatformCity(params: {
  previous: PlatformCity;
  status: PlatformCityStatus;
  lat: number;
  lng: number;
  maxRadiusKm: number;
  timezone: string;
  launchDate?: string;
  comingSoonMessage?: string;
  comingSoonImageUrl?: string;
  actorUid: string;
  actorName: string;
  affectedStoresCount?: number;
}): Promise<PlatformCity> {
  const err = validatePlatformCityPayload({
    cityId: params.previous.cityId,
    name: params.previous.name,
    state: params.previous.state,
    status: params.status,
    lat: params.lat,
    lng: params.lng,
    maxRadiusKm: params.maxRadiusKm,
    timezone: params.timezone,
    launchDate: params.launchDate,
    comingSoonMessage: params.comingSoonMessage,
    comingSoonImageUrl: params.comingSoonImageUrl,
  });
  if (err) throw new Error(err);

  const cleanId = params.previous.cityId;
  const cleanLaunch = params.launchDate?.trim() || '';
  const cleanMsg = params.comingSoonMessage?.trim()
    ? sanitizeText(params.comingSoonMessage, 400)
    : '';
  const cleanImg = params.comingSoonImageUrl?.trim()
    ? params.comingSoonImageUrl.trim().slice(0, 600)
    : '';

  const updated: PlatformCity = {
    ...params.previous,
    id: cleanId,
    cityId: cleanId,
    status: params.status,
    lat: Math.round(params.lat * 1_000_000) / 1_000_000,
    lng: Math.round(params.lng * 1_000_000) / 1_000_000,
    maxRadiusKm: Math.round(params.maxRadiusKm * 10) / 10,
    timezone: sanitizeText(params.timezone, 50),
    launchDate: cleanLaunch || undefined,
    comingSoonMessage: cleanMsg || undefined,
    comingSoonImageUrl: cleanImg || undefined,
    updatedByUid: params.actorUid,
  };

  await setDoc(
    doc(db, 'cities', cleanId),
    {
      id: cleanId,
      cityId: cleanId,
      name: params.previous.name,
      state: params.previous.state,
      status: updated.status,
      lat: updated.lat,
      lng: updated.lng,
      maxRadiusKm: updated.maxRadiusKm,
      timezone: updated.timezone,
      ...(cleanLaunch ? { launchDate: cleanLaunch } : { launchDate: '' }),
      ...(cleanMsg ? { comingSoonMessage: cleanMsg } : { comingSoonMessage: '' }),
      ...(cleanImg ? { comingSoonImageUrl: cleanImg } : { comingSoonImageUrl: '' }),
      updatedByUid: params.actorUid,
      ...(params.previous.createdAt ? {} : { createdAt: serverTimestamp() }),
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );

  await syncGlobalActiveCityIdsFromCollection();

  const statusChanged = params.previous.status !== updated.status;
  const auditRef = doc(collection(db, 'auditLogs'));
  await setDoc(auditRef, {
    id: auditRef.id,
    actorUid: params.actorUid,
    actorName: params.actorName,
    action: statusChanged ? 'CITY_STATUS_CHANGED' : 'CITY_UPDATED',
    targetCollection: 'cities',
    targetId: cleanId,
    details: statusChanged
      ? `Status de ${updated.name} - ${updated.state} alterado de ${params.previous.status} para ${updated.status}${
          typeof params.affectedStoresCount === 'number'
            ? ` (${params.affectedStoresCount} loja(s) na cidade)`
            : ''
        }.`
      : `Configurações de ${updated.name} - ${updated.state} atualizadas (raio máx. ${updated.maxRadiusKm} km, fuso ${updated.timezone}).`,
    before: {
      status: params.previous.status,
      maxRadiusKm: params.previous.maxRadiusKm,
      timezone: params.previous.timezone,
    },
    after: {
      status: updated.status,
      maxRadiusKm: updated.maxRadiusKm,
      timezone: updated.timezone,
      launchDate: cleanLaunch || null,
    },
    createdAt: serverTimestamp(),
  });

  return updated;
}

export function canDeletePlatformCity(
  cityId: string,
  stores: Store[],
  orders: Order[]
): { allowed: boolean; reason: string; linkedStores: number; linkedOrders: number } {
  const linkedStoresList = stores.filter(
    (s) => s.cityId === cityId || (Array.isArray(s.servedCityIds) && s.servedCityIds.includes(cityId))
  );
  const storeIdSet = new Set(linkedStoresList.map((s) => s.id));
  const linkedOrders = orders.filter((o) => storeIdSet.has(o.storeId)).length;

  if (linkedStoresList.length > 0 || linkedOrders > 0) {
    return {
      allowed: false,
      linkedStores: linkedStoresList.length,
      linkedOrders,
      reason: `Exclusão bloqueada: existem ${linkedStoresList.length} loja(s) e ${linkedOrders} pedido(s) vinculados a esta cidade. Use "Inativar" para ocultar sem perder o histórico.`,
    };
  }
  return {
    allowed: false,
    linkedStores: 0,
    linkedOrders: 0,
    reason: 'Por segurança e integridade histórica, cidades cadastradas são inativadas em vez de excluídas permanentemente.',
  };
}

export function computeCityMetrics(params: {
  cities: PlatformCity[];
  stores: Store[];
  orders: Order[];
  couriers: Courier[];
  leads: CityInterestLead[];
}): Record<string, CityMetricsSummary> {
  const result: Record<string, CityMetricsSummary> = {};
  const storeCityLookup = new Map<string, string>();
  for (const s of params.stores) {
    if (s.cityId) storeCityLookup.set(s.id, s.cityId);
  }

  for (const city of params.cities) {
    const cityStores = params.stores.filter(
      (s) =>
        s.cityId === city.cityId ||
        (Array.isArray(s.servedCityIds) && s.servedCityIds.includes(city.cityId))
    );
    const activeStores = cityStores.filter(
      (s) => s.status === 'active' && s.subscriptionStatus !== 'blocked'
    );
    const cityStoreIds = new Set(cityStores.map((s) => s.id));

    const cityOrders = params.orders.filter(
      (o) => cityStoreIds.has(o.storeId) && o.status !== 'CANCELADO'
    );
    const gmvCents = cityOrders.reduce(
      (sum, o) => sum + reaisToCents(Number(o.total || 0)),
      0
    );

    const cityLeads = params.leads.filter((l) => l.cityId === city.cityId);
    const activeWaitlist = cityLeads.filter((l) => !l.optedOut);

    const onlineCouriers = params.couriers.filter((c) => {
      if (!c.approved || c.status === 'OFFLINE') return false;
      if (c.storeId && storeCityLookup.get(c.storeId) === city.cityId) return true;
      return false;
    });

    result[city.cityId] = {
      cityId: city.cityId,
      activeStoresCount: activeStores.length,
      totalStoresCount: cityStores.length,
      waitlistCount: cityLeads.length,
      activeWaitlistCount: activeWaitlist.length,
      ordersCount: cityOrders.length,
      gmvCents,
      onlineCouriersCount: onlineCouriers.length,
    };
  }

  return result;
}

export async function updateCityLeadOptOut(params: {
  leadId: string;
  optedOut: boolean;
  actorUid: string;
  actorName: string;
}): Promise<void> {
  await updateDoc(doc(db, 'cityInterestLeads', params.leadId), {
    optedOut: params.optedOut,
    updatedAt: serverTimestamp(),
  });
  const auditRef = doc(collection(db, 'auditLogs'));
  await setDoc(auditRef, {
    id: auditRef.id,
    actorUid: params.actorUid,
    actorName: params.actorName,
    action: 'CITY_WAITLIST_OPTOUT_UPDATED',
    targetCollection: 'cityInterestLeads',
    targetId: params.leadId,
    details: `Opt-out do interessado ${params.leadId} atualizado para ${params.optedOut ? 'NÃO CONTATAR' : 'ATIVO'}.`,
    createdAt: serverTimestamp(),
  });
}

export async function markCityLeadNotified(params: {
  leadId: string;
  actorUid: string;
}): Promise<void> {
  await updateDoc(doc(db, 'cityInterestLeads', params.leadId), {
    notifiedAt: Date.now(),
    updatedAt: serverTimestamp(),
  });
}

export function exportCityWaitlistCsv(city: PlatformCity, leads: CityInterestLead[]): string {
  const header = ['ID', 'Cidade', 'UF', 'Nome', 'Contato', 'Consentimento LGPD', 'Opt-out', 'Notificado em'];
  const escapeCsv = (val: unknown) => {
    const str = String(val ?? '').replace(/"/g, '""');
    return `"${str}"`;
  };
  const rows = leads.map((l) => [
    l.id,
    city.name,
    city.state,
    l.name,
    l.contact,
    l.lgpdConsent ? 'Sim' : 'Não',
    l.optedOut ? 'Sim (Não contatar)' : 'Não',
    l.notifiedAt ? new Date(l.notifiedAt).toLocaleString('pt-BR') : '',
  ]);
  return `\uFEFF${[header, ...rows].map((r) => r.map(escapeCsv).join(',')).join('\n')}`;
}

export function buildCityLaunchWhatsAppUrl(
  lead: CityInterestLead,
  city: PlatformCity,
  appUrl = typeof window !== 'undefined' ? window.location.origin : 'https://entregaja.app'
): string | null {
  if (lead.optedOut || !lead.lgpdConsent) return null;
  const digits = lead.contact.replace(/\D/g, '');
  if (digits.length < 10) return null;
  const fullPhone = digits.startsWith('55') ? digits : `55${digits}`;
  const msg = `Olá, ${lead.name}! Ótima notícia: o EntregaJá acabou de chegar em ${city.name} - ${city.state}! Já temos lojas ativas entregando na sua região. Acesse agora: ${appUrl}`;
  return `https://wa.me/${fullPhone}?text=${encodeURIComponent(msg)}`;
}

/**
 * Migrates legacy stores that do not yet have an explicit `radiusKm` configured,
 * preserving their existing maxRadiusKm/distanceTiers (>= 5 km) so no currently served address breaks.
 */
export async function migrateStoresWithoutRadius(params: {
  stores: Store[];
  cities: PlatformCity[];
  defaultCityMaxKm?: number;
  actorUid: string;
  actorName: string;
}): Promise<{ migratedCount: number; updatedIds: string[] }> {
  const candidates = params.stores.filter(
    (s) => !(typeof s.radiusKm === 'number' && s.radiusKm >= MIN_STORE_RADIUS_KM)
  );
  if (candidates.length === 0) return { migratedCount: 0, updatedIds: [] };

  const cityMap = new Map(params.cities.map((c) => [c.cityId, c]));
  const nowMs = Date.now();
  const updatedIds: string[] = [];

  for (let i = 0; i < candidates.length; i += 200) {
    const chunk = candidates.slice(i, i + 200);
    const batch = writeBatch(db);
    for (const store of chunk) {
      const city = store.cityId ? cityMap.get(store.cityId) : undefined;
      const cityMax = city?.maxRadiusKm ?? params.defaultCityMaxKm ?? DEFAULT_CITY_MAX_RADIUS_KM;
      const nextRadius = computeMigratedStoreRadiusKm(store, cityMax);
      const nextDeliveryConfig = {
        mode: store.deliveryConfig?.mode || 'radius',
        maxRadiusKm: nextRadius,
        neighborhoods: store.deliveryConfig?.neighborhoods || [],
        distanceTiers: store.deliveryConfig?.distanceTiers || [],
        pickupEnabled: store.deliveryConfig?.pickupEnabled !== false,
      };
      batch.update(doc(db, 'stores', store.id), {
        radiusKm: nextRadius,
        maxAllowedRadiusKm: cityMax,
        distanceMode: store.distanceMode || 'straight_line',
        radiusMigratedAt: nowMs,
        deliveryConfig: nextDeliveryConfig,
        updatedAt: serverTimestamp(),
      });
      updatedIds.push(store.id);
    }
    await batch.commit();
  }

  const auditRef = doc(collection(db, 'auditLogs'));
  await setDoc(auditRef, {
    id: auditRef.id,
    actorUid: params.actorUid,
    actorName: params.actorName,
    action: 'STORES_RADIUS_MIGRATED',
    targetCollection: 'stores',
    targetId: 'batch_radius_migration',
    details: `${updatedIds.length} loja(s) com raio revisado automaticamente (mínimo 5 km preservando faixas existentes).`,
    after: { migratedCount: updatedIds.length },
    createdAt: serverTimestamp(),
  });

  return { migratedCount: updatedIds.length, updatedIds };
}

/**
 * Assisted fix triggered by Master's "Auditar cidades" routine to align a PlatformCity doc
 * with official IBGE name/UF (and optional verified center coordinates).
 */
export async function fixCityFromAudit(params: {
  city: PlatformCity;
  officialName: string;
  officialState: string;
  lat?: number;
  lng?: number;
  actorUid: string;
  actorName: string;
}): Promise<void> {
  const cleanId = params.city.cityId;
  const payload: Record<string, unknown> = {
    name: params.officialName,
    state: params.officialState,
    updatedByUid: params.actorUid,
    updatedAt: serverTimestamp(),
  };
  if (typeof params.lat === 'number' && typeof params.lng === 'number') {
    payload.lat = Math.round(params.lat * 1_000_000) / 1_000_000;
    payload.lng = Math.round(params.lng * 1_000_000) / 1_000_000;
  }

  await setDoc(doc(db, 'cities', cleanId), payload, { merge: true });
  await syncGlobalActiveCityIdsFromCollection();

  const auditRef = doc(collection(db, 'auditLogs'));
  await setDoc(auditRef, {
    id: auditRef.id,
    actorUid: params.actorUid,
    actorName: params.actorName,
    action: 'CITY_AUDIT_FIXED',
    targetCollection: 'cities',
    targetId: cleanId,
    details: `Auditoria IBGE aplicada em ${cleanId}: atualizado para ${params.officialName} - ${params.officialState}.`,
    before: { name: params.city.name, state: params.city.state, lat: params.city.lat, lng: params.city.lng },
    after: { name: params.officialName, state: params.officialState, lat: params.lat ?? params.city.lat, lng: params.lng ?? params.city.lng },
    createdAt: serverTimestamp(),
  });
}

/**
 * Assisted fix triggered by Master's "Auditar cidades" routine to align a Store doc's
 * cityId, city, state, and servedCityIds with the official IBGE municipality.
 */
export async function fixStoreCityFromAudit(params: {
  store: Store;
  cityId: string;
  city: string;
  state: string;
  servedCityIds?: string[];
  actorUid: string;
  actorName: string;
}): Promise<void> {
  const coherentServed = buildServedCityIds(params.cityId, params.servedCityIds || params.store.servedCityIds);
  await updateDoc(doc(db, 'stores', params.store.id), {
    cityId: params.cityId,
    city: params.city,
    state: params.state,
    servedCityIds: coherentServed,
    updatedAt: serverTimestamp(),
  });

  const auditRef = doc(collection(db, 'auditLogs'));
  await setDoc(auditRef, {
    id: auditRef.id,
    actorUid: params.actorUid,
    actorName: params.actorName,
    action: 'STORE_CITY_AUDIT_FIXED',
    targetCollection: 'stores',
    targetId: params.store.id,
    storeId: params.store.id,
    details: `Auditoria IBGE aplicada na loja ${params.store.name}: cidade ajustada para ${params.city} - ${params.state} (IBGE ${params.cityId}).`,
    before: {
      cityId: params.store.cityId || null,
      city: params.store.city || null,
      state: params.store.state || null,
      servedCityIds: params.store.servedCityIds || [],
    },
    after: {
      cityId: params.cityId,
      city: params.city,
      state: params.state,
      servedCityIds: coherentServed,
    },
    createdAt: serverTimestamp(),
  });
}

