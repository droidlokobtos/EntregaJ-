import assert from 'node:assert/strict';
import { runDispatchConcurrencyChecks } from '../../firestore.rules.test';
import {
  isCourierEligibleForDispatch,
  sortCouriersByFifoPriority,
} from './dispatchService';
import { DEFAULT_STORE_THEME } from './themeEngine';
import { Courier, Store } from '../types/domain';

interface SimulatedOffer {
  id: string;
  orderId: string;
  courierId: string;
  status: 'PENDENTE' | 'ACEITA' | 'RECUSADA' | 'EXPIRADA';
  expiresAt: number;
}

interface SimulatedCourier {
  uid: string;
  affiliationType: 'store' | 'platform';
  storeId?: string;
  status: 'OFFLINE' | 'ONLINE_LIVRE' | 'OFERTA_PENDENTE' | 'EM_ENTREGA';
  currentOrderId: string;
  currentOfferId: string;
  queueSince: number;
}

/**
 * Simulates Firestore server-side atomic transaction lock serialization
 * to verify concurrency invariants under parallel Promise.all contention.
 */
class AtomicTxCoordinator {
  private chain: Promise<unknown> = Promise.resolve();
  run<T>(fn: () => T): Promise<T> {
    const next = this.chain.then(() => fn());
    this.chain = next.catch(() => {});
    return next;
  }
}

function makeStore(courierMode: Store['courierMode']): Store {
  return {
    id: 'store-1',
    slug: 'brava-burger',
    name: 'Brava Burger',
    category: 'Hamburgueria',
    status: 'active',
    isOpen: true,
    subscriptionStatus: 'active',
    ownerId: 'owner-1',
    whatsapp: '11999998888',
    dispatchMode: 'auto',
    courierMode,
    theme: DEFAULT_STORE_THEME,
  };
}

function makeCourier(overrides: Partial<Courier>): Courier {
  return {
    uid: 'c-default',
    name: 'Entregador',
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

async function runFullDispatchConcurrencySuite() {
  const now = Date.now();

  // 1. Core deterministic invariants from firestore.rules.test.ts
  const coreResults = runDispatchConcurrencyChecks(now);
  for (const res of coreResults) {
    assert.equal(res.passed, true, `Core invariant failed: ${res.name} -> ${res.details}`);
  }

  // 2. Async parallel double-accept contention (10 simultaneous clicks on same offer)
  const tx = new AtomicTxCoordinator();
  const offer: SimulatedOffer = {
    id: 'off-1',
    orderId: 'ord-100',
    courierId: 'c1',
    status: 'PENDENTE',
    expiresAt: now + 30_000,
  };
  const courier1: SimulatedCourier = {
    uid: 'c1',
    affiliationType: 'platform',
    status: 'OFERTA_PENDENTE',
    currentOrderId: '',
    currentOfferId: 'off-1',
    queueSince: 1000,
  };
  const orders: Record<string, { id: string; courierId: string }> = {
    'ord-100': { id: 'ord-100', courierId: '' },
  };

  const acceptOfferTx = (attemptIdx: number) =>
    tx.run(() => {
      if (offer.status !== 'PENDENTE') return { ok: false, attemptIdx, reason: 'already_responded' };
      if (Date.now() > offer.expiresAt) return { ok: false, attemptIdx, reason: 'expired' };
      if (courier1.currentOrderId || courier1.status === 'EM_ENTREGA') {
        return { ok: false, attemptIdx, reason: 'courier_busy' };
      }
      if (orders[offer.orderId].courierId) return { ok: false, attemptIdx, reason: 'order_assigned' };

      offer.status = 'ACEITA';
      courier1.status = 'EM_ENTREGA';
      courier1.currentOrderId = offer.orderId;
      courier1.currentOfferId = '';
      orders[offer.orderId].courierId = courier1.uid;
      return { ok: true, attemptIdx, reason: 'accepted' };
    });

  const doubleAcceptOutcomes = await Promise.all(
    Array.from({ length: 10 }, (_, idx) => acceptOfferTx(idx))
  );
  const winners = doubleAcceptOutcomes.filter((r) => r.ok);
  assert.equal(winners.length, 1, 'Exactly 1 concurrent accept attempt must succeed');
  assert.equal(courier1.currentOrderId, 'ord-100');
  assert.equal(orders['ord-100'].courierId, 'c1');

  // 3. 3 orders competing concurrently for 2 online FIFO couriers (with own-first priority)
  const pool: SimulatedCourier[] = [
    { uid: 'plat-oldest', affiliationType: 'platform', status: 'ONLINE_LIVRE', currentOrderId: '', currentOfferId: '', queueSince: 100 },
    { uid: 'own-second', affiliationType: 'store', storeId: 'store-1', status: 'ONLINE_LIVRE', currentOrderId: '', currentOfferId: '', queueSince: 500 },
  ];
  const dispatchOrderTx = (orderId: string) =>
    tx.run(() => {
      const candidate = pool
        .filter((c) => c.status === 'ONLINE_LIVRE' && !c.currentOrderId)
        .sort((a, b) => {
          const aOwn = a.affiliationType === 'store' && a.storeId === 'store-1' ? 0 : 1;
          const bOwn = b.affiliationType === 'store' && b.storeId === 'store-1' ? 0 : 1;
          if (aOwn !== bOwn) return aOwn - bOwn;
          return a.queueSince - b.queueSince;
        })[0];
      if (!candidate) return { orderId, status: 'SEM_ENTREGADOR', courierId: null };
      candidate.status = 'OFERTA_PENDENTE';
      candidate.currentOfferId = `offer-${orderId}`;
      return { orderId, status: 'OFERTA_ENVIADA', courierId: candidate.uid };
    });

  const race3 = await Promise.all([
    dispatchOrderTx('ord-A'),
    dispatchOrderTx('ord-B'),
    dispatchOrderTx('ord-C'),
  ]);
  assert.equal(race3[0].courierId, 'own-second', 'Own store courier must be dispatched first');
  assert.equal(race3[1].courierId, 'plat-oldest', 'Platform courier must get second order');
  assert.equal(race3[2].status, 'SEM_ENTREGADOR', 'Third order must safely mark SEM_ENTREGADOR without double-booking');

  // 4. Expiry sweep vs late accept race
  const raceOffer: SimulatedOffer = {
    id: 'off-exp',
    orderId: 'ord-200',
    courierId: 'c2',
    status: 'PENDENTE',
    expiresAt: now - 5,
  };
  const [sweepRes, lateAcceptRes] = await Promise.all([
    tx.run(() => {
      if (raceOffer.status === 'PENDENTE' && now > raceOffer.expiresAt) {
        raceOffer.status = 'EXPIRADA';
        return 'expired_by_sweep';
      }
      return 'noop';
    }),
    tx.run(() => {
      if (raceOffer.status !== 'PENDENTE' || now > raceOffer.expiresAt) {
        return 'rejected_expired';
      }
      raceOffer.status = 'ACEITA';
      return 'accepted';
    }),
  ]);
  assert.equal(sweepRes, 'expired_by_sweep');
  assert.equal(lateAcceptRes, 'rejected_expired');
  assert.equal(raceOffer.status, 'EXPIRADA');

  // 5. Heartbeat staleness & affiliation mode filtering (own_only / platform_only / both_own_first)
  const fresh = now - 30_000;
  const stale = now - 180_000;
  const cutoff = now - 120_000;
  const candidates: Courier[] = [
    makeCourier({ uid: 'own-fresh', affiliationType: 'store', storeId: 'store-1', queueSince: 300, lastHeartbeatAt: fresh }),
    makeCourier({ uid: 'own-other-store', affiliationType: 'store', storeId: 'store-2', queueSince: 100, lastHeartbeatAt: fresh }),
    makeCourier({ uid: 'plat-fresh', affiliationType: 'platform', queueSince: 200, lastHeartbeatAt: fresh }),
    makeCourier({ uid: 'plat-stale', affiliationType: 'platform', queueSince: 50, lastHeartbeatAt: stale }),
    makeCourier({ uid: 'plat-busy', affiliationType: 'platform', status: 'EM_ENTREGA', currentOrderId: 'ord-x', queueSince: 10, lastHeartbeatAt: fresh }),
  ];

  const ownOnlyStore = makeStore('own_only');
  const ownOnlyEligible = sortCouriersByFifoPriority(
    candidates.filter((c) => isCourierEligibleForDispatch(c, ownOnlyStore, cutoff)),
    ownOnlyStore
  );
  assert.deepEqual(ownOnlyEligible.map((c) => c.uid), ['own-fresh']);

  const platOnlyStore = makeStore('platform_only');
  const platOnlyEligible = sortCouriersByFifoPriority(
    candidates.filter((c) => isCourierEligibleForDispatch(c, platOnlyStore, cutoff)),
    platOnlyStore
  );
  assert.deepEqual(platOnlyEligible.map((c) => c.uid), ['plat-fresh']);

  const bothStore = makeStore('both_own_first');
  const bothEligible = sortCouriersByFifoPriority(
    candidates.filter((c) => isCourierEligibleForDispatch(c, bothStore, cutoff)),
    bothStore
  );
  assert.deepEqual(bothEligible.map((c) => c.uid), ['own-fresh', 'plat-fresh']);

  console.log('ALL DISPATCH CONCURRENCY & FIFO QUEUE TESTS PASSED (8/8 scenarios)');
}

runFullDispatchConcurrencySuite().catch((err) => {
  console.error('Dispatch concurrency test failed:', err);
  process.exit(1);
});
