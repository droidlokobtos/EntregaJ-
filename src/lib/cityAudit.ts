import { PlatformCity, Store } from '../types/domain';
import {
  IbgeMunicipality,
  loadIbgeCatalog,
  lookupIbgeByCodeSync,
  normalizeIbgeText,
  normalizeStateToUf,
  resolveIbgeByNameAndUfSync,
} from './ibgeCatalog';
import { reverseGeocodeCoordinatesToIbge } from './geocodingService';
import { buildServedCityIds, haversineKm, isValidCityId } from './cities';

export type AuditSeverity = 'error' | 'warning';

export type CityAuditIssueCode =
  | 'CITY_INVALID_CODE'
  | 'CITY_CODE_NOT_IN_IBGE'
  | 'CITY_NAME_MISMATCH'
  | 'CITY_UF_MISMATCH'
  | 'CITY_COORDS_INVALID'
  | 'CITY_COORDS_OUTSIDE_MUNICIPALITY'
  | 'STORE_MISSING_CITY_ID'
  | 'STORE_CODE_NOT_IN_IBGE'
  | 'STORE_NAME_OR_UF_MISMATCH'
  | 'STORE_SERVED_CITIES_INCOHERENT'
  | 'STORE_CITY_NOT_ACTIVE'
  | 'STORE_COORDS_MISMATCH';

export interface CityAuditIssue {
  id: string;
  targetType: 'city' | 'store';
  targetId: string;
  targetLabel: string;
  severity: AuditSeverity;
  code: CityAuditIssueCode;
  message: string;
  current: {
    cityId?: string;
    name?: string;
    state?: string;
    lat?: number;
    lng?: number;
    servedCityIds?: string[];
  };
  suggestedFix?: {
    cityId: string;
    name: string;
    state: string;
    lat?: number;
    lng?: number;
    servedCityIds?: string[];
    description: string;
  };
}

export interface CityAuditReport {
  ranAt: number;
  citiesChecked: number;
  storesChecked: number;
  coordinatesVerified: boolean;
  issues: CityAuditIssue[];
  errorCount: number;
  warningCount: number;
}

/**
 * Audits all registered PlatformCity and Store documents against the official 5,571-municipality IBGE catalog.
 * Optionally reverse-geocodes coordinates to verify that city centers and store pins fall inside their declared municipality.
 */
export async function auditCitiesAndStores(params: {
  cities: PlatformCity[];
  stores: Store[];
  verifyCoordinates?: boolean;
}): Promise<CityAuditReport> {
  await loadIbgeCatalog();
  const issues: CityAuditIssue[] = [];
  const cityMap = new Map<string, PlatformCity>();
  params.cities.forEach((c) => cityMap.set(c.cityId, c));

  // 1. Audit Platform Cities
  for (const city of params.cities) {
    const label = `${city.name || '(sem nome)'} - ${city.state || '??'} (${city.cityId || city.id})`;
    const codeStr = String(city.cityId || city.id || '').trim();

    if (!isValidCityId(codeStr)) {
      const byName = resolveIbgeByNameAndUfSync(city.name, city.state);
      issues.push({
        id: `city:${city.id}:invalid_code`,
        targetType: 'city',
        targetId: city.id,
        targetLabel: label,
        severity: 'error',
        code: 'CITY_INVALID_CODE',
        message: `Código IBGE "${codeStr}" inválido (precisa ter exatamente 7 dígitos).`,
        current: { cityId: codeStr, name: city.name, state: city.state, lat: city.lat, lng: city.lng },
        suggestedFix: byName
          ? {
              cityId: byName.cityId,
              name: byName.city,
              state: byName.state,
              description: `Corrigir para ${byName.city} - ${byName.state} (IBGE ${byName.cityId})`,
            }
          : undefined,
      });
      continue;
    }

    const official = lookupIbgeByCodeSync(codeStr).municipality;
    if (!official) {
      const byName = resolveIbgeByNameAndUfSync(city.name, city.state);
      issues.push({
        id: `city:${city.id}:not_in_ibge`,
        targetType: 'city',
        targetId: city.id,
        targetLabel: label,
        severity: 'error',
        code: 'CITY_CODE_NOT_IN_IBGE',
        message: `Código IBGE ${codeStr} não existe no catálogo oficial do IBGE.`,
        current: { cityId: codeStr, name: city.name, state: city.state, lat: city.lat, lng: city.lng },
        suggestedFix: byName
          ? {
              cityId: byName.cityId,
              name: byName.city,
              state: byName.state,
              description: `Substituir pelo código oficial ${byName.cityId} (${byName.city} - ${byName.state})`,
            }
          : undefined,
      });
      continue;
    }

    const nameMatches = normalizeIbgeText(city.name) === normalizeIbgeText(official.city);
    const ufNorm = normalizeStateToUf(city.state) || String(city.state || '').trim().toUpperCase();
    const ufMatches = ufNorm === official.state;

    if (!nameMatches || !ufMatches) {
      issues.push({
        id: `city:${city.id}:name_uf_mismatch`,
        targetType: 'city',
        targetId: city.id,
        targetLabel: label,
        severity: 'error',
        code: !nameMatches ? 'CITY_NAME_MISMATCH' : 'CITY_UF_MISMATCH',
        message: `Divergência IBGE: o código ${official.cityId} pertence a "${official.city} - ${official.state}", mas está salvo como "${city.name} - ${city.state}".`,
        current: { cityId: codeStr, name: city.name, state: city.state, lat: city.lat, lng: city.lng },
        suggestedFix: {
          cityId: official.cityId,
          name: official.city,
          state: official.state,
          description: `Atualizar nome/UF para o padrão oficial IBGE: ${official.city} - ${official.state}`,
        },
      });
    }

    if (
      !Number.isFinite(city.lat) ||
      !Number.isFinite(city.lng) ||
      city.lat < -35 ||
      city.lat > 6 ||
      city.lng < -75 ||
      city.lng > -32
    ) {
      issues.push({
        id: `city:${city.id}:coords_invalid`,
        targetType: 'city',
        targetId: city.id,
        targetLabel: label,
        severity: 'error',
        code: 'CITY_COORDS_INVALID',
        message: `Coordenadas (${city.lat}, ${city.lng}) estão fora dos limites geográficos do Brasil.`,
        current: { cityId: codeStr, name: city.name, state: city.state, lat: city.lat, lng: city.lng },
      });
    } else if (params.verifyCoordinates) {
      const rev = await reverseGeocodeCoordinatesToIbge(city.lat, city.lng);
      if (rev.ok && rev.municipality.cityId !== official.cityId) {
        issues.push({
          id: `city:${city.id}:coords_mismatch`,
          targetType: 'city',
          targetId: city.id,
          targetLabel: label,
          severity: 'error',
          code: 'CITY_COORDS_OUTSIDE_MUNICIPALITY',
          message: `Coordenadas (${city.lat.toFixed(4)}, ${city.lng.toFixed(4)}) caem em ${rev.municipality.city} - ${rev.municipality.state} (IBGE ${rev.municipality.cityId}), não em ${official.city} - ${official.state} (IBGE ${official.cityId}).`,
          current: { cityId: codeStr, name: city.name, state: city.state, lat: city.lat, lng: city.lng },
        });
      }
    }
  }

  // 2. Audit Stores
  for (const store of params.stores) {
    const label = `${store.name} (/r/${store.slug})`;
    const codeStr = String(store.cityId || '').trim();
    const byName = resolveIbgeByNameAndUfSync(store.city, store.state);

    let official: IbgeMunicipality | null = null;
    if (!isValidCityId(codeStr)) {
      issues.push({
        id: `store:${store.id}:missing_city_id`,
        targetType: 'store',
        targetId: store.id,
        targetLabel: label,
        severity: 'error',
        code: 'STORE_MISSING_CITY_ID',
        message: `Loja sem código IBGE válido ("${codeStr || 'vazio'}").`,
        current: {
          cityId: codeStr,
          name: store.city,
          state: store.state,
          servedCityIds: store.servedCityIds,
        },
        suggestedFix: byName
          ? {
              cityId: byName.cityId,
              name: byName.city,
              state: byName.state,
              servedCityIds: buildServedCityIds(byName.cityId, store.servedCityIds),
              description: `Vincular ao IBGE ${byName.cityId} (${byName.city} - ${byName.state})`,
            }
          : undefined,
      });
      continue;
    }

    official = lookupIbgeByCodeSync(codeStr).municipality;
    if (!official) {
      issues.push({
        id: `store:${store.id}:code_not_in_ibge`,
        targetType: 'store',
        targetId: store.id,
        targetLabel: label,
        severity: 'error',
        code: 'STORE_CODE_NOT_IN_IBGE',
        message: `Loja usa código IBGE ${codeStr}, que não existe no catálogo oficial.`,
        current: {
          cityId: codeStr,
          name: store.city,
          state: store.state,
          servedCityIds: store.servedCityIds,
        },
        suggestedFix: byName
          ? {
              cityId: byName.cityId,
              name: byName.city,
              state: byName.state,
              servedCityIds: buildServedCityIds(byName.cityId, store.servedCityIds),
              description: `Corrigir para ${byName.city} - ${byName.state} (IBGE ${byName.cityId})`,
            }
          : undefined,
      });
      continue;
    }

    const nameMatches = normalizeIbgeText(store.city) === normalizeIbgeText(official.city);
    const ufNorm = normalizeStateToUf(store.state) || String(store.state || '').trim().toUpperCase();
    const ufMatches = ufNorm === official.state;

    if (!nameMatches || !ufMatches) {
      issues.push({
        id: `store:${store.id}:name_uf_mismatch`,
        targetType: 'store',
        targetId: store.id,
        targetLabel: label,
        severity: 'error',
        code: 'STORE_NAME_OR_UF_MISMATCH',
        message: `Loja salva como "${store.city || '(vazio)'} - ${store.state || '??'}", mas seu cityId ${official.cityId} corresponde a "${official.city} - ${official.state}".`,
        current: {
          cityId: codeStr,
          name: store.city,
          state: store.state,
          servedCityIds: store.servedCityIds,
        },
        suggestedFix: {
          cityId: official.cityId,
          name: official.city,
          state: official.state,
          servedCityIds: buildServedCityIds(official.cityId, store.servedCityIds),
          description: `Sincronizar city/state para ${official.city} - ${official.state}`,
        },
      });
    }

    const currentServed = Array.isArray(store.servedCityIds) ? store.servedCityIds : [];
    const invalidServed = currentServed.filter((id) => !lookupIbgeByCodeSync(id).municipality);
    const missingBase = !currentServed.includes(official.cityId);

    if (missingBase || invalidServed.length > 0) {
      const cleanedServed = buildServedCityIds(
        official.cityId,
        currentServed.filter((id) => Boolean(lookupIbgeByCodeSync(id).municipality))
      );
      issues.push({
        id: `store:${store.id}:served_incoherent`,
        targetType: 'store',
        targetId: store.id,
        targetLabel: label,
        severity: 'error',
        code: 'STORE_SERVED_CITIES_INCOHERENT',
        message: missingBase
          ? `servedCityIds da loja não inclui a própria cidade sede (${official.cityId}).`
          : `servedCityIds contém código(s) IBGE inválido(s): ${invalidServed.join(', ')}.`,
        current: {
          cityId: codeStr,
          name: store.city,
          state: store.state,
          servedCityIds: currentServed,
        },
        suggestedFix: {
          cityId: official.cityId,
          name: official.city,
          state: official.state,
          servedCityIds: cleanedServed,
          description: `Padronizar servedCityIds para [${cleanedServed.join(', ')}]`,
        },
      });
    }

    const platformCity = cityMap.get(official.cityId);
    if (store.status === 'active' && (!platformCity || platformCity.status !== 'ATIVA')) {
      issues.push({
        id: `store:${store.id}:city_not_active`,
        targetType: 'store',
        targetId: store.id,
        targetLabel: label,
        severity: 'warning',
        code: 'STORE_CITY_NOT_ACTIVE',
        message: !platformCity
          ? `Loja ativa vinculada a ${official.city} - ${official.state} (${official.cityId}), que não está cadastrada em /cities.`
          : `Loja ativa vinculada a ${platformCity.name} - ${platformCity.state}, cujo status atual é ${platformCity.status} (oculta no marketplace).`,
        current: { cityId: codeStr, name: store.city, state: store.state },
      });
    }

    // Distance sanity check against registered city center + optional reverse-geocode verification
    if (typeof store.lat === 'number' && typeof store.lng === 'number') {
      if (params.verifyCoordinates) {
        const rev = await reverseGeocodeCoordinatesToIbge(store.lat, store.lng);
        if (rev.ok && rev.municipality.cityId !== official.cityId) {
          issues.push({
            id: `store:${store.id}:coords_mismatch`,
            targetType: 'store',
            targetId: store.id,
            targetLabel: label,
            severity: 'error',
            code: 'STORE_COORDS_MISMATCH',
            message: `O endereço/pino da loja fica em ${rev.municipality.city} - ${rev.municipality.state} (IBGE ${rev.municipality.cityId}), mas a cidade cadastrada é ${official.city} - ${official.state} (IBGE ${official.cityId}).`,
            current: {
              cityId: codeStr,
              name: store.city,
              state: store.state,
              lat: store.lat,
              lng: store.lng,
            },
            suggestedFix: {
              cityId: rev.municipality.cityId,
              name: rev.municipality.city,
              state: rev.municipality.state,
              servedCityIds: buildServedCityIds(rev.municipality.cityId),
              description: `Atualizar cidade sede para ${rev.municipality.city} - ${rev.municipality.state} (IBGE ${rev.municipality.cityId})`,
            },
          });
        }
      } else if (platformCity && Number.isFinite(platformCity.lat) && Number.isFinite(platformCity.lng)) {
        const distKm = haversineKm(store.lat, store.lng, platformCity.lat, platformCity.lng);
        if (distKm > 80) {
          issues.push({
            id: `store:${store.id}:coords_far`,
            targetType: 'store',
            targetId: store.id,
            targetLabel: label,
            severity: 'warning',
            code: 'STORE_COORDS_MISMATCH',
            message: `O pino da loja está a ${distKm.toFixed(1)} km do centro de ${platformCity.name} - ${platformCity.state}. Verifique se o endereço e a cidade sede conferem.`,
            current: {
              cityId: codeStr,
              name: store.city,
              state: store.state,
              lat: store.lat,
              lng: store.lng,
            },
          });
        }
      }
    }
  }

  return {
    ranAt: Date.now(),
    citiesChecked: params.cities.length,
    storesChecked: params.stores.length,
    coordinatesVerified: Boolean(params.verifyCoordinates),
    issues,
    errorCount: issues.filter((i) => i.severity === 'error').length,
    warningCount: issues.filter((i) => i.severity === 'warning').length,
  };
}
