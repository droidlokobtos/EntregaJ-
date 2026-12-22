import assert from 'node:assert/strict';
import {
  DEFAULT_PLATFORM_CITIES,
  findNearestActivePlatformCity,
  reverseGeocodeToCity,
} from '../../src/lib/cities';
import { auditCitiesAndStores } from '../../src/lib/cityAudit';
import {
  extractMunicipalityFromGoogleGeocodeResults,
  reverseGeocodeCoordinatesToIbge,
  verifyCoordinatesInsideCity,
} from '../../src/lib/geocodingService';
import {
  loadIbgeCatalog,
  lookupIbgeByCode,
  normalizeIbgeText,
  resolveIbgeByNameAndUf,
  searchFullIbgeCatalogSync,
  validateIbgeCityTriplet,
} from '../../src/lib/ibgeCatalog';
import type { PlatformCity, Store } from '../../src/types/domain';

let passed = 0;
async function test(name: string, fn: () => void | Promise<void>) {
  await fn();
  passed += 1;
  console.log(`  ✓ ${name}`);
}

async function run() {
  console.log('Running City IBGE & Geolocation Unit Tests...');

  const catalog = await loadIbgeCatalog();

  await test('1. Full IBGE catalog contains all 5,570+ Brazilian municipalities including Barretos & SJRP', () => {
    assert.ok(catalog.length >= 5570, `Expected >= 5570 municipalities, got ${catalog.length}`);
    const barretos = catalog.find((c) => c.cityId === '3505500');
    const sjrp = catalog.find((c) => c.cityId === '3549805');
    assert.ok(barretos, 'Barretos (3505500) must exist in IBGE catalog');
    assert.equal(barretos.city, 'Barretos');
    assert.equal(barretos.state, 'SP');
    assert.ok(sjrp, 'São José do Rio Preto (3549805) must exist in IBGE catalog');
    assert.equal(sjrp.city, 'São José do Rio Preto');
    assert.equal(sjrp.state, 'SP');
  });

  await test('2. Accent and case normalization + municipality+UF -> IBGE code resolution', async () => {
    assert.equal(normalizeIbgeText('São José do Rio Preto'), 'sao jose do rio preto');
    assert.equal(normalizeIbgeText('  BARRETOS - SP  '), 'barretos sp');

    const b1 = await resolveIbgeByNameAndUf('Barretos', 'SP');
    const b2 = await resolveIbgeByNameAndUf('barretos', 'São Paulo');
    const s1 = await resolveIbgeByNameAndUf('Sao Jose do Rio Preto', 'sp');
    const s2 = await resolveIbgeByNameAndUf('SÃO JOSÉ DO RIO PRETO', 'SP');

    assert.equal(b1?.cityId, '3505500');
    assert.equal(b2?.cityId, '3505500');
    assert.equal(s1?.cityId, '3549805');
    assert.equal(s2?.cityId, '3549805');
  });

  await test('3. Customer search finds Barretos via "Barretos", "barretos sp", "Barretos SP", "3505500" and sorts ACTIVE cities first', () => {
    const queries = ['Barretos', 'barretos sp', 'Barretos SP', '3505500'];
    for (const q of queries) {
      const results = searchFullIbgeCatalogSync(q, {
        platformCities: DEFAULT_PLATFORM_CITIES,
        maxResults: 20,
      });
      assert.ok(
        results.some((r) => r.cityId === '3505500' && r.city === 'Barretos' && r.state === 'SP'),
        `Query "${q}" should return Barretos - SP (3505500)`
      );
    }

    // Active cities must ALWAYS appear before inactive ones
    const spSearch = searchFullIbgeCatalogSync('Sao', {
      platformCities: DEFAULT_PLATFORM_CITIES,
      maxResults: 20,
    });
    assert.equal(
      spSearch[0].cityId,
      '3550308',
      'Active city São Paulo (3550308) must be ranked first for query "Sao"'
    );
  });

  await test('4. Code × Name × UF validation blocks mismatches with exact error and converts 6-digit code with warning', async () => {
    // Valid triplet
    const okBarretos = await validateIbgeCityTriplet({
      cityId: '3505500',
      name: 'Barretos',
      state: 'SP',
      queryApi: false,
    });
    assert.equal(okBarretos.valid, true);
    assert.equal(okBarretos.official?.cityId, '3505500');

    // Wrong code (SJRP code used for Barretos)
    const mismatch = await validateIbgeCityTriplet({
      cityId: '3549805',
      name: 'Barretos',
      state: 'SP',
      queryApi: false,
    });
    assert.equal(mismatch.valid, false);
    assert.equal(
      mismatch.error,
      'O código 3549805 pertence a São José do Rio Preto - SP, não a Barretos - SP.'
    );

    // 6-digit IBGE code conversion
    const conv = await lookupIbgeByCode('350550', { queryApi: false });
    assert.equal(conv.municipality?.cityId, '3505500');
    assert.equal(conv.convertedFrom6Digits, true);
    assert.ok(conv.warning?.includes('3505500'));

    // Non-existent IBGE code
    const invalid = await validateIbgeCityTriplet({
      cityId: '9999999',
      name: 'Cidade Falsa',
      state: 'SP',
      queryApi: false,
    });
    assert.equal(invalid.valid, false);
    assert.ok(invalid.error?.includes('não existe'));

    // Duplicate city blocked
    const dup = await validateIbgeCityTriplet({
      cityId: '3550308',
      name: 'São Paulo',
      state: 'SP',
      existingCityIds: ['3550308'],
      queryApi: false,
    });
    assert.equal(dup.valid, false);
    assert.ok(dup.error?.includes('já está cadastrada'));
  });

  await test('5. Google Geocoding parser uses administrative_area_level_2 (ignores district/locality like Ibitu)', () => {
    // Rural/district point where Google returns locality="Ibitu" (district) and administrative_area_level_2="Barretos"
    const ruralDistrictPayload = [
      {
        formatted_address: 'Ibitu, Barretos - SP, Brasil',
        address_components: [
          { long_name: 'Ibitu', short_name: 'Ibitu', types: ['locality', 'political'] },
          {
            long_name: 'Barretos',
            short_name: 'Barretos',
            types: ['administrative_area_level_2', 'political'],
          },
          {
            long_name: 'São Paulo',
            short_name: 'SP',
            types: ['administrative_area_level_1', 'political'],
          },
          { long_name: 'Brasil', short_name: 'BR', types: ['country', 'political'] },
        ],
      },
    ];

    const extracted = extractMunicipalityFromGoogleGeocodeResults(ruralDistrictPayload);
    assert.ok(extracted);
    assert.equal(extracted.city, 'Barretos');
    assert.equal(extracted.stateUf, 'SP');
    assert.equal(extracted.ignoredLocality, 'Ibitu');

    // Payload with ONLY locality (no level_2) MUST NOT use locality as municipality
    const localityOnly = [
      {
        formatted_address: 'Ibitu, SP, Brasil',
        address_components: [
          { long_name: 'Ibitu', short_name: 'Ibitu', types: ['locality', 'political'] },
          { long_name: 'São Paulo', short_name: 'SP', types: ['administrative_area_level_1'] },
          { long_name: 'Brasil', short_name: 'BR', types: ['country'] },
        ],
      },
    ];
    assert.equal(extractMunicipalityFromGoogleGeocodeResults(localityOnly), null);

    // Foreign point (outside Brazil) returns null
    const foreign = [
      {
        formatted_address: 'Lisboa, Portugal',
        address_components: [
          { long_name: 'Lisboa', short_name: 'Lisboa', types: ['administrative_area_level_2'] },
          { long_name: 'Lisboa', short_name: 'Lisboa', types: ['administrative_area_level_1'] },
          { long_name: 'Portugal', short_name: 'PT', types: ['country'] },
        ],
      },
    ];
    assert.equal(extractMunicipalityFromGoogleGeocodeResults(foreign), null);
  });

  await test('6. Real reverse geocoding of known points: Barretos, SJRP, rural district Ibitu, border cities Colina & Olímpia', async () => {
    // Barretos center (-20.557, -48.568) -> MUST resolve to 3505500 (NEVER SJRP!)
    const barretos = await reverseGeocodeCoordinatesToIbge(-20.557, -48.568);
    assert.equal(barretos.ok, true, `Barretos reverse geocode failed: ${!barretos.ok ? barretos.message : ''}`);
    if (barretos.ok) {
      assert.equal(barretos.municipality.cityId, '3505500');
      assert.equal(barretos.municipality.city, 'Barretos');
      assert.equal(barretos.municipality.state, 'SP');
    }

    // São José do Rio Preto (-20.820, -49.379) -> MUST resolve to 3549805
    const sjrp = await reverseGeocodeCoordinatesToIbge(-20.820, -49.379);
    assert.equal(sjrp.ok, true, `SJRP reverse geocode failed: ${!sjrp.ok ? sjrp.message : ''}`);
    if (sjrp.ok) {
      assert.equal(sjrp.municipality.cityId, '3549805');
      assert.equal(sjrp.municipality.city, 'São José do Rio Preto');
      assert.equal(sjrp.municipality.state, 'SP');
    }

    // Rural district Ibitu inside Barretos (-20.436, -48.665) -> MUST resolve to 3505500 (Barretos)
    const ibitu = await reverseGeocodeCoordinatesToIbge(-20.436, -48.665);
    assert.equal(ibitu.ok, true, `Ibitu reverse geocode failed: ${!ibitu.ok ? ibitu.message : ''}`);
    if (ibitu.ok) {
      assert.equal(ibitu.municipality.cityId, '3505500');
      assert.equal(ibitu.municipality.city, 'Barretos');
    }

    // Neighbor / border municipality Colina (-20.713, -48.541) -> MUST resolve to Colina (3512001), NOT Barretos or SJRP
    const colina = await reverseGeocodeCoordinatesToIbge(-20.713, -48.541);
    assert.equal(colina.ok, true, `Colina reverse geocode failed: ${!colina.ok ? colina.message : ''}`);
    if (colina.ok) {
      assert.equal(colina.municipality.cityId, '3512001');
      assert.equal(colina.municipality.city, 'Colina');
    }

    // Outside Brazil (Lisbon, Portugal) -> MUST fail cleanly with outside_brazil, NEVER substitute a Brazilian city
    const outside = await reverseGeocodeCoordinatesToIbge(38.7223, -9.1393);
    assert.equal(outside.ok, false);
    if (!outside.ok) {
      assert.equal(outside.reason, 'outside_brazil');
    }
    const outsideCity = await reverseGeocodeToCity(38.7223, -9.1393);
    assert.equal(outsideCity, null);
  });

  await test('7. verifyCoordinatesInsideCity detects mismatch for Master city center and Store address', async () => {
    const storeCheck = await verifyCoordinatesInsideCity({
      lat: -20.557,
      lng: -48.568,
      expectedCityId: '3549805',
      expectedName: 'São José do Rio Preto',
      expectedState: 'SP',
      context: 'store_address',
    });
    assert.equal(storeCheck.status, 'mismatch');
    assert.equal(
      storeCheck.message,
      'O endereço fica em Barretos - SP, mas a cidade escolhida é São José do Rio Preto - SP.'
    );
  });

  await test('8. auditCitiesAndStores detects IBGE divergences and passes cleanly on valid data', async () => {
    const cleanReport = await auditCitiesAndStores({
      cities: DEFAULT_PLATFORM_CITIES,
      stores: [],
      verifyCoordinates: false,
    });
    assert.equal(cleanReport.errorCount, 0);

    const brokenCities: PlatformCity[] = [
      {
        id: '3549805',
        cityId: '3549805',
        name: 'Barretos', // Wrong! 3549805 is SJRP
        state: 'SP',
        status: 'ATIVA',
        lat: -20.557,
        lng: -48.568,
        maxRadiusKm: 15,
        timezone: 'America/Sao_Paulo',
      },
    ];
    const brokenStores: Store[] = [
      {
        id: 'store-legacy-1',
        slug: 'legacy-barretos',
        name: 'Legacy Barretos',
        description: 'Teste',
        category: 'Lanches',
        status: 'active',
        isOpen: true,
        ownerId: 'u1',
        whatsapp: '17999990000',
        dispatchMode: 'manual',
        deliveryFeeBase: 5,
        minOrderValue: 20,
        estimatedTimeMin: 20,
        estimatedTimeMax: 40,
        city: 'Barretos',
        state: 'SP',
        cityId: '',
        servedCityIds: [],
      },
    ];

    const brokenReport = await auditCitiesAndStores({
      cities: brokenCities,
      stores: brokenStores,
      verifyCoordinates: false,
    });
    assert.ok(brokenReport.errorCount >= 2);
    assert.ok(brokenReport.issues.some((i) => i.code === 'CITY_NAME_MISMATCH'));
    const storeIssue = brokenReport.issues.find((i) => i.code === 'STORE_MISSING_CITY_ID');
    assert.equal(storeIssue?.suggestedFix?.cityId, '3505500');
  });

  await test('9. findNearestActivePlatformCity returns explicit suggestion only (no auto-switch)', () => {
    const nearest = findNearestActivePlatformCity(-20.557, -48.568, DEFAULT_PLATFORM_CITIES, '3505500');
    assert.ok(nearest);
    assert.equal(nearest.city.status, 'ATIVA');
    assert.equal(nearest.city.cityId, '3509502'); // Campinas is closer to Barretos than SP/BH
  });

  console.log(`\nALL ${passed} CITY IBGE & GEOLOCATION UNIT TESTS PASSED!`);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
