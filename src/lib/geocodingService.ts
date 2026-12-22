/**
 * Accurate municipality geocoding & reverse-geocoding service for Brazil (IBGE).
 *
 * Strict rules enforced:
 * 1. NEVER guess a city via nearest-active-city / Haversine proximity or fallback to a fixed default city.
 * 2. When parsing Google Geocoding API results, ALWAYS use `administrative_area_level_2` (municipality)
 *    + `administrative_area_level_1` (UF). NEVER fall back to `locality` / `sublocality` / district names.
 * 3. Convert the detected municipality + UF to the official 7-digit IBGE code via the full 5,571-city catalog.
 */

import {
  IbgeMunicipality,
  loadIbgeCatalog,
  normalizeStateToUf,
  resolveIbgeByNameAndUf,
  UF_TO_STATE_NAME,
} from './ibgeCatalog';

export interface GoogleAddressComponent {
  long_name?: string;
  short_name?: string;
  longText?: string;
  shortText?: string;
  types: string[];
}

export interface GoogleGeocodeResult {
  formatted_address?: string;
  address_components?: GoogleAddressComponent[];
  types?: string[];
  geometry?: {
    location?: { lat: number; lng: number };
    location_type?: string;
  };
}

export interface ExtractedMunicipality {
  city: string;
  stateUf: string;
  formattedAddress?: string;
  ignoredLocality?: string;
}

export type ReverseGeocodeFailureReason =
  | 'offline'
  | 'api_error'
  | 'outside_brazil'
  | 'not_identified';

export type ReverseGeocodeOutcome =
  | {
      ok: true;
      municipality: IbgeMunicipality;
      lat: number;
      lng: number;
      provider: 'google' | 'nominatim' | 'test-bridge';
      formattedAddress?: string;
    }
  | {
      ok: false;
      reason: ReverseGeocodeFailureReason;
      message: string;
    };

export interface GeoTestBridge {
  /** Simulates navigator.geolocation.getCurrentPosition result */
  position?: {
    lat: number;
    lng: number;
    accuracyMeters?: number;
  };
  /** Simulates geolocation error: 1=PERMISSION_DENIED, 2=POSITION_UNAVAILABLE, 3=TIMEOUT */
  geoErrorCode?: 1 | 2 | 3;
  /** Optional custom reverse geocode override */
  reverseGeocode?: (lat: number, lng: number) => Promise<ReverseGeocodeOutcome>;
  /** Optional custom forward geocode override */
  forwardGeocode?: (
    cityName: string,
    stateUf: string
  ) => Promise<{ ok: true; lat: number; lng: number; provider: string } | { ok: false; message: string }>;
}

declare global {
  interface Window {
    __ENTREGAJA_GEO_TEST_BRIDGE__?: GeoTestBridge;
  }
}

function getCompLong(c?: GoogleAddressComponent): string {
  return String(c?.long_name || c?.longText || '').trim();
}

function getCompShort(c?: GoogleAddressComponent): string {
  return String(c?.short_name || c?.shortText || c?.long_name || c?.longText || '').trim();
}

/**
 * Extracts the exact Brazilian municipality (`administrative_area_level_2`) and UF (`administrative_area_level_1`)
 * from Google Geocoding API results.
 *
 * CRITICAL: Strictly ignores `locality`, `sublocality`, `neighborhood`, and district components so
 * rural areas and districts (e.g. "Ibitu" -> Barretos, "Talhado" -> São José do Rio Preto) ALWAYS
 * resolve to their official IBGE municipality.
 */
export function extractMunicipalityFromGoogleGeocodeResults(
  results: GoogleGeocodeResult[] | null | undefined
): ExtractedMunicipality | null {
  if (!Array.isArray(results) || results.length === 0) return null;

  // Prefer results that explicitly contain administrative_area_level_2
  for (const res of results) {
    const comps = res.address_components || [];
    if (comps.length === 0) continue;

    const countryComp = comps.find((c) => c.types.includes('country'));
    if (countryComp) {
      const countryCode = getCompShort(countryComp).toUpperCase();
      if (countryCode && countryCode !== 'BR' && countryCode !== 'BRASIL' && countryCode !== 'BRAZIL') {
        continue;
      }
    }

    const level2 = comps.find((c) => c.types.includes('administrative_area_level_2'));
    const level1 = comps.find((c) => c.types.includes('administrative_area_level_1'));
    const locality = comps.find((c) => c.types.includes('locality'));

    const uf =
      normalizeStateToUf(getCompShort(level1)) || normalizeStateToUf(getCompLong(level1));

    if (level2 && uf) {
      const municipalityName = getCompLong(level2);
      if (municipalityName) {
        return {
          city: municipalityName,
          stateUf: uf,
          formattedAddress: res.formatted_address,
          ignoredLocality: locality ? getCompLong(locality) : undefined,
        };
      }
    }
  }

  // Unique Brazilian constitutional exception: Distrito Federal (DF) has only 1 IBGE municipality: Brasília (5300108).
  // In rural DF areas Google sometimes omits administrative_area_level_2 while still returning administrative_area_level_1 = DF.
  for (const res of results) {
    const comps = res.address_components || [];
    const level1 = comps.find((c) => c.types.includes('administrative_area_level_1'));
    const uf =
      normalizeStateToUf(getCompShort(level1)) || normalizeStateToUf(getCompLong(level1));
    if (uf === 'DF') {
      return {
        city: 'Brasília',
        stateUf: 'DF',
        formattedAddress: res.formatted_address,
      };
    }
  }

  return null;
}

/**
 * Extracts municipality and UF from OpenStreetMap Nominatim zoom=10 response.
 * Strictly reads municipality-level fields (`city`, `town`, `municipality`), NEVER `suburb`/`village`/`hamlet`.
 */
export function extractMunicipalityFromNominatimPayload(payload: unknown): ExtractedMunicipality | null {
  if (!payload || typeof payload !== 'object') return null;
  const data = payload as {
    display_name?: string;
    address?: Record<string, string | undefined>;
  };
  const addr = data.address;
  if (!addr) return null;

  if (addr.country_code && addr.country_code.toLowerCase() !== 'br') {
    return null;
  }

  const uf =
    normalizeStateToUf(addr['ISO3166-2-lvl4']) || normalizeStateToUf(addr.state);
  if (!uf) return null;

  // At zoom=10, Nominatim returns the official Brazilian municipality in city, town, or municipality
  const municipalityName = (addr.city || addr.town || addr.municipality || '').trim();
  if (municipalityName) {
    return {
      city: municipalityName,
      stateUf: uf,
      formattedAddress: data.display_name,
    };
  }

  if (uf === 'DF') {
    return {
      city: 'Brasília',
      stateUf: 'DF',
      formattedAddress: data.display_name,
    };
  }

  return null;
}

function getGoogleMapsApiKey(): string | undefined {
  try {
    const key = (import.meta as unknown as { env?: Record<string, string | undefined> })?.env
      ?.VITE_GOOGLE_MAPS_API_KEY;
    return key?.trim() || undefined;
  } catch {
    return undefined;
  }
}

const nominatimReverseCache = new Map<string, ReverseGeocodeOutcome>();
const nominatimForwardCache = new Map<string, { lat: number; lng: number }>();
let lastNominatimCallAt = 0;

async function waitForNominatimSlot(): Promise<void> {
  const now = Date.now();
  const elapsed = now - lastNominatimCallAt;
  if (elapsed < 1050) {
    await new Promise((resolve) => setTimeout(resolve, 1050 - elapsed));
  }
  lastNominatimCallAt = Date.now();
}

async function fetchJsonWithTimeout(
  url: string,
  timeoutMs = 8000,
  options?: { isNominatim?: boolean }
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const headers: Record<string, string> = { Accept: 'application/json' };
  // In non-browser runtimes (Node/tests), Nominatim requires a descriptive User-Agent header.
  // Browsers prohibit manually setting User-Agent and send their own automatically.
  if (options?.isNominatim && typeof window === 'undefined') {
    headers['User-Agent'] = 'EntregaJa-Geocoder/1.0 (https://entregaja.app)';
  }
  try {
    return await fetch(url, { signal: controller.signal, headers });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Reverse-geocodes exact coordinates (lat, lng) to an official 7-digit IBGE municipality.
 * Primary: Google Geocoding REST API (strictly `administrative_area_level_2` + `administrative_area_level_1`).
 * Secondary (only when Maps API key is not configured/available): Nominatim municipality boundary (zoom=10).
 * NEVER falls back to nearest active city, nearest catalog city, or default city.
 */
export async function reverseGeocodeCoordinatesToIbge(
  lat: number,
  lng: number,
  options?: { apiKeyOverride?: string; skipNominatimFallback?: boolean }
): Promise<ReverseGeocodeOutcome> {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return {
      ok: false,
      reason: 'not_identified',
      message: 'Coordenadas inválidas. Selecione sua cidade manualmente na busca.',
    };
  }

  // Test bridge hook (strictly for automated Playwright / unit verification)
  if (typeof window !== 'undefined' && window.__ENTREGAJA_GEO_TEST_BRIDGE__?.reverseGeocode) {
    return window.__ENTREGAJA_GEO_TEST_BRIDGE__.reverseGeocode(lat, lng);
  }

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {
      ok: false,
      reason: 'offline',
      message:
        'Sem conexão com a internet para identificar seu município. Reconecte-se ou escolha sua cidade manualmente.',
    };
  }

  await loadIbgeCatalog();

  const apiKey = options?.apiKeyOverride ?? getGoogleMapsApiKey();
  let sawNetworkError = false;

  // 1. Primary: Google Geocoding REST API (modern replacement for legacy google.maps.Geocoder)
  if (apiKey) {
    try {
      const url = `https://maps.googleapis.com/maps/api/geocode/json?latlng=${encodeURIComponent(
        `${lat},${lng}`
      )}&language=pt-BR&region=br&key=${encodeURIComponent(apiKey)}`;
      const res = await fetchJsonWithTimeout(url, 8000);
      if (res.status === 429) {
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
        }
        sawNetworkError = true;
      } else if (!res.ok) {
        sawNetworkError = true;
      } else {
        const payload = (await res.json()) as {
          status?: string;
          results?: GoogleGeocodeResult[];
        };
        if (payload.status === 'OVER_QUERY_LIMIT' && typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
          sawNetworkError = true;
        }
        if (payload.status === 'OK' && Array.isArray(payload.results)) {
          const extracted = extractMunicipalityFromGoogleGeocodeResults(payload.results);
          if (extracted) {
            const ibge = await resolveIbgeByNameAndUf(extracted.city, extracted.stateUf);
            if (ibge) {
              return {
                ok: true,
                municipality: { ...ibge, lat, lng },
                lat,
                lng,
                provider: 'google',
                formattedAddress: extracted.formattedAddress,
              };
            }
          } else {
            // Check if point is explicitly outside Brazil
            const firstComps = payload.results[0]?.address_components || [];
            const country = firstComps.find((c) => c.types.includes('country'));
            const countryShort = getCompShort(country).toUpperCase();
            if (countryShort && countryShort !== 'BR') {
              return {
                ok: false,
                reason: 'outside_brazil',
                message:
                  'Sua localização atual parece estar fora do Brasil (ou usando VPN). Escolha sua cidade manualmente.',
              };
            }
          }
        }
      }
    } catch {
      sawNetworkError = true;
    }
  }

  // 2. Secondary real geocoder (municipality-level zoom=10) when Google API key is absent or unavailable
  if (!options?.skipNominatimFallback) {
    const cacheKey = `${lat.toFixed(4)},${lng.toFixed(4)}`;
    const cached = nominatimReverseCache.get(cacheKey);
    if (cached) {
      return cached;
    }

    try {
      const nomUrl = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(
        String(lat)
      )}&lon=${encodeURIComponent(String(lng))}&zoom=10&addressdetails=1&accept-language=pt-BR`;

      await waitForNominatimSlot();
      let res = await fetchJsonWithTimeout(nomUrl, 8000, { isNominatim: true });
      if (res.status === 429) {
        await new Promise((resolve) => setTimeout(resolve, 1300));
        lastNominatimCallAt = Date.now();
        res = await fetchJsonWithTimeout(nomUrl, 8000, { isNominatim: true });
      }

      if (!res.ok) {
        sawNetworkError = true;
      } else {
        const payload = (await res.json()) as {
          error?: string;
          address?: { country_code?: string };
        };
        if (payload?.address?.country_code && payload.address.country_code.toLowerCase() !== 'br') {
          const outRes: ReverseGeocodeOutcome = {
            ok: false,
            reason: 'outside_brazil',
            message:
              'Sua localização atual parece estar fora do Brasil (ou usando VPN). Escolha sua cidade manualmente.',
          };
          nominatimReverseCache.set(cacheKey, outRes);
          return outRes;
        }
        const extracted = extractMunicipalityFromNominatimPayload(payload);
        if (extracted) {
          const ibge = await resolveIbgeByNameAndUf(extracted.city, extracted.stateUf);
          if (ibge) {
            const okRes: ReverseGeocodeOutcome = {
              ok: true,
              municipality: { ...ibge, lat, lng },
              lat,
              lng,
              provider: 'nominatim',
              formattedAddress: extracted.formattedAddress,
            };
            nominatimReverseCache.set(cacheKey, okRes);
            return okRes;
          }
        }
      }
    } catch {
      sawNetworkError = true;
    }
  }

  if (sawNetworkError) {
    return {
      ok: false,
      reason: 'api_error',
      message:
        'Não foi possível consultar o serviço de localização agora. Verifique sua internet e tente novamente ou escolha sua cidade manualmente.',
    };
  }

  return {
    ok: false,
    reason: 'not_identified',
    message:
      'Não foi possível identificar com certeza o município da sua localização. Escolha sua cidade manualmente na busca.',
  };
}

/**
 * Forward-geocodes a Brazilian municipality ("Município, UF, Brasil") to obtain its geographic center.
 */
export async function forwardGeocodeCityCenter(
  cityName: string,
  stateUf: string,
  options?: { apiKeyOverride?: string }
): Promise<
  | { ok: true; lat: number; lng: number; provider: 'google' | 'nominatim' | 'test-bridge' }
  | { ok: false; message: string }
> {
  const cleanCity = cityName.trim();
  const uf = normalizeStateToUf(stateUf) || stateUf.trim().toUpperCase();
  if (!cleanCity || !uf) {
    return { ok: false, message: 'Informe nome do município e UF para buscar as coordenadas.' };
  }

  if (typeof window !== 'undefined' && window.__ENTREGAJA_GEO_TEST_BRIDGE__?.forwardGeocode) {
    const res = await window.__ENTREGAJA_GEO_TEST_BRIDGE__.forwardGeocode(cleanCity, uf);
    if (res.ok) {
      return { ok: true, lat: res.lat, lng: res.lng, provider: 'test-bridge' };
    }
    return res;
  }

  const apiKey = options?.apiKeyOverride ?? getGoogleMapsApiKey();
  const stateFull = UF_TO_STATE_NAME[uf] || uf;

  if (apiKey) {
    try {
      const addressQuery = `${cleanCity}, ${stateFull}, Brasil`;
      const url = `https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(
        addressQuery
      )}&components=country:BR|administrative_area:${encodeURIComponent(
        uf
      )}&language=pt-BR&region=br&key=${encodeURIComponent(apiKey)}`;
      const res = await fetchJsonWithTimeout(url, 8000);
      if (res.ok) {
        const data = (await res.json()) as { status?: string; results?: GoogleGeocodeResult[] };
        const loc = data.results?.[0]?.geometry?.location;
        if (data.status === 'OK' && loc && Number.isFinite(loc.lat) && Number.isFinite(loc.lng)) {
          return {
            ok: true,
            lat: Math.round(loc.lat * 1_000_000) / 1_000_000,
            lng: Math.round(loc.lng * 1_000_000) / 1_000_000,
            provider: 'google',
          };
        }
      }
    } catch {
      // Fall through to Nominatim
    }
  }

  const fwdKey = `${cleanCity.toLowerCase()}|${uf}`;
  const cachedFwd = nominatimForwardCache.get(fwdKey);
  if (cachedFwd) {
    return { ok: true, lat: cachedFwd.lat, lng: cachedFwd.lng, provider: 'nominatim' };
  }

  try {
    const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&city=${encodeURIComponent(
      cleanCity
    )}&state=${encodeURIComponent(stateFull)}&country=Brazil&limit=3&accept-language=pt-BR`;
    await waitForNominatimSlot();
    const res = await fetchJsonWithTimeout(url, 8000, { isNominatim: true });
    if (res.ok) {
      const list = (await res.json()) as Array<{ lat?: string; lon?: string }>;
      if (Array.isArray(list) && list.length > 0) {
        const lat = Number(list[0].lat);
        const lng = Number(list[0].lon);
        if (Number.isFinite(lat) && Number.isFinite(lng)) {
          const rounded = {
            lat: Math.round(lat * 1_000_000) / 1_000_000,
            lng: Math.round(lng * 1_000_000) / 1_000_000,
          };
          nominatimForwardCache.set(fwdKey, rounded);
          return {
            ok: true,
            lat: rounded.lat,
            lng: rounded.lng,
            provider: 'nominatim',
          };
        }
      }
    }
  } catch {
    // ignore
  }

  return {
    ok: false,
    message: `Não foi possível obter automaticamente o centro geográfico de ${cleanCity} - ${uf}. Ajuste o marcador no mapa.`,
  };
}

export interface CoordinatesCityCheckResult {
  valid: boolean;
  status: 'matched' | 'mismatch' | 'unverified';
  detectedCity: IbgeMunicipality | null;
  message: string;
}

/**
 * Verifies via reverse geocoding that a map pin (lat, lng) actually falls inside the expected IBGE municipality.
 */
export async function verifyCoordinatesInsideCity(params: {
  lat: number;
  lng: number;
  expectedCityId: string;
  expectedName: string;
  expectedState: string;
  context?: 'city_center' | 'store_address';
}): Promise<CoordinatesCityCheckResult> {
  const rev = await reverseGeocodeCoordinatesToIbge(params.lat, params.lng);
  if (!rev.ok) {
    return {
      valid: false,
      status: 'unverified',
      detectedCity: null,
      message: rev.message,
    };
  }

  if (rev.municipality.cityId === params.expectedCityId) {
    return {
      valid: true,
      status: 'matched',
      detectedCity: rev.municipality,
      message: `Coordenadas confirmadas dentro de ${rev.municipality.city} - ${rev.municipality.state} (IBGE ${rev.municipality.cityId}).`,
    };
  }

  if (params.context === 'store_address') {
    return {
      valid: false,
      status: 'mismatch',
      detectedCity: rev.municipality,
      message: `O endereço fica em ${rev.municipality.city} - ${rev.municipality.state}, mas a cidade escolhida é ${params.expectedName} - ${params.expectedState}.`,
    };
  }

  return {
    valid: false,
    status: 'mismatch',
    detectedCity: rev.municipality,
    message: `O ponto selecionado cai em ${rev.municipality.city} - ${rev.municipality.state} (IBGE ${rev.municipality.cityId}), e não em ${params.expectedName} - ${params.expectedState} (IBGE ${params.expectedCityId}). Corrija no mapa antes de salvar.`,
  };
}
