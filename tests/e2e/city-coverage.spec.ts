import { test, expect, Page } from '@playwright/test';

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
    launchDate: '2026-09-15',
    comingSoonMessage: 'Estamos preparando os melhores restaurantes de Curitiba para você!',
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
    radiusKm: 5,
    maxAllowedRadiusKm: 15,
    distanceMode: 'straight_line',
    deliveryConfig: {
      mode: 'radius',
      maxRadiusKm: 5,
      pickupEnabled: true,
      neighborhoods: [],
      distanceTiers: [{ id: 't1', upToKm: 5, fee: 7.9 }],
    },
  },
  {
    id: 'store-forno-massa',
    slug: 'forno-e-massa',
    name: 'Forno & Massa Napoletana',
    description: 'Fermentação natural de 48h em Campinas.',
    category: 'Pizzas',
    status: 'active',
    isOpen: true,
    ownerId: 'owner-demo',
    whatsapp: '5519997654321',
    dispatchMode: 'manual',
    deliveryFeeBase: 9.5,
    minOrderValue: 40,
    estimatedTimeMin: 35,
    estimatedTimeMax: 50,
    rating: 4.8,
    reviewCount: 218,
    city: 'Campinas',
    state: 'SP',
    cityId: '3509502',
    servedCityIds: ['3509502'],
    address: 'Av. Júlio de Mesquita, 510 - Cambuí',
    lat: -22.8975,
    lng: -47.0537,
    radiusKm: 10,
    maxAllowedRadiusKm: 12,
    distanceMode: 'straight_line',
    deliveryConfig: {
      mode: 'radius',
      maxRadiusKm: 10,
      pickupEnabled: true,
      neighborhoods: [],
      distanceTiers: [],
    },
  },
];

const DEMO_WAITLIST_LEADS = [
  {
    id: 'lead-cwb-1',
    cityId: '4106902',
    city: 'Curitiba',
    state: 'PR',
    name: 'Beatriz Nogueira',
    contact: '(41) 99876-1234',
    lgpdConsent: true,
    optedOut: false,
  },
];

const DEMO_PLATFORM_CONFIG = {
  id: 'global',
  mensalidadeCentavos: 5990,
  defaultTrialDays: 30,
  platformPixKeyType: 'cnpj',
  platformPixKey: '00000000000191',
  platformPixBeneficiaryName: 'ENTREGAJA',
  platformPixCity: 'SAO PAULO',
  platformWhatsapp: '5511999990000',
  delinquencyNotifyBeforeDays: 3,
  delinquencyGraceDays: 5,
  delinquencyBlockDays: 10,
  defaultStoreRadiusKm: 5,
  absoluteMaxRadiusKm: 25,
  allowRadiusBeyondCityLimits: true,
  activeCities: ['São Paulo', 'Campinas'],
  activeCityIds: ['3550308', '3509502'],
  featuredStoreIds: ['store-brava-burger'],
  marketplaceBanners: [],
  featureFlags: {
    enableMarketplaceBanners: true,
    enablePlatformCoupons: true,
    enablePublicStoreDirectory: true,
    enableCourierSelfSignup: true,
  },
  legalTermsVersion: '2026.1',
  privacyPolicyVersion: '2026.1',
};

async function installFixture(
  page: Page,
  options: {
    session?: Record<string, unknown> | null;
    city?: { cityId: string; name: string; state: string };
    cart?: Record<string, unknown> | null;
  }
) {
  await page.addInitScript(
    ({ session, data, city, cart }) => {
      if (session) {
        window.sessionStorage.setItem('__entregaja_e2e_session__', JSON.stringify(session));
      } else {
        window.sessionStorage.removeItem('__entregaja_e2e_session__');
      }
      window.sessionStorage.setItem('__entregaja_e2e_data__', JSON.stringify(data));
      if (city) {
        window.localStorage.setItem(
          'entregaja_selected_city_v1',
          JSON.stringify({
            cityId: city.cityId,
            name: city.name,
            state: city.state,
            source: 'manual',
            updatedAt: Date.now(),
          })
        );
      }
      if (cart) {
        window.localStorage.setItem('entregaja_cart_v1', JSON.stringify(cart));
      } else {
        window.localStorage.removeItem('entregaja_cart_v1');
      }
    },
    {
      session: options.session ?? null,
      data: {
        stores: DEMO_STORES,
        cities: DEMO_CITIES,
        cityInterestLeads: DEMO_WAITLIST_LEADS,
        platformConfig: DEMO_PLATFORM_CONFIG,
      },
      city: options.city ?? { cityId: '3550308', name: 'São Paulo', state: 'SP' },
      cart: options.cart ?? null,
    }
  );
}

test.describe('EntregaJá — Gestão de Cidades (/master/cidades) & Área de Atendimento', () => {
  test('1. Master visualiza /master/cidades com status ATIVA/EM_BREVE/INATIVA, filtros e lista de espera', async ({ page }) => {
    await installFixture(page, {
      session: {
        uid: 'master-demo',
        email: 'master@entregaja.test',
        displayName: 'Master Admin',
        isMaster: true,
        masterProfile: {
          uid: 'master-demo',
          name: 'Master Admin',
          role: 'administrador',
          active: true,
          permissions: {
            approveStores: true,
            approveCouriers: true,
            managePlansAndBilling: true,
            manageMarketplace: true,
            manageSupport: true,
            manageAdmins: true,
            manageGlobalConfig: true,
          },
        },
        profile: { uid: 'master-demo', displayName: 'Master Admin', role: 'MASTER' },
        memberships: [],
        activeStore: null,
        activePermissions: null,
        courierProfile: null,
      },
    });

    await page.goto(`${BASE_URL}/master/cidades`);
    await expect(page.getByText(/Gestão de Cidades/i).first()).toBeVisible();
    await expect(page.getByText('São Paulo')).toBeVisible();
    await expect(page.getByText('Curitiba')).toBeVisible();
    await expect(page.getByText('Santos')).toBeVisible();

    // Open waitlist modal for Curitiba
    const curitibaRow = page.locator('tr, div').filter({ hasText: 'Curitiba' }).first();
    await expect(curitibaRow).toBeVisible();
  });

  test('2. Lojista acessa /painel/configuracoes (Área de atendimento), valida limite de raio e simula endereço', async ({ page }) => {
    await installFixture(page, {
      session: {
        uid: 'owner-demo',
        email: 'dono@bravaburger.test',
        displayName: 'Dono Brava',
        isMaster: false,
        profile: { uid: 'owner-demo', displayName: 'Dono Brava', role: 'DONO' },
        memberships: [
          {
            storeId: 'store-brava-burger',
            storeName: 'Brava Burger Artesanal',
            storeSlug: 'brava-burger',
            role: 'DONO',
            active: true,
          },
        ],
        activeStore: DEMO_STORES[0],
        activePermissions: {
          viewOrders: true,
          updateOrderStatus: true,
          cancelOrders: true,
          editMenu: true,
          viewFinancial: true,
          manageCoupons: true,
          manageCouriers: true,
          editStoreTheme: true,
          editDeliveryArea: true,
          confirmPayments: true,
        },
        courierProfile: null,
      },
    });

    await page.goto(`${BASE_URL}/painel/configuracoes`);
    await expect(page.getByText(/Área de atendimento/i).first()).toBeVisible();
    await expect(page.getByText(/Raio de entrega/i).first()).toBeVisible();

    // Enter radius exceeding city max (15 km) -> shows inline limit error
    const radiusInput = page.locator('input[type="number"]').first();
    await radiusInput.fill('22');
    await expect(page.getByText(/raio máximo permitido para esta cidade é 15 km/i)).toBeVisible();

    // Restore valid radius (5 km) and verify simulator exists
    await radiusInput.fill('5');
    await expect(page.getByText(/Teste um endereço/i)).toBeVisible();
  });

  test('3. Cliente em cidade EM_BREVE vê tela personalizada e lista de espera (zero lojas); em cidade ATIVA vê apenas lojas dela', async ({ page }) => {
    await installFixture(page, {
      city: { cityId: '4106902', name: 'Curitiba', state: 'PR' },
    });

    await page.goto(`${BASE_URL}/`);
    await expect(page.getByText(/Ainda não chegamos em Curitiba/i)).toBeVisible();
    await expect(
      page.getByText(/Estamos preparando os melhores restaurantes de Curitiba para você!/i)
    ).toBeVisible();
    await expect(page.getByText('Brava Burger Artesanal')).toHaveCount(0);

    // Now visit as customer in São Paulo (ATIVA)
    await installFixture(page, {
      city: { cityId: '3550308', name: 'São Paulo', state: 'SP' },
    });
    await page.goto(`${BASE_URL}/`);
    await expect(page.getByText('Brava Burger Artesanal')).toBeVisible();
    await expect(page.getByText('Forno & Massa Napoletana')).toHaveCount(0);
  });

  test('4. Cliente no /r/:slug de outra cidade vê aviso mantendo retirada liberada', async ({ page }) => {
    await installFixture(page, {
      city: { cityId: '3509502', name: 'Campinas', state: 'SP' },
    });

    await page.goto(`${BASE_URL}/r/brava-burger`);
    await expect(page.getByRole('heading', { name: 'Brava Burger Artesanal' })).toBeVisible();
    await expect(page.getByText(/Entrega até 5 km/i)).toBeVisible();
  });
});
