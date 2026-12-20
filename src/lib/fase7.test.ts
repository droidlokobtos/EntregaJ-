import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  canRolePerformTransition,
  canTransitionOrder,
  getAllowedNextStatuses,
} from './orderStateMachine';
import {
  isCourierEligibleForDispatch,
  sortCouriersByFifoPriority,
} from './dispatchService';
import {
  buildPushNotificationCopy,
  shouldDeliverAlertOnce,
} from './pushService';
import { buildStoreSeoMetadata } from './seoSchema';
import { isAppCheckConfigured } from './firebase';
import { isDemoToolsEnabled } from './seedData';
import { DEFAULT_STORE_THEME } from './themeEngine';
import {
  DIRTY_DOZEN_CASES,
  runDispatchConcurrencyChecks,
} from '../../firestore.rules.test';
import { Courier, DEFAULT_ROLE_PERMISSIONS, Store } from '../types/domain';

function makeBaseStore(overrides: Partial<Store> = {}): Store {
  return {
    id: 'store-brava',
    name: 'Brava Burger Artesanal',
    slug: 'brava-burger',
    category: 'Hamburgueria',
    description: 'Smash burgers artesanais na brasa.',
    whatsapp: '11999998888',
    address: 'Rua Augusta, 1500 - São Paulo',
    ownerId: 'owner-1',
    status: 'active',
    subscriptionStatus: 'active',
    dispatchMode: 'auto',
    isOpen: true,
    courierMode: 'both_own_first',
    minOrderValue: 25,
    rating: 4.9,
    reviewCount: 128,
    theme: {
      ...DEFAULT_STORE_THEME,
      displayName: 'Brava Burger',
      slogan: 'Na brasa de verdade!',
      logoUrl: 'https://cdn.example.com/brava-logo.png',
      bannerUrl: 'https://cdn.example.com/brava-banner.jpg',
      primaryColor: '#DC2626',
    },
    operatingHours: {
      mon: { open: '18:00', close: '23:30', closed: false },
      tue: { open: '18:00', close: '23:30', closed: false },
      sun: { open: '18:00', close: '23:00', closed: true },
    },
    ...overrides,
  };
}

function makeCourier(overrides: Partial<Courier>): Courier {
  return {
    uid: 'c-1',
    name: 'Entregador Teste',
    phone: '11988887777',
    vehicleType: 'moto',
    affiliationType: 'platform',
    approved: true,
    registrationStatus: 'APROVADO',
    status: 'ONLINE_LIVRE',
    onlineSince: 1000,
    queueSince: 1000,
    lastHeartbeatAt: Date.now(),
    ...overrides,
  };
}

function runFase7Tests() {
  // 1. Order state machine (delivery & pickup + role RBAC)
  assert.equal(canTransitionOrder('RECEBIDO', 'CONFIRMADO', 'delivery'), true);
  assert.equal(canTransitionOrder('RECEBIDO', 'ENTREGUE', 'delivery'), false, 'Cannot skip states');
  assert.equal(canTransitionOrder('PRONTO', 'RETIRADO', 'pickup'), true);
  assert.equal(canTransitionOrder('PRONTO', 'SAIU_PARA_ENTREGA', 'pickup'), false, 'Pickup cannot go out for delivery');
  assert.equal(canTransitionOrder('PRONTO', 'RETIRADO', 'delivery'), false, 'Delivery cannot be marked RETIRADO');
  assert.deepEqual(getAllowedNextStatuses('ENTREGUE', 'delivery'), [], 'Terminal status has no next states');

  assert.equal(
    canRolePerformTransition({
      role: 'COZINHA',
      isOwnerOrMaster: false,
      permissions: DEFAULT_ROLE_PERMISSIONS.COZINHA,
      fromStatus: 'CONFIRMADO',
      toStatus: 'EM_PREPARO',
      deliveryType: 'delivery',
    }),
    true,
    'Kitchen can move CONFIRMADO -> EM_PREPARO'
  );
  assert.equal(
    canRolePerformTransition({
      role: 'COZINHA',
      isOwnerOrMaster: false,
      permissions: DEFAULT_ROLE_PERMISSIONS.COZINHA,
      fromStatus: 'RECEBIDO',
      toStatus: 'CANCELADO',
      deliveryType: 'delivery',
    }),
    false,
    'Kitchen without cancelOrders cannot cancel'
  );

  // 2. FIFO courier sorting + own-first priority + eligibility + concurrency invariants
  const store = makeBaseStore({ courierMode: 'both_own_first' });
  const now = Date.now();
  const cPlatOld = makeCourier({ uid: 'plat-1', affiliationType: 'platform', queueSince: 100, lastHeartbeatAt: now });
  const cOwnNewer = makeCourier({ uid: 'own-2', affiliationType: 'store', storeId: store.id, queueSince: 500, lastHeartbeatAt: now });
  const cOwnOlder = makeCourier({ uid: 'own-1', affiliationType: 'store', storeId: store.id, queueSince: 200, lastHeartbeatAt: now });
  const cStale = makeCourier({ uid: 'stale-1', affiliationType: 'platform', queueSince: 50, lastHeartbeatAt: now - 300_000 });
  const cPending = makeCourier({ uid: 'pend-1', approved: false, registrationStatus: 'PENDENTE', lastHeartbeatAt: now });

  const eligible = [cPlatOld, cOwnNewer, cOwnOlder, cStale, cPending].filter((c) =>
    isCourierEligibleForDispatch(c, store, now - 120_000)
  );
  const sorted = sortCouriersByFifoPriority(eligible, store);
  assert.deepEqual(
    sorted.map((c) => c.uid),
    ['own-1', 'own-2', 'plat-1'],
    'Own couriers must have priority first, sorted by oldest queueSince FIFO, excluding stale/pending'
  );

  const concurrencyResults = runDispatchConcurrencyChecks(now);
  assert.equal(concurrencyResults.length, 3);
  for (const r of concurrencyResults) {
    assert.equal(r.passed, true, `Concurrency invariant failed: ${r.name} (${r.details})`);
  }

  // 3. Push deduplication & PT-BR copy builder
  assert.equal(shouldDeliverAlertOnce('evt-100', 10_000), true, 'First event delivery must pass');
  assert.equal(shouldDeliverAlertOnce('evt-100', 15_000), false, 'Duplicate within 12s window must be suppressed');
  assert.equal(shouldDeliverAlertOnce('evt-100', 25_000), true, 'After dedupe window expires, event can deliver');

  const offerCopy = buildPushNotificationCopy('new_offer', { storeName: 'Brava Burger', amountText: 'R$ 8,50' });
  assert.ok(offerCopy.title.includes('Nova oferta'), 'Offer push title must be in PT-BR');
  assert.ok(offerCopy.body.includes('Brava Burger') && offerCopy.body.includes('R$ 8,50'));

  const cancelCopy = buildPushNotificationCopy('order_cancelled', { orderNumber: '1042', reason: 'Falta de ingrediente' });
  assert.ok(cancelCopy.title.includes('#1042'));
  assert.ok(cancelCopy.body.includes('Falta de ingrediente'));

  // 4. Dynamic SEO & Schema.org Restaurant JSON-LD
  const seo = buildStoreSeoMetadata(store, 'https://entregaja.app/');
  assert.equal(seo.canonicalUrl, 'https://entregaja.app/r/brava-burger');
  assert.equal(seo.image, 'https://cdn.example.com/brava-banner.jpg');
  assert.equal(seo.appleTouchIconUrl, 'https://cdn.example.com/brava-logo.png');
  assert.equal(seo.jsonLd['@type'], 'Restaurant');
  assert.equal(seo.jsonLd['name'], 'Brava Burger');
  const hours = seo.jsonLd['openingHoursSpecification'] as Array<Record<string, unknown>>;
  assert.equal(hours.length, 2, 'Closed Sunday must be omitted from openingHoursSpecification');

  // 5. Optional App Check & Dev-Gated Demo Tools
  assert.equal(isAppCheckConfigured(), false, 'App Check must default to disabled when VITE_RECAPTCHA_V3_SITE_KEY is unset');
  assert.equal(typeof isDemoToolsEnabled(), 'boolean');

  // 6. Security Rules & Scope Static Invariants (zero payment gateway, storage MIME/size, 39 attack cases)
  const rootDir = path.resolve(process.cwd());
  const firestoreRules = fs.readFileSync(path.join(rootDir, 'firestore.rules'), 'utf8');
  const storageRules = fs.readFileSync(path.join(rootDir, 'storage.rules'), 'utf8');
  const envExample = fs.readFileSync(path.join(rootDir, '.env.example'), 'utf8');
  const functionsCode = fs.readFileSync(path.join(rootDir, 'functions/src/index.ts'), 'utf8');

  assert.equal(firestoreRules.includes('CARTAO_ONLINE'), false, 'CARTAO_ONLINE must not exist in firestore.rules');
  assert.equal(firestoreRules.includes('awaiting_online'), false, 'awaiting_online must not exist in firestore.rules');
  assert.equal(firestoreRules.includes('match /planConfigs/'), false, 'planConfigs collection must be removed from firestore.rules');
  assert.ok(firestoreRules.includes('function isValidStoreSubscription'), 'firestore.rules must validate store subscription conditions');
  assert.ok(firestoreRules.includes('data.commissionCents == 0'), 'platformInvoices must enforce 0 commission');
  assert.ok(firestoreRules.includes("data.status in ['aberta', 'paga', 'vencida', 'isenta']"), 'platformInvoices must support isenta status');
  assert.ok(firestoreRules.includes('match /fcmTokens/{tokenId}'), 'firestore.rules must protect fcmTokens');
  assert.ok(firestoreRules.includes('match /notificationPrefs/{prefId}'), 'firestore.rules must protect notificationPrefs');
  assert.ok(firestoreRules.includes('match /clientErrors/{errorId}'), 'firestore.rules must protect clientErrors');
  assert.ok(firestoreRules.includes('match /rateLimits/{limitId}'), 'firestore.rules must deny client rateLimits');

  assert.ok(storageRules.includes('image/(jpeg|jpg|png|webp)'), 'storage.rules must restrict MIME types');
  assert.ok(storageRules.includes('isUnderSizeMb(2)'), 'storage.rules must enforce 2MB product/avatar/proof limit');
  assert.ok(storageRules.includes('isUnderSizeMb(5)'), 'storage.rules must enforce 5MB theme limit');
  assert.ok(storageRules.includes('allow read, write: if false'), 'storage.rules must default-deny unmatched paths');

  assert.equal(envExample.includes('VITE_RECAPTCHA_V3_SITE_KEY'), false, '.env.example must NOT require App Check env var');
  assert.ok(
    functionsCode.includes("process.env?.['ENFORCE_APP_CHECK'] === 'true'") ||
      functionsCode.includes("process.env.ENFORCE_APP_CHECK === 'true'"),
    'ENFORCE_APP_CHECK must default to false'
  );

  assert.ok(DIRTY_DOZEN_CASES.length >= 39, 'Expected at least 39 adversarial security test cases');
  for (const tc of DIRTY_DOZEN_CASES) {
    assert.equal(tc.expected, 'PERMISSION_DENIED', `Case #${tc.id} must expect PERMISSION_DENIED`);
  }

  console.log('ALL FASE 7 TESTS PASSED (state machine, FIFO dispatch, push dedupe, SEO JSON-LD, optional App Check, Storage/Firestore rules audit)');
}

runFase7Tests();
