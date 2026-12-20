/**
 * EntregaJá — Verificação de Regressão Visual Desktop (1440x900)
 *
 * Captura baseline antes das mudanças mobile:
 *   CAPTURE_DESKTOP_BASELINE=1 npx playwright test tests/e2e/desktop-regression.spec.ts
 *
 * Compara o desktop atual com o baseline:
 *   npx playwright test tests/e2e/desktop-regression.spec.ts
 */
import fs from 'node:fs';
import path from 'node:path';
import { test, expect, Page } from '@playwright/test';

const BASE_URL = process.env.E2E_BASE_URL || 'http://localhost:3000';
const DEMO_STORE_SLUG = process.env.E2E_STORE_SLUG || 'brava-burger';
const BASELINE_DIR = path.resolve(process.cwd(), 'tests/screenshots/desktop-baseline');
const AFTER_DIR = path.resolve(process.cwd(), 'tests/screenshots/desktop-after');
const IS_CAPTURE = process.env.CAPTURE_DESKTOP_BASELINE === '1';

const DESKTOP_ROUTES: Array<{ name: string; path: string }> = [
  { name: '01-marketplace', path: '/' },
  { name: '02-store-public', path: `/r/${DEMO_STORE_SLUG}` },
  { name: '03-checkout', path: '/checkout' },
  { name: '04-auth', path: '/entrar' },
  { name: '05-wallet', path: '/carteira' },
  { name: '06-help', path: '/ajuda' },
  { name: '07-privacy', path: '/privacidade' },
  { name: '08-courier', path: '/entregador' },
  { name: '09-courier-register', path: '/entregador/cadastro' },
];

async function prepareStablePage(page: Page, routePath: string) {
  await page.setViewportSize({ width: 1440, height: 900 });
  // Fixa PWA banner como dispensado para comparação determinística
  await page.addInitScript(() => {
    try {
      window.localStorage.setItem('entregaja_pwa_dismissed_v1', '1');
    } catch {
      // ignore
    }
  });
  await page.goto(`${BASE_URL}${routePath}`, { waitUntil: 'domcontentloaded' });
  await page.locator('main, header, h1, h2').first().waitFor({ state: 'visible', timeout: 10000 }).catch(() => undefined);
  await page.evaluate(async () => {
    if (document.fonts && document.fonts.ready) {
      await Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 5000))]);
    }
  });
  await page
    .locator('.animate-pulse')
    .first()
    .waitFor({ state: 'detached', timeout: 5000 })
    .catch(() => undefined);
  await page.waitForTimeout(900);
  await page.evaluate(async () => {
    if (document.fonts && document.fonts.ready) {
      await Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 5000))]);
    }
  });
  await page.waitForTimeout(200);
}

async function comparePngsInBrowser(
  page: Page,
  baselineBuf: Buffer,
  currentBuf: Buffer
): Promise<{
  widthMatch: boolean;
  heightMatch: boolean;
  diffPixels: number;
  totalPixels: number;
  diffRatio: number;
  bbox: { minX: number; minY: number; maxX: number; maxY: number } | null;
}> {
  const base64A = baselineBuf.toString('base64');
  const base64B = currentBuf.toString('base64');

  return page.evaluate(
    async ({ a, b }) => {
      const loadImg = (src: string) =>
        new Promise<HTMLImageElement>((resolve, reject) => {
          const img = new Image();
          img.onload = () => resolve(img);
          img.onerror = reject;
          img.src = `data:image/png;base64,${src}`;
        });

      const [imgA, imgB] = await Promise.all([loadImg(a), loadImg(b)]);
      const widthMatch = imgA.width === imgB.width;
      const heightMatch = imgA.height === imgB.height;
      const w = Math.max(imgA.width, imgB.width);
      const h = Math.max(imgA.height, imgB.height);
      const totalPixels = w * h;

      if (!widthMatch || !heightMatch) {
        return { widthMatch, heightMatch, diffPixels: totalPixels, totalPixels, diffRatio: 1, bbox: null };
      }

      const canvasA = document.createElement('canvas');
      canvasA.width = w;
      canvasA.height = h;
      const ctxA = canvasA.getContext('2d')!;
      ctxA.drawImage(imgA, 0, 0);
      const dataA = ctxA.getImageData(0, 0, w, h).data;

      const canvasB = document.createElement('canvas');
      canvasB.width = w;
      canvasB.height = h;
      const ctxB = canvasB.getContext('2d')!;
      ctxB.drawImage(imgB, 0, 0);
      const dataB = ctxB.getImageData(0, 0, w, h).data;

      let diffPixels = 0;
      let minX = w;
      let minY = h;
      let maxX = -1;
      let maxY = -1;
      for (let i = 0; i < dataA.length; i += 4) {
        const dr = Math.abs(dataA[i] - dataB[i]);
        const dg = Math.abs(dataA[i + 1] - dataB[i + 1]);
        const db = Math.abs(dataA[i + 2] - dataB[i + 2]);
        const da = Math.abs(dataA[i + 3] - dataB[i + 3]);
        if (dr > 12 || dg > 12 || db > 12 || da > 12) {
          diffPixels++;
          const idx = i / 4;
          const x = idx % w;
          const y = Math.floor(idx / w);
          if (x < minX) minX = x;
          if (y < minY) minY = y;
          if (x > maxX) maxX = x;
          if (y > maxY) maxY = y;
        }
      }

      return {
        widthMatch,
        heightMatch,
        diffPixels,
        totalPixels,
        diffRatio: totalPixels > 0 ? diffPixels / totalPixels : 0,
        bbox: maxX >= 0 ? { minX, minY, maxX, maxY } : null,
      };
    },
    { a: base64A, b: base64B }
  );
}

test.describe('EntregaJá — Regressão Visual Desktop 1440x900', () => {
  test.beforeAll(() => {
    fs.mkdirSync(BASELINE_DIR, { recursive: true });
    if (!IS_CAPTURE) {
      fs.mkdirSync(AFTER_DIR, { recursive: true });
    }
  });

  for (const route of DESKTOP_ROUTES) {
    test(`Desktop 1440x900 — ${route.name} (${route.path})`, async ({ page }) => {
      await prepareStablePage(page, route.path);

      // Verifica ausência de scroll horizontal também no desktop
      const overflow = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }));
      expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.clientWidth);

      const screenshot = await page.screenshot({
        fullPage: false,
        animations: 'disabled',
      });

      const baselineFile = path.join(BASELINE_DIR, `${route.name}.png`);

      if (IS_CAPTURE) {
        fs.writeFileSync(baselineFile, screenshot);
        expect(fs.existsSync(baselineFile)).toBeTruthy();
        return;
      }

      expect(
        fs.existsSync(baselineFile),
        `Baseline desktop não encontrado em ${baselineFile}. Rode com CAPTURE_DESKTOP_BASELINE=1 primeiro.`
      ).toBeTruthy();

      const afterFile = path.join(AFTER_DIR, `${route.name}.png`);
      fs.writeFileSync(afterFile, screenshot);

      const baselineBuf = fs.readFileSync(baselineFile);
      if (baselineBuf.equals(screenshot)) {
        return; // 100% idêntico byte-a-byte
      }

      const diff = await comparePngsInBrowser(page, baselineBuf, screenshot);
      expect(
        diff.widthMatch && diff.heightMatch,
        `Dimensões do desktop mudaram em ${route.name}`
      ).toBeTruthy();
      const bboxInfo = diff.bbox
        ? ` bbox=(${diff.bbox.minX},${diff.bbox.minY})..(${diff.bbox.maxX},${diff.bbox.maxY})`
        : '';
      console.log(
        `[desktop-regression] ${route.name}: ${diff.diffPixels}/${diff.totalPixels} px (${(diff.diffRatio * 100).toFixed(4)}%)${bboxInfo}`
      );
      expect(
        diff.diffRatio,
        `Regressão visual no desktop detectada em ${route.name}: ${diff.diffPixels}/${diff.totalPixels} pixels (${(diff.diffRatio * 100).toFixed(4)}%)${bboxInfo}`
      ).toBeLessThanOrEqual(0.003);
    });
  }
});
