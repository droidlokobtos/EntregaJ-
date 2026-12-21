import { PlatformGlobalConfig, Store } from '../types/domain';

export interface CityCatalogItem {
  /** Official 7-digit IBGE municipality code */
  cityId: string;
  city: string;
  state: string;
  lat: number;
  lng: number;
}

export const BRAZIL_CITIES: CityCatalogItem[] = [
  { cityId: '3550308', city: 'São Paulo', state: 'SP', lat: -23.5505, lng: -46.6333 },
  { cityId: '3509502', city: 'Campinas', state: 'SP', lat: -22.9099, lng: -47.0626 },
  { cityId: '3106200', city: 'Belo Horizonte', state: 'MG', lat: -19.9167, lng: -43.9345 },
  { cityId: '4106902', city: 'Curitiba', state: 'PR', lat: -25.4284, lng: -49.2733 },
  { cityId: '3304557', city: 'Rio de Janeiro', state: 'RJ', lat: -22.9068, lng: -43.1729 },
  { cityId: '3518800', city: 'Guarulhos', state: 'SP', lat: -23.4538, lng: -46.5333 },
  { cityId: '3534401', city: 'Osasco', state: 'SP', lat: -23.5329, lng: -46.7915 },
  { cityId: '3547809', city: 'Santo André', state: 'SP', lat: -23.6639, lng: -46.5383 },
  { cityId: '3548708', city: 'São Bernardo do Campo', state: 'SP', lat: -23.6914, lng: -46.5646 },
  { cityId: '3548807', city: 'São Caetano do Sul', state: 'SP', lat: -23.6229, lng: -46.5548 },
  { cityId: '3505708', city: 'Barueri', state: 'SP', lat: -23.5112, lng: -46.8764 },
  { cityId: '3552205', city: 'Sorocaba', state: 'SP', lat: -23.5015, lng: -47.4526 },
  { cityId: '3548500', city: 'Santos', state: 'SP', lat: -23.9608, lng: -46.3336 },
  { cityId: '3543402', city: 'Ribeirão Preto', state: 'SP', lat: -21.1704, lng: -47.8103 },
  { cityId: '3549904', city: 'São José dos Campos', state: 'SP', lat: -23.2237, lng: -45.9009 },
  { cityId: '3525904', city: 'Jundiaí', state: 'SP', lat: -23.1857, lng: -46.8978 },
  { cityId: '3538709', city: 'Piracicaba', state: 'SP', lat: -22.7338, lng: -47.6476 },
  { cityId: '3549805', city: 'São José do Rio Preto', state: 'SP', lat: -20.8113, lng: -49.3758 },
  { cityId: '3506003', city: 'Bauru', state: 'SP', lat: -22.3246, lng: -49.0871 },
  { cityId: '3519071', city: 'Hortolândia', state: 'SP', lat: -22.8529, lng: -47.2143 },
  { cityId: '3552403', city: 'Sumaré', state: 'SP', lat: -22.8204, lng: -47.2728 },
  { cityId: '3556206', city: 'Valinhos', state: 'SP', lat: -22.9708, lng: -46.9974 },
  { cityId: '3303302', city: 'Niterói', state: 'RJ', lat: -22.8832, lng: -43.1034 },
  { cityId: '3118601', city: 'Contagem', state: 'MG', lat: -19.9321, lng: -44.0539 },
  { cityId: '3106705', city: 'Betim', state: 'MG', lat: -19.9678, lng: -44.1983 },
  { cityId: '3170206', city: 'Uberlândia', state: 'MG', lat: -18.9113, lng: -48.2622 },
  { cityId: '3136702', city: 'Juiz de Fora', state: 'MG', lat: -21.7642, lng: -43.3503 },
  { cityId: '4113700', city: 'Londrina', state: 'PR', lat: -23.3045, lng: -51.1696 },
  { cityId: '4115200', city: 'Maringá', state: 'PR', lat: -23.4205, lng: -51.9333 },
  { cityId: '4314902', city: 'Porto Alegre', state: 'RS', lat: -30.0346, lng: -51.2177 },
  { cityId: '4305108', city: 'Caxias do Sul', state: 'RS', lat: -29.1678, lng: -51.1794 },
  { cityId: '4205405', city: 'Florianópolis', state: 'SC', lat: -27.5954, lng: -48.548 },
  { cityId: '4209102', city: 'Joinville', state: 'SC', lat: -26.3045, lng: -48.8487 },
  { cityId: '4202404', city: 'Blumenau', state: 'SC', lat: -26.9194, lng: -49.0661 },
  { cityId: '2927408', city: 'Salvador', state: 'BA', lat: -12.9714, lng: -38.5014 },
  { cityId: '2304400', city: 'Fortaleza', state: 'CE', lat: -3.7172, lng: -38.5433 },
  { cityId: '2611606', city: 'Recife', state: 'PE', lat: -8.0476, lng: -34.877 },
  { cityId: '5300108', city: 'Brasília', state: 'DF', lat: -15.7975, lng: -47.8919 },
  { cityId: '5208707', city: 'Goiânia', state: 'GO', lat: -16.6869, lng: -49.2648 },
  { cityId: '1302603', city: 'Manaus', state: 'AM', lat: -3.119, lng: -60.0217 },
  { cityId: '1501402', city: 'Belém', state: 'PA', lat: -1.4558, lng: -48.4902 },
  { cityId: '3205309', city: 'Vitória', state: 'ES', lat: -20.3155, lng: -40.3128 },
  { cityId: '3205200', city: 'Vila Velha', state: 'ES', lat: -20.3297, lng: -40.2925 },
  { cityId: '2408102', city: 'Natal', state: 'RN', lat: -5.7945, lng: -35.211 },
  { cityId: '2507507', city: 'João Pessoa', state: 'PB', lat: -7.1195, lng: -34.845 },
  { cityId: '2704302', city: 'Maceió', state: 'AL', lat: -9.6658, lng: -35.735 },
  { cityId: '2800308', city: 'Aracaju', state: 'SE', lat: -10.9472, lng: -37.0731 },
  { cityId: '2211001', city: 'Teresina', state: 'PI', lat: -5.0919, lng: -42.8034 },
  { cityId: '2111300', city: 'São Luís', state: 'MA', lat: -2.5307, lng: -44.3068 },
  { cityId: '5103403', city: 'Cuiabá', state: 'MT', lat: -15.6014, lng: -56.0979 },
  { cityId: '5002704', city: 'Campo Grande', state: 'MS', lat: -20.4697, lng: -54.6201 },
  { cityId: '1721000', city: 'Palmas', state: 'TO', lat: -10.2491, lng: -48.3243 },
  { cityId: '1100205', city: 'Porto Velho', state: 'RO', lat: -8.7612, lng: -63.9004 },
  { cityId: '1200401', city: 'Rio Branco', state: 'AC', lat: -9.9754, lng: -67.8249 },
  { cityId: '1600303', city: 'Macapá', state: 'AP', lat: 0.0349, lng: -51.0694 },
  { cityId: '1400100', city: 'Boa Vista', state: 'RR', lat: 2.8235, lng: -60.6758 },
];

export const DEFAULT_CITY: CityCatalogItem = BRAZIL_CITIES[0]; // São Paulo - SP (3550308)

export const DEFAULT_ACTIVE_CITY_IDS: string[] = [
  '3550308', // São Paulo - SP
  '3509502', // Campinas - SP
  '3106200', // Belo Horizonte - MG
  '3518800', // Guarulhos - SP
  '3534401', // Osasco - SP
];

export const SELECTED_CITY_STORAGE_KEY = 'entregaja_selected_city_v1';

export function normalizeCityText(input?: string | null): string {
  return String(input || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function formatCityLabel(city: Pick<CityCatalogItem, 'city' | 'state'>): string {
  return `${city.city} - ${city.state}`;
}

export function isValidCityId(cityId?: string | null): boolean {
  return typeof cityId === 'string' && /^\d{7}$/.test(cityId.trim());
}

export function findCityById(cityId?: string | null): CityCatalogItem | undefined {
  if (!cityId) return undefined;
  const clean = cityId.trim();
  return BRAZIL_CITIES.find((c) => c.cityId === clean);
}

export function findCityByNameAndState(
  cityName?: string | null,
  state?: string | null
): CityCatalogItem | undefined {
  const normName = normalizeCityText(cityName);
  if (!normName) return undefined;
  const normState = normalizeCityText(state);

  if (normState) {
    const exactBoth = BRAZIL_CITIES.find(
      (c) => normalizeCityText(c.city) === normName && normalizeCityText(c.state) === normState
    );
    if (exactBoth) return exactBoth;
  }

  return BRAZIL_CITIES.find((c) => normalizeCityText(c.city) === normName);
}

export function searchCities(query: string, maxResults = 25): CityCatalogItem[] {
  const q = normalizeCityText(query);
  if (!q) return BRAZIL_CITIES.slice(0, maxResults);

  const scored: { item: CityCatalogItem; score: number }[] = [];
  for (const item of BRAZIL_CITIES) {
    const cNorm = normalizeCityText(item.city);
    const sNorm = normalizeCityText(item.state);
    const full = `${cNorm} ${sNorm}`;
    if (cNorm === q || full === q) {
      scored.push({ item, score: 100 });
    } else if (cNorm.startsWith(q)) {
      scored.push({ item, score: 80 });
    } else if (sNorm === q) {
      scored.push({ item, score: 60 });
    } else if (full.includes(q)) {
      scored.push({ item, score: 40 });
    }
  }

  return scored
    .sort((a, b) => b.score - a.score || a.item.city.localeCompare(b.item.city))
    .slice(0, maxResults)
    .map((x) => x.item);
}

function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) ** 2;
  return R * (2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

export function findNearestCatalogCity(lat: number, lng: number, maxDistanceKm = 180): CityCatalogItem | null {
  let best: CityCatalogItem | null = null;
  let bestDist = Number.POSITIVE_INFINITY;
  for (const c of BRAZIL_CITIES) {
    const d = haversineKm(lat, lng, c.lat, c.lng);
    if (d < bestDist) {
      bestDist = d;
      best = c;
    }
  }
  return best && bestDist <= maxDistanceKm ? best : null;
}

/**
 * Optional reverse geocoding from browser coordinates to structured IBGE city.
 * Uses Google Maps Geocoder when loaded on window, with nearest-city coordinate fallback.
 */
export async function reverseGeocodeToCity(
  lat: number,
  lng: number
): Promise<CityCatalogItem | null> {
  try {
    const g = (window as unknown as {
      google?: {
        maps?: {
          Geocoder?: new () => {
            geocode: (
              req: { location: { lat: number; lng: number } },
              cb: (
                results: Array<{
                  address_components?: Array<{ long_name: string; short_name: string; types: string[] }>;
                }> | null,
                status: string
              ) => void
            ) => void;
          };
        };
      };
    }).google;

    if (g?.maps?.Geocoder) {
      const geocoder = new g.maps.Geocoder();
      const matched = await new Promise<CityCatalogItem | null>((resolve) => {
        geocoder.geocode({ location: { lat, lng } }, (results, status) => {
          if (status !== 'OK' || !results || results.length === 0) {
            resolve(null);
            return;
          }
          for (const r of results) {
            const comps = r.address_components || [];
            const cityComp =
              comps.find((c) => c.types.includes('administrative_area_level_2')) ||
              comps.find((c) => c.types.includes('locality'));
            const stateComp = comps.find((c) => c.types.includes('administrative_area_level_1'));
            if (cityComp) {
              const found = findCityByNameAndState(cityComp.long_name, stateComp?.short_name);
              if (found) {
                resolve(found);
                return;
              }
            }
          }
          resolve(null);
        });
      });
      if (matched) return matched;
    }
  } catch {
    // Fallback to coordinate proximity
  }

  return findNearestCatalogCity(lat, lng);
}

export function buildServedCityIds(primaryCityId?: string, extraCityIds?: string[]): string[] {
  const set = new Set<string>();
  if (isValidCityId(primaryCityId)) {
    set.add(primaryCityId!.trim());
  }
  for (const id of extraCityIds || []) {
    if (isValidCityId(id)) {
      set.add(id.trim());
    }
  }
  return Array.from(set);
}

export function isStoreMissingCity(
  store: Pick<Store, 'cityId' | 'city' | 'state' | 'servedCityIds'> | null | undefined
): boolean {
  if (!store) return true;
  if (!isValidCityId(store.cityId)) return true;
  if (!store.city?.trim() || !store.state?.trim()) return true;
  if (!Array.isArray(store.servedCityIds) || !store.servedCityIds.includes(store.cityId!)) {
    return true;
  }
  return false;
}

export function inferStoreCityFromLegacy(
  store: Pick<Store, 'cityId' | 'city' | 'state' | 'address' | 'lat' | 'lng'>
): CityCatalogItem | null {
  if (store.cityId) {
    const exact = findCityById(store.cityId);
    if (exact) return exact;
  }
  if (store.city) {
    const byName = findCityByNameAndState(store.city, store.state);
    if (byName) return byName;
  }
  if (store.address) {
    const normAddr = normalizeCityText(store.address);
    for (const item of BRAZIL_CITIES) {
      if (normAddr.includes(normalizeCityText(item.city))) {
        return item;
      }
    }
  }
  if (typeof store.lat === 'number' && typeof store.lng === 'number') {
    return findNearestCatalogCity(store.lat, store.lng, 60);
  }
  return null;
}

export function doesStoreServeCity(
  store: Pick<Store, 'cityId' | 'city' | 'state' | 'servedCityIds'>,
  targetOrCityId: string | { cityId?: string; city?: string; state?: string }
): boolean {
  const target =
    typeof targetOrCityId === 'string' ? { cityId: targetOrCityId } : targetOrCityId;
  const storeCityIds = buildServedCityIds(store.cityId, store.servedCityIds);

  // If target has structured cityId and store has structured cityIds
  if (isValidCityId(target.cityId) && storeCityIds.length > 0) {
    return storeCityIds.includes(target.cityId!.trim());
  }

  // Try mapping target city/state to IBGE catalog ID
  const mappedTarget = findCityByNameAndState(target.city, target.state);
  if (mappedTarget && storeCityIds.length > 0) {
    return storeCityIds.includes(mappedTarget.cityId);
  }

  // Fallback for legacy unmigrated address text when store has structured cityIds
  if (target.city && store.city) {
    const sameCity = normalizeCityText(target.city) === normalizeCityText(store.city);
    if (!sameCity) return false;
    if (target.state && store.state) {
      return normalizeCityText(target.state) === normalizeCityText(store.state);
    }
    return true;
  }

  return false;
}

export function resolveActiveCityIds(
  config?: Pick<PlatformGlobalConfig, 'activeCityIds' | 'servedCities'> | null
): string[] {
  if (config?.activeCityIds && Array.isArray(config.activeCityIds)) {
    return config.activeCityIds.filter((id) => isValidCityId(id));
  }
  if (config?.servedCities && config.servedCities.length > 0) {
    const mapped = config.servedCities
      .map((name) => findCityByNameAndState(name)?.cityId)
      .filter((id): id is string => Boolean(id));
    if (mapped.length > 0) return Array.from(new Set(mapped));
  }
  return DEFAULT_ACTIVE_CITY_IDS;
}

export function isCityActiveInPlatform(
  cityId: string,
  config?: Pick<PlatformGlobalConfig, 'activeCityIds' | 'servedCities'> | null
): boolean {
  const activeIds = resolveActiveCityIds(config);
  return activeIds.includes(cityId);
}

export function readStoredCity(): CityCatalogItem | null {
  try {
    const raw = window.localStorage.getItem(SELECTED_CITY_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CityCatalogItem>;
    if (parsed.cityId) {
      return findCityById(parsed.cityId) || null;
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

export function writeStoredCity(city: CityCatalogItem): void {
  try {
    window.localStorage.setItem(
      SELECTED_CITY_STORAGE_KEY,
      JSON.stringify({ cityId: city.cityId, city: city.city, state: city.state })
    );
  } catch {
    // ignore storage errors
  }
}
