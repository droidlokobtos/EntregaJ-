/**
 * EntregaJá — Testes Automatizados E2E do Fluxo de Atualização PWA (Playwright)
 *
 * Cobre:
 *  (a) Nova versão disponível -> clicar "Atualizar agora" -> aviso some, novo SW assume e recarrega 1x (zero loop)
 *  (b) Clicar "Depois" -> aviso some e não reaparece na mesma sessão; volta só se surgir versão ainda mais nova
 *  (c) Carrinho (localStorage) e login (sessão) preservados após atualização
 *  (d) Fallback de 4s com múltiplas abas ("Recarregar mesmo assim") preservando carrinho + versionamento e
 *      botão "Verificar atualização" em /ajuda
 *
 * Execução:
 *   npx playwright test tests/e2e/pwa-update.spec.ts
 */
import { expect, Page, test } from '@playwright/test';

const BASE_URL = process.env.E2E_BASE_URL || 'http://localhost:3000';

interface BridgeInitOptions {
  activeVersionId: string;
  waitingVersionId: string | null;
  simulateStall?: boolean;
  simulateOtherTabs?: boolean;
  stallTimeoutMs?: number;
}

/**
 * Installs a persistent SW test bridge backed by sessionStorage so version transitions,
 * SKIP_WAITING calls, controllerchange, and reload counts survive real page reloads.
 */
async function installPersistentPwaBridge(page: Page, initial: BridgeInitOptions) {
  await page.addInitScript((init) => {
    const KEY = '__entregaja_pwa_bridge_state_v1__';
    let stored: {
      activeVersionId: string;
      waitingVersionId: string | null;
      simulateStall: boolean;
      simulateOtherTabs: boolean;
      stallTimeoutMs: number;
      checkCalls: number;
      skipWaitingCalls: number;
      reloadCalls: number;
      shellCachesCleared: number;
      pageLoadCount: number;
    };

    const existing = window.sessionStorage.getItem(KEY);
    if (existing) {
      stored = JSON.parse(existing);
      stored.pageLoadCount += 1;
    } else {
      stored = {
        activeVersionId: init.activeVersionId,
        waitingVersionId: init.waitingVersionId,
        simulateStall: Boolean(init.simulateStall),
        simulateOtherTabs: Boolean(init.simulateOtherTabs),
        stallTimeoutMs: init.stallTimeoutMs ?? 4000,
        checkCalls: 0,
        skipWaitingCalls: 0,
        reloadCalls: 0,
        shellCachesCleared: 0,
        pageLoadCount: 1,
      };
    }

    const persist = () => {
      window.sessionStorage.setItem(KEY, JSON.stringify(stored));
    };
    persist();

    const updateListeners = new Set<(v: string) => void>();
    const controllerListeners = new Set<(v: string) => void>();

    const bridge = {
      get activeVersionId() {
        return stored.activeVersionId;
      },
      set activeVersionId(v: string) {
        stored.activeVersionId = v;
        persist();
      },
      get waitingVersionId() {
        return stored.waitingVersionId;
      },
      set waitingVersionId(v: string | null) {
        stored.waitingVersionId = v;
        persist();
      },
      get simulateStall() {
        return stored.simulateStall;
      },
      set simulateStall(v: boolean) {
        stored.simulateStall = v;
        persist();
      },
      get simulateOtherTabs() {
        return stored.simulateOtherTabs;
      },
      set simulateOtherTabs(v: boolean) {
        stored.simulateOtherTabs = v;
        persist();
      },
      get stallTimeoutMs() {
        return stored.stallTimeoutMs;
      },
      get checkCalls() {
        return stored.checkCalls;
      },
      set checkCalls(v: number) {
        stored.checkCalls = v;
        persist();
      },
      get skipWaitingCalls() {
        return stored.skipWaitingCalls;
      },
      set skipWaitingCalls(v: number) {
        stored.skipWaitingCalls = v;
        persist();
      },
      get reloadCalls() {
        return stored.reloadCalls;
      },
      set reloadCalls(v: number) {
        stored.reloadCalls = v;
        persist();
      },
      get shellCachesCleared() {
        return stored.shellCachesCleared;
      },
      set shellCachesCleared(v: number) {
        stored.shellCachesCleared = v;
        persist();
      },
      onUpdateAvailable(cb: (v: string) => void) {
        updateListeners.add(cb);
        return () => updateListeners.delete(cb);
      },
      onControllerChange(cb: (v: string) => void) {
        controllerListeners.add(cb);
        return () => controllerListeners.delete(cb);
      },
      postSkipWaiting() {
        if (stored.simulateStall) {
          return;
        }
        const next = stored.waitingVersionId || stored.activeVersionId;
        stored.activeVersionId = next;
        stored.waitingVersionId = null;
        persist();
        window.setTimeout(() => {
          controllerListeners.forEach((cb) => cb(next));
        }, 40);
      },
      async checkForUpdate() {
        return stored.waitingVersionId;
      },
      pushNewVersion(newVersionId: string) {
        stored.waitingVersionId = newVersionId;
        persist();
        updateListeners.forEach((cb) => cb(newVersionId));
      },
      getStats() {
        return { ...stored };
      },
    };

    (window as unknown as Record<string, unknown>).__ENTREGAJA_PWA_TEST_BRIDGE__ = bridge;
  }, initial);
}

test.describe('PWA Service Worker Update Flow', () => {
  test('(a) Nova versão -> clicar "Atualizar agora" -> aviso some, SW novo assume e zero loop de recarregamento', async ({
    page,
  }) => {
    await installPersistentPwaBridge(page, {
      activeVersionId: 'sw-v1.0.0',
      waitingVersionId: 'sw-v1.1.0',
    });

    await page.goto(`${BASE_URL}/ajuda`, { waitUntil: 'domcontentloaded' });

    const toast = page.getByTestId('pwa-update-toast');
    await expect(toast).toBeVisible({ timeout: 10_000 });
    await expect(toast).toContainText('Nova versão disponível');

    // Deve existir apenas UM aviso no DOM (singleton)
    await expect(page.locator('[data-testid="pwa-update-toast"]')).toHaveCount(1);

    const reloadNavPromise = page.waitForEvent('load');
    await page.getByTestId('pwa-update-now-btn').click();
    await reloadNavPromise;

    // Aguardar estabilização para garantir zero loop de recarregamento
    await page.waitForTimeout(1_000);

    await expect(page.getByTestId('pwa-update-toast')).toHaveCount(0);

    const stats = await page.evaluate(() => {
      const b = (window as unknown as Record<string, { getStats: () => Record<string, unknown> }>)
        .__ENTREGAJA_PWA_TEST_BRIDGE__;
      return b.getStats();
    });

    expect(stats.activeVersionId).toBe('sw-v1.1.0');
    expect(stats.waitingVersionId).toBeNull();
    expect(stats.skipWaitingCalls).toBe(1);
    expect(stats.reloadCalls).toBe(1);
    expect(stats.pageLoadCount).toBe(2); // 1 carregamento inicial + 1 reload exato
  });

  test('(b) Clicar "Depois" -> aviso não volta na mesma sessão; volta apenas quando surge versão ainda mais nova', async ({
    page,
  }) => {
    await installPersistentPwaBridge(page, {
      activeVersionId: 'sw-v1.0.0',
      waitingVersionId: 'sw-v1.1.0',
    });

    await page.goto(`${BASE_URL}/ajuda`, { waitUntil: 'domcontentloaded' });

    const toast = page.getByTestId('pwa-update-toast');
    await expect(toast).toBeVisible({ timeout: 10_000 });

    await page.getByTestId('pwa-update-later-btn').click();
    await expect(toast).toHaveCount(0);

    // Recarregar a página na mesma sessão com a mesma versão pendente: NÃO deve reaparecer
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(700);
    await expect(page.getByTestId('pwa-update-toast')).toHaveCount(0);

    // Navegar para outra rota na mesma sessão: NÃO deve reaparecer
    await page.goto(`${BASE_URL}/entrar`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(500);
    await expect(page.getByTestId('pwa-update-toast')).toHaveCount(0);

    // Quando surge uma versão ainda mais nova (sw-v1.2.0), o aviso DEVE voltar
    await page.evaluate(() => {
      const b = (window as unknown as Record<string, { pushNewVersion: (v: string) => void }>)
        .__ENTREGAJA_PWA_TEST_BRIDGE__;
      b.pushNewVersion('sw-v1.2.0');
    });

    await expect(page.getByTestId('pwa-update-toast')).toBeVisible({ timeout: 5_000 });
  });

  test('(c) Carrinho (localStorage) e login permanecem intactos após clicar em "Atualizar agora"', async ({
    page,
  }) => {
    await installPersistentPwaBridge(page, {
      activeVersionId: 'sw-v1.0.0',
      waitingVersionId: 'sw-v2.0.0',
    });

    await page.addInitScript(() => {
      // Simula login ativo (harness DEV) e carrinho salvo no localStorage
      if (!window.sessionStorage.getItem('__entregaja_e2e_session__')) {
        window.sessionStorage.setItem(
          '__entregaja_e2e_session__',
          JSON.stringify({
            uid: 'e2e-customer-pwa',
            email: 'maria.pwa@entregaja.app',
            displayName: 'Maria Silva',
            isMaster: false,
            viewMode: 'customer',
          })
        );
      }

      if (!window.localStorage.getItem('entregaja_cart_v2')) {
        window.localStorage.setItem(
          'entregaja_cart_v2',
          JSON.stringify({
            store: {
              storeId: 'store-brava-burger',
              storeSlug: 'brava-burger',
              storeName: 'Brava Burger',
              minOrderValue: 20,
              deliveryFeeBase: 6,
              allowScheduledOrders: false,
            },
            items: [
              {
                id: 'prod-brava-classic::base::::',
                productId: 'prod-brava-classic',
                name: 'Brava Classic',
                basePrice: 28.9,
                addons: [],
                quantity: 2,
                unitTotal: 28.9,
                lineTotal: 57.8,
              },
            ],
          })
        );
      }
    });

    await page.goto(`${BASE_URL}/entrar`, { waitUntil: 'domcontentloaded' });
    await expect(page.getByText('Maria Silva')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId('pwa-update-toast')).toBeVisible();

    const reloadNavPromise = page.waitForEvent('load');
    await page.getByTestId('pwa-update-now-btn').click();
    await reloadNavPromise;
    await page.waitForTimeout(800);

    // Login preservado
    await expect(page.getByText('Maria Silva')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId('pwa-update-toast')).toHaveCount(0);

    // Carrinho no localStorage preservado exatamente igual
    const cartAfter = await page.evaluate(() => {
      const raw = window.localStorage.getItem('entregaja_cart_v2');
      return raw ? JSON.parse(raw) : null;
    });
    expect(cartAfter?.store?.storeSlug).toBe('brava-burger');
    expect(cartAfter?.items?.length).toBe(1);
    expect(cartAfter?.items?.[0]?.name).toBe('Brava Classic');
    expect(cartAfter?.items?.[0]?.quantity).toBe(2);
  });

  test('(d) Stall com outras abas mostra aviso claro + "Recarregar mesmo assim" preservando carrinho, e /ajuda exibe versão + botão "Verificar atualização"', async ({
    page,
  }) => {
    await installPersistentPwaBridge(page, {
      activeVersionId: 'sw-v1.0.0',
      waitingVersionId: 'sw-v2.1.0',
      simulateStall: true,
      simulateOtherTabs: true,
      stallTimeoutMs: 600,
    });

    await page.addInitScript(() => {
      if (!window.localStorage.getItem('entregaja_cart_v2')) {
        window.localStorage.setItem(
          'entregaja_cart_v2',
          JSON.stringify({
            store: {
              storeId: 'store-brava-burger',
              storeSlug: 'brava-burger',
              storeName: 'Brava Burger',
              minOrderValue: 20,
              deliveryFeeBase: 6,
              allowScheduledOrders: false,
            },
            items: [
              {
                id: 'prod-test',
                productId: 'prod-test',
                name: 'Combo Teste',
                basePrice: 35,
                addons: [],
                quantity: 1,
                unitTotal: 35,
                lineTotal: 35,
              },
            ],
          })
        );
      }
    });

    await page.goto(`${BASE_URL}/ajuda`, { waitUntil: 'domcontentloaded' });

    // Versionamento visível em /ajuda
    await expect(page.getByTestId('app-version-text')).toContainText(/EntregaJá v\d+\.\d+\.\d+ · Build /);
    await expect(page.getByTestId('pwa-check-update-btn')).toBeVisible();

    // Fluxo de stall + múltiplas abas
    await expect(page.getByTestId('pwa-update-toast')).toBeVisible({ timeout: 10_000 });
    await page.getByTestId('pwa-update-now-btn').click();

    await expect(page.getByTestId('pwa-update-stalled-msg')).toContainText(
      'Feche as outras abas do EntregaJá para concluir a atualização.',
      { timeout: 5_000 }
    );
    await expect(page.getByTestId('pwa-force-reload-btn')).toBeVisible();

    const reloadNavPromise = page.waitForEvent('load');
    await page.getByTestId('pwa-force-reload-btn').click();
    await reloadNavPromise;
    await page.waitForTimeout(700);

    // Verifica que apenas caches do shell foram limpos e o carrinho sobreviveu
    const result = await page.evaluate(() => {
      const b = (window as unknown as Record<string, { getStats: () => Record<string, unknown> }>)
        .__ENTREGAJA_PWA_TEST_BRIDGE__;
      const cartRaw = window.localStorage.getItem('entregaja_cart_v2');
      return {
        stats: b.getStats(),
        cart: cartRaw ? JSON.parse(cartRaw) : null,
      };
    });

    expect(Number(result.stats.shellCachesCleared)).toBeGreaterThanOrEqual(1);
    expect(result.stats.reloadCalls).toBe(1);
    expect(result.cart?.items?.[0]?.name).toBe('Combo Teste');

    // Botão manual "Verificar atualização" em /ajuda
    await page.getByTestId('pwa-check-update-btn').click();
    await expect(page.getByTestId('pwa-check-status')).toBeVisible();
  });
});
