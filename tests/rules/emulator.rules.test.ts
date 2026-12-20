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
  deleteDoc,
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { ref, uploadBytes } from 'firebase/storage';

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
        whatsapp: '11999990001',
        dispatchMode: 'auto',
        kitchenConfig: { hidePrices: false, hideCustomerInfo: true, stationFilter: 'all' },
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
      await setDoc(doc(db, 'stores', 'store_a', 'staff', 'attendant_pay'), {
        uid: 'attendant_pay',
        storeId: 'store_a',
        name: 'Caixa A',
        role: 'ATENDENTE',
        active: true,
        permissions: {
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
      await setDoc(doc(db, 'orders', 'ord_1'), {
        id: 'ord_1',
        orderNumber: '1001',
        storeId: 'store_a',
        storeName: 'Loja A',
        storeSlug: 'loja-a',
        storeWhatsapp: '11999990001',
        customerId: 'cust_1',
        customerDisplayName: 'Cliente Um',
        status: 'RECEBIDO',
        statusHistory: [{ status: 'RECEBIDO', at: Date.now(), actorName: 'Cliente' }],
        items: [{ productId: 'p1', name: 'Burger', quantity: 1, unitPrice: 30, lineTotal: 30 }],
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
    const ownerA = testEnv.authenticatedContext('owner_a', { email_verified: true });
    const ownerB = testEnv.authenticatedContext('owner_b', { email_verified: true });
    const kitchenA = testEnv.authenticatedContext('kitchen_a', { email_verified: true });
    const courier1 = testEnv.authenticatedContext('courier_1', { email_verified: true });
    const master1 = testEnv.authenticatedContext('master_1', { email_verified: true });

    console.log('\n[1/2] Firestore Security Rules (Emulator):');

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

    assert.ok(passed >= 14);
    console.log(`\nALL ${passed} EMULATOR FIRESTORE & STORAGE SECURITY RULE TESTS PASSED!`);
  } finally {
    await testEnv.cleanup();
  }
}

runEmulatorRulesTests().catch((err) => {
  console.error('Emulator rules test failed:', err);
  process.exit(1);
});
