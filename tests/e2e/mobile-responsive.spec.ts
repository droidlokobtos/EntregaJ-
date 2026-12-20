/**
 * EntregaJá — Auditoria Automatizada de Experiência Mobile & Tablet (Playwright)
 *
 * Viewports principais:
 *   - Mobile: 360x740, 390x844, 430x932
 *   - Tablet: 768x1024
 *   - Larguras extremas (overflow zero): 320x568, 375x812, 412x915
 *   - Paisagem mobile (landscape): 844x390
 *
 * Execução:
 *   npx playwright test tests/e2e/mobile-responsive.spec.ts
 */
import fs from 'node:fs';
import path from 'node:path';
import { test, expect, Page } from '@playwright/test';

const BASE_URL = process.env.E2E_BASE_URL || 'http://localhost:3000';
const DEMO_STORE_SLUG = process.env.E2E_STORE_SLUG || 'brava-burger';
const MOBILE_SHOTS_DIR = path.resolve(process.cwd(), 'tests/screenshots/mobile');

const ROUTES: Array<{ name: string; path: string; primary?: boolean }> = [
  { name: '01-marketplace', path: '/', primary: true },
  { name: '02-store-public', path: `/r/${DEMO_STORE_SLUG}`, primary: true },
  { name: '03-checkout', path: '/checkout', primary: true },
  { name: '04-auth', path: '/entrar', primary: true },
  { name: '05-wallet', path: '/carteira' },
  { name: '06-help', path: '/ajuda' },
  { name: '07-privacy', path: '/privacidade' },
  { name: '08-courier', path: '/entregador', primary: true },
  { name: '09-courier-register', path: '/entregador/cadastro' },
];

const CORE_VIEWPORTS = [
  { label: '360x740', width: 360, height: 740, isMobile: true },
  { label: '390x844', width: 390, height: 844, isMobile: true },
  { label: '430x932', width: 430, height: 932, isMobile: true },
  { label: '768x1024', width: 768, height: 1024, isMobile: false },
];

const EXTRA_OVERFLOW_VIEWPORTS = [
  { label: '320x568', width: 320, height: 568 },
  { label: '375x812', width: 375, height: 812 },
  { label: '412x915', width: 412, height: 915 },
  { label: '844x390-landscape', width: 844, height: 390 },
];

async function gotoStable(page: Page, routePath: string, width: number, height: number) {
  await page.setViewportSize({ width, height });
  await page.addInitScript(() => {
    try {
      window.localStorage.setItem('entregaja_pwa_dismissed_v1', '1');
    } catch {
      // ignore
    }
  });
  await page.goto(`${BASE_URL}${routePath}`, { waitUntil: 'domcontentloaded' });
  await page
    .locator('main, header, h1, h2')
    .first()
    .waitFor({ state: 'visible', timeout: 10000 })
    .catch(() => undefined);
  await page.evaluate(async () => {
    if (document.fonts && document.fonts.ready) {
      await Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 1200))]);
    }
  });
  await page.waitForTimeout(550);
}

async function auditLayoutHealth(page: Page, checkTouchTargets: boolean) {
  return page.evaluate((verifyTouch) => {
    const vw = document.documentElement.clientWidth;
    const sw = document.documentElement.scrollWidth;

    const clippedControls: string[] = [];
    const smallTargets: string[] = [];
    const overlappingHeadings: string[] = [];

    const isVisible = (el: Element): boolean => {
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) {
        return false;
      }
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    };

    const isInsideScrollableX = (el: Element): boolean => {
      let curr: Element | null = el.parentElement;
      while (curr && curr !== document.body) {
        const st = window.getComputedStyle(curr);
        if (st.overflowX === 'auto' || st.overflowX === 'scroll') return true;
        curr = curr.parentElement;
      }
      return false;
    };

    const buttons = Array.from(document.querySelectorAll('button, a[role="button"], main a'));
    for (const el of buttons) {
      if (!isVisible(el)) continue;
      const rect = el.getBoundingClientRect();
      const label = (el.textContent || el.getAttribute('aria-label') || el.tagName).trim().slice(0, 40);

      // Ignore elements deliberately inside horizontal scrollers (chip strips / carousels)
      if (!isInsideScrollableX(el)) {
        if (rect.right > vw + 2 || rect.left < -2) {
          clippedControls.push(`${label} (left=${Math.round(rect.left)}, right=${Math.round(rect.right)}, vw=${vw})`);
        }
      }

      if (verifyTouch && el.tagName === 'BUTTON') {
        const style = window.getComputedStyle(el);
        const isInlineTextBtn =
          style.display === 'inline' ||
          (rect.height < 28 && !style.backgroundColor.includes('rgb(') && style.borderTopWidth === '0px');
        if (!isInlineTextBtn && rect.height < 43.5) {
          smallTargets.push(`${label} (${Math.round(rect.width)}x${Math.round(rect.height)}px)`);
        }
      }
    }

    // Check headings in main for vertical overlap
    const headings = Array.from(document.querySelectorAll('main h1, main h2, main h3')).filter(isVisible);
    for (let i = 0; i < headings.length - 1; i++) {
      const a = headings[i].getBoundingClientRect();
      const b = headings[i + 1].getBoundingClientRect();
      const horizOverlap = Math.min(a.right, b.right) - Math.max(a.left, b.left) > 4;
      const vertOverlap = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 4;
      if (horizOverlap && vertOverlap) {
        overlappingHeadings.push(
          `"${(headings[i].textContent || '').trim().slice(0, 25)}" x "${(headings[i + 1].textContent || '').trim().slice(0, 25)}"`
        );
      }
    }

    return {
      clientWidth: vw,
      scrollWidth: sw,
      clippedControls,
      smallTargets,
      overlappingHeadings,
    };
  }, checkTouchTargets);
}

test.describe('EntregaJá — Auditoria Mobile & Tablet', () => {
  test.beforeAll(() => {
    fs.mkdirSync(MOBILE_SHOTS_DIR, { recursive: true });
  });

  // 1. Core Viewports (360x740, 390x844, 430x932, 768x1024) on all accessible routes
  for (const vp of CORE_VIEWPORTS) {
    test.describe(`Viewport ${vp.label}`, () => {
      for (const route of ROUTES) {
        test(`${vp.label} — ${route.name} (${route.path})`, async ({ page }) => {
          await gotoStable(page, route.path, vp.width, vp.height);

          const audit = await auditLayoutHealth(page, vp.isMobile);

          expect(
            audit.scrollWidth,
            `Scroll horizontal detectado em ${route.path} (${vp.label}): scrollWidth=${audit.scrollWidth} > clientWidth=${audit.clientWidth}`
          ).toBeLessThanOrEqual(audit.clientWidth);

          expect(
            audit.clippedControls,
            `Controles fora da tela em ${route.path} (${vp.label}): ${audit.clippedControls.join('; ')}`
          ).toEqual([]);

          expect(
            audit.overlappingHeadings,
            `Títulos sobrepostos em ${route.path} (${vp.label}): ${audit.overlappingHeadings.join('; ')}`
          ).toEqual([]);

          if (vp.isMobile) {
            expect(
              audit.smallTargets,
              `Botões menores que 44px em ${route.path} (${vp.label}): ${audit.smallTargets.join('; ')}`
            ).toEqual([]);
          }

          // Save visual audit screenshots for primary screens across all core viewports,
          // and all screens on standard 390x844 iPhone viewport
          if (route.primary || vp.label === '390x844') {
            const shotPath = path.join(MOBILE_SHOTS_DIR, `${vp.label}-${route.name}.png`);
            await page.screenshot({ path: shotPath, fullPage: false, animations: 'disabled' });
          }
        });
      }
    });
  }

  // 2. Extreme widths (320px, 375px, 412px) & Mobile Landscape (844x390)
  for (const vp of EXTRA_OVERFLOW_VIEWPORTS) {
    test(`Largura/Orientação ${vp.label} — sem overflow horizontal nas telas principais`, async ({ page }) => {
      for (const route of ROUTES.filter((r) => r.primary)) {
        await gotoStable(page, route.path, vp.width, vp.height);
        const audit = await auditLayoutHealth(page, false);

        expect(
          audit.scrollWidth,
          `Overflow horizontal em ${route.path} (${vp.label}): ${audit.scrollWidth} > ${audit.clientWidth}`
        ).toBeLessThanOrEqual(audit.clientWidth);

        if (vp.label === '844x390-landscape' && route.name === '01-marketplace') {
          await page.screenshot({
            path: path.join(MOBILE_SHOTS_DIR, `844x390-landscape-01-marketplace.png`),
            fullPage: false,
            animations: 'disabled',
          });
        }
      }
    });
  }

  // 3. Mobile Meta Viewport & Safe-Area verification
  test('Meta viewport com viewport-fit=cover e zero bloqueio de zoom', async ({ page }) => {
    await gotoStable(page, '/', 390, 844);
    const viewportMeta = await page.locator('meta[name="viewport"]').getAttribute('content');
    expect(viewportMeta).toContain('width=device-width');
    expect(viewportMeta).toContain('initial-scale=1');
    expect(viewportMeta).toContain('viewport-fit=cover');
    expect(viewportMeta).not.toContain('user-scalable=no');
  });
});
