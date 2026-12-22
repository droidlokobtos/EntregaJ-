import { expect, Page, test } from '@playwright/test';

const BASE_URL = process.env.E2E_BASE_URL || 'http://localhost:3000';

const DEMO_CITIES = [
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
    launchDate: '2026-01-10',
  },
  {
    id: '3509502',
    cityId: '3509502',
    name: 'Campinas',
    state: 'SP',
    status: 'ATIVA',
    lat: -22.9056,
    lng: -47.0608,
    maxRadiusKm: 12,
    timezone: 'America/Sao_Paulo',
    launchDate: '2026-02-01',
  },
];

const DEMO_STORES = [
  {
    id: 'store-brava-burger',
    slug: 'brava-burger',
    name: 'Brava Burger Artesanal',
    description: 'Smash burgers na chapa quente.',
    category: 'Hambúrgueres',
    status: 'active',
    isOpen: true,
    ownerId: 'owner-demo',
    whatsapp: '5511998765432',
    dispatchMode: 'auto',
    deliveryFeeBase: 7.9,
    minOrderValue: 25,
    estimatedTimeMin: 25,
    estimatedTimeMax: 40,
    rating: 4.9,
    reviewCount: 342,
    city: 'São Paulo',
    state: 'SP',
    cityId: '3550308',
    servedCityIds: ['3550308'],
    address: 'Rua Augusta, 1420 - Consolação',
    lat: -23.5558,
    lng: -46.6586,
    radiusKm: 10,
    maxAllowedRadiusKm: 15,
    distanceMode: 'straight_line',
    deliveryConfig: {
      mode: 'radius',
      maxRadiusKm: 10,
      pickupEnabled: true,
      neighborhoods: [],
      distanceTiers: [{ id: 't1', upToKm: 10, fee: 7.9 }],
    },
  },
];

async function seedFixture(
  page: Page,
  options?: {
    isMaster?: boolean;
    geoBridge?: Record<string, unknown>;
  }
) {
  await page.addInitScript(
    ({ cities, stores, isMaster, geoBridge }) => {
      window.localStorage.setItem(
        'entregaja_lgpd_cookie_consent_v1',
        JSON.stringify({ essential: true, analytics: false, decidedAt: Date.now() })
      );
      window.sessionStorage.setItem(
        '__entregaja_e2e_data__',
        JSON.stringify({
          cities,
          stores,
          cityInterestLeads: [],
          platformConfig: {
            id: 'global',
            mensalidadeCentavos: 5990,
            defaultTrialDays: 30,
            defaultStoreRadiusKm: 15,
            absoluteMaxRadiusKm: 30,
            allowRadiusBeyondCityLimits: true,
            activeCityIds: cities.filter((c) => c.status === 'ATIVA').map((c) => c.cityId),
            servedCities: cities.filter((c) => c.status === 'ATIVA').map((c) => c.name),
            featureFlags: { enableMarketplaceBanners: false },
          },
        })
      );

      if (isMaster) {
        window.sessionStorage.setItem(
          '__entregaja_e2e_session__',
          JSON.stringify({
            uid: 'e2e-master-uid',
            email: 'master@entregaja.test',
            displayName: 'Master E2E',
            isMaster: true,
            viewMode: 'staff',
            profile: {
              uid: 'e2e-master-uid',
              displayName: 'Master E2E',
              role: 'MASTER',
            },
          })
        );
      }

      if (geoBridge) {
        (window as unknown as Record<string, unknown>).__ENTREGAJA_GEO_TEST_BRIDGE__ = geoBridge;
      }
    },
    {
      cities: DEMO_CITIES,
      stores: DEMO_STORES,
      isMaster: Boolean(options?.isMaster),
      geoBridge: options?.geoBridge || null,
    }
  );
}

test.describe('Cidade, Geolocalização Exata & Validação IBGE', () => {
  test('1. Busca por "Barretos", "barretos sp", "Barretos SP" e "3505500" encontra e seleciona Barretos com tela Ainda não chegamos', async ({
    page,
  }) => {
    await seedFixture(page);
    await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });

    // Home city bar must be clean: single action "Trocar cidade" and NO competing geolocate button
    const homeBar = page.getByTestId('home-city-bar');
    await expect(homeBar).toBeVisible();
    await expect(homeBar.getByRole('button', { name: /Usar minha localização/i })).toHaveCount(0);
    await expect(page.getByTestId('home-city-selector-btn')).toHaveText(/Trocar cidade/i);

    await page.getByTestId('home-city-selector-btn').click();
    const searchInput = page.getByTestId('city-search-input');
    await expect(searchInput).toBeVisible();

    for (const q of ['Barretos', 'barretos sp', 'Barretos SP', '3505500']) {
      await searchInput.fill(q);
      await expect(page.getByTestId('city-option-3505500')).toBeVisible({ timeout: 10000 });
      await expect(page.getByTestId('city-option-3505500')).toContainText('Barretos - SP');
    }

    // Select Barretos - SP
    await page.getByTestId('city-option-3505500').click();
    await expect(page.getByTestId('home-city-title')).toContainText('Lojas em Barretos - SP');
    await expect(page.getByTestId('home-city-subtitle')).toContainText('escolhida por você');
    await expect(page.getByTestId('city-empty-state')).toContainText(
      'Ainda não chegamos em Barretos - SP'
    );
    await expect(page.getByTestId('see-nearest-active-city-btn')).toBeVisible();
  });

  test('2. "Usar minha localização" com coordenadas de Barretos (-20.557, -48.568) detecta Barretos (NUNCA SJRP) e exibe confirmação', async ({
    page,
  }) => {
    await seedFixture(page, {
      geoBridge: {
        position: { lat: -20.557, lng: -48.568, accuracyMeters: 42 },
      },
    });
    await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });

    await page.getByTestId('home-city-selector-btn').click();
    await page.getByTestId('city-modal-geolocate-btn').click();

    await expect(page.getByTestId('home-city-title')).toContainText('Lojas em Barretos - SP', {
      timeout: 15000,
    });
    await expect(page.getByTestId('home-city-title')).not.toContainText('São José do Rio Preto');
    await expect(page.getByTestId('home-city-subtitle')).toContainText(
      'definida pela sua localização'
    );

    const banner = page.getByTestId('geo-confirmation-banner');
    await expect(banner).toBeVisible();
    await expect(banner).toContainText('Detectamos que você está em Barretos - SP. Está correto?');

    // Confirmar hides the banner while preserving Barretos - SP
    await page.getByTestId('geo-confirm-btn').click();
    await expect(banner).toBeHidden();
    await expect(page.getByTestId('home-city-title')).toContainText('Lojas em Barretos - SP');
    await expect(page.getByTestId('city-empty-state')).toContainText(
      'Ainda não chegamos em Barretos - SP'
    );
    await expect(page.getByTestId('see-nearest-active-city-btn')).toContainText('Campinas - SP');
  });

  test('3. "Usar minha localização" com coordenadas de São José do Rio Preto (-20.820, -49.379) detecta SJRP', async ({
    page,
  }) => {
    await seedFixture(page, {
      geoBridge: {
        position: { lat: -20.82, lng: -49.379, accuracyMeters: 30 },
      },
    });
    await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });

    await page.getByTestId('home-city-selector-btn').click();
    await page.getByTestId('city-modal-geolocate-btn').click();

    await expect(page.getByTestId('home-city-title')).toContainText(
      'Lojas em São José do Rio Preto - SP',
      { timeout: 15000 }
    );
    await expect(page.getByTestId('geo-confirmation-banner')).toContainText(
      'São José do Rio Preto - SP'
    );
  });

  test('4. Permissão de localização negada exibe instruções claras e NÃO troca cidade silenciosamente', async ({
    page,
  }) => {
    await seedFixture(page, {
      geoBridge: { geoErrorCode: 1 },
    });
    await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
    const initialTitle = await page.getByTestId('home-city-title').textContent();

    await page.getByTestId('home-city-selector-btn').click();
    await page.getByTestId('city-modal-geolocate-btn').click();

    const errBox = page.getByTestId('city-geo-error');
    await expect(errBox).toBeVisible();
    await expect(errBox).toContainText('Permissão de localização bloqueada');
    await expect(errBox).toContainText('cadeado');

    // Close modal and verify selected city did NOT change
    await page.getByRole('button', { name: /Fechar seletor de cidade/i }).click();
    await expect(page.getByTestId('home-city-title')).toHaveText(initialTitle || '');
  });

  test('5. Localização imprecisa (>5 km) avisa sobre precisão/IP/VPN e pede confirmação manual', async ({
    page,
  }) => {
    await seedFixture(page, {
      geoBridge: {
        position: { lat: -20.557, lng: -48.568, accuracyMeters: 8500 },
      },
    });
    await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });

    await page.getByTestId('home-city-selector-btn').click();
    await page.getByTestId('city-modal-geolocate-btn').click();

    const banner = page.getByTestId('geo-confirmation-banner');
    await expect(banner).toBeVisible({ timeout: 15000 });
    await expect(banner).toContainText('Localização aproximada');
    await expect(banner).toContainText('8.5 km');
    await expect(banner).toContainText('IP ou VPN');
  });

  test('6. Master /master/cidades bloqueia código IBGE errado e salva Barretos com código 3505500 validado + Auditar cidades', async ({
    page,
  }) => {
    await seedFixture(page, {
      isMaster: true,
    });
    await page.goto(`${BASE_URL}/master/cidades`, { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('master-cities-panel')).toBeVisible({ timeout: 15000 });

    // Open Add City modal
    await page.getByTestId('add-city-btn').click();

    // Case A: Wrong IBGE code (3549805 belongs to SJRP, NOT Barretos) -> MUST block with exact message
    await page.getByTestId('master-city-name-input').fill('Barretos');
    await page.getByTestId('master-city-uf-input').fill('SP');
    await page.getByTestId('master-city-code-input').fill('3549805');

    const errorEl = page.getByTestId('master-city-form-error');
    await expect(errorEl).toBeVisible({ timeout: 10000 });
    await expect(errorEl).toContainText(
      'O código 3549805 pertence a São José do Rio Preto - SP, não a Barretos - SP.'
    );

    // Case B: Search and select Barretos (3505500) -> auto-fills, validates IBGE summary & coords, saves cleanly
    await page.getByTestId('master-city-ibge-search').fill('Barretos SP');
    await expect(page.getByTestId('master-ibge-option-3505500')).toBeVisible({ timeout: 10000 });
    await page.getByTestId('master-ibge-option-3505500').click();

    await expect(page.getByTestId('master-city-validated-summary')).toContainText('Barretos - SP');
    await expect(page.getByTestId('master-city-validated-summary')).toContainText('IBGE 3505500');
    await expect(page.getByTestId('master-city-coord-status')).toContainText(
      'Coordenadas confirmadas dentro de Barretos - SP',
      { timeout: 15000 }
    );

    await page.getByTestId('master-city-submit-btn').click();
    await expect(page.getByTestId('city-row-3505500')).toBeVisible({ timeout: 10000 });

    // Run "Auditar cidades" routine
    await page.getByTestId('master-audit-cities-btn').click();
    await expect(page.getByTestId('master-audit-report')).toBeVisible();
    await expect(page.getByTestId('master-audit-report')).toContainText('Nenhuma divergência');
  });
});
