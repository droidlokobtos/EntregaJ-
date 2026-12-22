import { PlatformCity } from '../types/domain';

export interface IbgeMunicipality {
  /** Official 7-digit IBGE municipality code */
  cityId: string;
  /** Official municipality name from IBGE */
  city: string;
  /** 2-letter Brazilian UF (e.g. SP, MG, PR) */
  state: string;
  /** Official IBGE macro-region (Norte, Nordeste, Centro-Oeste, Sudeste, Sul) */
  region: string;
  /** Optional center coordinates when known */
  lat?: number;
  lng?: number;
}

interface RawIbgeBundle {
  version: string;
  source: string;
  count: number;
  generatedAt: string;
  items: [string, string, string, string][];
}

export const IBGE_API_BASE = 'https://servicodados.ibge.gov.br/api/v1/localidades/municipios';
const IBGE_LOCAL_CACHE_KEY = 'entregaja_ibge_catalog_cache_v1';
const IBGE_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

export const STATE_NAME_TO_UF: Record<string, string> = {
  acre: 'AC',
  alagoas: 'AL',
  amapa: 'AP',
  amazonas: 'AM',
  bahia: 'BA',
  ceara: 'CE',
  'distrito federal': 'DF',
  'espirito santo': 'ES',
  goias: 'GO',
  maranhao: 'MA',
  'mato grosso': 'MT',
  'mato grosso do sul': 'MS',
  'minas gerais': 'MG',
  para: 'PA',
  paraiba: 'PB',
  parana: 'PR',
  pernambuco: 'PE',
  piaui: 'PI',
  'rio de janeiro': 'RJ',
  'rio grande do norte': 'RN',
  'rio grande do sul': 'RS',
  rondonia: 'RO',
  roraima: 'RR',
  'santa catarina': 'SC',
  'sao paulo': 'SP',
  sergipe: 'SE',
  tocantins: 'TO',
};

export const UF_TO_STATE_NAME: Record<string, string> = {
  AC: 'Acre',
  AL: 'Alagoas',
  AP: 'Amapá',
  AM: 'Amazonas',
  BA: 'Bahia',
  CE: 'Ceará',
  DF: 'Distrito Federal',
  ES: 'Espírito Santo',
  GO: 'Goiás',
  MA: 'Maranhão',
  MT: 'Mato Grosso',
  MS: 'Mato Grosso do Sul',
  MG: 'Minas Gerais',
  PA: 'Pará',
  PB: 'Paraíba',
  PR: 'Paraná',
  PE: 'Pernambuco',
  PI: 'Piauí',
  RJ: 'Rio de Janeiro',
  RN: 'Rio Grande do Norte',
  RS: 'Rio Grande do Sul',
  RO: 'Rondônia',
  RR: 'Roraima',
  SC: 'Santa Catarina',
  SP: 'São Paulo',
  SE: 'Sergipe',
  TO: 'Tocantins',
};

export const VALID_UFS = new Set<string>(Object.keys(UF_TO_STATE_NAME));

export function normalizeIbgeText(input?: string | null): string {
  return String(input || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeStateToUf(rawState?: string | null): string | null {
  if (!rawState) return null;
  const trimmed = rawState.trim().toUpperCase();
  if (trimmed.length === 2 && VALID_UFS.has(trimmed)) {
    return trimmed;
  }
  // Handle ISO3166-2 like "BR-SP"
  if (/^BR-[A-Z]{2}$/.test(trimmed)) {
    const uf = trimmed.slice(3);
    if (VALID_UFS.has(uf)) return uf;
  }
  const norm = normalizeIbgeText(rawState);
  if (STATE_NAME_TO_UF[norm]) return STATE_NAME_TO_UF[norm];
  // Handle "State of São Paulo" / "Estado de São Paulo"
  const stripped = norm.replace(/^(state of|estado de|estado do|estado da)\s+/, '');
  if (STATE_NAME_TO_UF[stripped]) return STATE_NAME_TO_UF[stripped];
  return null;
}

export function getDefaultTimezoneForUf(uf?: string | null): string {
  const clean = normalizeStateToUf(uf);
  switch (clean) {
    case 'AC':
      return 'America/Rio_Branco';
    case 'AM':
    case 'MT':
    case 'MS':
    case 'RO':
    case 'RR':
      return 'America/Manaus';
    case 'PA':
    case 'AP':
      return 'America/Belem';
    case 'CE':
    case 'MA':
    case 'PI':
    case 'RN':
    case 'PB':
      return 'America/Fortaleza';
    case 'PE':
    case 'AL':
    case 'SE':
    case 'BA':
      return 'America/Recife';
    default:
      return 'America/Sao_Paulo';
  }
}

interface CatalogIndex {
  version: string;
  list: IbgeMunicipality[];
  byCode7: Map<string, IbgeMunicipality>;
  byCode6: Map<string, IbgeMunicipality>;
  byNormNameAndUf: Map<string, IbgeMunicipality>;
  byNormName: Map<string, IbgeMunicipality[]>;
  /** Precomputed normalized search keys aligned with `list` */
  searchKeys: { cityNorm: string; ufNorm: string; full: string; code: string }[];
}

let activeIndex: CatalogIndex | null = null;
let loadPromise: Promise<CatalogIndex> | null = null;
let backgroundApiRefreshStarted = false;

function buildIndex(list: IbgeMunicipality[], version: string): CatalogIndex {
  const byCode7 = new Map<string, IbgeMunicipality>();
  const byCode6 = new Map<string, IbgeMunicipality>();
  const byNormNameAndUf = new Map<string, IbgeMunicipality>();
  const byNormName = new Map<string, IbgeMunicipality[]>();
  const searchKeys: { cityNorm: string; ufNorm: string; full: string; code: string }[] = [];

  for (const item of list) {
    byCode7.set(item.cityId, item);
    if (item.cityId.length === 7) {
      const prefix6 = item.cityId.slice(0, 6);
      if (!byCode6.has(prefix6)) {
        byCode6.set(prefix6, item);
      }
    }
    const cityNorm = normalizeIbgeText(item.city);
    const ufNorm = item.state.toLowerCase();
    byNormNameAndUf.set(`${cityNorm}|${item.state}`, item);
    const arr = byNormName.get(cityNorm);
    if (arr) {
      arr.push(item);
    } else {
      byNormName.set(cityNorm, [item]);
    }
    searchKeys.push({
      cityNorm,
      ufNorm,
      full: `${cityNorm} ${ufNorm}`,
      code: item.cityId,
    });
  }

  return {
    version,
    list,
    byCode7,
    byCode6,
    byNormNameAndUf,
    byNormName,
    searchKeys,
  };
}

function tuplesToMunicipalities(items: [string, string, string, string][]): IbgeMunicipality[] {
  return items.map(([cityId, city, state, region]) => ({
    cityId,
    city,
    state,
    region,
  }));
}

function parseIbgeApiMunicipality(raw: unknown): IbgeMunicipality | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const idRaw = obj.id;
  if (idRaw === undefined || idRaw === null) return null;
  const cityId = String(idRaw).replace(/\D/g, '');
  if (!/^\d{7}$/.test(cityId)) return null;
  const city = String(obj.nome || '').trim();
  if (!city) return null;

  const micro = obj.microrregiao as Record<string, unknown> | undefined;
  const meso = micro?.mesorregiao as Record<string, unknown> | undefined;
  const ufObj =
    (meso?.UF as Record<string, unknown> | undefined) ||
    ((
      (obj['regiao-imediata'] as Record<string, unknown> | undefined)?.['regiao-intermediaria'] as
        | Record<string, unknown>
        | undefined
    )?.UF as Record<string, unknown> | undefined);

  const uf = String(ufObj?.sigla || '').trim().toUpperCase();
  if (!VALID_UFS.has(uf)) return null;
  const regObj = ufObj?.regiao as Record<string, unknown> | undefined;
  const region = String(regObj?.nome || '').trim() || 'Brasil';
  return { cityId, city, state: uf, region };
}

function readCachedApiBundle(): { items: [string, string, string, string][]; version: string } | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(IBGE_LOCAL_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as {
      savedAt?: number;
      version?: string;
      items?: [string, string, string, string][];
    };
    if (
      parsed &&
      typeof parsed.savedAt === 'number' &&
      Date.now() - parsed.savedAt < IBGE_CACHE_TTL_MS &&
      Array.isArray(parsed.items) &&
      parsed.items.length >= 5500
    ) {
      return { items: parsed.items, version: parsed.version || 'ibge-api-cached' };
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

function writeCachedApiBundle(items: [string, string, string, string][]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      IBGE_LOCAL_CACHE_KEY,
      JSON.stringify({
        savedAt: Date.now(),
        version: 'ibge-api-live',
        items,
      })
    );
  } catch {
    // ignore quota errors
  }
}

async function refreshFromIbgeApiInBackground(): Promise<void> {
  if (typeof window === 'undefined' || typeof fetch === 'undefined') return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 8000);
    const res = await fetch(`${IBGE_API_BASE}?orderBy=nome`, { signal: controller.signal });
    window.clearTimeout(timer);
    if (!res.ok) return;
    const json = (await res.json()) as unknown[];
    if (!Array.isArray(json) || json.length < 5500) return;
    const parsed: IbgeMunicipality[] = [];
    const tuples: [string, string, string, string][] = [];
    for (const row of json) {
      const m = parseIbgeApiMunicipality(row);
      if (m) {
        parsed.push(m);
        tuples.push([m.cityId, m.city, m.state, m.region]);
      }
    }
    if (parsed.length >= 5500) {
      activeIndex = buildIndex(parsed, 'ibge-api-live');
      writeCachedApiBundle(tuples);
    }
  } catch {
    // Silent fallback: embedded catalog remains active
  }
}

/**
 * Loads the complete Brazilian IBGE municipality catalog (5,570+ municipalities) on demand.
 * Uses the static versioned bundle embedded in the app so it works offline or if IBGE API is down,
 * and refreshes in background from servicodados.ibge.gov.br when online.
 */
export async function loadIbgeCatalog(options?: {
  refreshFromApi?: boolean;
}): Promise<IbgeMunicipality[]> {
  if (!activeIndex) {
    if (!loadPromise) {
      loadPromise = (async () => {
        // 1. Check fresh local API cache first, otherwise load versioned static bundle on demand
        const cached = readCachedApiBundle();
        if (cached) {
          activeIndex = buildIndex(tuplesToMunicipalities(cached.items), cached.version);
          return activeIndex;
        }
        const mod = (await import('../data/ibge-municipios-v1.json')) as unknown as {
          default?: RawIbgeBundle;
        } & Partial<RawIbgeBundle>;
        const bundle = (mod.default || mod) as RawIbgeBundle;
        activeIndex = buildIndex(tuplesToMunicipalities(bundle.items), bundle.version || 'ibge-v1');
        return activeIndex;
      })();
    }
    await loadPromise;
  }

  if (options?.refreshFromApi && !backgroundApiRefreshStarted) {
    backgroundApiRefreshStarted = true;
    void refreshFromIbgeApiInBackground();
  }

  return activeIndex!.list;
}

export function isIbgeCatalogLoaded(): boolean {
  return activeIndex !== null;
}

export function getLoadedIbgeCatalogSync(): IbgeMunicipality[] {
  return activeIndex ? activeIndex.list : [];
}

export interface IbgeCodeLookupResult {
  municipality: IbgeMunicipality | null;
  convertedFrom6Digits?: boolean;
  warning?: string;
  source: 'api' | 'embedded' | 'none';
}

export function lookupIbgeByCodeSync(rawCode?: string | null): Omit<IbgeCodeLookupResult, 'source'> {
  if (!activeIndex || !rawCode) return { municipality: null };
  const digits = String(rawCode).replace(/\D/g, '');
  if (digits.length === 7) {
    return { municipality: activeIndex.byCode7.get(digits) || null };
  }
  if (digits.length === 6) {
    const match = activeIndex.byCode6.get(digits) || null;
    if (match) {
      return {
        municipality: match,
        convertedFrom6Digits: true,
        warning: `Código de 6 dígitos (${digits}) convertido automaticamente para o código oficial IBGE de 7 dígitos: ${match.cityId} (${match.city} - ${match.state}).`,
      };
    }
  }
  return { municipality: null };
}

/**
 * Looks up a municipality by 7-digit IBGE code (or converts a 6-digit IBGE code with warning).
 * Optionally queries the live IBGE API (`servicodados.ibge.gov.br/api/v1/localidades/municipios/{codigo}`)
 * with automatic fallback to the embedded full IBGE catalog.
 */
export async function lookupIbgeByCode(
  rawCode?: string | null,
  options?: { queryApi?: boolean }
): Promise<IbgeCodeLookupResult> {
  await loadIbgeCatalog();
  const digits = String(rawCode || '').replace(/\D/g, '');
  if (!digits || (digits.length !== 6 && digits.length !== 7)) {
    return { municipality: null, source: 'none' };
  }

  const syncMatch = lookupIbgeByCodeSync(digits);
  const code7 = syncMatch.municipality?.cityId || (digits.length === 7 ? digits : '');

  if (options?.queryApi && code7 && typeof fetch !== 'undefined') {
    const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
    if (!isOffline) {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 5000);
        const res = await fetch(`${IBGE_API_BASE}/${code7}`, { signal: controller.signal });
        clearTimeout(timer);
        if (res.ok) {
          const json = await res.json();
          const parsed = parseIbgeApiMunicipality(json);
          if (parsed) {
            return {
              municipality: parsed,
              convertedFrom6Digits: syncMatch.convertedFrom6Digits,
              warning: syncMatch.warning,
              source: 'api',
            };
          }
          // IBGE API returns [] when code does not exist
          if (Array.isArray(json) && json.length === 0) {
            return { municipality: null, source: 'api' };
          }
        }
      } catch {
        // Fallback seamlessly to embedded catalog
      }
    }
  }

  if (syncMatch.municipality) {
    return {
      municipality: syncMatch.municipality,
      convertedFrom6Digits: syncMatch.convertedFrom6Digits,
      warning: syncMatch.warning,
      source: 'embedded',
    };
  }

  return { municipality: null, source: 'none' };
}

export function resolveIbgeByNameAndUfSync(
  cityName?: string | null,
  stateOrUf?: string | null
): IbgeMunicipality | null {
  if (!activeIndex) return null;
  const normName = normalizeIbgeText(cityName);
  if (!normName) return null;
  const uf = normalizeStateToUf(stateOrUf);

  if (uf) {
    const exact = activeIndex.byNormNameAndUf.get(`${normName}|${uf}`);
    if (exact) return exact;

    // Handle common variations like "Mogi-Mirim" vs "Mogi Mirim" or "Sant'Ana do Livramento"
    const compactTarget = normName.replace(/\s+/g, '');
    for (const item of activeIndex.list) {
      if (item.state !== uf) continue;
      if (normalizeIbgeText(item.city).replace(/\s+/g, '') === compactTarget) {
        return item;
      }
    }
    return null;
  }

  const candidates = activeIndex.byNormName.get(normName);
  if (candidates && candidates.length === 1) {
    return candidates[0];
  }
  return null;
}

export async function resolveIbgeByNameAndUf(
  cityName?: string | null,
  stateOrUf?: string | null
): Promise<IbgeMunicipality | null> {
  await loadIbgeCatalog();
  return resolveIbgeByNameAndUfSync(cityName, stateOrUf);
}

export interface IbgeValidationResult {
  valid: boolean;
  error?: string;
  warning?: string;
  official?: IbgeMunicipality;
  normalizedCode7?: string;
  source?: 'api' | 'embedded' | 'none';
}

/**
 * Mandatory Master validation when creating/auditing a city:
 * - Numeric 7-digit IBGE code (accepts 6 digits ONLY by converting to 7 digits via catalog with warning)
 * - Code must exist in IBGE catalog
 * - Provided Name + UF must match the official IBGE municipality for that code
 * - No duplicates against `existingCityIds`
 */
export async function validateIbgeCityTriplet(params: {
  cityId: string;
  name: string;
  state: string;
  existingCityIds?: string[];
  queryApi?: boolean;
}): Promise<IbgeValidationResult> {
  await loadIbgeCatalog();
  const rawDigits = String(params.cityId || '').replace(/\D/g, '');
  if (!rawDigits) {
    return { valid: false, error: 'Informe o código IBGE de 7 dígitos do município.' };
  }
  if (rawDigits.length !== 7 && rawDigits.length !== 6) {
    return {
      valid: false,
      error: `Código IBGE inválido ("${params.cityId}"). O código oficial do IBGE deve ter exatamente 7 dígitos numéricos.`,
    };
  }

  const lookup = await lookupIbgeByCode(rawDigits, { queryApi: params.queryApi });
  if (!lookup.municipality) {
    return {
      valid: false,
      error: `O código IBGE ${rawDigits} não existe no catálogo oficial do IBGE.`,
      source: lookup.source,
    };
  }

  const official = lookup.municipality;
  const inputName = params.name.trim();
  const inputUf = normalizeStateToUf(params.state) || params.state.trim().toUpperCase();

  if (!inputName) {
    return { valid: false, error: 'Informe o nome oficial do município.', official };
  }
  if (!inputUf || !VALID_UFS.has(inputUf)) {
    return { valid: false, error: 'UF inválida. Informe a sigla de 2 letras (ex.: SP).', official };
  }

  const nameMatches = normalizeIbgeText(inputName) === normalizeIbgeText(official.city);
  const ufMatches = inputUf === official.state;

  if (!nameMatches || !ufMatches) {
    return {
      valid: false,
      official,
      normalizedCode7: official.cityId,
      source: lookup.source,
      error: `O código ${official.cityId} pertence a ${official.city} - ${official.state}, não a ${inputName} - ${inputUf}.`,
    };
  }

  if (params.existingCityIds && params.existingCityIds.includes(official.cityId)) {
    return {
      valid: false,
      official,
      normalizedCode7: official.cityId,
      source: lookup.source,
      error: `A cidade ${official.city} - ${official.state} (IBGE ${official.cityId}) já está cadastrada.`,
    };
  }

  return {
    valid: true,
    official,
    normalizedCode7: official.cityId,
    warning: lookup.warning,
    source: lookup.source,
  };
}

/**
 * Searches all 5,571 Brazilian municipalities (accent & case insensitive):
 * - By name ("Barretos", "Sao Jose do Rio Preto")
 * - By name + UF ("Barretos SP", "barretos - sp")
 * - By 7-digit IBGE code ("3505500")
 * Orders ACTIVE platform cities FIRST, then exact/prefix relevance, then alphabetical.
 */
export function searchFullIbgeCatalogSync(
  query: string,
  options?: {
    activeCityIds?: Set<string> | string[];
    platformCities?: PlatformCity[];
    maxResults?: number;
  }
): IbgeMunicipality[] {
  if (!activeIndex) return [];
  const maxResults = options?.maxResults ?? 30;
  const activeSet = new Set<string>(
    options?.activeCityIds
      ? Array.from(options.activeCityIds)
      : (options?.platformCities || []).filter((c) => c.status === 'ATIVA').map((c) => c.cityId)
  );
  const platformCoords = new Map<string, { lat: number; lng: number }>();
  (options?.platformCities || []).forEach((pc) => {
    platformCoords.set(pc.cityId, { lat: pc.lat, lng: pc.lng });
  });

  const qRaw = String(query || '').trim();
  const qNorm = normalizeIbgeText(qRaw);
  const qDigits = qRaw.replace(/\D/g, '');

  const enrich = (m: IbgeMunicipality): IbgeMunicipality => {
    const coords = platformCoords.get(m.cityId);
    return coords ? { ...m, lat: coords.lat, lng: coords.lng } : m;
  };

  if (!qNorm) {
    // Active cities first, then alphabetical
    const actives: IbgeMunicipality[] = [];
    const rest: IbgeMunicipality[] = [];
    for (const m of activeIndex.list) {
      if (activeSet.has(m.cityId)) {
        actives.push(enrich(m));
      } else if (rest.length < maxResults) {
        rest.push(enrich(m));
      }
    }
    actives.sort((a, b) => a.city.localeCompare(b.city, 'pt-BR'));
    return [...actives, ...rest].slice(0, maxResults);
  }

  // Exact 7-digit or 6-digit IBGE code lookup
  if (/^\d{6,7}$/.test(qDigits) && qNorm === qDigits) {
    const exact7 = activeIndex.byCode7.get(qDigits);
    if (exact7) return [enrich(exact7)];
    if (qDigits.length === 6) {
      const exact6 = activeIndex.byCode6.get(qDigits);
      if (exact6) return [enrich(exact6)];
    }
  }

  // Detect optional trailing UF token in queries like "Barretos SP" or "sao jose do rio preto sp"
  const tokens = qNorm.split(' ').filter(Boolean);
  let targetUf: string | null = null;
  let cityQuery = qNorm;
  if (tokens.length >= 2) {
    const lastUpper = tokens[tokens.length - 1].toUpperCase();
    if (lastUpper.length === 2 && VALID_UFS.has(lastUpper)) {
      targetUf = lastUpper;
      cityQuery = tokens.slice(0, -1).join(' ');
    }
  } else if (tokens.length === 1 && tokens[0].length === 2 && VALID_UFS.has(tokens[0].toUpperCase())) {
    targetUf = tokens[0].toUpperCase();
    cityQuery = '';
  }

  const scored: { item: IbgeMunicipality; isActive: boolean; score: number }[] = [];
  const { list, searchKeys } = activeIndex;

  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    const key = searchKeys[i];
    const isActive = activeSet.has(item.cityId);

    // Numeric prefix match on IBGE code
    if (qDigits.length >= 3 && qNorm === qDigits) {
      if (key.code === qDigits) {
        scored.push({ item, isActive, score: 120 });
      } else if (key.code.startsWith(qDigits)) {
        scored.push({ item, isActive, score: 75 });
      }
      continue;
    }

    if (targetUf && item.state !== targetUf) {
      // Allow fallback if full query happens to match city name containing 2-letter word (e.g., "Bom Jesus da Lapa")
      if (!key.cityNorm.includes(qNorm)) {
        continue;
      }
    }

    if (!cityQuery && targetUf) {
      if (item.state === targetUf) {
        scored.push({ item, isActive, score: 60 });
      }
      continue;
    }

    const qToMatch = targetUf && item.state === targetUf ? cityQuery : qNorm;
    if (key.cityNorm === qToMatch || key.full === qNorm) {
      scored.push({ item, isActive, score: 110 });
    } else if (key.cityNorm.startsWith(qToMatch)) {
      scored.push({ item, isActive, score: 90 });
    } else if (key.cityNorm.includes(` ${qToMatch}`)) {
      scored.push({ item, isActive, score: 70 });
    } else if (key.cityNorm.includes(qToMatch) || key.full.includes(qNorm)) {
      scored.push({ item, isActive, score: 50 });
    }
  }

  scored.sort((a, b) => {
    // Active platform cities ALWAYS first
    if (a.isActive !== b.isActive) return a.isActive ? -1 : 1;
    if (b.score !== a.score) return b.score - a.score;
    return a.item.city.localeCompare(b.item.city, 'pt-BR');
  });

  return scored.slice(0, maxResults).map((s) => enrich(s.item));
}
