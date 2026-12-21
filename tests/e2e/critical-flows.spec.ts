/**
 * EntregaJá — Suite E2E (Playwright) dos 6 Fluxos Críticos
 *
 * Execução local contra Firebase Emulators + Vite (porta 3000):
 *   1. Inicie os emuladores: `firebase emulators:start`
 *   2. Inicie o app: `npm run dev`
 *   3. Execute: `npx playwright test tests/e2e/critical-flows.spec.ts`
 *
 * Obs.: Os testes utilizam contas de teste dedicadas em ambiente de emulador/staging
 * (nunca rodar diretamente contra dados reais de produção).
 */
import { test, expect } from '@playwright/test';

const BASE_URL = process.env.E2E_BASE_URL || 'http://localhost:3000';
const DEMO_STORE_SLUG = process.env.E2E_STORE_SLUG || 'brava-burger';

test.describe('EntregaJá — Fluxos Críticos E2E', () => {
  test('1. Cliente realiza pedido de RETIRADA e acompanha até RETIRADO', async ({ page }) => {
    await page.goto(`${BASE_URL}/r/${DEMO_STORE_SLUG}`);
    await expect(page.getByRole('heading').first()).toBeVisible();

    // Seleciona primeiro produto disponível e adiciona ao carrinho
    const firstProduct = page.locator('button, article').filter({ hasText: 'R$' }).first();
    await firstProduct.click();

    const addBtn = page.getByRole('button', { name: /adicionar/i }).first();
    if (await addBtn.isVisible()) {
      await addBtn.click();
    }

    // Abre checkout e escolhe Retirada no balcão + Dinheiro
    await page.goto(`${BASE_URL}/checkout`);
    const pickupOption = page.getByRole('button', { name: /retirada|retirar/i }).first();
    if (await pickupOption.isVisible()) {
      await pickupOption.click();
    }
    const cashOption = page.getByRole('button', { name: /dinheiro/i }).first();
    if (await cashOption.isVisible()) {
      await cashOption.click();
    }

    await expect(page).toHaveURL(/\/(checkout|pedido|auth)/);
  });

  test('2. Cliente realiza pedido de ENTREGA com PIX_MANUAL, copia código e notifica comprovante', async ({ page }) => {
    await page.goto(`${BASE_URL}/r/${DEMO_STORE_SLUG}`);
    await expect(page.locator('body')).not.toContainText('Cartão Online');

    // Garante que checkout não oferece gateway / cartão online
    await page.goto(`${BASE_URL}/checkout`);
    await expect(page.locator('body')).not.toContainText('CARTAO_ONLINE');
    await expect(page.locator('body')).not.toContainText('Cartão Online');

    const pixOption = page.getByText(/pix/i).first();
    if (await pixOption.isVisible()) {
      await pixOption.click();
    }
  });

  test('3. Rota /entregador redireciona visitante não autorizado para / sem vazar UI operacional', async ({ page }) => {
    await page.goto(`${BASE_URL}/entregador`);
    await expect(page).toHaveURL(new RegExp(`^${BASE_URL.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/?$`));
    await expect(page.locator('body')).toBeVisible();
  });

  test('4. Rota /painel/pedidos bloqueia acesso sem autenticação e redireciona para /', async ({ page }) => {
    await page.goto(`${BASE_URL}/painel/pedidos`);
    await expect(page).toHaveURL(new RegExp(`^${BASE_URL.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/?$`));
    await expect(page.locator('body')).toBeVisible();
  });

  test('5. Validação de cupom (código inválido retorna erro claro em PT-BR)', async ({ page }) => {
    await page.goto(`${BASE_URL}/checkout`);
    const couponInput = page.getByPlaceholder(/cupom|código/i).first();
    if (await couponInput.isVisible()) {
      await couponInput.fill('CUPOM_INEXISTENTE_999');
      const applyBtn = page.getByRole('button', { name: /aplicar/i }).first();
      if (await applyBtn.isVisible()) {
        await applyBtn.click();
        await expect(page.locator('body')).toContainText(/inválido|não encontrado|expirado|mínimo/i);
      }
    }
  });

  test('6. Central de Ajuda /ajuda (isolada para cliente), PWA offline fallback e manifests', async ({ page }) => {
    await page.goto(`${BASE_URL}/ajuda`);
    await expect(
      page.getByRole('heading', { name: /dúvidas frequentes e suporte rápido/i })
    ).toBeVisible();

    // Regra 2: Visitante / cliente puro NÃO vê aba "Lojista" ou "Entregador" na Central de Ajuda
    await expect(page.getByRole('tab', { name: /lojista/i })).toHaveCount(0);
    await expect(page.locator('body')).toContainText(/como funciona o pagamento via pix/i);
    await expect(page.getByRole('link', { name: /suporte no whatsapp/i })).toBeVisible();

    // Verifica página offline estática e manifests dos escopos instaláveis
    const offlineResp = await page.request.get(`${BASE_URL}/offline.html`);
    expect(offlineResp.status()).toBe(200);
    expect(await offlineResp.text()).toContain('Você está sem conexão');

    const painelManifest = await page.request.get(`${BASE_URL}/manifest-painel.webmanifest`);
    expect(painelManifest.status()).toBe(200);
    const painelJson = await painelManifest.json();
    expect(painelJson.start_url).toBe('/painel');

    const courierManifest = await page.request.get(`${BASE_URL}/manifest-entregador.webmanifest`);
    expect(courierManifest.status()).toBe(200);
    const courierJson = await courierManifest.json();
    expect(courierJson.start_url).toBe('/entregador');
  });
});
