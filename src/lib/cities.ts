import { PlatformCity, PlatformGlobalConfig, Store } from '../types/domain';
import {
  IbgeMunicipality,
  isIbgeCatalogLoaded,
  lookupIbgeByCodeSync,
  normalizeIbgeText,
  resolveIbgeByNameAndUfSync,
  searchFullIbgeCatalogSync,
} from './ibgeCatalog';
import { reverseGeocodeCoordinatesToIbge } from './geocodingService';

export type CitySelectionSource = 'geolocation' | 'manual' | 'address';

export interface CityCatalogItem {
  /** Official 7-digit IBGE municipality code */
  cityId: string;
  city: string;
  state: string;
  region?: string;
  lat: number;
  lng: number;
}

export interface StoredCityPreference {
  city: CityCatalogItem;
  source: CitySelectionSource;
  accuracyMeters?: number;
  confirmed: boolean;
  updatedAt: number;
}

export const BRAZIL_TIMEZONES: { value: string; label: string }[] = [
  { value: 'America/Sao_Paulo', label: 'Brasília / Sudeste / Sul / Nordeste (UTC-3)' },
  { value: 'America/Manaus', label: 'Amazonas / MT / MS / RO / RR (UTC-4)' },
  { value: 'America/Rio_Branco', label: 'Acre (UTC-5)' },
  { value: 'America/Noronha', label: 'Fernando de Noronha (UTC-2)' },
  { value: 'America/Belem', label: 'Pará / Amapá (UTC-3)' },
  { value: 'America/Fortaleza', label: 'Ceará / Maranhão / Piauí / RN / PB (UTC-3)' },
  { value: 'America/Recife', label: 'Pernambuco / Alagoas / Sergipe / Bahia (UTC-3)' },
];

/**
 * Optional reference coordinates for well-known Brazilian capitals and seeded platform cities.
 * NEVER used as a closed list of municipalities — full searches and validations ALWAYS use
 * the complete 5,571-municipality IBGE catalog (`ibgeCatalog.ts`).
 */
export const BRAZIL_CITIES: CityCatalogItem[] = [
  { cityId: '3550308', city: 'São Paulo', state: 'SP', region: 'Sudeste', lat: -23.5505, lng: -46.6333 },
  { cityId: '3509502', city: 'Campinas', state: 'SP', region: 'Sudeste', lat: -22.9099, lng: -47.0626 },
  { cityId: '3106200', city: 'Belo Horizonte', state: 'MG', region: 'Sudeste', lat: -19.9167, lng: -43.9345 },
  { cityId: '4106902', city: 'Curitiba', state: 'PR', region: 'Sul', lat: -25.4284, lng: -49.2733 },
  { cityId: '3304557', city: 'Rio de Janeiro', state: 'RJ', region: 'Sudeste', lat: -22.9068, lng: -43.1729 },
  { cityId: '3518800', city: 'Guarulhos', state: 'SP', region: 'Sudeste', lat: -23.4538, lng: -46.5333 },
  { cityId: '3534401', city: 'Osasco', state: 'SP', region: 'Sudeste', lat: -23.5329, lng: -46.7915 },
  { cityId: '3547809', city: 'Santo André', state: 'SP', region: 'Sudeste', lat: -23.6639, lng: -46.5383 },
  { cityId: '3548708', city: 'São Bernardo do Campo', state: 'SP', region: 'Sudeste', lat: -23.6914, lng: -46.5646 },
  { cityId: '3548807', city: 'São Caetano do Sul', state: 'SP', region: 'Sudeste', lat: -23.6229, lng: -46.5548 },
  { cityId: '3505708', city: 'Barueri', state: 'SP', region: 'Sudeste', lat: -23.5112, lng: -46.8764 },
  { cityId: '3552205', city: 'Sorocaba', state: 'SP', region: 'Sudeste', lat: -23.5015, lng: -47.4526 },
  { cityId: '3548500', city: 'Santos', state: 'SP', region: 'Sudeste', lat: -23.9608, lng: -46.3336 },
  { cityId: '3543402', city: 'Ribeirão Preto', state: 'SP', region: 'Sudeste', lat: -21.1704, lng: -47.8103 },
  { cityId: '3549904', city: 'São José dos Campos', state: 'SP', region: 'Sudeste', lat: -23.2237, lng: -45.9009 },
  { cityId: '3525904', city: 'Jundiaí', state: 'SP', region: 'Sudeste', lat: -23.1857, lng: -46.8978 },
  { cityId: '3538709', city: 'Piracicaba', state: 'SP', region: 'Sudeste', lat: -22.7338, lng: -47.6476 },
  { cityId: '3506003', city: 'Bauru', state: 'SP', region: 'Sudeste', lat: -22.3246, lng: -49.0871 },
  { cityId: '3519071', city: 'Hortolândia', state: 'SP', region: 'Sudeste', lat: -22.8529, lng: -47.2143 },
  { cityId: '3552403', city: 'Sumaré', state: 'SP', region: 'Sudeste', lat: -22.8204, lng: -47.2728 },
  { cityId: '3556206', city: 'Valinhos', state: 'SP', region: 'Sudeste', lat: -22.9708, lng: -46.9974 },
  { cityId: '3303302', city: 'Niterói', state: 'RJ', region: 'Sudeste', lat: -22.8832, lng: -43.1034 },
  { cityId: '3118601', city: 'Contagem', state: 'MG', region: 'Sudeste', lat: -19.9321, lng: -44.0539 },
  { cityId: '3106705', city: 'Betim', state: 'MG', region: 'Sudeste', lat: -19.9678, lng: -44.1983 },
  { cityId: '3170206', city: 'Uberlândia', state: 'MG', region: 'Sudeste', lat: -18.9113, lng: -48.2622 },
  { cityId: '3136702', city: 'Juiz de Fora', state: 'MG', region: 'Sudeste', lat: -21.7642, lng: -43.3503 },
  { cityId: '4113700', city: 'Londrina', state: 'PR', region: 'Sul', lat: -23.3045, lng: -51.1696 },
  { cityId: '4115200', city: 'Maringá', state: 'PR', region: 'Sul', lat: -23.4205, lng: -51.9333 },
  { cityId: '4314902', city: 'Porto Alegre', state: 'RS', region: 'Sul', lat: -30.0346, lng: -51.2177 },
  { cityId: '4305108', city: 'Caxias do Sul', state: 'RS', region: 'Sul', lat: -29.1678, lng: -51.1794 },
  { cityId: '4205405', city: 'Florianópolis', state: 'SC', region: 'Sul', lat: -27.5954, lng: -48.548 },
  { cityId: '4209102', city: 'Joinville', state: 'SC', region: 'Sul', lat: -26.3045, lng: -48.8487 },
  { cityId: '4202404', city: 'Blumenau', state: 'SC', region: 'Sul', lat: -26.9194, lng: -49.0661 },
  { cityId: '2927408', city: 'Salvador', state: 'BA', region: 'Nordeste', lat: -12.9714, lng: -38.5014 },
  { cityId: '2304400', city: 'Fortaleza', state: 'CE', region: 'Nordeste', lat: -3.7172, lng: -38.5433 },
  { cityId: '2611606', city: 'Recife', state: 'PE', region: 'Nordeste', lat: -8.0476, lng: -34.877 },
  { cityId: '5300108', city: 'Brasília', state: 'DF', region: 'Centro-Oeste', lat: -15.7975, lng: -47.8919 },
  { cityId: '5208707', city: 'Goiânia', state: 'GO', region: 'Centro-Oeste', lat: -16.6869, lng: -49.2648 },
  { cityId: '1302603', city: 'Manaus', state: 'AM', region: 'Norte', lat: -3.119, lng: -60.0217 },
  { cityId: '1501402', city: 'Belém', state: 'PA', region: 'Norte', lat: -1.4558, lng: -48.4902 },
  { cityId: '3205309', city: 'Vitória', state: 'ES', region: 'Sudeste', lat: -20.3155, lng: -40.3128 },
  { cityId: '3205200', city: 'Vila Velha', state: 'ES', region: 'Sudeste', lat: -20.3297, lng: -40.2925 },
  { cityId: '2408102', city: 'Natal', state: 'RN', region: 'Nordeste', lat: -5.7945, lng: -35.211 },
  { cityId: '2507507', city: 'João Pessoa', state: 'PB', region: 'Nordeste', lat: -7.1195, lng: -34.845 },
  { cityId: '2704302', city: 'Maceió', state: 'AL', region: 'Nordeste', lat: -9.6658, lng: -35.735 },
  { cityId: '2800308', city: 'Aracaju', state: 'SE', region: 'Nordeste', lat: -10.9472, lng: -37.0731 },
  { cityId: '2211001', city: 'Teresina', state: 'PI', region: 'Nordeste', lat: -5.0919, lng: -42.8034 },
  { cityId: '2111300', city: 'São Luís', state: 'MA', region: 'Nordeste', lat: -2.5307, lng: -44.3068 },
  { cityId: '5103403', city: 'Cuiabá', state: 'MT', region: 'Centro-Oeste', lat: -15.6014, lng: -56.0979 },
  { cityId: '5002704', city: 'Campo Grande', state: 'MS', region: 'Centro-Oeste', lat: -20.4697, lng: -54.6201 },
  { cityId: '1721000', city: 'Palmas', state: 'TO', region: 'Norte', lat: -10.2491, lng: -48.3243 },
  { cityId: '1100205', city: 'Porto Velho', state: 'RO', region: 'Norte', lat: -8.7612, lng: -63.9004 },
  { cityId: '1200401', city: 'Rio Branco', state: 'AC', region: 'Norte', lat: -9.9754, lng: -67.8249 },
  { cityId: '1600303', city: 'Macapá', state: 'AP', region: 'Norte', lat: 0.0349, lng: -51.0694 },
  { cityId: '1400100', city: 'Boa Vista', state: 'RR', region: 'Norte', lat: 2.8235, lng: -60.6758 },
];

const COORD_REFERENCE_MAP = new Map<string, CityCatalogItem>(
  BRAZIL_CITIES.map((c) => [c.cityId, c])
);

export const DEFAULT_CITY: CityCatalogItem = BRAZIL_CITIES[0]; // Used ONLY for initial seed/empty fallback display, NEVER as a geolocation substitute

export const DEFAULT_ACTIVE_CITY_IDS: string[] = [
  '3550308', // São Paulo - SP
  '3509502', // Campinas - SP
  '3106200', // Belo Horizonte - MG
  '3518800', // Guarulhos - SP
  '3534401', // Osasco - SP
];

export const DEFAULT_PLATFORM_CITIES: PlatformCity[] = [
  {
    id: '3550308',
    cityId: '3550308',
    name: 'São Paulo',
    state: 'SP',
    status: 'ATIVA',
    lat: -23.5505,
    lng: -46.6333,
    maxRadiusKm: 15,
    timezone: 'America/Sao_Paulo',
    launchDate: '2026-01-15',
  },
  {
    id: '3509502',
    cityId: '3509502',
    name: 'Campinas',
    state: 'SP',
    status: 'ATIVA',
    lat: -22.9099,
    lng: -47.0626,
    maxRadiusKm: 15,
    timezone: 'America/Sao_Paulo',
    launchDate: '2026-02-01',
  },
  {
    id: '3106200',
    cityId: '3106200',
    name: 'Belo Horizonte',
    state: 'MG',
    status: 'ATIVA',
    lat: -19.9167,
    lng: -43.9345,
    maxRadiusKm: 12,
    timezone: 'America/Sao_Paulo',
    launchDate: '2026-02-15',
  },
  {
    id: '3518800',
    cityId: '3518800',
    name: 'Guarulhos',
    state: 'SP',
    status: 'ATIVA',
    lat: -23.4538,
    lng: -46.5333,
    maxRadiusKm: 15,
    timezone: 'America/Sao_Paulo',
    launchDate: '2026-03-01',
  },
  {
    id: '3534401',
    cityId: '3534401',
    name: 'Osasco',
    state: 'SP',
    status: 'ATIVA',
    lat: -23.5329,
    lng: -46.7915,
    maxRadiusKm: 15,
    timezone: 'America/Sao_Paulo',
    launchDate: '2026-03-01',
  },
  {
    id: '4106902',
    cityId: '4106902',
    name: 'Curitiba',
    state: 'PR',
    status: 'EM_BREVE',
    lat: -25.4284,
    lng: -49.2733,
    maxRadiusKm: 15,
    timezone: 'America/Sao_Paulo',
    launchDate: '2026-09-01',
    comingSoonMessage:
      'Estamos cadastrando os primeiros restaurantes parceiros de Curitiba! Deixe seu contato para receber um cupom de inauguração.',
  },
  {
    id: '3548500',
    cityId: '3548500',
    name: 'Santos',
    state: 'SP',
    status: 'INATIVA',
    lat: -23.9608,
    lng: -46.3336,
    maxRadiusKm: 10,
    timezone: 'America/Sao_Paulo',
    comingSoonMessage:
      'Operação em Santos temporariamente pausada. Cadastre-se para ser avisado assim que reabrirmos.',
  },
];

export function ibgeMunicipalityToCatalogItem(m: IbgeMunicipality): CityCatalogItem {
  const ref = COORD_REFERENCE_MAP.get(m.cityId);
  return {
    cityId: m.cityId,
    city: m.city,
    state: m.state,
    region: m.region,
    lat: typeof m.lat === 'number' ? m.lat : ref?.lat ?? 0,
    lng: typeof m.lng === 'number' ? m.lng : ref?.lng ?? 0,
  };
}

export function platformCityToCatalogItem(city: PlatformCity): CityCatalogItem {
  return {
    cityId: city.cityId,
    city: city.name,
    state: city.state,
    lat: city.lat,
    lng: city.lng,
  };
}

export const SELECTED_CITY_STORAGE_KEY = 'entregaja_selected_city_v1';

export function normalizeCityText(input?: string | null): string {
  return normalizeIbgeText(input);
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
  if (isIbgeCatalogLoaded()) {
    const ibge = lookupIbgeByCodeSync(clean).municipality;
    if (ibge) return ibgeMunicipalityToCatalogItem(ibge);
  }
  return COORD_REFERENCE_MAP.get(clean);
}

export function findCityByNameAndState(
  cityName?: string | null,
  state?: string | null
): CityCatalogItem | undefined {
  if (isIbgeCatalogLoaded()) {
    const ibge = resolveIbgeByNameAndUfSync(cityName, state);
    if (ibge) return ibgeMunicipalityToCatalogItem(ibge);
  }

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

export function searchCities(
  query: string,
  maxResults = 25,
  options?: { activeCityIds?: Set<string> | string[]; platformCities?: PlatformCity[] }
): CityCatalogItem[] {
  if (isIbgeCatalogLoaded()) {
    return searchFullIbgeCatalogSync(query, {
      activeCityIds: options?.activeCityIds,
      platformCities: options?.platformCities,
      maxResults,
    }).map(ibgeMunicipalityToCatalogItem);
  }

  const q = normalizeCityText(query);
  if (!q) return BRAZIL_CITIES.slice(0, maxResults);

  const scored: { item: CityCatalogItem; score: number }[] = [];
  for (const item of BRAZIL_CITIES) {
    const cNorm = normalizeCityText(item.city);
    const sNorm = normalizeCityText(item.state);
    const full = `${cNorm} ${sNorm}`;
    if (item.cityId === q || cNorm === q || full === q) {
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

export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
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

export interface SuggestedCityInRadius {
  city: PlatformCity;
  distanceKm: number;
}

/**
 * Suggests active platform cities (excluding the store's base city) whose center falls within `radiusKm`
 * of the store coordinates. Owners still confirm manually before adding to `servedCityIds`.
 */
export function suggestActiveCitiesWithinRadius(params: {
  lat: number;
  lng: number;
  radiusKm: number;
  baseCityId?: string;
  activeCities: PlatformCity[];
  allowBeyondCityLimits?: boolean;
}): SuggestedCityInRadius[] {
  if (params.allowBeyondCityLimits === false) return [];
  if (!Number.isFinite(params.lat) || !Number.isFinite(params.lng) || params.radiusKm <= 0) {
    return [];
  }
  const results: SuggestedCityInRadius[] = [];
  for (const city of params.activeCities) {
    if (city.status !== 'ATIVA') continue;
    if (params.baseCityId && city.cityId === params.baseCityId) continue;
    if (!Number.isFinite(city.lat) || !Number.isFinite(city.lng)) continue;
    const dist = Math.round(haversineKm(params.lat, params.lng, city.lat, city.lng) * 100) / 100;
    if (dist <= params.radiusKm) {
      results.push({ city, distanceKm: dist });
    }
  }
  return results.sort((a, b) => a.distanceKm - b.distanceKm);
}

/**
 * Finds the nearest ACTIVE platform city to offer as an explicit, user-clicked suggestion
 * on the "Ainda não chegamos" screen (NEVER auto-selected or substituted silently!).
 */
export function findNearestActivePlatformCity(
  lat: number,
  lng: number,
  platformCities: PlatformCity[],
  excludeCityId?: string
): { city: PlatformCity; distanceKm: number } | null {
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0)) return null;
  let best: { city: PlatformCity; distanceKm: number } | null = null;
  for (const c of platformCities) {
    if (c.status !== 'ATIVA') continue;
    if (excludeCityId && c.cityId === excludeCityId) continue;
    if (!Number.isFinite(c.lat) || !Number.isFinite(c.lng)) continue;
    const d = Math.round(haversineKm(lat, lng, c.lat, c.lng) * 10) / 10;
    if (!best || d < best.distanceKm) {
      best = { city: c, distanceKm: d };
    }
  }
  return best;
}

/**
 * Strictly reverse-geocodes coordinates to the exact Brazilian IBGE municipality.
 * NEVER falls back to nearest active/catalog city or a fixed default city.
 */
export async function reverseGeocodeToCity(
  lat: number,
  lng: number
): Promise<CityCatalogItem | null> {
  const outcome = await reverseGeocodeCoordinatesToIbge(lat, lng);
  if (!outcome.ok) return null;
  return ibgeMunicipalityToCatalogItem(outcome.municipality);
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
  return null;
}

export function doesStoreServeCity(
  store: Pick<Store, 'cityId' | 'city' | 'state' | 'servedCityIds'>,
  targetOrCityId: string | { cityId?: string; city?: string; state?: string }
): boolean {
  const target =
    typeof targetOrCityId === 'string' ? { cityId: targetOrCityId } : targetOrCityId;
  const storeCityIds = buildServedCityIds(store.cityId, store.servedCityIds);

  if (isValidCityId(target.cityId) && storeCityIds.length > 0) {
    return storeCityIds.includes(target.cityId!.trim());
  }

  const mappedTarget = findCityByNameAndState(target.city, target.state);
  if (mappedTarget && storeCityIds.length > 0) {
    return storeCityIds.includes(mappedTarget.cityId);
  }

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
  config?: Pick<PlatformGlobalConfig, 'activeCityIds' | 'servedCities'> | null,
  platformCities?: PlatformCity[] | null
): string[] {
  if (platformCities && platformCities.length > 0) {
    return platformCities
      .filter((c) => c.status === 'ATIVA' && isValidCityId(c.cityId))
      .map((c) => c.cityId);
  }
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
  config?: Pick<PlatformGlobalConfig, 'activeCityIds' | 'servedCities'> | null,
  platformCities?: PlatformCity[] | null
): boolean {
  const activeIds = resolveActiveCityIds(config, platformCities);
  return activeIds.includes(cityId);
}

export function readStoredCityPreference(): StoredCityPreference | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(SELECTED_CITY_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<{
      cityId: string;
      city: string;
      state: string;
      region?: string;
      lat?: number;
      lng?: number;
      source?: CitySelectionSource;
      accuracyMeters?: number;
      confirmed?: boolean;
      updatedAt?: number;
    }>;
    if (parsed.cityId && isValidCityId(parsed.cityId) && parsed.city && parsed.state) {
      const ref = COORD_REFERENCE_MAP.get(parsed.cityId);
      return {
        city: {
          cityId: parsed.cityId,
          city: parsed.city,
          state: parsed.state,
          region: parsed.region || ref?.region,
          lat: typeof parsed.lat === 'number' ? parsed.lat : ref?.lat ?? 0,
          lng: typeof parsed.lng === 'number' ? parsed.lng : ref?.lng ?? 0,
        },
        source:
          parsed.source === 'geolocation' || parsed.source === 'address' ? parsed.source : 'manual',
        accuracyMeters:
          typeof parsed.accuracyMeters === 'number' ? parsed.accuracyMeters : undefined,
        confirmed: parsed.confirmed !== false,
        updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : Date.now(),
      };
    }
    if (parsed.cityId) {
      const found = findCityById(parsed.cityId);
      if (found) {
        return {
          city: found,
          source: 'manual',
          confirmed: true,
          updatedAt: Date.now(),
        };
      }
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

export function readStoredCity(): CityCatalogItem | null {
  return readStoredCityPreference()?.city || null;
}

export function writeStoredCityPreference(pref: {
  city: CityCatalogItem;
  source: CitySelectionSource;
  accuracyMeters?: number;
  confirmed?: boolean;
}): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      SELECTED_CITY_STORAGE_KEY,
      JSON.stringify({
        cityId: pref.city.cityId,
        city: pref.city.city,
        state: pref.city.state,
        region: pref.city.region,
        lat: pref.city.lat,
        lng: pref.city.lng,
        source: pref.source,
        accuracyMeters: pref.accuracyMeters,
        confirmed: pref.confirmed !== false,
        updatedAt: Date.now(),
      })
    );
  } catch {
    // ignore storage errors
  }
}

export function writeStoredCity(city: CityCatalogItem, source: CitySelectionSource = 'manual'): void {
  writeStoredCityPreference({ city, source, confirmed: true });
}
