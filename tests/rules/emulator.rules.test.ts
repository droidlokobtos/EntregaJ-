/**
 * EntregaJá — Suite Executável de Security Rules (Firestore + Storage) no Firebase Emulator
 *
 * Requisitos: Java (JRE 21+) instalado no PATH para o Firebase Emulator Suite.
 * Execução:
 *   npm run test:emulator
 * (ou: firebase emulators:exec --project modular-bongo-7m2sj --only firestore,storage "npx tsx tests/rules/emulator.rules.test.ts")
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { ref, uploadBytes } from 'firebase/storage';
import {
  computePhoneRateLimitHash,
  evaluateRateLimitWrite,
  getPhoneRateLimitDocId,
  getUidRateLimitDocId,
} from '../../src/lib/orderRateLimit';

const PROJECT_ID = 'modular-bongo-7m2sj';
const ROOT_DIR = path.resolve(process.cwd());

async function runEmulatorRulesTests() {
  const firestoreRules = fs.readFileSync(path.join(ROOT_DIR, 'firestore.rules'), 'utf8');
  const storageRules = fs.readFileSync(path.join(ROOT_DIR, 'storage.rules'), 'utf8');

  const testEnv: RulesTestEnvironment = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      rules: firestoreRules,
      host: '127.0.0.1',
      port: 8080,
    },
    storage: {
      rules: storageRules,
      host: '127.0.0.1',
      port: 9199,
    },
  });

  let passed = 0;
  const check = async (name: string, fn: () => Promise<void>) => {
    await fn();
    passed += 1;
    console.log(`  ✔ ${name}`);
  };

  try {
    await testEnv.clearFirestore();

    // Seed baseline documents bypassing rules (admin setup)
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'admins', 'master_1'), {
        uid: 'master_1',
        role: 'administrador',
        email: 'master@entregaja.test',
      });
      await setDoc(doc(db, 'stores', 'store_a'), {
        id: 'store_a',
        slug: 'loja-a',
        name: 'Loja A',
        category: 'Hamburgueria',
        status: 'active',
        isOpen: true,
        subscriptionStatus: 'active',
        commissionRate: 0,
        ownerId: 'owner_a',
        whatsapp: '5511999990001',
        dispatchMode: 'auto',
        city: 'São Paulo',
        state: 'SP',
        cityId: '3550308',
        servedCityIds: ['3550308'],
        kitchenConfig: { hidePrices: false, hideCustomerInfo: true, stationFilter: 'all' },
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      // Stores in all subscription lifecycle states (trial, exempt, grace_period, blocked)
      for (const [sid, subStatus] of [
        ['store_trial', 'trial'],
        ['store_exempt', 'exempt'],
        ['store_grace', 'grace_period'],
        ['store_blocked', 'blocked'],
      ] as const) {
        await setDoc(doc(db, 'stores', sid), {
          id: sid,
          slug: sid.replace('_', '-'),
          name: `Loja ${subStatus}`,
          category: 'Hamburgueria',
          status: 'active',
          isOpen: true,
          subscriptionStatus: subStatus,
          commissionRate: 0,
          ownerId: 'owner_a',
          whatsapp: '5511999990001',
          dispatchMode: 'manual',
          city: 'São Paulo',
          state: 'SP',
          cityId: '3550308',
          servedCityIds: ['3550308'],
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        await setDoc(doc(db, 'stores', sid, 'products', 'p_burger'), {
          id: 'p_burger',
          storeId: sid,
          categoryId: 'cat_1',
          name: 'Burger Clássico',
          price: 30,
          available: true,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await setDoc(doc(db, 'stores', 'store_a', 'products', 'p_burger'), {
        id: 'p_burger',
        storeId: 'store_a',
        categoryId: 'cat_1',
        name: 'Burger Clássico',
        price: 30,
        available: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await setDoc(doc(db, 'stores', 'store_a', 'products', 'p_paused'), {
        id: 'p_paused',
        storeId: 'store_a',
        categoryId: 'cat_1',
        name: 'Item Pausado',
        price: 20,
        available: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await setDoc(doc(db, 'coupons', 'cp_store_10'), {
        id: 'cp_store_10',
        scope: 'store',
        storeId: 'store_a',
        code: 'DESC10',
        title: 'R$ 10 OFF',
        type: 'fixed',
        valueCents: 1000,
        usedCount: 0,
        usageLimitTotal: 100,
        funding: 'store',
        restoreUsageOnCancel: true,
        active: true,
        createdByUid: 'owner_a',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await setDoc(doc(db, 'coupons', 'cp_free_ship'), {
        id: 'cp_free_ship',
        scope: 'store',
        storeId: 'store_a',
        code: 'FRETEGRATIS',
        title: 'Frete Grátis',
        type: 'free_shipping',
        usedCount: 0,
        usageLimitTotal: 100,
        funding: 'store',
        restoreUsageOnCancel: true,
        active: true,
        createdByUid: 'owner_a',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await setDoc(doc(db, 'platformInvoices', 'inv_a_202612'), {
        id: 'inv_a_202612',
        storeId: 'store_a',
        storeName: 'Loja A',
        periodKey: '2026-12',
        amountCents: 5990,
        monthlyFeeCents: 5990,
        commissionCents: 0,
        fixedFeesCents: 0,
        platformSubsidyCents: 0,
        totalDueCents: 5990,
        orderCount: 12,
        dueDate: '2026-12-10',
        dueAt: Date.now() + 86_400_000,
        status: 'aberta',
        createdByUid: 'master_1',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await setDoc(doc(db, 'stores', 'store_a', 'staff', 'kitchen_a'), {
        uid: 'kitchen_a',
        storeId: 'store_a',
        name: 'Cozinha A',
        role: 'COZINHA',
        active: true,
        permissions: {
          editMenu: false,
          manageOrders: true,
          updateOrderStatus: true,
          cancelOrders: false,
          confirmPayments: false,
          viewFinancial: false,
          manageCoupons: false,
          manageTeam: false,
          manageCouriers: false,
          dispatchCouriers: false,
        },
      });
      await setDoc(doc(db, 'stores', 'store_b'), {
        id: 'store_b',
        slug: 'loja-b',
        name: 'Loja B',
        category: 'Pizzas',
        status: 'active',
        isOpen: true,
        subscriptionStatus: 'active',
        commissionRate: 0,
        ownerId: 'owner_b',
        whatsapp: '5511999990002',
        dispatchMode: 'manual',
        city: 'Campinas',
        state: 'SP',
        cityId: '3509502',
        servedCityIds: ['3509502'],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await setDoc(doc(db, 'stores', 'store_a', 'staff', 'attendant_pay'), {
        uid: 'attendant_pay',
        storeId: 'store_a',
        name: 'Caixa A',
        role: 'ATENDENTE',
        active: true,
        permissions: {
          viewOrders: true,
          editMenu: false,
          manageOrders: true,
          updateOrderStatus: true,
          cancelOrders: true,
          confirmPayments: true,
          viewFinancial: false,
          manageCoupons: false,
          manageTeam: false,
          manageCouriers: false,
          dispatchCouriers: true,
        },
      });
      await setDoc(doc(db, 'stores', 'store_a', 'staff', 'attendant_limited'), {
        uid: 'attendant_limited',
        storeId: 'store_a',
        name: 'Atendente Limitado A',
        role: 'ATENDENTE',
        active: true,
        permissions: {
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
      });
      await setDoc(doc(db, 'financialEntries', 'fe_store_a_1'), {
        id: 'fe_store_a_1',
        storeId: 'store_a',
        type: 'expense',
        categoryId: 'cat_insumos',
        categoryName: 'Insumos',
        description: 'Compra de carne',
        amountCents: 15000,
        status: 'paid',
        dueDate: '2026-12-10',
        source: 'manual',
        createdByUid: 'owner_a',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await setDoc(doc(db, 'cashRegisters', 'cr_store_a_1'), {
        id: 'cr_store_a_1',
        storeId: 'store_a',
        operatorUid: 'owner_a',
        operatorName: 'Dono A',
        status: 'open',
        openingBalanceCents: 10000,
        expectedCashCents: 10000,
        openedAt: Date.now(),
        movements: [],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await setDoc(doc(db, 'users', 'cust_1'), {
        uid: 'cust_1',
        displayName: 'Cliente Um',
        role: 'CLIENTE',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await setDoc(doc(db, 'orders', 'ord_1'), {
        id: 'ord_1',
        orderNumber: '1001',
        storeId: 'store_a',
        storeName: 'Loja A',
        storeSlug: 'loja-a',
        storeWhatsapp: '5511999990001',
        customerId: 'cust_1',
        customerDisplayName: 'Cliente Um',
        status: 'RECEBIDO',
        statusHistory: [{ status: 'RECEBIDO', at: Date.now(), actorName: 'Cliente' }],
        items: [{ productId: 'p_burger', name: 'Burger Clássico', quantity: 1, unitPrice: 30, lineTotal: 30 }],
        deliveryType: 'delivery',
        subtotal: 30,
        deliveryFee: 6,
        discount: 0,
        total: 36,
        paymentMethod: 'PIX_MANUAL',
        paymentStatus: 'aguardando_comprovante',
        idempotencyKey: 'idem_ord_1',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await setDoc(doc(db, 'orders', 'ord_1', 'private', 'customer'), {
        orderId: 'ord_1',
        storeId: 'store_a',
        customerId: 'cust_1',
        customerName: 'Cliente Um',
        customerPhone: '11988887777',
        address: { street: 'Rua X', number: '100', neighborhood: 'Centro' },
        createdAt: serverTimestamp(),
      });
      await setDoc(doc(db, 'users', 'cust_1', 'fcmTokens', 'dev_1'), {
        token: 'fcm_token_placeholder_1234567890_abcdef',
        scope: 'cliente',
        platform: 'web',
        active: true,
        updatedAt: serverTimestamp(),
      });
    });

    const cust1 = testEnv.authenticatedContext('cust_1', { email_verified: true });
    const cust2 = testEnv.authenticatedContext('cust_2', { email_verified: true });
    const custUnverified = testEnv.authenticatedContext('cust_unverified', {
      email: 'cliente@exemplo.com',
      email_verified: false,
    });
    const anonGuest = testEnv.authenticatedContext('anon_guest_1', {
      firebase: { sign_in_provider: 'anonymous' },
    });
    const anonGuest2 = testEnv.authenticatedContext('anon_guest_2', {
      firebase: { sign_in_provider: 'anonymous' },
    });
    const unauthGuest = testEnv.unauthenticatedContext();
    const ownerA = testEnv.authenticatedContext('owner_a', { email_verified: true });
    const ownerB = testEnv.authenticatedContext('owner_b', { email_verified: true });
    const kitchenA = testEnv.authenticatedContext('kitchen_a', { email_verified: true });
    const attendantLimited = testEnv.authenticatedContext('attendant_limited', { email_verified: true });
    const attendantPay = testEnv.authenticatedContext('attendant_pay', { email_verified: true });
    const courier1 = testEnv.authenticatedContext('courier_1', { email_verified: true });
    const master1 = testEnv.authenticatedContext('master_1', { email_verified: true });

    // Helper mirroring the exact atomic transaction of src/lib/orderService.ts
    const submitCustomerOrderTx = async (params: {
      db: ReturnType<typeof cust1.firestore>;
      orderId: string;
      idempotencyKey: string;
      storeId?: string;
      customerId: string;
      customerPhone?: string;
      deliveryType: 'delivery' | 'pickup';
      paymentMethod: 'PIX_MANUAL' | 'DINHEIRO' | 'CARTAO_NA_ENTREGA';
      couponId?: 'cp_store_10' | 'cp_free_ship';
      overrideOrderFields?: Record<string, unknown>;
      skipRateLimitClientGuard?: boolean;
    }) => {
      const storeId = params.storeId || 'store_a';
      const customerPhone = params.customerPhone || '(11) 99999-8888';
      const phoneHash = computePhoneRateLimitHash(customerPhone);
      const uidDocId = getUidRateLimitDocId(params.customerId);
      const phoneDocId = getPhoneRateLimitDocId(phoneHash, true);

      await runTransaction(params.db, async (tx) => {
        const counterRef = doc(params.db, 'storeCounters', storeId);
        const uidRlRef = doc(params.db, 'orderRateLimits', uidDocId);
        const phoneRlRef = doc(params.db, 'orderRateLimits', phoneDocId);
        const [counterSnap, uidRlSnap, phoneRlSnap] = await Promise.all([
          tx.get(counterRef),
          tx.get(uidRlRef),
          tx.get(phoneRlRef),
        ]);
        const nextNum = counterSnap.exists() ? Number(counterSnap.data().nextOrderNumber) + 1 : 1;

        let couponSnap = null;
        const couponRef = params.couponId ? doc(params.db, 'coupons', params.couponId) : null;
        if (couponRef) {
          couponSnap = await tx.get(couponRef);
        }

        const toDoc = (s: typeof uidRlSnap) => {
          if (!s.exists()) return null;
          return s.data() as {
            id: string;
            scope: 'device' | 'phone';
            windowStart: unknown;
            unconfirmedCount: number;
            lastOrderId: string;
            lastReleasedOrderId?: string;
            updatedAt: unknown;
          };
        };

        const nowMs = Date.now();
        const uidExisting = toDoc(uidRlSnap);
        const phoneExisting = toDoc(phoneRlSnap);
        const uidEval = evaluateRateLimitWrite({
          docId: uidDocId,
          scope: 'device',
          existing: uidExisting,
          orderId: params.orderId,
          nowMs,
          timestampToken: serverTimestamp(),
        });
        const phoneEval = evaluateRateLimitWrite({
          docId: phoneDocId,
          scope: 'phone',
          existing: phoneExisting,
          orderId: params.orderId,
          nowMs,
          timestampToken: serverTimestamp(),
        });

        if (!params.skipRateLimitClientGuard && (!uidEval.allowed || !phoneEval.allowed)) {
          // Force write of count=4 so the Firestore Rules server validation rejects it explicitly in emulator tests
          if (!uidEval.allowed && uidRlSnap.exists()) {
            tx.update(uidRlRef, {
              unconfirmedCount: Number(uidRlSnap.data().unconfirmedCount || 3) + 1,
              lastOrderId: params.orderId,
              updatedAt: serverTimestamp(),
            });
          }
          if (!phoneEval.allowed && phoneRlSnap.exists()) {
            tx.update(phoneRlRef, {
              unconfirmedCount: Number(phoneRlSnap.data().unconfirmedCount || 3) + 1,
              lastOrderId: params.orderId,
              updatedAt: serverTimestamp(),
            });
          }
        } else {
          if (uidEval.operation === 'create') tx.set(uidRlRef, uidEval.payload!);
          else if (uidEval.payload) {
            const windowChanged = !uidExisting || uidEval.payload.windowStart !== uidExisting.windowStart;
            tx.update(uidRlRef, {
              ...(windowChanged ? { windowStart: uidEval.payload.windowStart } : {}),
              unconfirmedCount: uidEval.payload.unconfirmedCount,
              lastOrderId: uidEval.payload.lastOrderId,
              updatedAt: uidEval.payload.updatedAt,
            });
          }
          if (phoneEval.operation === 'create') tx.set(phoneRlRef, phoneEval.payload!);
          else if (phoneEval.payload) {
            const windowChanged = !phoneExisting || phoneEval.payload.windowStart !== phoneExisting.windowStart;
            tx.update(phoneRlRef, {
              ...(windowChanged ? { windowStart: phoneEval.payload.windowStart } : {}),
              unconfirmedCount: phoneEval.payload.unconfirmedCount,
              lastOrderId: phoneEval.payload.lastOrderId,
              updatedAt: phoneEval.payload.updatedAt,
            });
          }
        }

        if (!counterSnap.exists()) {
          tx.set(counterRef, { storeId, nextOrderNumber: 1, updatedAt: serverTimestamp() });
        } else {
          tx.update(counterRef, { nextOrderNumber: nextNum, updatedAt: serverTimestamp() });
        }

        const isDelivery = params.deliveryType === 'delivery';
        const shippingOriginalCents = isDelivery ? 600 : 0;
        const shippingDiscountCents = params.couponId === 'cp_free_ship' && isDelivery ? 600 : 0;
        const subtotalDiscountCents = params.couponId === 'cp_store_10' ? 1000 : 0;
        const totalDiscountCents = subtotalDiscountCents + shippingDiscountCents;
        const deliveryFeeChargedCents = shippingOriginalCents - shippingDiscountCents;
        const totalCents = 3000 - subtotalDiscountCents + deliveryFeeChargedCents;

        const orderPayload: Record<string, unknown> = {
          id: params.orderId,
          orderNumber: String(nextNum).padStart(4, '0'),
          storeId,
          storeName: 'Loja A',
          storeSlug: storeId === 'store_a' ? 'loja-a' : storeId.replace('_', '-'),
          storeWhatsapp: '5511999990001',
          customerId: params.customerId,
          customerDisplayName: 'Cliente Teste',
          customerPhoneHash: phoneHash,
          status: 'RECEBIDO',
          statusHistory: [{ status: 'RECEBIDO', at: Date.now(), by: params.customerId, byName: 'Cliente Teste' }],
          items: [{ productId: 'p_burger', categoryId: 'cat_1', name: 'Burger Clássico', quantity: 1, unitPrice: 30, lineTotal: 30, addons: [] }],
          deliveryType: params.deliveryType,
          estimatedMinutes: 35,
          source: 'web',
          subtotal: 30,
          deliveryFee: deliveryFeeChargedCents / 100,
          discount: totalDiscountCents / 100,
          total: totalCents / 100,
          financialSnapshot: {
            subtotalCents: 3000,
            discounts: [],
            totalDiscountCents,
            subtotalDiscountCents,
            shippingDiscountCents,
            deliveryFeeOriginalCents: shippingOriginalCents,
            deliveryFeeChargedCents,
            serviceFeeCents: 0,
            totalCents,
            platformCommissionPercent: 0,
            platformFixedFeeCents: 0,
            platformCommissionCents: 0,
            platformCouponSubsidyCents: 0,
            storeCouponCostCents: totalDiscountCents,
            courierPayoutCents: isDelivery ? 600 : 0,
            storeNetCents: totalCents - (isDelivery ? 600 : 0),
            refundedCents: 0,
            calculatedAt: Date.now(),
            paymentMethod: params.paymentMethod,
          },
          paymentMethod: params.paymentMethod,
          paymentStatus: params.paymentMethod === 'PIX_MANUAL' ? 'aguardando_comprovante' : 'pending',
          pixKitchenReleased: params.paymentMethod !== 'PIX_MANUAL',
          ...(params.paymentMethod === 'DINHEIRO' ? { changeFor: 50 } : {}),
          ...(params.couponId ? { couponCode: params.couponId === 'cp_store_10' ? 'DESC10' : 'FRETEGRATIS' } : {}),
          idempotencyKey: params.idempotencyKey,
          deliverySummary: isDelivery ? 'Centro · São Paulo' : 'Retirada no balcão',
          ...(isDelivery ? { confirmationCode: '4821', dispatchStatus: 'AGUARDANDO' } : {}),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          ...(params.overrideOrderFields || {}),
        };

        tx.set(doc(params.db, 'orders', params.orderId), orderPayload);
        tx.set(doc(params.db, 'orders', params.orderId, 'private', 'customer'), {
          orderId: params.orderId,
          storeId,
          customerId: params.customerId,
          customerName: 'Cliente Teste',
          customerPhone,
          ...(isDelivery
            ? {
                address: {
                  cep: '01310-100',
                  street: 'Av Paulista',
                  number: '1000',
                  neighborhood: 'Bela Vista',
                  city: 'São Paulo',
                  state: 'SP',
                  cityId: '3550308',
                },
              }
            : {}),
          createdAt: serverTimestamp(),
        });
        tx.set(doc(params.db, 'orderIdempotency', params.idempotencyKey), {
          key: params.idempotencyKey,
          orderId: params.orderId,
          customerId: params.customerId,
          createdAt: serverTimestamp(),
        });

        if (couponRef && couponSnap?.exists()) {
          tx.update(couponRef, {
            usedCount: Number(couponSnap.data().usedCount || 0) + 1,
            updatedAt: serverTimestamp(),
          });
          const usageRef = doc(collection(params.db, 'couponUsages'));
          tx.set(usageRef, {
            id: usageRef.id,
            couponId: params.couponId,
            storeId,
            code: params.couponId === 'cp_store_10' ? 'DESC10' : 'FRETEGRATIS',
            orderId: params.orderId,
            customerId: params.customerId,
            customerPhone,
            discountCents: totalDiscountCents,
            status: 'applied',
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
      });
    };

    console.log('\n[1/2] Firestore Security Rules (Emulator):');

    // Helper for store owner confirming an order and releasing 1 unconfirmed rate-limit slot
    const confirmOrderAndReleaseSlot = async (orderId: string, customerId: string, customerPhone: string) => {
      const phoneHash = computePhoneRateLimitHash(customerPhone);
      const uidRef = doc(ownerA.firestore(), 'orderRateLimits', getUidRateLimitDocId(customerId));
      const phoneRef = doc(ownerA.firestore(), 'orderRateLimits', getPhoneRateLimitDocId(phoneHash, true));
      const orderRef = doc(ownerA.firestore(), 'orders', orderId);
      await runTransaction(ownerA.firestore(), async (tx) => {
        const [uSnap, pSnap] = await Promise.all([tx.get(uidRef), tx.get(phoneRef)]);
        tx.update(orderRef, { status: 'CONFIRMADO', updatedAt: serverTimestamp() });
        if (uSnap.exists() && Number(uSnap.data().unconfirmedCount || 0) > 0) {
          tx.update(uidRef, {
            unconfirmedCount: Number(uSnap.data().unconfirmedCount) - 1,
            lastReleasedOrderId: orderId,
            updatedAt: serverTimestamp(),
          });
        }
        if (pSnap.exists() && Number(pSnap.data().unconfirmedCount || 0) > 0) {
          tx.update(phoneRef, {
            unconfirmedCount: Number(pSnap.data().unconfirmedCount) - 1,
            lastReleasedOrderId: orderId,
            updatedAt: serverTimestamp(),
          });
        }
      });
    };

    // === CUSTOMER CHECKOUT MATRIX (Logged-in, Unverified, Anonymous Auth; Unauthenticated guest_* DENIED) ===
    await check('Checkout Cliente Logado: entrega + Pix manual, Dinheiro + cupom fixo e Cartão + frete grátis', async () => {
      await assertSucceeds(
        submitCustomerOrderTx({
          db: cust1.firestore(),
          orderId: 'ord_c1_del_pix',
          idempotencyKey: 'idem_c1_del_pix',
          customerId: 'cust_1',
          customerPhone: '(11) 99100-0001',
          deliveryType: 'delivery',
          paymentMethod: 'PIX_MANUAL',
        })
      );
      await assertSucceeds(
        submitCustomerOrderTx({
          db: cust1.firestore(),
          orderId: 'ord_c1_del_cash_cp',
          idempotencyKey: 'idem_c1_del_cash_cp',
          customerId: 'cust_1',
          customerPhone: '(11) 99100-0001',
          deliveryType: 'delivery',
          paymentMethod: 'DINHEIRO',
          couponId: 'cp_store_10',
        })
      );
      await assertSucceeds(
        submitCustomerOrderTx({
          db: cust1.firestore(),
          orderId: 'ord_c1_del_card_fs',
          idempotencyKey: 'idem_c1_del_card_fs',
          customerId: 'cust_1',
          customerPhone: '(11) 99100-0001',
          deliveryType: 'delivery',
          paymentMethod: 'CARTAO_NA_ENTREGA',
          couponId: 'cp_free_ship',
        })
      );
      // Confirm all 3 orders so cust_1 has slots available for the pickup tests below
      await assertSucceeds(confirmOrderAndReleaseSlot('ord_c1_del_pix', 'cust_1', '(11) 99100-0001'));
      await assertSucceeds(confirmOrderAndReleaseSlot('ord_c1_del_cash_cp', 'cust_1', '(11) 99100-0001'));
      await assertSucceeds(confirmOrderAndReleaseSlot('ord_c1_del_card_fs', 'cust_1', '(11) 99100-0001'));
    });

    await check('Checkout Cliente Logado: retirada + Pix, Dinheiro (com cupom) e Cartão na entrega', async () => {
      await assertSucceeds(
        submitCustomerOrderTx({
          db: cust1.firestore(),
          orderId: 'ord_c1_pick_pix',
          idempotencyKey: 'idem_c1_pick_pix',
          customerId: 'cust_1',
          customerPhone: '(11) 99100-0001',
          deliveryType: 'pickup',
          paymentMethod: 'PIX_MANUAL',
        })
      );
      await assertSucceeds(
        submitCustomerOrderTx({
          db: cust1.firestore(),
          orderId: 'ord_c1_pick_cash_cp',
          idempotencyKey: 'idem_c1_pick_cash_cp',
          customerId: 'cust_1',
          customerPhone: '(11) 99100-0001',
          deliveryType: 'pickup',
          paymentMethod: 'DINHEIRO',
          couponId: 'cp_store_10',
        })
      );
      await assertSucceeds(
        submitCustomerOrderTx({
          db: cust1.firestore(),
          orderId: 'ord_c1_pick_card',
          idempotencyKey: 'idem_c1_pick_card',
          customerId: 'cust_1',
          customerPhone: '(11) 99100-0001',
          deliveryType: 'pickup',
          paymentMethod: 'CARTAO_NA_ENTREGA',
        })
      );
      await assertSucceeds(confirmOrderAndReleaseSlot('ord_c1_pick_pix', 'cust_1', '(11) 99100-0001'));
      await assertSucceeds(confirmOrderAndReleaseSlot('ord_c1_pick_cash_cp', 'cust_1', '(11) 99100-0001'));
      await assertSucceeds(confirmOrderAndReleaseSlot('ord_c1_pick_card', 'cust_1', '(11) 99100-0001'));
    });

    await check('Checkout Convidado (Firebase Anonymous Auth): 3 pedidos PERMITIDOS; 4º na mesma hora (mesmo UID ou mesmo telefone com outro UID) NEGADO; confirmação pela loja libera vaga', async () => {
      const guestPhone = '(11) 99777-6666';
      await assertSucceeds(
        submitCustomerOrderTx({
          db: anonGuest.firestore(),
          orderId: 'ord_anon_del_pix_cp',
          idempotencyKey: 'idem_anon_del_pix_cp',
          customerId: 'anon_guest_1',
          customerPhone: guestPhone,
          deliveryType: 'delivery',
          paymentMethod: 'PIX_MANUAL',
          couponId: 'cp_store_10',
        })
      );
      await assertSucceeds(
        submitCustomerOrderTx({
          db: anonGuest.firestore(),
          orderId: 'ord_anon_del_cash',
          idempotencyKey: 'idem_anon_del_cash',
          customerId: 'anon_guest_1',
          customerPhone: guestPhone,
          deliveryType: 'delivery',
          paymentMethod: 'DINHEIRO',
        })
      );
      await assertSucceeds(
        submitCustomerOrderTx({
          db: anonGuest.firestore(),
          orderId: 'ord_anon_pick_card',
          idempotencyKey: 'idem_anon_pick_card',
          customerId: 'anon_guest_1',
          customerPhone: guestPhone,
          deliveryType: 'pickup',
          paymentMethod: 'CARTAO_NA_ENTREGA',
        })
      );
      // 4th unconfirmed order on SAME Anonymous UID (even with another phone) -> DENIED by rules!
      await assertFails(
        submitCustomerOrderTx({
          db: anonGuest.firestore(),
          orderId: 'ord_anon_4_same_uid',
          idempotencyKey: 'idem_anon_4_same_uid',
          customerId: 'anon_guest_1',
          customerPhone: '(11) 98888-0000',
          deliveryType: 'pickup',
          paymentMethod: 'DINHEIRO',
        })
      );
      // 4th unconfirmed order on NEW Anonymous UID using SAME phone -> DENIED by rules!
      await assertFails(
        submitCustomerOrderTx({
          db: anonGuest2.firestore(),
          orderId: 'ord_anon_4_same_phone',
          idempotencyKey: 'idem_anon_4_same_phone',
          customerId: 'anon_guest_2',
          customerPhone: '+55 (11) 99777-6666',
          deliveryType: 'pickup',
          paymentMethod: 'DINHEIRO',
        })
      );
      // Store confirms 1 order -> releases 1 slot -> next order succeeds!
      await assertSucceeds(confirmOrderAndReleaseSlot('ord_anon_del_pix_cp', 'anon_guest_1', guestPhone));
      await assertSucceeds(
        submitCustomerOrderTx({
          db: anonGuest.firestore(),
          orderId: 'ord_anon_after_confirm',
          idempotencyKey: 'idem_anon_after_confirm',
          customerId: 'anon_guest_1',
          customerPhone: guestPhone,
          deliveryType: 'pickup',
          paymentMethod: 'PIX_MANUAL',
        })
      );
    });

    await check('Checkout Cliente Email não verificado + salvar endereço próprio; convidado SEM auth (guest_*) estritamente NEGADO', async () => {
      await assertSucceeds(
        setDoc(doc(custUnverified.firestore(), 'users', 'cust_unverified', 'addresses', 'addr_1'), {
          id: 'addr_1',
          uid: 'cust_unverified',
          label: 'Casa',
          cep: '01310-100',
          street: 'Av Paulista',
          number: '1000',
          neighborhood: 'Bela Vista',
          city: 'São Paulo',
          state: 'SP',
          cityId: '3550308',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
      );
      await assertSucceeds(
        submitCustomerOrderTx({
          db: custUnverified.firestore(),
          orderId: 'ord_unver_del_pix',
          idempotencyKey: 'idem_unver_del_pix',
          customerId: 'cust_unverified',
          customerPhone: '(11) 99200-0002',
          deliveryType: 'delivery',
          paymentMethod: 'PIX_MANUAL',
        })
      );
      // Unauthenticated guest_* MUST FAIL now (requires Firebase Anonymous Auth!)
      await assertFails(
        submitCustomerOrderTx({
          db: unauthGuest.firestore(),
          orderId: 'ord_guest_del_pix',
          idempotencyKey: 'idem_guest_del_pix',
          customerId: 'guest_idem_guest_del_pix',
          customerPhone: '(11) 99300-0003',
          deliveryType: 'delivery',
          paymentMethod: 'PIX_MANUAL',
        })
      );
    });

    await check('Status de assinatura da loja: permite trial, exempt e grace_period; bloqueia blocked', async () => {
      await assertSucceeds(
        submitCustomerOrderTx({
          db: cust1.firestore(),
          orderId: 'ord_store_trial',
          idempotencyKey: 'idem_store_trial',
          storeId: 'store_trial',
          customerId: 'cust_1',
          customerPhone: '(11) 99100-0001',
          deliveryType: 'pickup',
          paymentMethod: 'DINHEIRO',
        })
      );
      await assertSucceeds(
        submitCustomerOrderTx({
          db: cust1.firestore(),
          orderId: 'ord_store_exempt',
          idempotencyKey: 'idem_store_exempt',
          storeId: 'store_exempt',
          customerId: 'cust_1',
          customerPhone: '(11) 99100-0001',
          deliveryType: 'pickup',
          paymentMethod: 'CARTAO_NA_ENTREGA',
        })
      );
      await assertSucceeds(
        submitCustomerOrderTx({
          db: cust1.firestore(),
          orderId: 'ord_store_grace',
          idempotencyKey: 'idem_store_grace',
          storeId: 'store_grace',
          customerId: 'cust_1',
          customerPhone: '(11) 99100-0001',
          deliveryType: 'delivery',
          paymentMethod: 'PIX_MANUAL',
        })
      );
      await assertSucceeds(confirmOrderAndReleaseSlot('ord_store_trial', 'cust_1', '(11) 99100-0001'));
      await assertSucceeds(confirmOrderAndReleaseSlot('ord_store_exempt', 'cust_1', '(11) 99100-0001'));
      await assertSucceeds(confirmOrderAndReleaseSlot('ord_store_grace', 'cust_1', '(11) 99100-0001'));
      await assertFails(
        submitCustomerOrderTx({
          db: cust1.firestore(),
          orderId: 'ord_store_blocked',
          idempotencyKey: 'idem_store_blocked',
          storeId: 'store_blocked',
          customerId: 'cust_1',
          customerPhone: '(11) 99100-0001',
          deliveryType: 'pickup',
          paymentMethod: 'DINHEIRO',
        })
      );
    });

    await check('Ataques de checkout bloqueados: preço adulterado, status CONFIRMADO, pago, courierPayout e addon fake', async () => {
      // Injecting courierPayout on web delivery order MUST fail
      await assertFails(
        submitCustomerOrderTx({
          db: cust1.firestore(),
          orderId: 'ord_atk_payout',
          idempotencyKey: 'idem_atk_payout',
          customerId: 'cust_1',
          deliveryType: 'delivery',
          paymentMethod: 'DINHEIRO',
          overrideOrderFields: { courierPayout: 999 },
        })
      );
      // Spoofing price to R$ 1.00 MUST fail
      await assertFails(
        submitCustomerOrderTx({
          db: cust1.firestore(),
          orderId: 'ord_atk_price',
          idempotencyKey: 'idem_atk_price',
          customerId: 'cust_1',
          deliveryType: 'pickup',
          paymentMethod: 'DINHEIRO',
          overrideOrderFields: {
            items: [{ productId: 'p_burger', categoryId: 'cat_1', name: 'Burger', quantity: 1, unitPrice: 1, lineTotal: 1, addons: [] }],
            subtotal: 1,
            total: 1,
          },
        })
      );
      // Spoofing price via fake 0-price addon MUST fail
      await assertFails(
        submitCustomerOrderTx({
          db: cust1.firestore(),
          orderId: 'ord_atk_addon',
          idempotencyKey: 'idem_atk_addon',
          customerId: 'cust_1',
          deliveryType: 'pickup',
          paymentMethod: 'DINHEIRO',
          overrideOrderFields: {
            items: [
              {
                productId: 'p_burger',
                categoryId: 'cat_1',
                name: 'Burger',
                quantity: 1,
                unitPrice: 1,
                lineTotal: 1,
                addons: [{ groupName: 'Fake', optionName: 'Hack', price: 0 }],
              },
            ],
            subtotal: 1,
            total: 1,
          },
        })
      );
      // Spoofing initial status CONFIRMADO MUST fail
      await assertFails(
        submitCustomerOrderTx({
          db: cust1.firestore(),
          orderId: 'ord_atk_status',
          idempotencyKey: 'idem_atk_status',
          customerId: 'cust_1',
          deliveryType: 'pickup',
          paymentMethod: 'DINHEIRO',
          overrideOrderFields: { status: 'CONFIRMADO' },
        })
      );
      // Spoofing paymentStatus='pago' MUST fail
      await assertFails(
        submitCustomerOrderTx({
          db: cust1.firestore(),
          orderId: 'ord_atk_paid',
          idempotencyKey: 'idem_atk_paid',
          customerId: 'cust_1',
          deliveryType: 'pickup',
          paymentMethod: 'PIX_MANUAL',
          overrideOrderFields: { paymentStatus: 'pago' },
        })
      );
      // Anonymous guest trying to write management collections MUST fail
      await assertFails(
        setDoc(doc(anonGuest.firestore(), 'financialEntries', 'fe_anon_hack'), {
          id: 'fe_anon_hack',
          storeId: 'store_a',
          type: 'expense',
          categoryId: 'cat_1',
          categoryName: 'Hack',
          description: 'Anon Hack',
          amountCents: 100,
          status: 'paid',
          dueDate: '2026-12-10',
          source: 'manual',
          createdByUid: 'anon_guest_1',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
      );
    });

    await check('Bloqueia auto-escalação para role MASTER em /users/{uid}', async () => {
      await assertFails(
        setDoc(doc(cust2.firestore(), 'users', 'cust_2'), {
          uid: 'cust_2',
          displayName: 'Atacante',
          role: 'MASTER',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
      );
    });

    await check('Bloqueia escrita cross-tenant em cardápio de outra loja', async () => {
      await assertFails(
        setDoc(doc(ownerB.firestore(), 'stores', 'store_a', 'products', 'hack_p1'), {
          id: 'hack_p1',
          storeId: 'store_a',
          name: 'Hacked',
          price: 1,
          active: true,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
      );
    });

    await check('Bloqueia cliente marcar próprio pedido Pix como pago', async () => {
      await assertFails(
        updateDoc(doc(cust1.firestore(), 'orders', 'ord_1'), {
          paymentStatus: 'pago',
          updatedAt: serverTimestamp(),
        })
      );
    });

    await check('Bloqueia COZINHA sem confirmPayments confirmar Pix manual', async () => {
      await assertFails(
        updateDoc(doc(kitchenA.firestore(), 'orders', 'ord_1'), {
          paymentStatus: 'pago',
          updatedAt: serverTimestamp(),
        })
      );
    });

    await check('Bloqueia COZINHA ler PII do cliente quando hideCustomerInfo=true', async () => {
      await assertFails(getDoc(doc(kitchenA.firestore(), 'orders', 'ord_1', 'private', 'customer')));
    });

    await check('Bloqueia entregador ler endereço completo antes de aceitar o pedido', async () => {
      await assertFails(getDoc(doc(courier1.firestore(), 'orders', 'ord_1', 'private', 'customer')));
    });

    await check('Bloqueia leitura cruzada de FCM tokens entre usuários', async () => {
      await assertFails(getDoc(doc(cust2.firestore(), 'users', 'cust_1', 'fcmTokens', 'dev_1')));
    });

    await check('Permite dono ler próprio token FCM', async () => {
      await assertSucceeds(getDoc(doc(cust1.firestore(), 'users', 'cust_1', 'fcmTokens', 'dev_1')));
    });

    await check('Bloqueia falsificação de uid em /clientErrors e leitura por não-Master', async () => {
      await assertFails(
        setDoc(doc(cust2.firestore(), 'clientErrors', 'err_spoof'), {
          id: 'err_spoof',
          uid: 'cust_1',
          source: 'window_error',
          message: 'Spoof',
          stack: '',
          route: '/',
          context: '',
          userAgent: 'test',
          createdAt: serverTimestamp(),
        })
      );
      await assertSucceeds(
        setDoc(doc(cust1.firestore(), 'clientErrors', 'err_valid'), {
          id: 'err_valid',
          uid: 'cust_1',
          source: 'window_error',
          message: 'Erro real capturado',
          stack: 'at App.tsx:1',
          route: '/checkout',
          context: 'checkout',
          userAgent: 'test',
          createdAt: serverTimestamp(),
        })
      );
      await assertFails(getDoc(doc(cust1.firestore(), 'clientErrors', 'err_valid')));
      await assertSucceeds(getDoc(doc(master1.firestore(), 'clientErrors', 'err_valid')));
      await assertFails(deleteDoc(doc(master1.firestore(), 'clientErrors', 'err_valid')));
    });

    await check('Bloqueia leitura e escrita cliente em /rateLimits', async () => {
      await assertFails(getDoc(doc(master1.firestore(), 'rateLimits', 'bucket_1')));
      await assertFails(
        setDoc(doc(cust1.firestore(), 'rateLimits', 'bucket_1'), {
          count: 0,
          windowStart: Date.now(),
        })
      );
    });

    await check('Isola faturas /platformInvoices por loja e bloqueia auto-confirmação de pagamento', async () => {
      await assertSucceeds(getDoc(doc(ownerA.firestore(), 'platformInvoices', 'inv_a_202612')));
      await assertFails(getDoc(doc(ownerB.firestore(), 'platformInvoices', 'inv_a_202612')));
      await assertSucceeds(
        updateDoc(doc(ownerA.firestore(), 'platformInvoices', 'inv_a_202612'), {
          proofNotifiedAt: Date.now(),
          updatedAt: serverTimestamp(),
        })
      );
      await assertFails(
        updateDoc(doc(ownerA.firestore(), 'platformInvoices', 'inv_a_202612'), {
          status: 'paga',
          updatedAt: serverTimestamp(),
        })
      );
      await assertSucceeds(
        updateDoc(doc(master1.firestore(), 'platformInvoices', 'inv_a_202612'), {
          status: 'paga',
          paidAt: Date.now(),
          confirmedByUid: 'master_1',
          updatedAt: serverTimestamp(),
        })
      );
    });

    await check('Bloqueia loja alterar própria condição de assinatura/isenção', async () => {
      await assertFails(
        updateDoc(doc(ownerA.firestore(), 'stores', 'store_a'), {
          subscriptionStatus: 'exempt',
          subscription: { isExempt: true, exemptReason: 'Auto-isenção' },
          updatedAt: serverTimestamp(),
        })
      );
    });

    await check('Regra 2: Cliente puro bloqueado em financialEntries, cashRegisters, staff, platformInvoices e pedidos de terceiros', async () => {
      await assertFails(getDoc(doc(cust2.firestore(), 'financialEntries', 'fe_store_a_1')));
      await assertFails(getDoc(doc(cust2.firestore(), 'cashRegisters', 'cr_store_a_1')));
      await assertFails(getDoc(doc(cust2.firestore(), 'stores', 'store_a', 'staff', 'kitchen_a')));
      await assertFails(getDoc(doc(cust2.firestore(), 'platformInvoices', 'inv_a_202612')));
      await assertFails(getDoc(doc(cust2.firestore(), 'orders', 'ord_1')));
      await assertFails(getDoc(doc(cust2.firestore(), 'orders', 'ord_1', 'private', 'customer')));
    });

    await check('Regra 2: Cliente puro não pode se auto-promover a staff, admin ou alterar users/{uid}.role', async () => {
      await assertFails(
        setDoc(doc(cust1.firestore(), 'admins', 'cust_1'), {
          uid: 'cust_1',
          role: 'administrador',
        })
      );
      await assertFails(
        setDoc(doc(cust1.firestore(), 'stores', 'store_a', 'staff', 'cust_1'), {
          uid: 'cust_1',
          storeId: 'store_a',
          name: 'Auto Staff',
          phone: '11999998888',
          role: 'GERENTE',
          permissions: {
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
          active: true,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
      );
      await assertFails(
        updateDoc(doc(cust1.firestore(), 'users', 'cust_1'), {
          role: 'DONO',
          updatedAt: serverTimestamp(),
        })
      );
    });

    await check('Regra 2: Atendente limitado bloqueado em financeiro manual, cupons e cardápio', async () => {
      await assertFails(getDoc(doc(attendantLimited.firestore(), 'financialEntries', 'fe_store_a_1')));
      await assertFails(
        setDoc(doc(attendantLimited.firestore(), 'financialEntries', 'fe_manual_hack'), {
          id: 'fe_manual_hack',
          storeId: 'store_a',
          type: 'expense',
          categoryId: 'cat_1',
          categoryName: 'Outros',
          description: 'Lançamento não autorizado',
          amountCents: 1000,
          status: 'paid',
          dueDate: '2026-12-10',
          source: 'manual',
          createdByUid: 'attendant_limited',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
      );
      await assertFails(
        setDoc(doc(attendantLimited.firestore(), 'coupons', 'cp_hack'), {
          id: 'cp_hack',
          scope: 'store',
          storeId: 'store_a',
          code: 'HACK50',
          title: 'Hack',
          type: 'fixed',
          valueCents: 5000,
          usedCount: 0,
          funding: 'store',
          restoreUsageOnCancel: true,
          active: true,
          createdByUid: 'attendant_limited',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
      );
      await assertFails(
        setDoc(doc(attendantLimited.firestore(), 'stores', 'store_a', 'products', 'prod_hack'), {
          id: 'prod_hack',
          storeId: 'store_a',
          categoryId: 'cat_1',
          name: 'Hack',
          price: 10,
          available: true,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
      );
    });

    await check('Regra 2: Funcionário da Loja A não acessa Loja B', async () => {
      await assertFails(getDoc(doc(attendantPay.firestore(), 'stores', 'store_b', 'staff', 'owner_b')));
      await assertFails(
        setDoc(doc(attendantPay.firestore(), 'stores', 'store_b', 'products', 'p_cross'), {
          id: 'p_cross',
          storeId: 'store_b',
          categoryId: 'cat_b',
          name: 'Cross',
          price: 20,
          available: true,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
      );
    });

    await check('Regra 1: cityInterestLeads exige consentimento LGPD e restringe leitura ao Master', async () => {
      await assertFails(
        setDoc(doc(cust1.firestore(), 'cityInterestLeads', 'lead_no_lgpd'), {
          id: 'lead_no_lgpd',
          cityId: '4106902',
          city: 'Curitiba',
          state: 'PR',
          name: 'Cliente',
          contact: '41999990000',
          lgpdConsent: false,
          createdAt: serverTimestamp(),
        })
      );
      await assertSucceeds(
        setDoc(doc(cust1.firestore(), 'cityInterestLeads', 'lead_ok'), {
          id: 'lead_ok',
          cityId: '4106902',
          city: 'Curitiba',
          state: 'PR',
          name: 'Cliente Interessado',
          contact: '41999990000',
          uid: 'cust_1',
          lgpdConsent: true,
          createdAt: serverTimestamp(),
        })
      );
      await assertFails(getDoc(doc(cust1.firestore(), 'cityInterestLeads', 'lead_ok')));
      await assertSucceeds(getDoc(doc(master1.firestore(), 'cityInterestLeads', 'lead_ok')));
    });

    console.log('\n[2/2] Storage Security Rules (Emulator):');

    const smallPng = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
    const oversizedBuf = new Uint8Array(2 * 1024 * 1024 + 512);

    await check('Bloqueia upload de arquivo não-imagem (.html) em products', async () => {
      const storage = master1.storage();
      await assertFails(
        uploadBytes(ref(storage, 'stores/store_a/products/xss.html'), new Uint8Array([60, 104, 116, 109, 108, 62]), {
          contentType: 'text/html',
        })
      );
    });

    await check('Bloqueia upload de produto acima de 2 MB', async () => {
      const storage = master1.storage();
      await assertFails(
        uploadBytes(ref(storage, 'stores/store_a/products/huge.png'), oversizedBuf, {
          contentType: 'image/png',
        })
      );
    });

    await check('Permite upload válido de avatar do próprio entregador (<2 MB PNG)', async () => {
      const storage = courier1.storage();
      await assertSucceeds(
        uploadBytes(ref(storage, 'couriers/courier_1/avatar/self.png'), smallPng, {
          contentType: 'image/png',
        })
      );
    });

    await check('Bloqueia upload em pasta de outro entregador e em caminho não mapeado', async () => {
      const storage = cust2.storage();
      await assertFails(
        uploadBytes(ref(storage, 'couriers/courier_1/avatar/hack.png'), smallPng, {
          contentType: 'image/png',
        })
      );
      await assertFails(
        uploadBytes(ref(storage, 'unmapped/secret.png'), smallPng, {
          contentType: 'image/png',
        })
      );
    });

    assert.ok(passed >= 22);
    console.log(`\nALL ${passed} EMULATOR FIRESTORE & STORAGE SECURITY RULE TESTS PASSED!`);
  } finally {
    await testEnv.cleanup();
  }
}

runEmulatorRulesTests().catch((err) => {
  console.error('Emulator rules test failed:', err);
  process.exit(1);
});
