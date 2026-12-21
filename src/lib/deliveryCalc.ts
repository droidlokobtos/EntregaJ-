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

export interface DeliveryCalculationResult {
  allowed: boolean;
  fee: number;
  distanceKm?: number;
  reason?: string;
}

export function calculateDeliveryFee(
  store: Store,
  address: Partial<OrderAddressSnapshot> | null | undefined
): DeliveryCalculationResult {
  if (!address) {
    return { allowed: false, fee: 0, reason: 'Informe o endereço de entrega.' };
  }

  // City coverage enforcement (Rule 1)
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
      const pickupHint =
        store.deliveryConfig?.pickupEnabled !== false
          ? ' Você pode optar por retirada no balcão.'
          : '';
      return {
        allowed: false,
        fee: 0,
        reason: `Esta loja atende em ${storeLocation} e não entrega em ${targetLocation}.${pickupHint}`,
      };
    }
  }

  const config = store.deliveryConfig;
  const baseFee = Number(store.deliveryFeeBase ?? 0);

  if (!config) {
    return { allowed: true, fee: baseFee };
  }

  if (config.mode === 'neighborhood') {
    const targetNeighborhood = (address.neighborhood || '').trim().toLowerCase();
    if (!targetNeighborhood) {
      return { allowed: false, fee: 0, reason: 'Informe o bairro para calcular a taxa de entrega.' };
    }
    const rules = (config.neighborhoods || []).filter((n) => n.active);
    if (rules.length === 0) {
      return { allowed: true, fee: baseFee };
    }
    const match = rules.find((n) => n.neighborhood.trim().toLowerCase() === targetNeighborhood);
    if (!match) {
      return {
        allowed: false,
        fee: 0,
        reason: `O bairro "${address.neighborhood}" está fora da área de entrega desta loja.`,
      };
    }
    return { allowed: true, fee: Number(match.fee) };
  }

  // Radius or Distance Tiers
  if (
    typeof store.lat === 'number' &&
    typeof store.lng === 'number' &&
    typeof address.lat === 'number' &&
    typeof address.lng === 'number'
  ) {
    const dist = calculateDistanceKm(store.lat, store.lng, address.lat, address.lng);
    const maxKm = Number(config.maxRadiusKm || 15);
    if (dist > maxKm) {
      return {
        allowed: false,
        fee: 0,
        distanceKm: dist,
        reason: `Endereço a ${dist.toFixed(1)} km da loja (limite máximo: ${maxKm} km).`,
      };
    }

    if (config.mode === 'distance_tiers' && (config.distanceTiers || []).length > 0) {
      const sorted = [...config.distanceTiers].sort((a, b) => a.upToKm - b.upToKm);
      const tier = sorted.find((t) => dist <= t.upToKm);
      if (!tier) {
        return {
          allowed: false,
          fee: 0,
          distanceKm: dist,
          reason: `Distância de ${dist.toFixed(1)} km fora das faixas atendidas pela loja.`,
        };
      }
      return { allowed: true, fee: Number(tier.fee), distanceKm: dist };
    }

    return { allowed: true, fee: baseFee, distanceKm: dist };
  }

  // Coordinates missing fallback when store uses radius/tiers
  if (typeof store.lat === 'number' && typeof store.lng === 'number') {
    return {
      allowed: false,
      fee: 0,
      reason: 'Confirme a localização do seu endereço no mapa para calcular o frete.',
    };
  }

  return { allowed: true, fee: baseFee };
}
