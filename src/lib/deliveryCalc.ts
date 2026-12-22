import { CategorySchedule, DayKey, OrderAddressSnapshot, Store } from '../types/domain';
import { doesStoreServeCity } from './cities';

const DAY_KEYS: DayKey[] = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

export const DAY_LABELS_PT: Record<DayKey, string> = {
  sun: 'Domingo',
  mon: 'Segunda-feira',
  tue: 'Terça-feira',
  wed: 'Quarta-feira',
  thu: 'Quinta-feira',
  fri: 'Sexta-feira',
  sat: 'Sábado',
};

export function getCurrentHHMM(date = new Date()): string {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

export function isStoreCurrentlyOpen(
  store: Store | null | undefined,
  now = new Date()
): { open: boolean; reason: string } {
  if (!store) return { open: false, reason: 'Loja indisponível' };
  if (store.status !== 'active') return { open: false, reason: 'Estabelecimento inativo' };
  if (!store.isOpen) return { open: false, reason: 'Fechada manualmente pelo estabelecimento' };

  const hours = store.operatingHours;
  if (!hours) return { open: true, reason: 'Aberta agora' };

  const dayKey = DAY_KEYS[now.getDay()];
  const slot = hours[dayKey];
  if (!slot) return { open: true, reason: 'Aberta agora' };
  if (slot.closed) return { open: false, reason: `Fechada às ${DAY_LABELS_PT[dayKey]}s` };

  const current = getCurrentHHMM(now);
  if (slot.open <= slot.close) {
    const inside = current >= slot.open && current <= slot.close;
    return inside
      ? { open: true, reason: `Aberta até ${slot.close}` }
      : { open: false, reason: `Horário de hoje: ${slot.open} às ${slot.close}` };
  } else {
    // Overnight schedule (e.g., 18:00 -> 02:00)
    const inside = current >= slot.open || current <= slot.close;
    return inside
      ? { open: true, reason: `Aberta até ${slot.close}` }
      : { open: false, reason: `Abre às ${slot.open}` };
  }
}

export function isCategoryVisibleNow(schedule?: CategorySchedule, now = new Date()): boolean {
  if (!schedule || !schedule.enabled) return true;
  if (schedule.days && schedule.days.length > 0) {
    const todayKey = DAY_KEYS[now.getDay()];
    if (!schedule.days.includes(todayKey)) return false;
  }
  const current = getCurrentHHMM(now);
  if (schedule.startTime <= schedule.endTime) {
    return current >= schedule.startTime && current <= schedule.endTime;
  }
  return current >= schedule.startTime || current <= schedule.endTime;
}

export function getAvailableScheduleSlots(store: Store): { value: string; label: string }[] {
  const slots: { value: string; label: string }[] = [];
  const now = new Date();

  for (let dayOffset = 0; dayOffset < 2; dayOffset++) {
    const d = new Date(now);
    d.setDate(now.getDate() + dayOffset);
    const dayKey = DAY_KEYS[d.getDay()];
    const dayHours = store.operatingHours?.[dayKey] || { open: '11:00', close: '23:00', closed: false };
    if (dayHours.closed) continue;

    const [openH, openM] = dayHours.open.split(':').map(Number);
    const [closeH, closeM] = dayHours.close.split(':').map(Number);
    const startMinutes = (openH || 11) * 60 + (openM || 0);
    let endMinutes = (closeH || 23) * 60 + (closeM || 0);
    if (endMinutes <= startMinutes) endMinutes += 24 * 60;

    const dateLabel = dayOffset === 0 ? 'Hoje' : 'Amanhã';
    const dateISO = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

    for (let m = startMinutes; m < endMinutes; m += 30) {
      const hour = Math.floor((m % (24 * 60)) / 60);
      const min = m % 60;
      const nextM = m + 30;
      const nextHour = Math.floor((nextM % (24 * 60)) / 60);
      const nextMin = nextM % 60;

      // Skip past slots for today (allow at least 45 min from now)
      if (dayOffset === 0) {
        const currentMinutes = now.getHours() * 60 + now.getMinutes() + 45;
        if (m < currentMinutes) continue;
      }

      const startStr = `${String(hour).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
      const endStr = `${String(nextHour).padStart(2, '0')}:${String(nextMin).padStart(2, '0')}`;
      slots.push({
        value: `${dateISO} ${startStr}-${endStr}`,
        label: `${dateLabel} · ${startStr} - ${endStr}`,
      });
    }
  }

  return slots;
}

export const MIN_STORE_RADIUS_KM = 0.5;
export const DEFAULT_MIGRATED_RADIUS_KM = 5;
export const DEFAULT_CITY_MAX_RADIUS_KM = 15;
export const HARD_PLATFORM_MAX_RADIUS_KM = 50;

export function calculateDistanceKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c * 100) / 100;
}

/**
 * Resolves the authoritative delivery radius (km) for a store.
 * Prefers explicit `store.radiusKm`, falling back to `deliveryConfig.maxRadiusKm` or 15 km for unmigrated stores.
 */
export function resolveEffectiveStoreRadiusKm(
  store: Pick<Store, 'radiusKm' | 'deliveryConfig'>
): number {
  if (typeof store.radiusKm === 'number' && Number.isFinite(store.radiusKm) && store.radiusKm > 0) {
    return Math.round(store.radiusKm * 10) / 10;
  }
  const cfgMax = store.deliveryConfig?.maxRadiusKm;
  if (typeof cfgMax === 'number' && Number.isFinite(cfgMax) && cfgMax > 0) {
    return Math.round(cfgMax * 10) / 10;
  }
  return DEFAULT_CITY_MAX_RADIUS_KM;
}

/**
 * Validates a store's desired radius against minimum (0.5 km), city maxRadiusKm, and platform absolute ceiling.
 */
export function validateStoreRadiusAgainstLimits(
  radiusKm: number,
  cityMaxRadiusKm?: number,
  globalAbsoluteMaxKm?: number,
  storeOverrideMaxKm?: number
): { valid: boolean; effectiveMaxKm: number; error?: string } {
  const cityCap =
    typeof cityMaxRadiusKm === 'number' && cityMaxRadiusKm >= MIN_STORE_RADIUS_KM
      ? cityMaxRadiusKm
      : DEFAULT_CITY_MAX_RADIUS_KM;
  const globalCap =
    typeof globalAbsoluteMaxKm === 'number' && globalAbsoluteMaxKm >= MIN_STORE_RADIUS_KM
      ? Math.min(globalAbsoluteMaxKm, HARD_PLATFORM_MAX_RADIUS_KM)
      : HARD_PLATFORM_MAX_RADIUS_KM;
  const storeCap =
    typeof storeOverrideMaxKm === 'number' && storeOverrideMaxKm >= MIN_STORE_RADIUS_KM
      ? storeOverrideMaxKm
      : HARD_PLATFORM_MAX_RADIUS_KM;
  const effectiveMaxKm =
    Math.round(Math.min(cityCap, globalCap, storeCap, HARD_PLATFORM_MAX_RADIUS_KM) * 10) / 10;

  if (!Number.isFinite(radiusKm) || radiusKm < MIN_STORE_RADIUS_KM) {
    return {
      valid: false,
      effectiveMaxKm,
      error: `O raio mínimo de entrega é ${MIN_STORE_RADIUS_KM} km.`,
    };
  }
  if (radiusKm > effectiveMaxKm) {
    return {
      valid: false,
      effectiveMaxKm,
      error: `O raio máximo permitido para esta cidade é ${effectiveMaxKm} km.`,
    };
  }
  return { valid: true, effectiveMaxKm };
}

export interface TierRevalidationResult {
  validTiers: Array<{ id: string; upToKm: number; fee: number }>;
  exceededTiers: Array<{ id: string; upToKm: number; fee: number }>;
  hasExceeded: boolean;
  warningMessage?: string;
}

/**
 * Revalidates distance tiers whenever the store's coverage radius changes.
 */
export function revalidateDistanceTiersForRadius(
  tiers: Array<{ id: string; upToKm: number; fee: number }> | undefined,
  radiusKm: number
): TierRevalidationResult {
  const list = Array.isArray(tiers) ? tiers : [];
  const validTiers: Array<{ id: string; upToKm: number; fee: number }> = [];
  const exceededTiers: Array<{ id: string; upToKm: number; fee: number }> = [];

  for (const tier of list) {
    if (Number(tier.upToKm) > radiusKm) {
      exceededTiers.push(tier);
    } else {
      validTiers.push(tier);
    }
  }

  const hasExceeded = exceededTiers.length > 0;
  return {
    validTiers,
    exceededTiers,
    hasExceeded,
    ...(hasExceeded
      ? {
          warningMessage: `${exceededTiers.length} faixa(s) de km ultrapassam o raio atual de ${radiusKm} km (${exceededTiers
            .map((t) => `até ${t.upToKm} km`)
            .join(', ')}). Ajuste as faixas ou amplie o raio.`,
        }
      : {}),
  };
}

/**
 * Computes a safe migrated `radiusKm` for legacy stores that do not have `radiusKm` configured yet,
 * preserving existing `maxRadiusKm` or highest distance tier (minimum 5 km) so no served address breaks.
 */
export function computeMigratedStoreRadiusKm(
  store: Pick<Store, 'radiusKm' | 'deliveryConfig'>,
  cityMaxRadiusKm?: number
): number {
  const cap =
    typeof cityMaxRadiusKm === 'number' && cityMaxRadiusKm >= MIN_STORE_RADIUS_KM
      ? Math.min(cityMaxRadiusKm, HARD_PLATFORM_MAX_RADIUS_KM)
      : DEFAULT_CITY_MAX_RADIUS_KM;

  const existingMax = Number(store.deliveryConfig?.maxRadiusKm ?? 0);
  const highestTier = (store.deliveryConfig?.distanceTiers || []).reduce(
    (max, t) => Math.max(max, Number(t.upToKm || 0)),
    0
  );
  const desired = Math.max(DEFAULT_MIGRATED_RADIUS_KM, existingMax, highestTier);
  return Math.round(Math.min(cap, Math.max(MIN_STORE_RADIUS_KM, desired)) * 10) / 10;
}

/**
 * Deterministic synchronous route-distance approximation (1.25x Haversine) used when DirectionsService
 * is still resolving or unavailable.
 */
export function estimateFallbackRouteKm(
  originLat: number,
  originLng: number,
  destLat: number,
  destLng: number
): number {
  return Math.round(calculateDistanceKm(originLat, originLng, destLat, destLng) * 1.25 * 100) / 100;
}

/**
 * Attempts to calculate real driving route distance (km) using Google Maps DirectionsService when loaded.
 * Returns null gracefully when unavailable so callers fall back to straight-line Haversine.
 */
export async function estimateRouteDistanceKm(
  originLat: number,
  originLng: number,
  destLat: number,
  destLng: number
): Promise<number | null> {
  try {
    const g = (
      window as unknown as {
        google?: {
          maps?: {
            DirectionsService?: new () => {
              route: (
                req: {
                  origin: { lat: number; lng: number };
                  destination: { lat: number; lng: number };
                  travelMode: string;
                },
                cb: (
                  res: { routes?: Array<{ legs?: Array<{ distance?: { value?: number } }> }> } | null,
                  status: string
                ) => void
              ) => void;
            };
          };
        };
      }
    ).google;

    if (!g?.maps?.DirectionsService) return null;
    const svc = new g.maps.DirectionsService();
    return await new Promise<number | null>((resolve) => {
      svc.route(
        {
          origin: { lat: originLat, lng: originLng },
          destination: { lat: destLat, lng: destLng },
          travelMode: 'DRIVING',
        },
        (res, status) => {
          const meters = res?.routes?.[0]?.legs?.[0]?.distance?.value;
          if (status === 'OK' && typeof meters === 'number' && meters > 0) {
            resolve(Math.round((meters / 1000) * 100) / 100);
          } else {
            resolve(null);
          }
        }
      );
    });
  } catch {
    return null;
  }
}

export interface DeliveryCalculationResult {
  allowed: boolean;
  fee: number;
  distanceKm?: number;
  distanceModeUsed?: 'straight_line' | 'route';
  maxRadiusKm?: number;
  reason?: string;
}

export function calculateDeliveryFee(
  store: Store,
  address: Partial<OrderAddressSnapshot> | null | undefined,
  options?: { routeDistanceKm?: number | null }
): DeliveryCalculationResult {
  if (!address) {
    return { allowed: false, fee: 0, reason: 'Informe o endereço de entrega.' };
  }

  const pickupHint =
    store.deliveryConfig?.pickupEnabled !== false
      ? ' Você pode optar por retirada no balcão.'
      : '';

  // Rule 1: City coverage enforcement
  if ((store.cityId || store.city) && (address.cityId || address.city)) {
    const servesCity = doesStoreServeCity(store, {
      cityId: address.cityId,
      city: address.city,
      state: address.state,
    });
    if (!servesCity) {
      const storeLocation = store.city
        ? `${store.city}${store.state ? `/${store.state}` : ''}`
        : 'outra cidade';
      const targetLocation = address.city
        ? `${address.city}${address.state ? `/${address.state}` : ''}`
        : 'o endereço informado';
      return {
        allowed: false,
        fee: 0,
        reason: `Esta loja atende em ${storeLocation} e não entrega em ${targetLocation}.${pickupHint}`,
      };
    }
  }

  const config = store.deliveryConfig;
  const baseFee = Number(store.deliveryFeeBase ?? 0);
  const maxKm = resolveEffectiveStoreRadiusKm(store);

  const hasCoords =
    typeof store.lat === 'number' &&
    typeof store.lng === 'number' &&
    typeof address.lat === 'number' &&
    typeof address.lng === 'number';

  const useRoute =
    store.distanceMode === 'route' &&
    typeof options?.routeDistanceKm === 'number' &&
    Number.isFinite(options.routeDistanceKm) &&
    options.routeDistanceKm >= 0;

  const computedDist = hasCoords
    ? useRoute
      ? Math.round(options!.routeDistanceKm! * 100) / 100
      : calculateDistanceKm(store.lat!, store.lng!, address.lat!, address.lng!)
    : undefined;

  const distanceModeUsed: 'straight_line' | 'route' = useRoute ? 'route' : 'straight_line';

  // Rule 2: Hard coverage radius check applies whenever coordinates are available (including neighborhood mode)
  if (typeof computedDist === 'number' && computedDist > maxKm) {
    return {
      allowed: false,
      fee: 0,
      distanceKm: computedDist,
      distanceModeUsed,
      maxRadiusKm: maxKm,
      reason: `Esta loja entrega até ${maxKm} km (seu endereço está a ${computedDist.toFixed(1)} km).${pickupHint}`,
    };
  }

  if (!config) {
    return {
      allowed: true,
      fee: baseFee,
      ...(typeof computedDist === 'number' ? { distanceKm: computedDist, distanceModeUsed } : {}),
      maxRadiusKm: maxKm,
    };
  }

  if (config.mode === 'neighborhood') {
    const targetNeighborhood = (address.neighborhood || '').trim().toLowerCase();
    if (!targetNeighborhood) {
      return { allowed: false, fee: 0, reason: 'Informe o bairro para calcular a taxa de entrega.' };
    }
    const rules = (config.neighborhoods || []).filter((n) => n.active);
    if (rules.length === 0) {
      return {
        allowed: true,
        fee: baseFee,
        ...(typeof computedDist === 'number' ? { distanceKm: computedDist, distanceModeUsed } : {}),
        maxRadiusKm: maxKm,
      };
    }
    const match = rules.find((n) => n.neighborhood.trim().toLowerCase() === targetNeighborhood);
    if (!match) {
      return {
        allowed: false,
        fee: 0,
        ...(typeof computedDist === 'number' ? { distanceKm: computedDist, distanceModeUsed } : {}),
        maxRadiusKm: maxKm,
        reason: `O bairro "${address.neighborhood}" está fora da área de entrega desta loja.${pickupHint}`,
      };
    }
    return {
      allowed: true,
      fee: Number(match.fee),
      ...(typeof computedDist === 'number' ? { distanceKm: computedDist, distanceModeUsed } : {}),
      maxRadiusKm: maxKm,
    };
  }

  // Radius or Distance Tiers
  if (typeof computedDist === 'number') {
    if (config.mode === 'distance_tiers' && (config.distanceTiers || []).length > 0) {
      // Only consider tiers within the store's active coverage radius
      const eligibleTiers = [...config.distanceTiers]
        .filter((t) => Number(t.upToKm) <= maxKm)
        .sort((a, b) => a.upToKm - b.upToKm);
      const tier = eligibleTiers.find((t) => computedDist <= t.upToKm);
      if (!tier) {
        return {
          allowed: false,
          fee: 0,
          distanceKm: computedDist,
          distanceModeUsed,
          maxRadiusKm: maxKm,
          reason: `Distância de ${computedDist.toFixed(1)} km fora das faixas configuradas dentro do raio de ${maxKm} km.${pickupHint}`,
        };
      }
      return {
        allowed: true,
        fee: Number(tier.fee),
        distanceKm: computedDist,
        distanceModeUsed,
        maxRadiusKm: maxKm,
      };
    }

    return {
      allowed: true,
      fee: baseFee,
      distanceKm: computedDist,
      distanceModeUsed,
      maxRadiusKm: maxKm,
    };
  }

  // Coordinates missing fallback when store uses radius/tiers
  if (typeof store.lat === 'number' && typeof store.lng === 'number') {
    return {
      allowed: false,
      fee: 0,
      maxRadiusKm: maxKm,
      reason: 'Confirme a localização do seu endereço no mapa para calcular o frete.',
    };
  }

  return { allowed: true, fee: baseFee, maxRadiusKm: maxKm };
}
