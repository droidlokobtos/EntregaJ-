import { test, expect, Page } from '@playwright/test';

const BASE_URL = process.env.E2E_BASE_URL || 'http://localhost:3000';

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
    servedCityIds: ['3550308', '3518800', '3534401'],
    address: 'Rua Augusta, 1420 - Consolação',
    deliveryConfig: { mode: 'radius', maxRadiusKm: 12, pickupEnabled: true, neighborhoods: [], distanceTiers: [] },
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
    deliveryConfig: { mode: 'radius', maxRadiusKm: 10, pickupEnabled: true, neighborhoods: [], distanceTiers: [] },
  },
  {
    id: 'store-koi-sushi',
    slug: 'koi-sushi-poke',
    name: 'Koi Sushi & Poke',
    description: 'Peixes frescos em Belo Horizonte.',
    category: 'Japonesa',
    status: 'active',
    isOpen: true,
    ownerId: 'owner-demo',
    whatsapp: '5531996543210',
    dispatchMode: 'auto',
    deliveryFeeBase: 8.9,
    minOrderValue: 35,
    estimatedTimeMin: 30,
    estimatedTimeMax: 45,
    rating: 4.9,
    reviewCount: 189,
    city: 'Belo Horizonte',
    state: 'MG',
    cityId: '3106200',
    servedCityIds: ['3106200'],
    address: 'Rua Fernandes Tourinho, 880 - Savassi',
    deliveryConfig: { mode: 'radius', maxRadiusKm: 10, pickupEnabled: true, neighborhoods: [], distanceTiers: [] },
  },
  {
    id: 'store-sem-cidade',
    slug: 'emporio-sem-cidade',
    name: 'Empório Legado Sem Cidade',
    description: 'Loja ativa sem cidade estruturada — deve permanecer oculta no marketplace.',
    category: 'Mercados',
    status: 'active',
    isOpen: true,
    ownerId: 'owner-demo',
    whatsapp: '5511991234567',
    dispatchMode: 'manual',
    deliveryFeeBase: 8,
    rating: 4.5,
    reviewCount: 12,
    address: 'Endereço sem cidade',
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
  activeCities: ['São Paulo', 'Campinas', 'Belo Horizonte'],
  activeCityIds: ['3550308', '3509502', '3106200', '3518800', '3534401'],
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

async function installE2EContext(
  page: Page,
  options: {
    session?: Record<string, unknown> | null;
    city?: { cityId: string; name: string; state: string; source?: string };
  }
) {
  await page.addInitScript(
    ({ session, data, city }) => {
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
            source: city.source || 'manual',
            updatedAt: Date.now(),
          })
        );
      }
    },
    {
      session: options.session ?? null,
      data: { stores: DEMO_STORES, platformConfig: DEMO_PLATFORM_CONFIG },
      city: options.city ?? { cityId: '3550308', name: 'São Paulo', state: 'SP' },
    }
  );
}

test.describe('EntregaJá — Regras de Acesso (Cidade & Isolamento do Cliente)', () => {
  test('1. Cliente puro logado não vê links de gestão e é redirecionado ao digitar rotas restritas', async ({ page }) => {
    await installE2EContext(page, {
      session: {
        uid: 'demo-cliente-puro',
        email: 'cliente@demo.test',
        displayName: 'Ana Cliente Pura',
        isMaster: false,
        profile: { uid: 'demo-cliente-puro', displayName: 'Ana Cliente Pura', role: 'CLIENTE' },
        memberships: [],
        activeStore: null,
        activePermissions: null,
        courierProfile: null,
      },
    });

    await page.goto(`${BASE_URL}/`);
    await expect(page.locator('header')).toBeVisible();

    // Zero links para rotas administrativas/operacionais no DOM inteiro
    for (const restrictedHref of ['/painel', '/cozinha', '/master', '/entregador']) {
      await expect(page.locator(`a[href^="${restrictedHref}"]`)).toHaveCount(0);
    }
    await expect(page.locator('header')).not.toContainText(/Painel Loja|Cozinha|Master|Entregador/i);
    await expect(page.locator('footer')).not.toContainText(/Master|Painel|Entregador/i);

    // Central de ajuda não exibe abas de Lojista/Entregador
    await page.goto(`${BASE_URL}/ajuda`);
    await expect(page.getByRole('tab', { name: /lojista/i })).toHaveCount(0);
    await expect(page.getByRole('tab', { name: /entregador/i })).toHaveCount(0);

    // Conta / Perfil não exibe opções de criar loja ou demo
    await page.goto(`${BASE_URL}/auth`);
    await expect(page.locator('body')).not.toContainText(/Abrir Painel da Loja|Cadastrar estabelecimento|Seed/i);

    // Digitar URLs restritas diretamente redireciona para / sem renderizar conteúdo administrativo
    for (const restrictedPath of ['/painel', '/painel/financeiro', '/cozinha', '/master', '/entregador']) {
      await page.goto(`${BASE_URL}${restrictedPath}`);
      await expect(page).toHaveURL(new RegExp(`^${BASE_URL.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/?$`));
    }
  });

  test('2. Funcionário limitado (só Pedidos) vê apenas Pedidos no /painel e recebe bloqueio neutro em /painel/financeiro', async ({ page }) => {
    await installE2EContext(page, {
      session: {
        uid: 'demo-atendente-limitado',
        email: 'atendente@brava.test',
        displayName: 'Diego Atendente Limitado',
        isMaster: false,
        profile: { uid: 'demo-atendente-limitado', displayName: 'Diego Atendente Limitado', role: 'ATENDENTE', activeStoreId: 'store-brava-burger' },
        memberships: [
          {
            storeId: 'store-brava-burger',
            storeName: 'Brava Burger Artesanal',
            storeSlug: 'brava-burger',
            role: 'ATENDENTE',
            active: true,
          },
        ],
        activeStore: DEMO_STORES[0],
        activePermissions: {
          viewOrders: true,
          updateOrderStatus: true,
          cancelOrders: false,
          editMenu: false,
          viewFinancial: false,
          manageCoupons: false,
          manageCouriers: false,
          editStoreTheme: false,
          confirmPayments: false,
        },
        viewMode: 'staff',
      },
    });

    await page.goto(`${BASE_URL}/painel/pedidos`);
    await expect(page.locator('aside')).toBeVisible();
    await expect(page.locator('aside')).toContainText('Pedidos');
    await expect(page.locator('aside')).not.toContainText('Financeiro');
    await expect(page.locator('aside')).not.toContainText('Cupons');
    await expect(page.locator('aside')).not.toContainText('Cardápio');
    await expect(page.locator('aside')).not.toContainText('Aparência');
    await expect(page.locator('aside')).not.toContainText('Equipe');

    // Acesso direto por URL em /painel/financeiro exibe mensagem neutra sem conteúdo financeiro
    await page.goto(`${BASE_URL}/painel/financeiro`);
    await expect(page.getByText('Você não tem acesso a esta página')).toBeVisible();
  });

  test('3. Lojista alternado para Modo cliente não vê nenhuma função administrativa na interface', async ({ page }) => {
    await installE2EContext(page, {
      session: {
        uid: 'owner-demo',
        email: 'dono@brava.test',
        displayName: 'Dono Brava',
        isMaster: false,
        profile: { uid: 'owner-demo', displayName: 'Dono Brava', role: 'DONO', activeStoreId: 'store-brava-burger' },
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
          confirmPayments: true,
        },
        viewMode: 'staff',
      },
    });

    await page.goto(`${BASE_URL}/`);
    // Em modo gestão, vê o link Painel Loja
    await expect(page.locator('header a[href="/painel"]')).toBeVisible();

    // Clica no botão para alternar para Modo cliente
    const toggleBtn = page.getByTestId('workspace-mode-toggle');
    await expect(toggleBtn).toBeVisible();
    await toggleBtn.click();

    // Em Modo cliente, links administrativos somem completamente
    await expect(page.locator('header a[href="/painel"]')).toHaveCount(0);
    await expect(page.locator('header a[href="/cozinha"]')).toHaveCount(0);
    await expect(page.locator('header a[href="/master"]')).toHaveCount(0);

    // Central de ajuda em Modo cliente também oculta aba Lojista
    await page.goto(`${BASE_URL}/ajuda`);
    await expect(page.getByRole('tab', { name: /lojista/i })).toHaveCount(0);
  });

  test('4. Marketplace em São Paulo lista SOMENTE lojas de São Paulo (nunca Campinas ou BH)', async ({ page }) => {
    await installE2EContext(page, {
      city: { cityId: '3550308', name: 'São Paulo', state: 'SP' },
    });

    await page.goto(`${BASE_URL}/`);
    await expect(page.getByTestId('home-city-selector-btn')).toContainText('São Paulo - SP');
    await expect(page.locator('main')).toContainText('Brava Burger Artesanal');
    await expect(page.locator('main')).not.toContainText('Forno & Massa Napoletana');
    await expect(page.locator('main')).not.toContainText('Koi Sushi & Poke');
  });

  test('5. Trocar a cidade para Campinas atualiza o marketplace para listar SOMENTE lojas de Campinas', async ({ page }) => {
    await installE2EContext(page, {
      city: { cityId: '3550308', name: 'São Paulo', state: 'SP' },
    });

    await page.goto(`${BASE_URL}/`);
    await expect(page.locator('main')).toContainText('Brava Burger Artesanal');

    // Abre o seletor de cidade e seleciona Campinas
    await page.getByTestId('home-city-selector-btn').click();
    await page.getByTestId('city-search-input').fill('Campinas');
    await page.getByTestId('city-option-3509502').click();

    await expect(page.getByTestId('home-city-selector-btn')).toContainText('Campinas - SP');
    await expect(page.locator('main')).toContainText('Forno & Massa Napoletana');
    await expect(page.locator('main')).not.toContainText('Brava Burger Artesanal');
    await expect(page.locator('main')).not.toContainText('Koi Sushi & Poke');
  });

  test('6. Selecionar cidade sem lojas/não liberada exibe estado amigável com lista de espera e LGPD', async ({ page }) => {
    await installE2EContext(page, {
      city: { cityId: '4106902', name: 'Curitiba', state: 'PR' },
    });

    await page.goto(`${BASE_URL}/`);
    await expect(page.getByTestId('city-empty-state')).toBeVisible();
    await expect(page.getByTestId('city-empty-state')).toContainText('Ainda não chegamos em Curitiba - PR');
    await expect(page.getByRole('button', { name: /escolher outra cidade/i })).toBeVisible();
    await expect(page.locator('input[type="checkbox"]')).toBeVisible();
    await expect(page.getByRole('button', { name: /quero ser avisado/i })).toBeVisible();
  });

  test('7. Link direto /r/:slug de loja de outra cidade abre (Opção A) e exibe aviso de fora da cidade/retirada', async ({ page }) => {
    await installE2EContext(page, {
      city: { cityId: '3550308', name: 'São Paulo', state: 'SP' },
    });

    // Forno & Massa é de Campinas, cliente está em São Paulo
    await page.goto(`${BASE_URL}/r/forno-e-massa`);
    await expect(page.getByRole('heading', { name: /Forno & Massa Napoletana/i })).toBeVisible();
    const banner = page.getByTestId('outside-city-banner');
    await expect(banner).toBeVisible();
    await expect(banner).toContainText(/Campinas/i);
    await expect(banner).toContainText(/retirada no balcão/i);
  });

  test('8. Loja ativa sem cidade estruturada não aparece no marketplace em nenhuma cidade', async ({ page }) => {
    for (const city of [
      { cityId: '3550308', name: 'São Paulo', state: 'SP' },
      { cityId: '3509502', name: 'Campinas', state: 'SP' },
      { cityId: '3106200', name: 'Belo Horizonte', state: 'MG' },
    ]) {
      await installE2EContext(page, { city });
      await page.goto(`${BASE_URL}/`);
      await expect(page.locator('main')).not.toContainText('Empório Legado Sem Cidade');
    }
  });

  test('9. Entregador pendente acessando /entregador vê apenas tela neutra Cadastro em análise', async ({ page }) => {
    await installE2EContext(page, {
      session: {
        uid: 'demo-courier-pendente',
        email: 'pendente@entregador.test',
        displayName: 'Carlos Pendente',
        isMaster: false,
        profile: { uid: 'demo-courier-pendente', displayName: 'Carlos Pendente', role: 'ENTREGADOR' },
        memberships: [],
        courierProfile: {
          uid: 'demo-courier-pendente',
          name: 'Carlos Pendente',
          phone: '+5511988881105',
          vehicleType: 'moto',
          affiliationType: 'store',
          storeId: 'store-brava-burger',
          status: 'OFFLINE',
          approved: false,
          registrationStatus: 'PENDENTE',
        },
      },
    });

    await page.goto(`${BASE_URL}/entregador`);
    await expect(page.getByRole('heading', { name: 'Cadastro em análise' })).toBeVisible();
    await expect(page.locator('body')).not.toContainText(/Ficar Online|Fila FIFO/i);
  });
});
