import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  CHECK_THROTTLE_MS,
  DISMISS_TTL_MS,
  PWAUpdateController,
  PWATestBridge,
  RELOAD_LOOP_WINDOW_MS,
  StorageLike,
  canTriggerReloadForVersion,
  isShellCacheName,
  isVersionDismissed,
  recordReloadForVersion,
  saveDismissedVersion,
  shouldEnablePwaServiceWorker,
} from '../../src/lib/pwaUpdateManager';

class MemoryStorage implements StorageLike {
  private map = new Map<string, string>();
  getItem(key: string): string | null {
    return this.map.has(key) ? this.map.get(key)! : null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
}

let passed = 0;

async function runTest(name: string, fn: () => void | Promise<void>): Promise<void> {
  try {
    await fn();
    passed += 1;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}`);
    throw err;
  }
}

async function main() {
  console.log('\n[pwa-update.unit.test.ts] Validando fluxo de atualização PWA...');

  await runTest('1. SW desativado por padrão em DEV e em iframe; habilitado em PROD ou com VITE_ENABLE_PWA_DEV=true fora de iframe', () => {
    assert.equal(
      shouldEnablePwaServiceWorker({ isDev: true, isProd: false, enableInDevFlag: false, isInIframe: false }),
      false
    );
    assert.equal(
      shouldEnablePwaServiceWorker({ isDev: true, isProd: false, enableInDevFlag: true, isInIframe: true }),
      false
    );
    assert.equal(
      shouldEnablePwaServiceWorker({ isDev: true, isProd: false, enableInDevFlag: true, isInIframe: false }),
      true
    );
    assert.equal(
      shouldEnablePwaServiceWorker({ isDev: false, isProd: true, enableInDevFlag: false, isInIframe: false }),
      true
    );
    assert.equal(
      shouldEnablePwaServiceWorker({
        isDev: true,
        isProd: false,
        enableInDevFlag: false,
        isInIframe: true,
        hasTestBridge: true,
      }),
      true
    );
  });

  await runTest('2. "Depois" dispensa na sessão atual e por 24h para a mesma versão, mas reabre para versão mais nova', () => {
    const session = new MemoryStorage();
    const local = new MemoryStorage();
    const t0 = 1_700_000_000_000;

    saveDismissedVersion('sw-v2', t0, session, local);
    assert.equal(isVersionDismissed('sw-v2', t0 + 1000, session, local), true);
    // Mesmo em nova sessão (< 24h), permanece dispensado para a mesma versão
    const newSession = new MemoryStorage();
    assert.equal(isVersionDismissed('sw-v2', t0 + DISMISS_TTL_MS - 1000, newSession, local), true);
    // Após 24h em nova sessão, pode voltar a avisar
    assert.equal(isVersionDismissed('sw-v2', t0 + DISMISS_TTL_MS + 1000, newSession, local), false);
    // Para uma versão mais nova (sw-v3), volta a avisar imediatamente na mesma sessão
    assert.equal(isVersionDismissed('sw-v3', t0 + 500, session, local), false);
  });

  await runTest('3. "Atualizar agora" envia SKIP_WAITING, aguarda controllerchange e recarrega exatamente 1 vez (anti-loop)', async () => {
    const session = new MemoryStorage();
    const local = new MemoryStorage();
    let nowMs = 1_700_000_000_000;
    let reloads = 0;
    const controllerListeners = new Set<(ver: string) => void>();

    const bridge: PWATestBridge = {
      activeVersionId: 'sw-v1',
      waitingVersionId: 'sw-v2',
      checkCalls: 0,
      skipWaitingCalls: 0,
      reloadCalls: 0,
      shellCachesCleared: 0,
      onControllerChange: (cb) => {
        controllerListeners.add(cb);
        return () => {
          controllerListeners.delete(cb);
        };
      },
      postSkipWaiting: () => {
        bridge.activeVersionId = 'sw-v2';
        bridge.waitingVersionId = null;
        controllerListeners.forEach((cb) => cb('sw-v2'));
      },
    };

    const ctrl = new PWAUpdateController({
      isDev: false,
      isProd: true,
      sessionStorage: session,
      localStorage: local,
      now: () => nowMs,
      reload: () => {
        reloads += 1;
      },
      testBridge: bridge,
    });

    ctrl.start();
    assert.equal(ctrl.getSnapshot().needRefresh, true);

    await ctrl.applyUpdate();
    assert.equal(bridge.skipWaitingCalls, 1);
    assert.equal(reloads, 1);
    assert.equal(ctrl.getSnapshot().needRefresh, false);
    assert.equal(ctrl.getSnapshot().activeVersionId, 'sw-v2');

    // Novo disparo de controllerchange dentro da janela de 30s não dispara segundo reload
    controllerListeners.forEach((cb) => cb('sw-v2'));
    assert.equal(reloads, 1);
    assert.equal(canTriggerReloadForVersion('sw-v2', nowMs + 5_000, session), false);
    assert.equal(canTriggerReloadForVersion('sw-v2', nowMs + RELOAD_LOOP_WINDOW_MS + 1, session), true);

    ctrl.destroy();
  });

  await runTest('4. Timeout de 4s sem controllerchange ativa fallback com aviso de múltiplas abas e limpeza só de caches do shell', async () => {
    const session = new MemoryStorage();
    const local = new MemoryStorage();
    local.setItem('entregaja_cart_v2', JSON.stringify({ items: [{ id: 'x', quantity: 2 }] }));

    let clearedShellCount = 0;
    let reloads = 0;

    const bridge: PWATestBridge = {
      activeVersionId: 'sw-v1',
      waitingVersionId: 'sw-v2',
      simulateStall: true,
      simulateOtherTabs: true,
      stallTimeoutMs: 40,
      checkCalls: 0,
      skipWaitingCalls: 0,
      reloadCalls: 0,
      shellCachesCleared: 0,
    };

    const ctrl = new PWAUpdateController({
      isDev: false,
      isProd: true,
      sessionStorage: session,
      localStorage: local,
      reload: () => {
        reloads += 1;
      },
      clearShellCaches: async () => {
        clearedShellCount += 1;
        return 2;
      },
      testBridge: bridge,
    });

    ctrl.start();
    await ctrl.applyUpdate();
    assert.equal(ctrl.getSnapshot().updating, true);

    await new Promise((r) => setTimeout(r, 80));
    assert.equal(ctrl.getSnapshot().stalled, true);
    assert.equal(ctrl.getSnapshot().hasOtherTabs, true);
    assert.equal(reloads, 0);

    await ctrl.forceReloadClearingShellCache();
    assert.equal(clearedShellCount, 1);
    assert.equal(reloads, 1);
    assert.equal(ctrl.getSnapshot().needRefresh, false);
    // Carrinho no localStorage intacto
    assert.ok(local.getItem('entregaja_cart_v2')?.includes('"quantity":2'));

    // Verifica filtro de caches do shell (nunca limpa caches desconhecidos/dados)
    assert.equal(isShellCacheName('workbox-precache-v2-https://example.com/'), true);
    assert.equal(isShellCacheName('google-fonts-cache'), true);
    assert.equal(isShellCacheName('store-media-cache'), true);
    assert.equal(isShellCacheName('firebase-auth-data'), false);
    assert.equal(isShellCacheName('custom-user-storage'), false);

    ctrl.destroy();
  });

  await runTest('5. Checagem periódica respeita throttle de 30 min; verificação manual (force: true) ignora throttle e reexibe atualização', async () => {
    const session = new MemoryStorage();
    const local = new MemoryStorage();
    let nowMs = 1_700_000_000_000;

    const bridge: PWATestBridge = {
      activeVersionId: 'sw-v1',
      waitingVersionId: 'sw-v2',
      checkCalls: 0,
      skipWaitingCalls: 0,
      reloadCalls: 0,
      shellCachesCleared: 0,
    };

    const ctrl = new PWAUpdateController({
      isDev: false,
      isProd: true,
      sessionStorage: session,
      localStorage: local,
      now: () => nowMs,
      testBridge: bridge,
    });

    ctrl.start();
    ctrl.dismissUpdate();
    assert.equal(ctrl.getSnapshot().needRefresh, false);

    // Primeira checagem automática
    await ctrl.checkForUpdate({ force: false });
    assert.equal(bridge.checkCalls, 1);
    assert.equal(ctrl.getSnapshot().needRefresh, false, 'Não deve reabrir versão já dispensada');

    // Dentro de 30 minutos: throttled
    nowMs += CHECK_THROTTLE_MS - 10_000;
    await ctrl.checkForUpdate({ force: false });
    assert.equal(bridge.checkCalls, 1, 'Deve respeitar limite mínimo de 30 minutos');

    // Após 30 minutos: executa novamente, mas continua respeitando "Depois" para a mesma versão
    nowMs += 20_000;
    await ctrl.checkForUpdate({ force: false });
    assert.equal(bridge.checkCalls, 2);
    assert.equal(ctrl.getSnapshot().needRefresh, false);

    // Checagem manual (botão "Verificar atualização") ignora throttle e reexibe a atualização pendente
    const manualOutcome = await ctrl.checkForUpdate({ force: true });
    assert.equal(manualOutcome, 'update-found');
    assert.equal(bridge.checkCalls, 3);
    assert.equal(ctrl.getSnapshot().needRefresh, true);

    // Nova versão sw-v3 abre automaticamente mesmo após dispensa de sw-v2
    ctrl.dismissUpdate();
    bridge.waitingVersionId = 'sw-v3';
    nowMs += CHECK_THROTTLE_MS + 1000;
    await ctrl.checkForUpdate({ force: false });
    assert.equal(ctrl.getSnapshot().needRefresh, true);
    assert.equal(ctrl.getSnapshot().waitingVersionId, 'sw-v3');

    ctrl.destroy();
  });

  await runTest('6. Contrato do vite.config.ts preserva registerType prompt, skipWaiting false, clientsClaim true, NetworkOnly e devOptions controlado por env', () => {
    const viteCfg = fs.readFileSync(path.resolve(process.cwd(), 'vite.config.ts'), 'utf8');
    assert.match(viteCfg, /registerType:\s*['"]prompt['"]/);
    assert.match(viteCfg, /skipWaiting:\s*false/);
    assert.match(viteCfg, /clientsClaim:\s*true/);
    assert.match(viteCfg, /cleanupOutdatedCaches:\s*true/);
    assert.match(viteCfg, /VITE_ENABLE_PWA_DEV/);
    assert.match(viteCfg, /\(firestore\|identitytoolkit[\s\S]*handler:\s*['"]NetworkOnly['"]/);
    assert.match(viteCfg, /urlPattern:\s*\/\^\\\/api\\\/\.\*\/i[\s\S]*handler:\s*['"]NetworkOnly['"]/);

    // Se o build de produção já foi gerado, validar que dist/sw.js escuta SKIP_WAITING
    const distSwPath = path.resolve(process.cwd(), 'dist/sw.js');
    if (fs.existsSync(distSwPath)) {
      const swContent = fs.readFileSync(distSwPath, 'utf8');
      assert.match(swContent, /SKIP_WAITING/, 'dist/sw.js precisa conter listener para SKIP_WAITING');
    }
  });

  await runTest('7. Guardião anti-loop registra corretamente recarregamento por versão', () => {
    const session = new MemoryStorage();
    const nowMs = 1_700_000_000_000;
    assert.equal(canTriggerReloadForVersion('sw-v9', nowMs, session), true);
    recordReloadForVersion('sw-v9', nowMs, session);
    assert.equal(canTriggerReloadForVersion('sw-v9', nowMs + 10_000, session), false);
    assert.equal(canTriggerReloadForVersion('sw-v10', nowMs + 10_000, session), true);
  });

  console.log(`\n[pwa-update.unit.test.ts] Todos os ${passed} testes passaram!\n`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
