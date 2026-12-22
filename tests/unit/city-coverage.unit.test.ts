/**
 * Unit & Security Rules contract tests for:
 *  - Master City Management (/master/cidades)
 *  - Store Coverage Area & Delivery Radius (/painel/configuracoes)
 *
 * Run with: npx tsx tests/unit/city-coverage.unit.test.ts
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_PLATFORM_CITIES,
  haversineKm,
  isCityActiveInPlatform,
  resolveActiveCityIds,
  suggestActiveCitiesWithinRadius,
} from '../../src/lib/cities';
import {
  calculateDeliveryFee,
  computeMigratedStoreRadiusKm,
  MIN_STORE_RADIUS_KM,
  resolveEffectiveStoreRadiusKm,
  revalidateDistanceTiersForRadius,
  validateStoreRadiusAgainstLimits,
} from '../../src/lib/deliveryCalc';
import {
  buildCityLaunchWhatsAppUrl,
  canDeletePlatformCity,
  computeCityMetrics,
  exportCityWaitlistCsv,
  validatePlatformCityPayload,
} from '../../src/lib/cityService';
import type { CityInterestLead, Courier, Order, PlatformCity, Store } from '../../src/types/domain';

let passed = 0;
function test(name: string, fn: () => void) {
  try {
    fn();
    passed += 1;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}`);
    throw err;
  }
}

function makeStore(overrides: Partial<Store> = {}): Store {
  return {
    id: 'store-sp-1',
    slug: 'burger-paulista',
    name: 'Burger Paulista',
    description: 'Teste',
    category: 'Hambúrgueres',
    status: 'active',
    isOpen: true,
    ownerId: 'owner-1',
    whatsapp: '5511999990000',
    dispatchMode: 'manual',
    deliveryFeeBase: 8,
    city: 'São Paulo',
    state: 'SP',
    cityId: '3550308',
    servedCityIds: ['3550308'],
    address: 'Av. Paulista, 1000',
    lat: -23.5614,
    lng: -46.6559,
    radiusKm: 6,
    maxAllowedRadiusKm: 15,
    distanceMode: 'straight_line',
    deliveryConfig: {
      mode: 'radius',
      maxRadiusKm: 6,
      neighborhoods: [
        { id: 'nb-1', neighborhood: 'Bela Vista', fee: 6.5, active: true },
        { id: 'nb-2', neighborhood: 'Pinheiros', fee: 8.5, active: true },
      ],
      distanceTiers: [
        { id: 't-1', upToKm: 3, fee: 5.5 },
        { id: 't-2', upToKm: 6, fee: 9.5 },
        { id: 't-3', upToKm: 10, fee: 14.5 },
      ],
      pickupEnabled: true,
    },
    ...overrides,
  };
}

console.log('Running city management & store coverage unit/contract tests...');

// 1. Haversine accuracy
test('1. haversineKm calcula distâncias reais com precisão', () => {
  // Av. Paulista -> Parque Ibirapuera (~2.8–3.4 km)
  const nearKm = haversineKm(-23.5614, -46.6559, -23.5874, -46.6576);
  assert.ok(nearKm >= 2.5 && nearKm <= 3.5, `Expected ~2.9 km, got ${nearKm}`);

  // São Paulo -> Campinas (~80–95 km)
  const spToCampinas = haversineKm(-23.5505, -46.6333, -22.9056, -47.0608);
  assert.ok(spToCampinas >= 80 && spToCampinas <= 95, `Expected ~85 km, got ${spToCampinas}`);
});

// 2. Delivery fee calculation inside & outside radius across all modes
test('2. calculateDeliveryFee aprova dentro do raio e bloqueia fora com mensagem clara em TODOS os modos', () => {
  const store = makeStore({ radiusKm: 5 });

  // Inside 5 km (~2.9 km)
  const inside = calculateDeliveryFee(store, {
    cityId: '3550308',
    city: 'São Paulo',
    state: 'SP',
    neighborhood: 'Bela Vista',
    lat: -23.5874,
    lng: -46.6576,
  });
  assert.equal(inside.allowed, true);
  assert.equal(inside.fee, 8);
  assert.equal(inside.maxRadiusKm, 5);

  // Outside 5 km (~10.5 km - Tatuapé)
  const outside = calculateDeliveryFee(store, {
    cityId: '3550308',
    city: 'São Paulo',
    state: 'SP',
    neighborhood: 'Tatuapé',
    lat: -23.5401,
    lng: -46.5767,
  });
  assert.equal(outside.allowed, false);
  assert.match(outside.reason || '', /Esta loja entrega até 5 km/i);

  // Neighborhood mode STILL enforces radiusKm when coordinates exist
  const nbStore = makeStore({
    radiusKm: 3,
    deliveryConfig: {
      mode: 'neighborhood',
      maxRadiusKm: 3,
      neighborhoods: [{ id: 'nb-1', neighborhood: 'Tatuapé', fee: 9, active: true }],
      distanceTiers: [],
      pickupEnabled: true,
    },
  });
  const nbOutside = calculateDeliveryFee(nbStore, {
    cityId: '3550308',
    city: 'São Paulo',
    state: 'SP',
    neighborhood: 'Tatuapé',
    lat: -23.5401,
    lng: -46.5767,
  });
  assert.equal(nbOutside.allowed, false);
  assert.match(nbOutside.reason || '', /Esta loja entrega até 3 km/i);
});

// 3. Distance tiers > radiusKm are never honored
test('3. calculateDeliveryFee ignora faixas de distância acima de radiusKm', () => {
  const tierStore = makeStore({
    radiusKm: 5,
    deliveryConfig: {
      mode: 'distance_tiers',
      maxRadiusKm: 10, // stale higher value should not override radiusKm=5
      neighborhoods: [],
      distanceTiers: [
        { id: 't1', upToKm: 3, fee: 6 },
        { id: 't2', upToKm: 5, fee: 9 },
        { id: 't3', upToKm: 10, fee: 15 },
      ],
      pickupEnabled: true,
    },
  });

  // ~2.9 km -> tier 1 (R$ 6)
  const resNear = calculateDeliveryFee(tierStore, {
    cityId: '3550308',
    city: 'São Paulo',
    state: 'SP',
    lat: -23.5874,
    lng: -46.6576,
  });
  assert.equal(resNear.allowed, true);
  assert.equal(resNear.fee, 6);

  // ~7 km (inside stale tier 10km, outside radiusKm 5km) -> BLOCKED
  const resOutside = calculateDeliveryFee(tierStore, {
    cityId: '3550308',
    city: 'São Paulo',
    state: 'SP',
    lat: -23.62,
    lng: -46.6559,
  });
  assert.equal(resOutside.allowed, false);
  assert.match(resOutside.reason || '', /Esta loja entrega até 5 km/i);
});

// 4. Route distance mode overrides straight-line when route exceeds radiusKm
test('4. Modo de distância por rota rejeita quando rota ultrapassa o raio', () => {
  const routeStore = makeStore({ radiusKm: 5, distanceMode: 'route' });
  // Straight-line ~4.5 km, route 6.1 km -> rejected
  const res = calculateDeliveryFee(
    routeStore,
    {
      cityId: '3550308',
      city: 'São Paulo',
      state: 'SP',
      lat: -23.601,
      lng: -46.6559,
    },
    { routeDistanceKm: 6.1 }
  );
  assert.equal(res.allowed, false);
  assert.equal(res.distanceModeUsed, 'route');
  assert.match(res.reason || '', /Esta loja entrega até 5 km/i);
});

// 5. Radius validation limits (min 0.5 km, city cap, global cap)
test('5. validateStoreRadiusAgainstLimits impõe mínimo (0.5 km), limite da cidade e teto global', () => {
  assert.equal(validateStoreRadiusAgainstLimits(0.2, 15, 50).valid, false);
  assert.equal(validateStoreRadiusAgainstLimits(MIN_STORE_RADIUS_KM, 15, 50).valid, true);
  assert.equal(validateStoreRadiusAgainstLimits(12, 12, 50).valid, true);

  const overCity = validateStoreRadiusAgainstLimits(16, 12, 50);
  assert.equal(overCity.valid, false);
  assert.equal(overCity.effectiveMaxKm, 12);

  const overGlobal = validateStoreRadiusAgainstLimits(25, 30, 20);
  assert.equal(overGlobal.valid, false);
  assert.equal(overGlobal.effectiveMaxKm, 20);
});

// 6. Tier revalidation helper
test('6. revalidateDistanceTiersForRadius sinaliza faixas acima do novo raio', () => {
  const result = revalidateDistanceTiersForRadius(
    [
      { id: 't1', upToKm: 3, fee: 5 },
      { id: 't2', upToKm: 7, fee: 9 },
      { id: 't3', upToKm: 12, fee: 14 },
    ],
    6
  );
  assert.equal(result.hasExceeded, true);
  assert.equal(result.validTiers.length, 1);
  assert.equal(result.exceededTiers.length, 2);
  assert.match(result.warningMessage || '', /2 faixa/i);
});

// 7. Legacy store radius migration (>= 5 km, preserves existing coverage)
test('7. computeMigratedStoreRadiusKm garante raio >= 5 km preservando cobertura existente', () => {
  const noConfigStore = { radiusKm: undefined, deliveryConfig: undefined };
  assert.equal(computeMigratedStoreRadiusKm(noConfigStore, 15), 5);

  const largerTierStore = {
    radiusKm: undefined,
    deliveryConfig: {
      mode: 'distance_tiers' as const,
      maxRadiusKm: 8,
      neighborhoods: [],
      distanceTiers: [{ id: 't1', upToKm: 11, fee: 12 }],
      pickupEnabled: true,
    },
  };
  assert.equal(computeMigratedStoreRadiusKm(largerTierStore, 15), 11);
  assert.equal(computeMigratedStoreRadiusKm(largerTierStore, 10), 10);

  // resolveEffectiveStoreRadiusKm honors radiusKm first
  assert.equal(resolveEffectiveStoreRadiusKm(makeStore({ radiusKm: 7.5 })), 7.5);
});

// 8. Suggesting active neighboring cities inside radius (manual confirmation flow)
test('8. suggestActiveCitiesWithinRadius sugere apenas cidades ATIVAS dentro do raio e respeita flag global', () => {
  const cities: PlatformCity[] = [
    ...DEFAULT_PLATFORM_CITIES,
    {
      id: '3548708',
      cityId: '3548708',
      name: 'São Bernardo do Campo',
      state: 'SP',
      status: 'EM_BREVE',
      lat: -23.6914,
      lng: -46.5646,
      maxRadiusKm: 15,
      timezone: 'America/Sao_Paulo',
    },
  ];

  // From São Paulo center with 25 km radius: Osasco (~15km) & Guarulhos (~13km) are ATIVA;
  // São Bernardo (~17km) is EM_BREVE and MUST NOT be suggested; Campinas (~85km) is too far.
  const suggestions = suggestActiveCitiesWithinRadius({
    lat: -23.5505,
    lng: -46.6333,
    radiusKm: 25,
    baseCityId: '3550308',
    activeCities: cities,
    allowBeyondCityLimits: true,
  });
  const ids = suggestions.map((s) => s.city.cityId);
  assert.ok(ids.includes('3518800'), 'Guarulhos (ATIVA) should be suggested');
  assert.ok(ids.includes('3534401'), 'Osasco (ATIVA) should be suggested');
  assert.ok(!ids.includes('3550308'), 'Primary city must not be duplicated');
  assert.ok(!ids.includes('3548708'), 'EM_BREVE city must not be suggested');
  assert.ok(!ids.includes('3509502'), 'Campinas (85km) must not be suggested');

  // When allowBeyondCityLimits is false, no neighbor cities are suggested
  const blocked = suggestActiveCitiesWithinRadius({
    lat: -23.5505,
    lng: -46.6333,
    radiusKm: 25,
    baseCityId: '3550308',
    activeCities: cities,
    allowBeyondCityLimits: false,
  });
  assert.equal(blocked.length, 0);
});

// 9. City status resolution (ATIVA vs EM_BREVE vs INATIVA)
test('9. resolveActiveCityIds e isCityActiveInPlatform priorizam status ATIVA da coleção cities', () => {
  const activeIds = resolveActiveCityIds(null, DEFAULT_PLATFORM_CITIES);
  assert.ok(activeIds.includes('3550308')); // São Paulo (ATIVA)
  assert.ok(!activeIds.includes('4106902')); // Curitiba (EM_BREVE)
  assert.ok(!activeIds.includes('3548500')); // Santos (INATIVA)

  assert.equal(isCityActiveInPlatform('3550308', null, DEFAULT_PLATFORM_CITIES), true);
  assert.equal(isCityActiveInPlatform('4106902', null, DEFAULT_PLATFORM_CITIES), false);
  assert.equal(isCityActiveInPlatform('3548500', null, DEFAULT_PLATFORM_CITIES), false);
});

// 10. City payload validation, delete protection, waitlist LGPD opt-out & metrics
test('10. Validação de cidade, bloqueio de exclusão, métricas e opt-out LGPD da lista de espera', () => {
  const okErr = validatePlatformCityPayload({
    cityId: '3550308',
    name: 'São Paulo',
    state: 'SP',
    status: 'ATIVA',
    lat: -23.5505,
    lng: -46.6333,
    maxRadiusKm: 15,
    timezone: 'America/Sao_Paulo',
    launchDate: '2026-06-01',
    comingSoonImageUrl: 'https://example.com/banner.jpg',
  });
  assert.equal(okErr, null);

  assert.ok(
    validatePlatformCityPayload({
      cityId: '123',
      name: 'SP',
      state: 'SP',
      status: 'ATIVA',
      lat: -23.55,
      lng: -46.63,
      maxRadiusKm: 15,
      timezone: 'America/Sao_Paulo',
    }),
    'Invalid IBGE code must be rejected'
  );

  assert.ok(
    validatePlatformCityPayload({
      cityId: '3550308',
      name: 'São Paulo',
      state: 'SP',
      status: 'ATIVA',
      lat: -23.55,
      lng: -46.63,
      maxRadiusKm: 80,
      timezone: 'America/Sao_Paulo',
    }),
    'Radius > 50 km must be rejected'
  );

  // Delete is always blocked to preserve historical integrity
  const spStore = makeStore();
  const delCheck = canDeletePlatformCity('3550308', [spStore], []);
  assert.equal(delCheck.allowed, false);
  assert.equal(delCheck.linkedStores, 1);

  // Waitlist WhatsApp URL respects LGPD consent & opt-out
  const city = DEFAULT_PLATFORM_CITIES[0];
  const optedInLead: CityInterestLead = {
    id: 'lead-1',
    cityId: city.cityId,
    city: city.name,
    state: city.state,
    name: 'Maria',
    contact: '(11) 99988-7766',
    lgpdConsent: true,
    optedOut: false,
  };
  const optedOutLead: CityInterestLead = { ...optedInLead, id: 'lead-2', optedOut: true };
  assert.ok(buildCityLaunchWhatsAppUrl(optedInLead, city, 'https://entregaja.app')?.startsWith('https://wa.me/5511999887766'));
  assert.equal(buildCityLaunchWhatsAppUrl(optedOutLead, city, 'https://entregaja.app'), null);

  const csv = exportCityWaitlistCsv(city, [optedInLead, optedOutLead]);
  assert.match(csv, /Maria/);
  assert.match(csv, /Sim \(Não contatar\)/);

  // City metrics aggregation
  const sampleOrders = [
    { id: 'o1', storeId: spStore.id, status: 'ENTREGUE', total: 65.5 } as Order,
    { id: 'o2', storeId: spStore.id, status: 'CANCELADO', total: 40 } as Order,
  ];
  const sampleCouriers = [
    { uid: 'c1', storeId: spStore.id, approved: true, status: 'ONLINE_LIVRE' } as Courier,
  ];
  const metrics = computeCityMetrics({
    cities: [city],
    stores: [spStore],
    orders: sampleOrders,
    couriers: sampleCouriers,
    leads: [optedInLead, optedOutLead],
  });
  assert.equal(metrics[city.cityId].activeStoresCount, 1);
  assert.equal(metrics[city.cityId].ordersCount, 1);
  assert.equal(metrics[city.cityId].gmvCents, 6550);
  assert.equal(metrics[city.cityId].waitlistCount, 2);
  assert.equal(metrics[city.cityId].activeWaitlistCount, 1);
  assert.equal(metrics[city.cityId].onlineCouriersCount, 1);
});

// 11. Security Rules contract checks (zero regressions & zero extra lookups in orders.create)
test('11. Contrato de Security Rules: /cities, RBAC editDeliveryArea, teto server-side e zero lookups extras em orders.create', () => {
  const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
  const rules = fs.readFileSync(rulesPath, 'utf8');

  // /cities/{cityId} exists, public read, Master manageMarketplace create/update, delete denied
  const citiesBlockMatch = rules.match(/match \/cities\/\{cityId\} \{[\s\S]*?\n    \}/);
  assert.ok(citiesBlockMatch, 'match /cities/{cityId} must exist in firestore.rules');
  const citiesBlock = citiesBlockMatch[0];
  assert.match(citiesBlock, /allow get, list: if true;/);
  assert.match(citiesBlock, /hasMasterPermission\('manageMarketplace'\)/);
  assert.match(citiesBlock, /isValidPlatformCity\(incoming\(\), cityId\)/);
  assert.match(citiesBlock, /allow delete: if false;/);

  const storesMatch = rules.match(/match \/stores\/\{storeId\} \{[\s\S]*?\n      match \/categories/);
  assert.ok(storesMatch, 'match /stores/{storeId} must exist');
  const storesBlock = storesMatch[0];

  // stores.create forbids writing deprecated 'plan' field while legacy docs remain updatable
  assert.match(storesBlock, /!\('plan' in incoming\(\)\)/);

  // stores.update enforces editDeliveryArea permission & city ATIVA + maxRadiusKm + maxAllowedRadiusKm checks
  assert.match(storesBlock, /hasStorePermission\(storeId, 'editDeliveryArea'\)/);
  assert.match(storesBlock, /\/cities\/\$\(incoming\(\)\.cityId\)\)\.data\.status == 'ATIVA'/);
  assert.match(storesBlock, /incoming\(\)\.radiusKm <= get\(\/databases\/\$\(database\)\/documents\/cities\/\$\(incoming\(\)\.cityId\)\)\.data\.maxRadiusKm/);
  assert.match(storesBlock, /incoming\(\)\.radiusKm <= existing\(\)\.maxAllowedRadiusKm/);

  // orders.create MUST NOT introduce any new lookup to /cities/
  const ordersMatch = rules.match(/match \/orders\/\{orderId\} \{[\s\S]*?\n      allow update:/);
  assert.ok(ordersMatch, 'match /orders/{orderId} create rule must exist');
  const ordersCreateBlock = ordersMatch[0];
  assert.equal(
    ordersCreateBlock.includes('/cities/'),
    false,
    'orders.create MUST NOT add any get()/exists() lookup to /cities/'
  );

  // cityInterestLeads enforces lgpdConsent and Master-only reads/updates
  const leadsMatch = rules.match(/match \/cityInterestLeads\/\{leadId\} \{[\s\S]*?\n    \}/);
  assert.ok(leadsMatch, 'match /cityInterestLeads/{leadId} must exist');
  const leadsBlock = leadsMatch[0];
  assert.match(leadsBlock, /isMaster\(\)|hasMasterPermission/);
  assert.match(leadsBlock, /isValidCityInterestLead/);
});

console.log(`\nAll ${passed} city management & store coverage unit/contract tests passed!`);
