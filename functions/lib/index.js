"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.diagnoseOrderRules = exports.renderStoreMeta = exports.cleanupLgpdGpsAndAnonymizeOldOrders = exports.runDailyDelinquencyRuler = exports.generateMonthlySubscriptionInvoices = exports.onPlatformInvoiceUpdatedPush = exports.onSupportTicketCreatedPush = exports.onStoreCreatedPush = exports.onDispatchOfferCreatedPush = exports.onOrderUpdatedPush = exports.onOrderCreatedPush = exports.expirePendingPixOrders = exports.confirmManualPixPayment = exports.sweepExpiredOffersAndHeartbeats = exports.respondDispatchOffer = exports.onOrderDispatchTrigger = exports.dispatchNextCourier = exports.simulateDemoOrder = exports.createOrder = exports.validateCoupon = void 0;
const crypto_1 = require("crypto");
const app_1 = require("firebase-admin/app");
const firestore_1 = require("firebase-admin/firestore");
const messaging_1 = require("firebase-admin/messaging");
const firestore_2 = require("firebase-functions/v2/firestore");
const https_1 = require("firebase-functions/v2/https");
(0, app_1.initializeApp)();
const FIRESTORE_DATABASE_ID = process.env?.['FIRESTORE_DATABASE_ID'] || 'ai-studio-ee47bbb6-b166-40bb-a98e-c78d983ceb2e';
const db = (0, firestore_1.getFirestore)(FIRESTORE_DATABASE_ID);
// App Check enforcement is optional and defaults to false; set ENFORCE_APP_CHECK="true" in Cloud Functions env to enable later.
const ENFORCE_APP_CHECK = process.env?.['ENFORCE_APP_CHECK'] === 'true';
const ALLOW_DEMO_SIMULATOR = process.env?.['ALLOW_DEMO_SIMULATOR'] !== 'false';
const BOOTSTRAP_MASTER_EMAIL = 'wesleiwilliamemprego@gmail.com';
const MAX_UNCONFIRMED_ORDERS_PER_HOUR = 3;
const ORDER_RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000;
function normalizePhoneDigitsForRateLimit(phone) {
    const raw = String(phone || '').replace(/[^0-9]/g, '');
    if (/^55[0-9]{10,11}$/.test(raw)) {
        return raw.slice(2);
    }
    return raw;
}
function sha256HexServer(input) {
    return (0, crypto_1.createHash)('sha256').update(input, 'utf8').digest('hex');
}
function roundCurrency(val) {
    return Math.round(val * 100) / 100;
}
function reaisToCents(val) {
    if (typeof val !== 'number' || !Number.isFinite(val))
        return 0;
    return Math.round(val * 100);
}
function centsToReais(cents) {
    if (typeof cents !== 'number' || !Number.isFinite(cents))
        return 0;
    return Math.round(cents) / 100;
}
function clampCents(val, min = 0, max = Number.MAX_SAFE_INTEGER) {
    return Math.max(min, Math.min(max, Math.round(val)));
}
function applyPercentCents(amountCents, percent) {
    if (!Number.isFinite(amountCents) || !Number.isFinite(percent))
        return 0;
    return Math.round((Math.round(amountCents) * percent) / 100);
}
function normalizeCouponCode(raw) {
    return raw.trim().toUpperCase().replace(/\s+/g, '').replace(/[^A-Z0-9_-]/g, '').slice(0, 32);
}
function normalizePhoneDigits(raw) {
    return (raw || '').replace(/\D/g, '');
}
const DEFAULT_MENSALIDADE_CENTAVOS = 5990;
const DEFAULT_TRIAL_DAYS = 30;
const DAY_MS = 86_400_000;
const DAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
function getDayAndHhmm(nowMs) {
    const d = new Date(nowMs);
    return {
        dayKey: DAY_KEYS[d.getDay()],
        hhmm: `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`,
    };
}
function isWithinTimeWindow(hhmm, start, end) {
    if (!start || !end)
        return true;
    return start <= end ? hhmm >= start && hhmm <= end : hhmm >= start || hhmm <= end;
}
function haversineKm(lat1, lng1, lat2, lng2) {
    const R = 6371;
    const dLat = ((lat2 - lat1) * Math.PI) / 180;
    const dLng = ((lng2 - lng1) * Math.PI) / 180;
    const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
        Math.cos((lat1 * Math.PI) / 180) *
            Math.cos((lat2 * Math.PI) / 180) *
            Math.sin(dLng / 2) *
            Math.sin(dLng / 2);
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}
function isStoreOpenNow(store) {
    if (!store.isOpen)
        return false;
    const hours = store.operatingHours;
    if (!hours)
        return true;
    const now = new Date();
    const dayKey = DAY_KEYS[now.getDay()];
    const slot = hours[dayKey];
    if (!slot)
        return true;
    if (slot.closed)
        return false;
    const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    return hhmm >= slot.open && hhmm <= slot.close;
}
function evaluateServerOrderPricing(params) {
    const { store, items, deliveryFeeCents, deliveryType, paymentMethod, coupon, autoPromotions, customerOrderCount, customerPhone, couponUserUsed, distanceKm, nowMs, } = params;
    const subtotalCents = items.reduce((s, it) => s + Math.round(it.unitPriceCents) * Math.max(1, Math.round(it.quantity)), 0);
    const deliveryFeeOriginalCents = deliveryType === 'delivery' ? clampCents(deliveryFeeCents) : 0;
    const serviceFeeCents = clampCents(Number(store.serviceFeeCents ?? 0));
    const { dayKey, hhmm } = getDayAndHhmm(nowMs);
    const discounts = [];
    let remSub = subtotalCents;
    let remShip = deliveryFeeOriginalCents;
    for (const p of autoPromotions) {
        if (p.deletedAt || !p.active)
            continue;
        if (typeof p.startsAt === 'number' && nowMs < p.startsAt)
            continue;
        if (typeof p.endsAt === 'number' && nowMs > p.endsAt)
            continue;
        if (Array.isArray(p.daysOfWeek) && p.daysOfWeek.length > 0 && !p.daysOfWeek.includes(dayKey))
            continue;
        if (!isWithinTimeWindow(hhmm, p.timeWindowStart, p.timeWindowEnd))
            continue;
        let disc = 0;
        let target = 'subtotal';
        let label = String(p.title || 'Promoção automática');
        if (p.type === 'day_time_percent' && remSub > 0) {
            disc = clampCents(applyPercentCents(remSub, Number(p.percent || 0)), 0, remSub);
        }
        else if (p.type === 'min_cart_percent' && remSub > 0 && subtotalCents >= Number(p.minOrderCents || 0)) {
            disc = clampCents(applyPercentCents(remSub, Number(p.percent || 0)), 0, remSub);
        }
        else if (p.type === 'first_order_percent' && customerOrderCount === 0 && remSub > 0) {
            disc = clampCents(applyPercentCents(remSub, Number(p.percent || 0)), 0, remSub);
        }
        else if (p.type === 'free_shipping_over' && deliveryType === 'delivery' && remShip > 0 && subtotalCents >= Number(p.minOrderCents || 0)) {
            disc = remShip;
            target = 'shipping';
        }
        else if (p.type === 'bogo' && remSub > 0) {
            const units = [];
            for (const it of items) {
                const matchP = p.bogoProductId ? it.productId === p.bogoProductId : true;
                const matchC = p.bogoCategoryId ? it.categoryId === p.bogoCategoryId : true;
                if (matchP && matchC) {
                    for (let q = 0; q < it.quantity; q++)
                        units.push(Math.round(it.unitPriceCents));
                }
            }
            if (units.length >= 2) {
                units.sort((a, b) => a - b);
                const freeN = Math.floor(units.length / 2);
                disc = clampCents(units.slice(0, freeN).reduce((a, b) => a + b, 0), 0, remSub);
                label = `${label} (${freeN}x grátis)`;
            }
        }
        if (disc > 0) {
            if (target === 'shipping')
                remShip -= disc;
            else
                remSub -= disc;
            discounts.push({
                origin: 'auto_promo',
                id: String(p.id),
                label,
                amountCents: disc,
                target,
                fundedBy: 'store',
                storeCostCents: disc,
                platformCostCents: 0,
            });
        }
    }
    let couponValid = true;
    let couponReason;
    let couponDiscountCents = 0;
    if (coupon) {
        if (coupon.deletedAt || !coupon.active) {
            couponValid = false;
            couponReason = 'Cupom pausado ou indisponível.';
        }
        else if (coupon.scope === 'store' && coupon.storeId !== store.id) {
            couponValid = false;
            couponReason = 'Cupom não válido para esta loja.';
        }
        else if (coupon.scope === 'platform' &&
            Array.isArray(coupon.participatingStoreIds) &&
            coupon.participatingStoreIds.length > 0 &&
            !coupon.participatingStoreIds.includes(store.id)) {
            couponValid = false;
            couponReason = 'Loja não participante da campanha.';
        }
        else if (typeof coupon.startsAt === 'number' && nowMs < coupon.startsAt) {
            couponValid = false;
            couponReason = 'Cupom ainda não iniciou a validade.';
        }
        else if (typeof coupon.endsAt === 'number' && nowMs > coupon.endsAt) {
            couponValid = false;
            couponReason = 'Cupom expirado.';
        }
        else if (Array.isArray(coupon.daysOfWeek) && coupon.daysOfWeek.length > 0 && !coupon.daysOfWeek.includes(dayKey)) {
            couponValid = false;
            couponReason = 'Cupom não válido para hoje.';
        }
        else if (!isWithinTimeWindow(hhmm, coupon.timeWindowStart, coupon.timeWindowEnd)) {
            couponValid = false;
            couponReason = 'Fora da janela de horário do cupom.';
        }
        else if (typeof coupon.usageLimitTotal === 'number' && coupon.usageLimitTotal > 0 && Number(coupon.usedCount || 0) >= coupon.usageLimitTotal) {
            couponValid = false;
            couponReason = 'Limite total do cupom esgotado.';
        }
        else if (typeof coupon.usageLimitPerCustomer === 'number' && coupon.usageLimitPerCustomer > 0 && couponUserUsed >= coupon.usageLimitPerCustomer) {
            couponValid = false;
            couponReason = 'Limite de usos por cliente atingido.';
        }
        else if ((coupon.firstOrderOnly || coupon.newCustomersOnly) && customerOrderCount > 0) {
            couponValid = false;
            couponReason = 'Cupom exclusivo para primeiro pedido.';
        }
        else if (Array.isArray(coupon.allowedPhones) && coupon.allowedPhones.length > 0) {
            const cleanP = normalizePhoneDigits(customerPhone);
            const allowed = coupon.allowedPhones.map((x) => normalizePhoneDigits(x));
            if (!cleanP || !allowed.includes(cleanP)) {
                couponValid = false;
                couponReason = 'Cupom restrito a clientes específicos.';
            }
        }
        else if (Array.isArray(coupon.deliveryTypes) && coupon.deliveryTypes.length > 0 && !coupon.deliveryTypes.includes(deliveryType)) {
            couponValid = false;
            couponReason = 'Modalidade de entrega incompatível com o cupom.';
        }
        else if (Array.isArray(coupon.allowedPaymentMethods) && coupon.allowedPaymentMethods.length > 0 && !coupon.allowedPaymentMethods.includes(paymentMethod)) {
            couponValid = false;
            couponReason = 'Forma de pagamento incompatível com o cupom.';
        }
        else if (typeof coupon.minOrderCents === 'number' && coupon.minOrderCents > 0 && subtotalCents < coupon.minOrderCents) {
            couponValid = false;
            couponReason = 'Pedido mínimo do cupom não atingido.';
        }
        if (couponValid) {
            const isShip = coupon.type === 'free_shipping' || coupon.type === 'shipping_discount';
            if (isShip) {
                if (deliveryType !== 'delivery' || remShip <= 0) {
                    couponValid = false;
                    couponReason = 'Cupom de frete exige entrega com taxa > R$ 0,00.';
                }
                else {
                    couponDiscountCents =
                        coupon.type === 'free_shipping'
                            ? remShip
                            : clampCents(Number(coupon.valueCents || 0), 0, remShip);
                }
            }
            else {
                const elig = items.filter((it) => {
                    if (coupon.excludePromoItems && it.isPromoPrice)
                        return false;
                    const cats = Array.isArray(coupon.eligibleCategoryIds) ? coupon.eligibleCategoryIds : [];
                    const prods = Array.isArray(coupon.eligibleProductIds) ? coupon.eligibleProductIds : [];
                    if (cats.length === 0 && prods.length === 0)
                        return true;
                    return (it.categoryId && cats.includes(it.categoryId)) || prods.includes(it.productId);
                });
                const eligSub = elig.reduce((s, it) => s + it.unitPriceCents * it.quantity, 0);
                if (eligSub <= 0) {
                    couponValid = false;
                    couponReason = 'Nenhum item elegível para este cupom.';
                }
                else {
                    let raw = coupon.type === 'percent'
                        ? applyPercentCents(eligSub, Number(coupon.percent || 0))
                        : Math.round(Number(coupon.valueCents || 0));
                    if (coupon.type === 'percent' && typeof coupon.maxDiscountCents === 'number' && coupon.maxDiscountCents > 0) {
                        raw = Math.min(raw, Math.round(coupon.maxDiscountCents));
                    }
                    couponDiscountCents = clampCents(raw, 0, Math.min(eligSub, remSub));
                }
            }
            if (couponValid && couponDiscountCents > 0) {
                let storeCostCents = couponDiscountCents;
                let platformCostCents = 0;
                const funding = String(coupon.funding || 'store');
                if (funding === 'platform') {
                    storeCostCents = 0;
                    platformCostCents = couponDiscountCents;
                }
                else if (funding === 'split') {
                    platformCostCents = applyPercentCents(couponDiscountCents, Number(coupon.platformSplitPercent ?? 50));
                    storeCostCents = couponDiscountCents - platformCostCents;
                }
                discounts.push({
                    origin: 'coupon',
                    id: String(coupon.id),
                    label: String(coupon.title || `Cupom ${coupon.code}`),
                    code: String(coupon.code),
                    amountCents: couponDiscountCents,
                    target: isShip ? 'shipping' : 'subtotal',
                    fundedBy: funding,
                    storeCostCents,
                    platformCostCents,
                });
            }
        }
    }
    const subtotalDiscountCents = clampCents(discounts.filter((d) => d.target === 'subtotal').reduce((s, d) => s + Number(d.amountCents), 0), 0, subtotalCents);
    const shippingDiscountCents = clampCents(discounts.filter((d) => d.target === 'shipping').reduce((s, d) => s + Number(d.amountCents), 0), 0, deliveryFeeOriginalCents);
    const totalDiscountCents = subtotalDiscountCents + shippingDiscountCents;
    const deliveryFeeChargedCents = clampCents(deliveryFeeOriginalCents - shippingDiscountCents);
    const totalCents = clampCents(subtotalCents - subtotalDiscountCents + deliveryFeeChargedCents + serviceFeeCents);
    const platformCouponSubsidyCents = discounts.reduce((s, d) => s + Number(d.platformCostCents), 0);
    const storeCouponCostCents = discounts.reduce((s, d) => s + Number(d.storeCostCents), 0);
    // Flat monthly subscription model: zero per-order commission or fixed fee (kept as 0 for Phase 5 schema compatibility).
    const platformCommissionPercent = 0;
    const platformFixedFeeCents = 0;
    const platformCommissionCents = 0;
    const courierPayoutCents = deliveryType === 'delivery'
        ? reaisToCents(computeServerCourierPayout(store, distanceKm, nowMs))
        : 0;
    const storeNetCents = totalCents + platformCouponSubsidyCents - platformCommissionCents - courierPayoutCents;
    return {
        snapshot: {
            subtotalCents,
            discounts,
            totalDiscountCents,
            subtotalDiscountCents,
            shippingDiscountCents,
            deliveryFeeOriginalCents,
            deliveryFeeChargedCents,
            serviceFeeCents,
            totalCents,
            platformCommissionPercent,
            platformFixedFeeCents,
            platformCommissionCents,
            platformCouponSubsidyCents,
            storeCouponCostCents,
            courierPayoutCents,
            storeNetCents,
            refundedCents: 0,
            calculatedAt: nowMs,
        },
        couponValid,
        couponReason,
        couponDiscountCents,
    };
}
exports.validateCoupon = (0, https_1.onCall)(async (request) => {
    const { storeId, code, items, deliveryFeeCents, deliveryType, paymentMethod, customerPhone } = request.data || {};
    if (!storeId || !Array.isArray(items)) {
        throw new https_1.HttpsError('invalid-argument', 'Parâmetros inválidos para validação de cupom.');
    }
    const storeSnap = await db.collection('stores').doc(storeId).get();
    if (!storeSnap.exists)
        throw new https_1.HttpsError('not-found', 'Loja não encontrada.');
    const store = storeSnap.data();
    const promoSnap = await db
        .collection('promotions')
        .where('storeId', '==', storeId)
        .where('active', '==', true)
        .limit(40)
        .get();
    const autoPromotions = promoSnap.docs.map((d) => d.data());
    const cleanCode = normalizeCouponCode(code || '');
    let coupon = null;
    if (cleanCode) {
        const cSnap = await db
            .collection('coupons')
            .where('active', '==', true)
            .where('code', '==', cleanCode)
            .limit(10)
            .get();
        const list = cSnap.docs.map((d) => d.data()).filter((c) => !c.deletedAt);
        coupon =
            list.find((c) => c.scope === 'store' && c.storeId === storeId) ||
                list.find((c) => c.scope === 'platform') ||
                null;
        if (!coupon) {
            return { valid: false, reason: `Cupom "${cleanCode}" não encontrado ou inativo.` };
        }
    }
    let customerOrderCount = 0;
    let couponUserUsed = 0;
    if (request.auth?.uid) {
        const oSnap = await db
            .collection('orders')
            .where('customerId', '==', request.auth.uid)
            .limit(30)
            .get();
        customerOrderCount = oSnap.docs.filter((d) => d.data().storeId === storeId && d.data().status !== 'CANCELADO').length;
        if (coupon) {
            const uSnap = await db
                .collection('couponUsages')
                .where('couponId', '==', String(coupon.id))
                .where('customerId', '==', request.auth.uid)
                .limit(30)
                .get();
            couponUserUsed = uSnap.docs.filter((d) => d.data().status === 'applied').length;
        }
    }
    const res = evaluateServerOrderPricing({
        store,
        items,
        deliveryFeeCents: Number(deliveryFeeCents || 0),
        deliveryType,
        paymentMethod,
        coupon,
        autoPromotions,
        customerOrderCount,
        customerPhone,
        couponUserUsed,
        distanceKm: 2.5,
        nowMs: Date.now(),
    });
    return {
        valid: res.couponValid,
        reason: res.couponReason,
        coupon,
        snapshot: res.snapshot,
    };
});
exports.createOrder = (0, https_1.onCall)({ enforceAppCheck: ENFORCE_APP_CHECK }, async (request) => {
    const data = request.data;
    if (!data || typeof data.storeId !== 'string' || !data.idempotencyKey || !Array.isArray(data.items) || data.items.length === 0) {
        throw new https_1.HttpsError('invalid-argument', 'Dados do pedido inválidos.');
    }
    if (!['PIX_MANUAL', 'DINHEIRO', 'CARTAO_NA_ENTREGA'].includes(String(data.paymentMethod))) {
        throw new https_1.HttpsError('invalid-argument', 'Forma de pagamento não aceita. Use PIX_MANUAL, DINHEIRO ou CARTAO_NA_ENTREGA.');
    }
    const customerName = String(data.customerName || '').trim().slice(0, 100);
    const customerPhone = String(data.customerPhone || '').trim().slice(0, 24);
    if (customerName.length < 2 || customerPhone.replace(/\D/g, '').length < 10) {
        throw new https_1.HttpsError('invalid-argument', 'Nome e telefone válidos são obrigatórios.');
    }
    if (!request.auth?.uid) {
        throw new https_1.HttpsError('unauthenticated', 'Autenticação obrigatória para criar pedidos (incluindo sessão anônima de convidado).');
    }
    const customerId = request.auth.uid;
    const customerPhoneHash = sha256HexServer(normalizePhoneDigitsForRateLimit(customerPhone));
    const rawDeviceId = typeof data.deviceId === 'string' && /^[a-zA-Z0-9_-]{12,64}$/.test(data.deviceId)
        ? data.deviceId
        : '';
    const deviceLimitKey = rawDeviceId ? `dev_${sha256HexServer(rawDeviceId)}` : '';
    // Anti-abuse burst rate limit (max 10 requests per 5 minutes per uid/phone)
    const rlKey = `ord_${customerId}_${customerPhoneHash.slice(0, 16)}`;
    const rlRef = db.collection('rateLimits').doc(rlKey);
    const nowCheck = Date.now();
    await db.runTransaction(async (rlTx) => {
        const rlSnap = await rlTx.get(rlRef);
        const windowMs = 5 * 60 * 1000;
        const prev = rlSnap.exists ? rlSnap.data() : null;
        const recent = Array.isArray(prev?.timestamps)
            ? prev.timestamps.filter((t) => nowCheck - t < windowMs)
            : [];
        if (recent.length >= 10) {
            throw new https_1.HttpsError('resource-exhausted', 'Muitos pedidos em pouco tempo. Aguarde alguns minutos.');
        }
        rlTx.set(rlRef, { timestamps: [...recent, nowCheck], updatedAt: firestore_1.FieldValue.serverTimestamp() });
    });
    // Pre-fetch active promotions & coupon candidate outside tx
    const cleanCode = data.couponCode ? normalizeCouponCode(data.couponCode) : '';
    const promoSnap = await db
        .collection('promotions')
        .where('storeId', '==', data.storeId)
        .where('active', '==', true)
        .limit(40)
        .get();
    const autoPromotions = promoSnap.docs.map((d) => d.data());
    let couponDocId = null;
    if (cleanCode) {
        const cSnap = await db
            .collection('coupons')
            .where('active', '==', true)
            .where('code', '==', cleanCode)
            .limit(10)
            .get();
        const list = cSnap.docs.map((d) => d.data()).filter((c) => !c.deletedAt);
        const chosen = list.find((c) => c.scope === 'store' && c.storeId === data.storeId) ||
            list.find((c) => c.scope === 'platform');
        if (!chosen) {
            throw new https_1.HttpsError('not-found', `Cupom "${cleanCode}" não encontrado ou inativo.`);
        }
        couponDocId = String(chosen.id);
    }
    let customerOrderCount = 0;
    let couponUserUsed = 0;
    if (request.auth?.uid) {
        const oSnap = await db
            .collection('orders')
            .where('customerId', '==', request.auth.uid)
            .limit(30)
            .get();
        customerOrderCount = oSnap.docs.filter((d) => d.data().storeId === data.storeId && d.data().status !== 'CANCELADO').length;
        if (couponDocId) {
            const uSnap = await db
                .collection('couponUsages')
                .where('couponId', '==', couponDocId)
                .where('customerId', '==', request.auth.uid)
                .limit(30)
                .get();
            couponUserUsed = uSnap.docs.filter((d) => d.data().status === 'applied').length;
        }
    }
    const result = await db.runTransaction(async (tx) => {
        const idempRef = db.collection('orderIdempotency').doc(data.idempotencyKey);
        const idempSnap = await tx.get(idempRef);
        if (idempSnap.exists) {
            const existingOrderId = idempSnap.data()?.orderId;
            const existingOrderSnap = await tx.get(db.collection('orders').doc(existingOrderId));
            if (existingOrderSnap.exists) {
                return {
                    orderId: existingOrderId,
                    orderNumber: existingOrderSnap.data()?.orderNumber,
                    reused: true,
                };
            }
        }
        const storeRef = db.collection('stores').doc(data.storeId);
        const uidLimitRef = db.collection('orderRateLimits').doc(`uid_${customerId}`);
        const phoneLimitRef = db.collection('orderRateLimits').doc(`phone_${customerPhoneHash}`);
        const deviceLimitRef = deviceLimitKey ? db.collection('orderRateLimits').doc(deviceLimitKey) : null;
        const [storeSnap, uidLimitSnap, phoneLimitSnap, deviceLimitSnap] = await Promise.all([
            tx.get(storeRef),
            tx.get(uidLimitRef),
            tx.get(phoneLimitRef),
            deviceLimitRef ? tx.get(deviceLimitRef) : Promise.resolve(null),
        ]);
        if (!storeSnap.exists) {
            throw new https_1.HttpsError('not-found', 'Estabelecimento não encontrado.');
        }
        const store = storeSnap.data();
        if (store.status !== 'active' || store.subscriptionStatus === 'blocked') {
            throw new https_1.HttpsError('failed-precondition', 'Estabelecimento indisponível no momento.');
        }
        const payCfg = (store.paymentConfig || {});
        if (data.paymentMethod === 'PIX_MANUAL') {
            const hasPixKey = payCfg.pixEnabled !== false && typeof payCfg.pixKey === 'string' && payCfg.pixKey.trim().length >= 3;
            if (!hasPixKey) {
                throw new https_1.HttpsError('failed-precondition', 'Esta loja ainda não configurou uma chave Pix ativa.');
            }
        }
        else if (data.paymentMethod === 'DINHEIRO' && payCfg.acceptCash === false) {
            throw new https_1.HttpsError('failed-precondition', 'Esta loja não aceita pagamento em dinheiro.');
        }
        else if (data.paymentMethod === 'CARTAO_NA_ENTREGA' && payCfg.acceptCardOnDelivery === false) {
            throw new https_1.HttpsError('failed-precondition', 'Esta loja não aceita cartão na entrega.');
        }
        const openNow = isStoreOpenNow(store);
        if (!openNow && !(store.allowScheduledOrders && data.scheduledFor)) {
            throw new https_1.HttpsError('failed-precondition', 'Loja fechada no momento.');
        }
        if (data.deliveryType === 'delivery') {
            const addrCityId = typeof data.address?.cityId === 'string'
                ? String(data.address.cityId).trim()
                : '';
            const addrCityNorm = String(data.address?.city || '')
                .normalize('NFD')
                .replace(/[\u0300-\u036f]/g, '')
                .trim()
                .toLowerCase();
            const addrStateNorm = String(data.address?.state || '').trim().toUpperCase();
            const storeServedIds = Array.isArray(store.servedCityIds)
                ? store.servedCityIds.filter((x) => typeof x === 'string')
                : typeof store.cityId === 'string' && store.cityId
                    ? [store.cityId]
                    : [];
            const storeCityNorm = String(store.city || '')
                .normalize('NFD')
                .replace(/[\u0300-\u036f]/g, '')
                .trim()
                .toLowerCase();
            const storeStateNorm = String(store.state || '').trim().toUpperCase();
            if (storeServedIds.length > 0 && addrCityId) {
                if (!storeServedIds.includes(addrCityId)) {
                    throw new https_1.HttpsError('failed-precondition', 'Esta loja não realiza entregas na cidade informada. Escolha retirada no balcão ou outra loja da sua cidade.');
                }
            }
            else if (storeCityNorm && addrCityNorm) {
                const sameCity = addrCityNorm === storeCityNorm &&
                    (!storeStateNorm || !addrStateNorm || addrStateNorm === storeStateNorm);
                if (!sameCity && storeServedIds.length <= 1) {
                    throw new https_1.HttpsError('failed-precondition', `Esta loja realiza entregas apenas em ${String(store.city)}${storeStateNorm ? ` - ${storeStateNorm}` : ''}.`);
                }
            }
        }
        const productRefs = data.items.map((item) => db.collection('stores').doc(data.storeId).collection('products').doc(item.productId));
        const productSnaps = await tx.getAll(...productRefs);
        const counterRef = db.collection('storeCounters').doc(data.storeId);
        const counterSnap = await tx.get(counterRef);
        const couponRef = couponDocId ? db.collection('coupons').doc(couponDocId) : null;
        const couponSnap = couponRef ? await tx.get(couponRef) : null;
        const freshCoupon = couponSnap?.exists ? couponSnap.data() : null;
        let subtotalCents = 0;
        const verifiedItems = [];
        const pricedItems = [];
        for (let i = 0; i < data.items.length; i++) {
            const reqItem = data.items[i];
            const prodSnap = productSnaps[i];
            if (!prodSnap.exists) {
                throw new https_1.HttpsError('not-found', `Produto não encontrado: ${reqItem.productId}`);
            }
            const prod = prodSnap.data();
            if (!prod.available) {
                throw new https_1.HttpsError('failed-precondition', `O item "${prod.name}" está pausado no momento.`);
            }
            const qty = Math.max(1, Math.min(99, Math.floor(Number(reqItem.quantity) || 1)));
            if (prod.stockEnabled && Number(prod.stockCount ?? 0) < qty) {
                throw new https_1.HttpsError('failed-precondition', `Estoque insuficiente para "${prod.name}".`);
            }
            const hasPromoPrice = typeof prod.promoPrice === 'number' && prod.promoPrice > 0 && prod.promoPrice < prod.price;
            let basePriceCents = hasPromoPrice ? reaisToCents(prod.promoPrice) : reaisToCents(prod.price);
            let variationName;
            const variations = Array.isArray(prod.variations) ? prod.variations : [];
            if (variations.length > 0) {
                const chosen = variations.find((v) => v.id === reqItem.variationId);
                if (!chosen) {
                    throw new https_1.HttpsError('invalid-argument', `Selecione uma variação válida para "${prod.name}".`);
                }
                basePriceCents = reaisToCents(Number(chosen.price));
                variationName = String(chosen.name);
            }
            let addonsTotalCents = 0;
            const verifiedAddons = [];
            const addonGroups = Array.isArray(prod.addonGroups) ? prod.addonGroups : [];
            for (const group of addonGroups) {
                const selectedForGroup = reqItem.selectedAddons?.find((s) => s.groupId === group.id)?.optionIds ?? [];
                const uniqueIds = Array.from(new Set(selectedForGroup));
                const minReq = group.required ? Math.max(1, Number(group.min || 1)) : Number(group.min || 0);
                const maxAllowed = Number(group.max || 99);
                if (uniqueIds.length < minReq || uniqueIds.length > maxAllowed) {
                    throw new https_1.HttpsError('invalid-argument', `Seleção inválida em "${group.name}" do produto "${prod.name}".`);
                }
                for (const optId of uniqueIds) {
                    const opt = (group.options || []).find((o) => o.id === optId);
                    if (!opt) {
                        throw new https_1.HttpsError('invalid-argument', `Complemento inválido em "${prod.name}".`);
                    }
                    const optCents = reaisToCents(Number(opt.price || 0));
                    addonsTotalCents += optCents;
                    verifiedAddons.push({
                        groupName: String(group.name),
                        optionName: String(opt.name),
                        price: centsToReais(optCents),
                    });
                }
            }
            const unitPriceCents = basePriceCents + addonsTotalCents;
            const lineTotalCents = unitPriceCents * qty;
            subtotalCents += lineTotalCents;
            verifiedItems.push({
                productId: prod.id,
                categoryId: prod.categoryId,
                name: prod.name,
                quantity: qty,
                unitPrice: centsToReais(unitPriceCents),
                lineTotal: centsToReais(lineTotalCents),
                ...(variationName ? { variationName } : {}),
                addons: verifiedAddons,
                ...(reqItem.notes ? { notes: String(reqItem.notes).trim().slice(0, 200) } : {}),
            });
            pricedItems.push({
                productId: String(prod.id),
                categoryId: prod.categoryId ? String(prod.categoryId) : undefined,
                name: String(prod.name),
                quantity: qty,
                unitPriceCents,
                isPromoPrice: Boolean(hasPromoPrice && variations.length === 0),
            });
            if (prod.stockEnabled) {
                const newStock = Number(prod.stockCount ?? 0) - qty;
                tx.update(prodSnap.ref, {
                    stockCount: newStock,
                    available: newStock > 0,
                    updatedAt: firestore_1.FieldValue.serverTimestamp(),
                });
            }
        }
        const minOrderCents = reaisToCents(Number(store.minOrderValue ?? 0));
        if (subtotalCents < minOrderCents) {
            throw new https_1.HttpsError('failed-precondition', `Pedido mínimo da loja é R$ ${centsToReais(minOrderCents).toFixed(2)}.`);
        }
        let deliveryFeeCents = 0;
        let deliverySummary = 'Retirada no balcão';
        let distanceKm = 2.5;
        if (data.deliveryType === 'delivery') {
            if (!data.address?.street || !data.address?.number || !data.address?.neighborhood) {
                throw new https_1.HttpsError('invalid-argument', 'Endereço completo é obrigatório para entrega.');
            }
            const cfg = store.deliveryConfig || { mode: 'radius', maxRadiusKm: 12 };
            if (cfg.mode === 'neighborhood') {
                const rules = cfg.neighborhoods || [];
                const match = rules.find((r) => r.active &&
                    r.neighborhood.trim().toLowerCase() ===
                        data.address.neighborhood.trim().toLowerCase());
                if (!match) {
                    throw new https_1.HttpsError('failed-precondition', 'Bairro fora da área de entrega da loja.');
                }
                deliveryFeeCents = reaisToCents(Number(match.fee));
            }
            else if (typeof store.lat === 'number' &&
                typeof store.lng === 'number' &&
                typeof data.address.lat === 'number' &&
                typeof data.address.lng === 'number') {
                distanceKm = haversineKm(store.lat, store.lng, data.address.lat, data.address.lng);
                const maxRadius = Number(cfg.maxRadiusKm ?? 15);
                if (distanceKm > maxRadius) {
                    throw new https_1.HttpsError('failed-precondition', 'Endereço fora do raio de entrega.');
                }
                if (cfg.mode === 'distance_tiers' && Array.isArray(cfg.distanceTiers)) {
                    const tier = [...cfg.distanceTiers]
                        .sort((a, b) => a.upToKm - b.upToKm)
                        .find((t) => distanceKm <= t.upToKm);
                    if (!tier) {
                        throw new https_1.HttpsError('failed-precondition', 'Distância fora das faixas configuradas.');
                    }
                    deliveryFeeCents = reaisToCents(Number(tier.fee));
                }
                else {
                    deliveryFeeCents = reaisToCents(Number(store.deliveryFeeBase ?? 0));
                }
            }
            else {
                deliveryFeeCents = reaisToCents(Number(store.deliveryFeeBase ?? 0));
            }
            deliverySummary = `${data.address.neighborhood} · ${data.address.city || store.city || ''}`.trim();
        }
        const nowTs = firestore_1.Timestamp.now();
        const pricing = evaluateServerOrderPricing({
            store,
            items: pricedItems,
            deliveryFeeCents,
            deliveryType: data.deliveryType,
            paymentMethod: data.paymentMethod,
            coupon: freshCoupon,
            autoPromotions,
            customerOrderCount,
            customerPhone,
            couponUserUsed,
            distanceKm,
            nowMs: nowTs.toMillis(),
        });
        if (freshCoupon && !pricing.couponValid) {
            throw new https_1.HttpsError('failed-precondition', pricing.couponReason || 'Cupom inválido.');
        }
        const nextNum = counterSnap.exists ? Number(counterSnap.data()?.nextOrderNumber || 1) : 1;
        tx.set(counterRef, {
            storeId: data.storeId,
            nextOrderNumber: nextNum + 1,
            updatedAt: firestore_1.FieldValue.serverTimestamp(),
        }, { merge: true });
        const orderNumber = String(nextNum).padStart(4, '0');
        const orderRef = db.collection('orders').doc();
        const isPixManual = data.paymentMethod === 'PIX_MANUAL';
        const paymentStatus = isPixManual ? 'aguardando_comprovante' : 'pending';
        const pixTimeoutMin = Math.max(5, Math.min(240, Number(payCfg.pixTimeoutMinutes ?? 30)));
        const pixExpiresAt = isPixManual ? nowTs.toMillis() + pixTimeoutMin * 60_000 : undefined;
        const pixKitchenReleased = isPixManual ? payCfg.pixKitchenReleasePolicy === 'immediate_pending' : true;
        const defaultEta = Math.round((Number(store.estimatedTimeMin || 25) + Number(store.estimatedTimeMax || 40)) / 2);
        const confirmationCode = String(Math.floor(1000 + Math.random() * 9000));
        const nowMs = nowTs.toMillis();
        const limitEntries = [
            { ref: uidLimitRef, snap: uidLimitSnap, id: `uid_${customerId}`, scope: 'device' },
            { ref: phoneLimitRef, snap: phoneLimitSnap, id: `phone_${customerPhoneHash}`, scope: 'phone' },
            ...(deviceLimitRef && deviceLimitSnap
                ? [{ ref: deviceLimitRef, snap: deviceLimitSnap, id: deviceLimitKey, scope: 'device' }]
                : []),
        ];
        const rateLimitWrites = [];
        for (const entry of limitEntries) {
            if (!entry.snap.exists) {
                rateLimitWrites.push({
                    ref: entry.ref,
                    payload: {
                        id: entry.id,
                        scope: entry.scope,
                        windowStart: firestore_1.FieldValue.serverTimestamp(),
                        unconfirmedCount: 1,
                        lastOrderId: orderRef.id,
                        updatedAt: firestore_1.FieldValue.serverTimestamp(),
                    },
                });
            }
            else {
                const d = entry.snap.data();
                const startMs = d.windowStart?.toMillis ? d.windowStart.toMillis() : 0;
                const expired = nowMs - startMs >= ORDER_RATE_LIMIT_WINDOW_MS;
                const currentCount = Math.max(0, Number(d.unconfirmedCount || 0));
                if (!expired && currentCount >= MAX_UNCONFIRMED_ORDERS_PER_HOUR) {
                    const waitMin = Math.max(1, Math.ceil((ORDER_RATE_LIMIT_WINDOW_MS - (nowMs - startMs)) / 60_000));
                    throw new https_1.HttpsError('resource-exhausted', `Limite atingido: máximo de ${MAX_UNCONFIRMED_ORDERS_PER_HOUR} pedidos aguardando confirmação por hora para este telefone ou dispositivo. Tente novamente em cerca de ${waitMin} min ou aguarde a loja confirmar.`);
                }
                rateLimitWrites.push({
                    ref: entry.ref,
                    payload: {
                        id: entry.id,
                        scope: entry.scope,
                        windowStart: expired ? firestore_1.FieldValue.serverTimestamp() : d.windowStart,
                        unconfirmedCount: expired ? 1 : currentCount + 1,
                        lastOrderId: orderRef.id,
                        ...(d.lastReleasedOrderId ? { lastReleasedOrderId: d.lastReleasedOrderId } : {}),
                        updatedAt: firestore_1.FieldValue.serverTimestamp(),
                    },
                });
            }
        }
        for (const w of rateLimitWrites) {
            tx.set(w.ref, w.payload);
        }
        tx.set(orderRef, {
            id: orderRef.id,
            orderNumber,
            storeId: store.id,
            storeName: store.name,
            storeSlug: store.slug,
            storeWhatsapp: store.whatsapp,
            customerId,
            customerDisplayName: customerName,
            customerPhoneHash,
            status: 'RECEBIDO',
            statusHistory: [
                {
                    status: 'RECEBIDO',
                    at: nowTs.toMillis(),
                    by: customerId,
                    byUid: customerId,
                    byName: customerName,
                },
            ],
            items: verifiedItems,
            deliveryType: data.deliveryType,
            ...(data.scheduledFor ? { scheduledFor: data.scheduledFor } : {}),
            estimatedMinutes: defaultEta,
            source: 'web',
            subtotal: centsToReais(Number(pricing.snapshot.subtotalCents)),
            deliveryFee: centsToReais(Number(pricing.snapshot.deliveryFeeChargedCents)),
            discount: centsToReais(Number(pricing.snapshot.totalDiscountCents)),
            total: centsToReais(Number(pricing.snapshot.totalCents)),
            financialSnapshot: pricing.snapshot,
            paymentMethod: data.paymentMethod,
            paymentStatus,
            ...(pixExpiresAt ? { pixExpiresAt } : {}),
            pixKitchenReleased,
            ...(data.paymentMethod === 'DINHEIRO' && data.changeFor
                ? { changeFor: Number(data.changeFor) }
                : {}),
            ...(freshCoupon ? { couponCode: String(freshCoupon.code) } : {}),
            idempotencyKey: data.idempotencyKey,
            confirmationCode,
            ...(data.deliveryType === 'delivery'
                ? {
                    dispatchStatus: 'AGUARDANDO',
                    courierPayout: centsToReais(Number(pricing.snapshot.courierPayoutCents)),
                    courierPayoutStatus: 'pending',
                }
                : {}),
            deliverySummary,
            ...(data.notes ? { notes: String(data.notes).trim().slice(0, 400) } : {}),
            createdAt: firestore_1.FieldValue.serverTimestamp(),
            updatedAt: firestore_1.FieldValue.serverTimestamp(),
        });
        tx.set(orderRef.collection('private').doc('customer'), {
            orderId: orderRef.id,
            storeId: store.id,
            customerId,
            customerName,
            customerPhone,
            ...(data.deliveryType === 'delivery' && data.address ? { address: data.address } : {}),
            createdAt: firestore_1.FieldValue.serverTimestamp(),
        });
        tx.set(idempRef, {
            key: data.idempotencyKey,
            orderId: orderRef.id,
            customerId,
            createdAt: firestore_1.FieldValue.serverTimestamp(),
        });
        if (freshCoupon && couponRef && pricing.couponValid && pricing.couponDiscountCents > 0) {
            tx.update(couponRef, {
                usedCount: Number(freshCoupon.usedCount || 0) + 1,
                updatedAt: firestore_1.FieldValue.serverTimestamp(),
            });
            const usageRef = db.collection('couponUsages').doc();
            tx.set(usageRef, {
                id: usageRef.id,
                couponId: freshCoupon.id,
                storeId: store.id,
                code: String(freshCoupon.code),
                orderId: orderRef.id,
                customerId,
                customerPhone,
                discountCents: pricing.couponDiscountCents,
                status: 'applied',
                createdAt: firestore_1.FieldValue.serverTimestamp(),
                updatedAt: firestore_1.FieldValue.serverTimestamp(),
            });
        }
        return { orderId: orderRef.id, orderNumber, reused: false };
    });
    return result;
});
/**
 * Role-verified Admin SDK simulator for "Simular novo pedido".
 * Never touches or loosens customer web Security Rules; strictly validates
 * Master, Store Owner, or active Staff with updateOrderStatus permission.
 */
exports.simulateDemoOrder = (0, https_1.onCall)({ enforceAppCheck: ENFORCE_APP_CHECK }, async (request) => {
    if (!ALLOW_DEMO_SIMULATOR) {
        throw new https_1.HttpsError('failed-precondition', 'Simulador de pedidos desabilitado neste ambiente.');
    }
    if (!request.auth) {
        throw new https_1.HttpsError('unauthenticated', 'Autenticação obrigatória para simular pedidos.');
    }
    const token = request.auth.token;
    const isVerified = token.email_verified === true || Boolean(token.phone_number);
    if (!isVerified) {
        throw new https_1.HttpsError('permission-denied', 'Conta verificada obrigatória para simular pedidos.');
    }
    const storeId = String(request.data?.storeId || '').trim();
    if (!storeId || !/^[a-zA-Z0-9_-]{1,128}$/.test(storeId)) {
        throw new https_1.HttpsError('invalid-argument', 'ID de loja inválido.');
    }
    const uid = request.auth.uid;
    const storeRef = db.collection('stores').doc(storeId);
    const [storeSnap, adminSnap, staffSnap] = await Promise.all([
        storeRef.get(),
        db.collection('admins').doc(uid).get(),
        storeRef.collection('staff').doc(uid).get(),
    ]);
    if (!storeSnap.exists) {
        throw new https_1.HttpsError('not-found', 'Estabelecimento não encontrado.');
    }
    const store = storeSnap.data();
    const isMaster = (token.email === BOOTSTRAP_MASTER_EMAIL && token.email_verified === true) ||
        (adminSnap.exists && adminSnap.data()?.active !== false);
    const isOwner = store.ownerId === uid;
    const isAuthorizedStaff = staffSnap.exists &&
        staffSnap.data()?.active === true &&
        staffSnap.data()?.permissions?.updateOrderStatus === true;
    if (!isMaster && !isOwner && !isAuthorizedStaff) {
        throw new https_1.HttpsError('permission-denied', 'Apenas Master, Dono da loja ou equipe com permissão de pedidos pode simular pedidos.');
    }
    if (store.status !== 'active' || store.subscriptionStatus === 'blocked') {
        throw new https_1.HttpsError('failed-precondition', 'Estabelecimento inativo ou com assinatura bloqueada.');
    }
    const prodSnap = await storeRef
        .collection('products')
        .where('available', '==', true)
        .limit(6)
        .get();
    if (prodSnap.empty) {
        throw new https_1.HttpsError('failed-precondition', 'Cadastre pelo menos 1 produto ativo no cardápio antes de simular um pedido.');
    }
    const products = prodSnap.docs.map((d) => ({ ...d.data(), id: String(d.data().id || d.id) }));
    const chosenProd = products.find((p) => (!Array.isArray(p.variations) || p.variations.length === 0) &&
        (!Array.isArray(p.addonGroups) ||
            p.addonGroups.every((g) => !g.required))) || products[0];
    const hasPromo = typeof chosenProd.promoPrice === 'number' &&
        chosenProd.promoPrice > 0 &&
        chosenProd.promoPrice < Number(chosenProd.price || 0);
    const variations = Array.isArray(chosenProd.variations) ? chosenProd.variations : [];
    const chosenVar = variations.length > 0 ? variations[0] : null;
    const basePriceCents = chosenVar
        ? reaisToCents(Number(chosenVar.price))
        : hasPromo
            ? reaisToCents(Number(chosenProd.promoPrice))
            : reaisToCents(Number(chosenProd.price || 0));
    const quantity = 2;
    const lineTotalCents = basePriceCents * quantity;
    const deliveryType = Math.random() < 0.25 ? 'pickup' : 'delivery';
    const deliveryFeeCents = deliveryType === 'delivery' ? reaisToCents(Number(store.deliveryFeeBase ?? 0)) : 0;
    const payCfg = (store.paymentConfig || {});
    const pixActive = payCfg.pixEnabled === true && typeof payCfg.pixKey === 'string' && payCfg.pixKey.trim().length >= 5;
    const paymentMethod = deliveryType === 'pickup' && pixActive ? 'PIX_MANUAL' : 'CARTAO_NA_ENTREGA';
    const nowMs = Date.now();
    const pricing = evaluateServerOrderPricing({
        store,
        items: [
            {
                productId: chosenProd.id,
                categoryId: chosenProd.categoryId ? String(chosenProd.categoryId) : undefined,
                name: String(chosenProd.name),
                quantity,
                unitPriceCents: basePriceCents,
                isPromoPrice: Boolean(hasPromo && !chosenVar),
            },
        ],
        deliveryFeeCents,
        deliveryType,
        paymentMethod,
        coupon: null,
        autoPromotions: [],
        customerOrderCount: 0,
        couponUserUsed: 0,
        distanceKm: 2.5,
        nowMs,
    });
    const idempotencyKey = `sim_${nowMs}_${Math.random().toString(36).slice(2, 10)}`;
    const customerId = `manual_${idempotencyKey.slice(0, 28)}`;
    const customerName = 'Cliente Demonstração (Teste)';
    const customerPhone = '(11) 99123-4567';
    const res = await db.runTransaction(async (tx) => {
        const counterRef = db.collection('storeCounters').doc(storeId);
        const counterSnap = await tx.get(counterRef);
        const nextNum = counterSnap.exists ? Number(counterSnap.data()?.nextOrderNumber || 0) + 1 : 1;
        tx.set(counterRef, {
            storeId,
            nextOrderNumber: nextNum,
            updatedAt: firestore_1.FieldValue.serverTimestamp(),
        }, { merge: true });
        const orderNumber = String(nextNum).padStart(4, '0');
        const orderRef = db.collection('orders').doc();
        const paymentStatus = paymentMethod === 'PIX_MANUAL' ? 'aguardando_comprovante' : 'pending';
        const defaultEta = Math.max(1, Math.min(360, Math.round((Number(store.estimatedTimeMin || 25) + Number(store.estimatedTimeMax || 40)) / 2)));
        tx.set(orderRef, {
            id: orderRef.id,
            orderNumber,
            storeId,
            storeName: String(store.name || 'Loja').slice(0, 120),
            storeSlug: String(store.slug || storeId).toLowerCase(),
            storeWhatsapp: String(store.whatsapp || '5511999999999'),
            customerId,
            customerDisplayName: customerName,
            status: 'RECEBIDO',
            statusHistory: [
                {
                    status: 'RECEBIDO',
                    at: nowMs,
                    by: uid,
                    byUid: uid,
                    byName: String(token.name || token.email || 'Equipe'),
                },
            ],
            items: [
                {
                    productId: chosenProd.id,
                    ...(chosenProd.categoryId ? { categoryId: String(chosenProd.categoryId) } : {}),
                    name: String(chosenProd.name),
                    quantity,
                    unitPrice: centsToReais(basePriceCents),
                    lineTotal: centsToReais(lineTotalCents),
                    ...(chosenVar ? { variationName: String(chosenVar.name) } : {}),
                    addons: [],
                    notes: 'Pedido simulado pelo painel',
                },
            ],
            deliveryType,
            estimatedMinutes: defaultEta,
            source: 'manual',
            subtotal: centsToReais(Number(pricing.snapshot.subtotalCents)),
            deliveryFee: centsToReais(Number(pricing.snapshot.deliveryFeeChargedCents)),
            discount: centsToReais(Number(pricing.snapshot.totalDiscountCents)),
            total: centsToReais(Number(pricing.snapshot.totalCents)),
            financialSnapshot: { ...pricing.snapshot, paymentMethod },
            paymentMethod,
            paymentStatus,
            ...(paymentMethod === 'PIX_MANUAL' ? { pixExpiresAt: nowMs + 30 * 60_000 } : {}),
            pixKitchenReleased: paymentMethod !== 'PIX_MANUAL',
            idempotencyKey,
            deliverySummary: deliveryType === 'delivery'
                ? `Jardins · ${String(store.city || 'São Paulo')}`
                : 'Retirada no balcão',
            ...(deliveryType === 'delivery'
                ? {
                    confirmationCode: String(Math.floor(1000 + Math.random() * 9000)),
                    dispatchStatus: 'AGUARDANDO',
                    courierPayout: centsToReais(Number(pricing.snapshot.courierPayoutCents)),
                    courierPayoutStatus: 'pending',
                }
                : {}),
            notes: 'Pedido de demonstração (Simulador)',
            createdAt: firestore_1.FieldValue.serverTimestamp(),
            updatedAt: firestore_1.FieldValue.serverTimestamp(),
        });
        tx.set(orderRef.collection('private').doc('customer'), {
            orderId: orderRef.id,
            storeId,
            customerId,
            customerName,
            customerPhone,
            ...(deliveryType === 'delivery'
                ? {
                    address: {
                        cep: '01413-000',
                        street: 'Rua Oscar Freire',
                        number: '420',
                        neighborhood: 'Jardins',
                        city: String(store.city || 'São Paulo'),
                        state: String(store.state || 'SP'),
                        ...(store.cityId ? { cityId: String(store.cityId) } : {}),
                        reference: 'Pedido de demonstração',
                    },
                }
                : {}),
            createdAt: firestore_1.FieldValue.serverTimestamp(),
        });
        tx.set(db.collection('orderIdempotency').doc(idempotencyKey), {
            key: idempotencyKey,
            orderId: orderRef.id,
            customerId,
            createdAt: firestore_1.FieldValue.serverTimestamp(),
        });
        return { orderId: orderRef.id, orderNumber };
    });
    return res;
});
// =========================================================================
// FASE 4: FIFO DISPATCH ENGINE, TRIGGERS & SCHEDULED HEARTBEAT/OFFER SWEEP
// =========================================================================
const firestore_3 = require("firebase-functions/v2/firestore");
const scheduler_1 = require("firebase-functions/v2/scheduler");
function computeServerCourierPayout(store, distanceKm, nowMs = Date.now()) {
    const mode = String(store.courierPayoutMode || 'fixed');
    let baseCents = 0;
    if (mode === 'per_km') {
        const base = reaisToCents(Number(store.courierBaseFee ?? 4));
        const perKm = reaisToCents(Number(store.courierPerKmFee ?? 1.5));
        baseCents = base + Math.round(Math.max(0, distanceKm) * perKm);
    }
    else if (mode === 'tiers' && Array.isArray(store.courierPayoutTiers)) {
        const sorted = [...store.courierPayoutTiers].sort((a, b) => a.upToKm - b.upToKm);
        const found = sorted.find((t) => distanceKm <= t.upToKm) || sorted[sorted.length - 1];
        baseCents = reaisToCents(Number(found?.fee || 6));
    }
    else {
        baseCents = reaisToCents(Number(store.courierFixedFee ?? 6));
    }
    let bonusCents = 0;
    if (store.rainModeActive && Number(store.courierRainBonusCents || 0) > 0) {
        bonusCents += Math.round(Number(store.courierRainBonusCents));
    }
    if (Number(store.courierPeakBonusCents || 0) > 0 && store.peakHoursStart && store.peakHoursEnd) {
        const { hhmm } = getDayAndHhmm(nowMs);
        if (isWithinTimeWindow(hhmm, String(store.peakHoursStart), String(store.peakHoursEnd))) {
            bonusCents += Math.round(Number(store.courierPeakBonusCents));
        }
    }
    return centsToReais(clampCents(baseCents + bonusCents));
}
async function runServerDispatchForOrder(orderId) {
    const platformCfgSnap = await db.collection('platformConfig').doc('dispatch').get();
    const platformCfg = platformCfgSnap.exists
        ? platformCfgSnap.data()
        : {
            keepQueueOnRefusal: false,
            defaultOfferTimeoutSeconds: 30,
            maxDispatchLoops: 2,
            heartbeatTimeoutSeconds: 120,
        };
    const orderInitSnap = await db.collection('orders').doc(orderId).get();
    if (!orderInitSnap.exists)
        return { status: 'NOT_FOUND' };
    const orderInit = orderInitSnap.data();
    if (orderInit.deliveryType !== 'delivery' || orderInit.courierId) {
        return { status: 'SKIPPED' };
    }
    const storeSnap = await db.collection('stores').doc(String(orderInit.storeId)).get();
    if (!storeSnap.exists)
        return { status: 'NO_STORE' };
    const store = storeSnap.data();
    const courierMode = String(store.courierMode || 'both_own_first');
    const maxLoops = Number(store.maxDispatchLoops || platformCfg.maxDispatchLoops || 2);
    const timeoutSec = Number(store.offerTimeoutSeconds || platformCfg.defaultOfferTimeoutSeconds || 30);
    const heartbeatCutoff = Date.now() - Number(platformCfg.heartbeatTimeoutSeconds || 120) * 1000;
    const freeSnap = await db
        .collection('couriers')
        .where('status', '==', 'ONLINE_LIVRE')
        .where('approved', '==', true)
        .get();
    const allFree = freeSnap.docs
        .map((d) => d.data())
        .filter((c) => {
        if (c.registrationStatus === 'BLOQUEADO' || c.registrationStatus === 'REPROVADO')
            return false;
        if (typeof c.lastHeartbeatAt === 'number' && c.lastHeartbeatAt > 0 && c.lastHeartbeatAt < heartbeatCutoff) {
            return false;
        }
        if (courierMode === 'own_only')
            return c.affiliationType === 'store' && c.storeId === store.id;
        if (courierMode === 'platform_only')
            return c.affiliationType === 'platform';
        return c.affiliationType === 'platform' || (c.affiliationType === 'store' && c.storeId === store.id);
    })
        .sort((a, b) => {
        if (courierMode === 'both_own_first') {
            const aOwn = a.affiliationType === 'store' && a.storeId === store.id ? 0 : 1;
            const bOwn = b.affiliationType === 'store' && b.storeId === store.id ? 0 : 1;
            if (aOwn !== bOwn)
                return aOwn - bOwn;
        }
        return Number(a.queueSince ?? a.onlineSince ?? 0) - Number(b.queueSince ?? b.onlineSince ?? 0);
    });
    const privSnap = await db.collection('orders').doc(orderId).collection('private').doc('customer').get();
    const addr = privSnap.exists ? privSnap.data()?.address : undefined;
    const distKm = typeof store.lat === 'number' && typeof store.lng === 'number' && typeof addr?.lat === 'number' && typeof addr?.lng === 'number'
        ? roundCurrency(haversineKm(store.lat, store.lng, addr.lat, addr.lng))
        : 2.5;
    const payout = computeServerCourierPayout(store, distKm);
    return db.runTransaction(async (tx) => {
        const oRef = db.collection('orders').doc(orderId);
        const oSnap = await tx.get(oRef);
        if (!oSnap.exists)
            return { status: 'NOT_FOUND' };
        const order = oSnap.data();
        if (order.courierId || ['ENTREGUE', 'RETIRADO', 'CANCELADO'].includes(String(order.status))) {
            return { status: 'ALREADY_HANDLED' };
        }
        let round = Number(order.dispatchRound || 1);
        let tried = Array.isArray(order.triedCourierIds) ? order.triedCourierIds : [];
        let candidateData = allFree.find((c) => !tried.includes(String(c.uid)));
        if (!candidateData && round < maxLoops && allFree.length > 0) {
            round += 1;
            tried = [];
            candidateData = allFree[0];
        }
        if (!candidateData) {
            tx.update(oRef, {
                dispatchStatus: 'SEM_ENTREGADOR',
                dispatchRound: round,
                triedCourierIds: tried,
                updatedAt: firestore_1.FieldValue.serverTimestamp(),
            });
            const logRef = db.collection('dispatchLogs').doc();
            tx.set(logRef, {
                id: logRef.id,
                orderId,
                orderNumber: order.orderNumber,
                storeId: order.storeId,
                event: 'NO_COURIER_FOUND',
                details: `Nenhum entregador elegível disponível (rodada ${round}/${maxLoops}).`,
                createdAt: firestore_1.FieldValue.serverTimestamp(),
            });
            return { status: 'NO_COURIER_FOUND' };
        }
        const cRef = db.collection('couriers').doc(String(candidateData.uid));
        const cSnap = await tx.get(cRef);
        if (!cSnap.exists || cSnap.data()?.status !== 'ONLINE_LIVRE' || cSnap.data()?.currentOrderId) {
            return { status: 'RACE_RETRY' };
        }
        const offerRef = db.collection('dispatchOffers').doc();
        const expiresAt = Date.now() + timeoutSec * 1000;
        const neighborhood = String(addr?.neighborhood || order.deliverySummary || 'Região central').split('·')[0].trim();
        const amountToCollect = order.paymentMethod === 'DINHEIRO' || order.paymentMethod === 'CARTAO_NA_ENTREGA'
            ? Number(order.total || 0)
            : 0;
        tx.set(offerRef, {
            id: offerRef.id,
            orderId,
            orderNumber: order.orderNumber,
            storeId: order.storeId,
            storeName: order.storeName,
            courierId: candidateData.uid,
            courierName: candidateData.name,
            affiliationMode: candidateData.affiliationType,
            status: 'PENDENTE',
            round,
            payoutAmount: payout,
            distanceKm: distKm,
            deliveryNeighborhood: neighborhood || 'Bairro cliente',
            paymentMethod: order.paymentMethod,
            amountToCollect,
            expiresAt,
            createdAt: firestore_1.FieldValue.serverTimestamp(),
            updatedAt: firestore_1.FieldValue.serverTimestamp(),
        });
        tx.update(cRef, {
            status: 'OFERTA_PENDENTE',
            currentOfferId: offerRef.id,
            updatedAt: firestore_1.FieldValue.serverTimestamp(),
        });
        tx.set(db.collection('courierQueue').doc(String(candidateData.uid)), {
            status: 'OFERTA_PENDENTE',
            updatedAt: firestore_1.FieldValue.serverTimestamp(),
        }, { merge: true });
        tx.update(oRef, {
            dispatchStatus: 'OFERTA_ENVIADA',
            currentOfferId: offerRef.id,
            dispatchRound: round,
            triedCourierIds: [...tried, candidateData.uid],
            updatedAt: firestore_1.FieldValue.serverTimestamp(),
        });
        const logRef = db.collection('dispatchLogs').doc();
        tx.set(logRef, {
            id: logRef.id,
            orderId,
            orderNumber: order.orderNumber,
            storeId: order.storeId,
            courierId: candidateData.uid,
            courierName: candidateData.name,
            offerId: offerRef.id,
            event: 'OFFER_SENT',
            details: `Oferta rodada ${round} · R$ ${payout.toFixed(2)}`,
            createdAt: firestore_1.FieldValue.serverTimestamp(),
        });
        return { status: 'OFFER_SENT', courierId: String(candidateData.uid), offerId: offerRef.id };
    });
}
exports.dispatchNextCourier = (0, https_1.onCall)(async (request) => {
    if (!request.auth)
        throw new https_1.HttpsError('unauthenticated', 'Autenticação obrigatória.');
    if (!request.data?.orderId)
        throw new https_1.HttpsError('invalid-argument', 'orderId obrigatório.');
    return runServerDispatchForOrder(request.data.orderId);
});
exports.onOrderDispatchTrigger = (0, firestore_3.onDocumentUpdated)('orders/{orderId}', async (event) => {
    const before = event.data?.before.data();
    const after = event.data?.after.data();
    if (!before || !after)
        return;
    if (before.status === after.status || after.deliveryType !== 'delivery' || after.courierId)
        return;
    const storeSnap = await db.collection('stores').doc(String(after.storeId)).get();
    if (!storeSnap.exists)
        return;
    const store = storeSnap.data();
    if (store.dispatchMode !== 'auto')
        return;
    const triggerStatus = store.dispatchTriggerStatus === 'confirmed' ? 'CONFIRMADO' : 'PRONTO';
    if (after.status === triggerStatus) {
        await runServerDispatchForOrder(event.params.orderId);
    }
});
exports.respondDispatchOffer = (0, https_1.onCall)(async (request) => {
    if (!request.auth)
        throw new https_1.HttpsError('unauthenticated', 'Autenticação obrigatória.');
    const uid = request.auth.uid;
    const { offerId, action, reason } = request.data || {};
    if (!offerId || (action !== 'ACEITA' && action !== 'RECUSADA')) {
        throw new https_1.HttpsError('invalid-argument', 'Parâmetros inválidos.');
    }
    const platformCfgSnap = await db.collection('platformConfig').doc('dispatch').get();
    const keepQueueOnRefusal = Boolean(platformCfgSnap.exists && platformCfgSnap.data()?.keepQueueOnRefusal);
    const txRes = await db.runTransaction(async (tx) => {
        const offerRef = db.collection('dispatchOffers').doc(offerId);
        const offerSnap = await tx.get(offerRef);
        if (!offerSnap.exists)
            throw new https_1.HttpsError('not-found', 'Oferta não encontrada.');
        const offer = offerSnap.data();
        if (offer.courierId !== uid)
            throw new https_1.HttpsError('permission-denied', 'Oferta pertence a outro entregador.');
        if (offer.status !== 'PENDENTE')
            throw new https_1.HttpsError('failed-precondition', 'Oferta já respondida.');
        const courierRef = db.collection('couriers').doc(uid);
        const courierSnap = await tx.get(courierRef);
        if (!courierSnap.exists)
            throw new https_1.HttpsError('not-found', 'Entregador não encontrado.');
        const courier = courierSnap.data();
        const orderRef = db.collection('orders').doc(String(offer.orderId));
        const orderSnap = await tx.get(orderRef);
        if (!orderSnap.exists)
            throw new https_1.HttpsError('not-found', 'Pedido não encontrado.');
        const order = orderSnap.data();
        if (action === 'ACEITA') {
            if (Date.now() > Number(offer.expiresAt)) {
                throw new https_1.HttpsError('deadline-exceeded', 'Oferta expirada antes da confirmação.');
            }
            if (courier.currentOrderId || courier.status === 'EM_ENTREGA') {
                throw new https_1.HttpsError('failed-precondition', 'Você já possui uma entrega ativa.');
            }
            if (order.courierId) {
                throw new https_1.HttpsError('failed-precondition', 'Este pedido já foi atribuído.');
            }
            tx.update(offerRef, {
                status: 'ACEITA',
                respondedAt: Date.now(),
                updatedAt: firestore_1.FieldValue.serverTimestamp(),
            });
            tx.update(courierRef, {
                status: 'EM_ENTREGA',
                currentOrderId: order.id,
                currentOfferId: '',
                updatedAt: firestore_1.FieldValue.serverTimestamp(),
            });
            tx.set(db.collection('courierQueue').doc(uid), { status: 'EM_ENTREGA', updatedAt: firestore_1.FieldValue.serverTimestamp() }, { merge: true });
            tx.update(orderRef, {
                courierId: uid,
                courierName: courier.name,
                courierPhone: courier.phone,
                courierVehicle: courier.vehicleType,
                ...(courier.vehiclePlate ? { courierPlate: courier.vehiclePlate } : {}),
                ...(courier.photoUrl ? { courierPhotoUrl: courier.photoUrl } : {}),
                courierPayout: offer.payoutAmount,
                courierPayoutStatus: 'pending',
                dispatchStatus: 'ATRIBUIDO',
                deliveryStage: 'A_CAMINHO_LOJA',
                currentOfferId: '',
                updatedAt: firestore_1.FieldValue.serverTimestamp(),
            });
            const logRef = db.collection('dispatchLogs').doc();
            tx.set(logRef, {
                id: logRef.id,
                orderId: order.id,
                orderNumber: order.orderNumber,
                storeId: order.storeId,
                courierId: uid,
                courierName: courier.name,
                offerId,
                event: 'OFFER_ACCEPTED',
                createdAt: firestore_1.FieldValue.serverTimestamp(),
            });
            return { accepted: true, orderId: order.id };
        }
        const nextQueueSince = keepQueueOnRefusal ? Number(courier.queueSince ?? courier.onlineSince ?? Date.now()) : Date.now();
        tx.update(offerRef, {
            status: 'RECUSADA',
            respondedAt: Date.now(),
            ...(reason ? { reason: String(reason).slice(0, 200) } : {}),
            updatedAt: firestore_1.FieldValue.serverTimestamp(),
        });
        tx.update(courierRef, {
            status: 'ONLINE_LIVRE',
            queueSince: nextQueueSince,
            currentOfferId: '',
            totalRefusals: Number(courier.totalRefusals || 0) + 1,
            updatedAt: firestore_1.FieldValue.serverTimestamp(),
        });
        tx.set(db.collection('courierQueue').doc(uid), { status: 'ONLINE_LIVRE', queueSince: nextQueueSince, updatedAt: firestore_1.FieldValue.serverTimestamp() }, { merge: true });
        tx.update(orderRef, {
            dispatchStatus: 'BUSCANDO',
            currentOfferId: '',
            updatedAt: firestore_1.FieldValue.serverTimestamp(),
        });
        const logRef = db.collection('dispatchLogs').doc();
        tx.set(logRef, {
            id: logRef.id,
            orderId: order.id,
            orderNumber: order.orderNumber,
            storeId: order.storeId,
            courierId: uid,
            courierName: courier.name,
            offerId,
            event: 'OFFER_REFUSED',
            ...(reason ? { reason: String(reason).slice(0, 200) } : {}),
            createdAt: firestore_1.FieldValue.serverTimestamp(),
        });
        return { accepted: false, orderId: order.id };
    });
    if (!txRes.accepted) {
        await runServerDispatchForOrder(txRes.orderId);
    }
    return txRes;
});
exports.sweepExpiredOffersAndHeartbeats = (0, scheduler_1.onSchedule)('every 1 minutes', async () => {
    const now = Date.now();
    const cfgSnap = await db.collection('platformConfig').doc('dispatch').get();
    const keepQueueOnRefusal = Boolean(cfgSnap.exists && cfgSnap.data()?.keepQueueOnRefusal);
    const heartbeatTimeoutMs = Number(cfgSnap.exists ? cfgSnap.data()?.heartbeatTimeoutSeconds || 120 : 120) * 1000;
    const pendingOffersSnap = await db
        .collection('dispatchOffers')
        .where('status', '==', 'PENDENTE')
        .get();
    const ordersToRetry = new Set();
    for (const docSnap of pendingOffersSnap.docs) {
        const offer = docSnap.data();
        if (Number(offer.expiresAt) > now)
            continue;
        await db.runTransaction(async (tx) => {
            const freshOffer = await tx.get(docSnap.ref);
            if (!freshOffer.exists || freshOffer.data()?.status !== 'PENDENTE')
                return;
            const cRef = db.collection('couriers').doc(String(offer.courierId));
            const cSnap = await tx.get(cRef);
            const oRef = db.collection('orders').doc(String(offer.orderId));
            const oSnap = await tx.get(oRef);
            tx.update(docSnap.ref, {
                status: 'EXPIRADA',
                respondedAt: now,
                reason: 'Tempo limite da oferta esgotado',
                updatedAt: firestore_1.FieldValue.serverTimestamp(),
            });
            if (cSnap.exists) {
                const c = cSnap.data();
                const nextQ = keepQueueOnRefusal ? Number(c.queueSince ?? c.onlineSince ?? now) : now;
                tx.update(cRef, {
                    status: c.currentOrderId ? 'EM_ENTREGA' : 'ONLINE_LIVRE',
                    queueSince: nextQ,
                    currentOfferId: '',
                    totalExpirations: Number(c.totalExpirations || 0) + 1,
                    updatedAt: firestore_1.FieldValue.serverTimestamp(),
                });
                tx.set(db.collection('courierQueue').doc(String(offer.courierId)), { status: c.currentOrderId ? 'EM_ENTREGA' : 'ONLINE_LIVRE', queueSince: nextQ, updatedAt: firestore_1.FieldValue.serverTimestamp() }, { merge: true });
            }
            if (oSnap.exists && !oSnap.data()?.courierId) {
                tx.update(oRef, {
                    dispatchStatus: 'BUSCANDO',
                    currentOfferId: '',
                    updatedAt: firestore_1.FieldValue.serverTimestamp(),
                });
                ordersToRetry.add(String(offer.orderId));
            }
            const logRef = db.collection('dispatchLogs').doc();
            tx.set(logRef, {
                id: logRef.id,
                orderId: offer.orderId,
                orderNumber: offer.orderNumber,
                storeId: offer.storeId,
                courierId: offer.courierId,
                courierName: offer.courierName,
                offerId: offer.id,
                event: 'OFFER_EXPIRED',
                details: 'Oferta expirada automaticamente pelo agendador.',
                createdAt: firestore_1.FieldValue.serverTimestamp(),
            });
        });
    }
    for (const oid of ordersToRetry) {
        await runServerDispatchForOrder(oid);
    }
    const activeCouriersSnap = await db
        .collection('couriers')
        .where('status', 'in', ['ONLINE_LIVRE', 'OFERTA_PENDENTE', 'EM_ENTREGA'])
        .get();
    for (const cDoc of activeCouriersSnap.docs) {
        const c = cDoc.data();
        const lastHb = Number(c.lastHeartbeatAt || 0);
        if (lastHb > 0 && now - lastHb > heartbeatTimeoutMs) {
            if (c.status === 'EM_ENTREGA' && c.currentOrderId) {
                await db.collection('orders').doc(String(c.currentOrderId)).update({
                    courierOfflineAlert: true,
                    updatedAt: firestore_1.FieldValue.serverTimestamp(),
                });
            }
            else {
                await cDoc.ref.update({
                    status: 'OFFLINE',
                    currentOfferId: '',
                    updatedAt: firestore_1.FieldValue.serverTimestamp(),
                });
                await db.collection('courierQueue').doc(c.uid).set({ status: 'OFFLINE', updatedAt: firestore_1.FieldValue.serverTimestamp() }, { merge: true });
            }
        }
    }
});
// =========================================================================
// FASE 6: MANUAL PIX CONFIRMATION CALLABLE & SCHEDULED EXPIRATION SWEEP
// =========================================================================
exports.confirmManualPixPayment = (0, https_1.onCall)({ enforceAppCheck: ENFORCE_APP_CHECK }, async (request) => {
    if (!request.auth)
        throw new https_1.HttpsError('unauthenticated', 'Autenticação obrigatória.');
    const uid = request.auth.uid;
    const { orderId, note } = request.data || {};
    if (!orderId || typeof orderId !== 'string') {
        throw new https_1.HttpsError('invalid-argument', 'orderId obrigatório.');
    }
    const orderSnapInit = await db.collection('orders').doc(orderId).get();
    if (!orderSnapInit.exists)
        throw new https_1.HttpsError('not-found', 'Pedido não encontrado.');
    const storeId = String(orderSnapInit.data().storeId);
    const [adminSnap, storeSnap, staffSnap] = await Promise.all([
        db.collection('admins').doc(uid).get(),
        db.collection('stores').doc(storeId).get(),
        db.collection('stores').doc(storeId).collection('staff').doc(uid).get(),
    ]);
    const isMaster = adminSnap.exists;
    const isOwner = storeSnap.exists && storeSnap.data()?.ownerId === uid;
    const hasPerm = staffSnap.exists &&
        staffSnap.data()?.active === true &&
        (staffSnap.data()?.permissions?.confirmPayments === true ||
            staffSnap.data()?.permissions?.viewFinancial === true);
    if (!isMaster && !isOwner && !hasPerm) {
        throw new https_1.HttpsError('permission-denied', 'Sem permissão "confirmar pagamentos" nesta loja.');
    }
    const actorName = String(staffSnap.data()?.name || request.auth.token?.name || request.auth.token?.email || uid);
    const now = Date.now();
    const cleanNote = note ? String(note).trim().slice(0, 140) : undefined;
    return db.runTransaction(async (tx) => {
        const oRef = db.collection('orders').doc(orderId);
        const oSnap = await tx.get(oRef);
        if (!oSnap.exists)
            throw new https_1.HttpsError('not-found', 'Pedido não encontrado.');
        const order = oSnap.data();
        if (order.paymentStatus === 'pago')
            return { confirmed: true, alreadyPaid: true };
        if (order.status === 'CANCELADO') {
            throw new https_1.HttpsError('failed-precondition', 'Não é possível confirmar pagamento de pedido cancelado.');
        }
        const nextSnapshot = order.financialSnapshot
            ? {
                ...order.financialSnapshot,
                paymentConfirmedByUid: uid,
                paymentConfirmedByName: actorName,
                paymentConfirmedAt: now,
                ...(cleanNote ? { paymentConfirmationNote: cleanNote } : {}),
            }
            : undefined;
        tx.update(oRef, {
            paymentStatus: 'pago',
            pixKitchenReleased: true,
            paymentConfirmedByUid: uid,
            paymentConfirmedByName: actorName,
            paymentConfirmedAt: now,
            ...(cleanNote ? { paymentConfirmationNote: cleanNote } : {}),
            ...(nextSnapshot ? { financialSnapshot: nextSnapshot } : {}),
            updatedAt: firestore_1.FieldValue.serverTimestamp(),
        });
        const logRef = db.collection('auditLogs').doc();
        tx.set(logRef, {
            id: logRef.id,
            actorUid: uid,
            actorName,
            storeId,
            action: 'PIX_PAYMENT_CONFIRMED',
            targetPath: `orders/${orderId}`,
            details: `Pix manual confirmado no pedido #${order.orderNumber}${cleanNote ? ` · Ref: ${cleanNote}` : ''}`,
            before: { paymentStatus: order.paymentStatus },
            after: { paymentStatus: 'pago', paymentConfirmationNote: cleanNote || null },
            createdAt: firestore_1.FieldValue.serverTimestamp(),
        });
        return { confirmed: true, alreadyPaid: false };
    });
});
exports.expirePendingPixOrders = (0, scheduler_1.onSchedule)('every 5 minutes', async () => {
    const now = Date.now();
    const pendingSnap = await db
        .collection('orders')
        .where('paymentMethod', '==', 'PIX_MANUAL')
        .where('paymentStatus', '==', 'aguardando_comprovante')
        .limit(100)
        .get();
    for (const orderDoc of pendingSnap.docs) {
        const order = orderDoc.data();
        const exp = Number(order.pixExpiresAt || 0);
        if (!exp || exp > now || ['CANCELADO', 'ENTREGUE', 'RETIRADO'].includes(String(order.status))) {
            continue;
        }
        const storeSnap = await db.collection('stores').doc(String(order.storeId)).get();
        const payCfg = (storeSnap.data()?.paymentConfig || {});
        const timeoutAction = payCfg.pixTimeoutAction === 'flag_only' ? 'flag_only' : 'auto_cancel';
        const usageSnap = timeoutAction === 'auto_cancel' && order.couponCode
            ? await db.collection('couponUsages').where('orderId', '==', order.id).limit(5).get()
            : null;
        await db.runTransaction(async (tx) => {
            const fresh = await tx.get(orderDoc.ref);
            if (!fresh.exists)
                return;
            const cur = fresh.data();
            if (cur.paymentStatus !== 'aguardando_comprovante')
                return;
            if (timeoutAction === 'auto_cancel') {
                const items = Array.isArray(cur.items) ? cur.items : [];
                const prodRefs = items.map((it) => db.collection('stores').doc(String(cur.storeId)).collection('products').doc(String(it.productId)));
                const prodSnaps = prodRefs.length > 0 ? await tx.getAll(...prodRefs) : [];
                const usageDoc = usageSnap?.docs.find((u) => u.data().status === 'applied');
                const couponRef = usageDoc ? db.collection('coupons').doc(String(usageDoc.data().couponId)) : null;
                const couponSnap = couponRef ? await tx.get(couponRef) : null;
                for (let i = 0; i < items.length; i++) {
                    const pSnap = prodSnaps[i];
                    if (pSnap.exists && pSnap.data()?.stockEnabled) {
                        const nextStock = Number(pSnap.data()?.stockCount ?? 0) + Number(items[i].quantity || 0);
                        tx.update(pSnap.ref, {
                            stockCount: nextStock,
                            available: true,
                            updatedAt: firestore_1.FieldValue.serverTimestamp(),
                        });
                    }
                }
                if (usageDoc && couponRef && couponSnap?.exists) {
                    tx.update(usageDoc.ref, {
                        status: 'restored',
                        updatedAt: firestore_1.FieldValue.serverTimestamp(),
                    });
                    tx.update(couponRef, {
                        usedCount: Math.max(0, Number(couponSnap.data()?.usedCount || 0) - 1),
                        updatedAt: firestore_1.FieldValue.serverTimestamp(),
                    });
                }
                const reason = 'Pagamento Pix não confirmado dentro do prazo configurado.';
                const history = Array.isArray(cur.statusHistory) ? cur.statusHistory : [];
                tx.update(orderDoc.ref, {
                    paymentStatus: 'nao_pago',
                    status: 'CANCELADO',
                    cancelReason: reason,
                    statusHistory: [
                        ...history,
                        { status: 'CANCELADO', at: now, by: 'system', byUid: 'system', byName: 'Sistema Pix', note: reason },
                    ],
                    updatedAt: firestore_1.FieldValue.serverTimestamp(),
                });
            }
            else {
                tx.update(orderDoc.ref, {
                    paymentStatus: 'nao_pago',
                    updatedAt: firestore_1.FieldValue.serverTimestamp(),
                });
            }
            const logRef = db.collection('auditLogs').doc();
            tx.set(logRef, {
                id: logRef.id,
                actorUid: 'system',
                actorName: 'Agendador Pix',
                storeId: cur.storeId,
                action: timeoutAction === 'auto_cancel' ? 'PIX_EXPIRED_AUTO_CANCEL' : 'PIX_EXPIRED_FLAGGED',
                targetPath: `orders/${cur.id}`,
                details: `Prazo do Pix expirado no pedido #${cur.orderNumber}`,
                before: { paymentStatus: cur.paymentStatus, status: cur.status },
                after: { paymentStatus: 'nao_pago', status: timeoutAction === 'auto_cancel' ? 'CANCELADO' : cur.status },
                createdAt: firestore_1.FieldValue.serverTimestamp(),
            });
        });
    }
});
// =========================================================================
// FASE 7: SERVER-SIDE FCM PUSH NOTIFICATIONS, LGPD CLEANUP & DYNAMIC OG SEO
// =========================================================================
async function sendPushToUser(params) {
    const { uid, eventType, title, body, url, tag, highPriority, extraData } = params;
    if (!uid || uid.startsWith('guest_') || uid.startsWith('manual_'))
        return 0;
    // Respect user notification preferences (opt-out per event type)
    const prefsSnap = await db.collection('users').doc(uid).collection('notificationPrefs').doc('default').get();
    if (prefsSnap.exists) {
        const prefs = prefsSnap.data();
        if (prefs.enabled === false)
            return 0;
        if (prefs.events && prefs.events[eventType] === false)
            return 0;
    }
    const tokensSnap = await db.collection('users').doc(uid).collection('fcmTokens').limit(10).get();
    if (tokensSnap.empty)
        return 0;
    const tokens = tokensSnap.docs
        .map((d) => ({ ref: d.ref, token: String(d.data().token || '') }))
        .filter((t) => t.token.length > 20);
    if (tokens.length === 0)
        return 0;
    const messaging = (0, messaging_1.getMessaging)();
    const response = await messaging.sendEachForMulticast({
        tokens: tokens.map((t) => t.token),
        notification: { title, body },
        data: {
            eventType,
            url,
            tag,
            ...(extraData || {}),
        },
        webpush: {
            headers: {
                Urgency: highPriority ? 'high' : 'normal',
                TTL: highPriority ? '60' : '3600',
            },
            fcmOptions: {
                link: url,
            },
        },
        android: {
            priority: highPriority ? 'high' : 'normal',
        },
    });
    // Automatically prune invalid/expired tokens
    const pruneBatch = db.batch();
    let pruned = 0;
    response.responses.forEach((r, idx) => {
        if (!r.success) {
            const code = r.error?.code || '';
            if (code === 'messaging/registration-token-not-registered' ||
                code === 'messaging/invalid-registration-token') {
                pruneBatch.delete(tokens[idx].ref);
                pruned += 1;
            }
        }
    });
    if (pruned > 0) {
        await pruneBatch.commit();
    }
    return response.successCount;
}
async function getStoreRecipientUids(storeId) {
    const uids = new Set();
    const [storeSnap, staffSnap] = await Promise.all([
        db.collection('stores').doc(storeId).get(),
        db.collection('stores').doc(storeId).collection('staff').where('active', '==', true).limit(30).get(),
    ]);
    if (storeSnap.exists && storeSnap.data()?.ownerId) {
        uids.add(String(storeSnap.data().ownerId));
    }
    staffSnap.docs.forEach((d) => {
        const uid = String(d.data().uid || d.id);
        if (uid)
            uids.add(uid);
    });
    return Array.from(uids);
}
async function getMasterRecipientUids() {
    const snap = await db.collection('admins').limit(20).get();
    return snap.docs.map((d) => d.id);
}
exports.onOrderCreatedPush = (0, firestore_2.onDocumentCreated)('orders/{orderId}', async (event) => {
    const order = event.data?.data();
    if (!order)
        return;
    const recipients = await getStoreRecipientUids(String(order.storeId));
    const totalFmt = `R$ ${Number(order.total || 0).toFixed(2).replace('.', ',')}`;
    await Promise.all(recipients.map((uid) => sendPushToUser({
        uid,
        eventType: 'new_order',
        title: `Novo pedido #${order.orderNumber}`,
        body: `${order.customerDisplayName || 'Cliente'} · ${totalFmt}. Toque para aceitar.`,
        url: '/painel/pedidos',
        tag: `order-new-${order.id}`,
        highPriority: true,
        extraData: { orderId: String(order.id), storeId: String(order.storeId) },
    })));
});
exports.onOrderUpdatedPush = (0, firestore_3.onDocumentUpdated)('orders/{orderId}', async (event) => {
    const before = event.data?.before.data();
    const after = event.data?.after.data();
    if (!before || !after)
        return;
    const orderId = event.params.orderId;
    const orderNum = String(after.orderNumber || '');
    const storeName = String(after.storeName || 'Loja');
    const customerId = String(after.customerId || '');
    const customerPhoneHash = typeof after.customerPhoneHash === 'string' ? after.customerPhoneHash : '';
    // 0) When store confirms RECEBIDO -> CONFIRMADO, idempotently release 1 unconfirmed rate-limit slot
    if (before.status === 'RECEBIDO' && after.status === 'CONFIRMADO' && after.source !== 'manual') {
        const keys = [
            ...(customerId ? [`uid_${customerId}`] : []),
            ...(customerPhoneHash ? [`phone_${customerPhoneHash}`] : []),
        ];
        await Promise.all(keys.map((key) => db
            .runTransaction(async (tx) => {
            const ref = db.collection('orderRateLimits').doc(key);
            const snap = await tx.get(ref);
            if (!snap.exists)
                return;
            const d = snap.data();
            if (d.lastReleasedOrderId === orderId)
                return;
            const currentCount = Math.max(0, Number(d.unconfirmedCount || 0));
            if (currentCount <= 0)
                return;
            tx.update(ref, {
                unconfirmedCount: currentCount - 1,
                lastReleasedOrderId: orderId,
                updatedAt: firestore_1.FieldValue.serverTimestamp(),
            });
        })
            .catch(() => { })));
    }
    // 1) Customer signalled Pix proof sent -> notify Store
    if (!before.pixProofNotifiedAt && after.pixProofNotifiedAt) {
        const recipients = await getStoreRecipientUids(String(after.storeId));
        await Promise.all(recipients.map((uid) => sendPushToUser({
            uid,
            eventType: 'pix_proof',
            title: `Comprovante Pix enviado (#${orderNum})`,
            body: `${after.customerDisplayName || 'Cliente'} avisou envio no WhatsApp. Confira e confirme.`,
            url: '/painel/pedidos',
            tag: `pix-proof-${orderId}`,
            highPriority: true,
        })));
    }
    // 2) Store confirmed Pix payment -> notify Customer
    if (before.paymentStatus !== 'pago' && after.paymentStatus === 'pago') {
        await sendPushToUser({
            uid: customerId,
            eventType: 'payment_confirmed',
            title: `Pix confirmado — Pedido #${orderNum}`,
            body: `${storeName} confirmou seu Pix e liberou o pedido!`,
            url: `/pedido/${orderId}`,
            tag: `pix-paid-${orderId}`,
        });
    }
    // 3) No courier found -> notify Store
    if (before.dispatchStatus !== 'SEM_ENTREGADOR' && after.dispatchStatus === 'SEM_ENTREGADOR') {
        const recipients = await getStoreRecipientUids(String(after.storeId));
        await Promise.all(recipients.map((uid) => sendPushToUser({
            uid,
            eventType: 'order_no_courier',
            title: `Pedido #${orderNum} sem entregador`,
            body: 'Nenhum entregador aceitou na fila. Atribua manualmente no painel.',
            url: '/painel/pedidos',
            tag: `no-courier-${orderId}`,
            highPriority: true,
        })));
    }
    // 4) Courier went offline mid-delivery -> notify Store
    if (!before.courierOfflineAlert && after.courierOfflineAlert) {
        const recipients = await getStoreRecipientUids(String(after.storeId));
        await Promise.all(recipients.map((uid) => sendPushToUser({
            uid,
            eventType: 'order_no_courier',
            title: `Alerta de entregador (#${orderNum})`,
            body: 'Entregador sem sinal durante a rota. Acompanhe no painel.',
            url: '/painel/pedidos',
            tag: `courier-offline-${orderId}`,
            highPriority: true,
        })));
    }
    // 5) Courier arrived at customer address -> notify Customer
    if (before.deliveryStage !== 'CHEGUEI_CLIENTE' && after.deliveryStage === 'CHEGUEI_CLIENTE') {
        await sendPushToUser({
            uid: customerId,
            eventType: 'order_arrived',
            title: `Entregador chegou! (#${orderNum})`,
            body: 'Seu pedido está na porta. Tenha o código de entrega em mãos.',
            url: `/pedido/${orderId}`,
            tag: `order-arrived-${orderId}`,
            highPriority: true,
        });
    }
    // 6) Status transitions -> notify Customer
    if (before.status !== after.status) {
        const statusMap = {
            CONFIRMADO: {
                eventType: 'order_confirmed',
                title: `Pedido #${orderNum} confirmado!`,
                body: `${storeName} aceitou seu pedido e vai iniciar o preparo.`,
            },
            PRONTO: {
                eventType: 'order_confirmed',
                title: `Pedido #${orderNum} pronto!`,
                body: after.deliveryType === 'pickup'
                    ? `Seu pedido já pode ser retirado no balcão de ${storeName}.`
                    : `Seu pedido está pronto e aguardando coleta do entregador.`,
            },
            SAIU_PARA_ENTREGA: {
                eventType: 'out_for_delivery',
                title: `Saiu para entrega (#${orderNum})`,
                body: `${after.courierName || 'Entregador'} está a caminho. Acompanhe ao vivo!`,
            },
            ENTREGUE: {
                eventType: 'order_arrived',
                title: `Pedido #${orderNum} entregue`,
                body: `Bom apetite! Avalie sua experiência em ${storeName}.`,
            },
            CANCELADO: {
                eventType: 'order_cancelled',
                title: `Pedido #${orderNum} cancelado`,
                body: after.cancelReason ? `Motivo: ${String(after.cancelReason).slice(0, 90)}` : 'Veja detalhes no pedido.',
            },
        };
        const cfg = statusMap[String(after.status)];
        if (cfg) {
            await sendPushToUser({
                uid: customerId,
                eventType: cfg.eventType,
                title: cfg.title,
                body: cfg.body,
                url: `/pedido/${orderId}`,
                tag: `order-status-${orderId}-${after.status}`,
            });
        }
    }
});
exports.onDispatchOfferCreatedPush = (0, firestore_2.onDocumentCreated)('dispatchOffers/{offerId}', async (event) => {
    const offer = event.data?.data();
    if (!offer || offer.status !== 'PENDENTE')
        return;
    const payoutFmt = `R$ ${Number(offer.payoutAmount || 0).toFixed(2).replace('.', ',')}`;
    await sendPushToUser({
        uid: String(offer.courierId),
        eventType: 'new_offer',
        title: `Nova entrega disponível (${payoutFmt})`,
        body: `${offer.storeName || 'Loja'} · ${offer.deliveryNeighborhood || 'Entrega'}. Aceite antes de expirar!`,
        url: '/entregador',
        tag: `offer-${event.params.offerId}`,
        highPriority: true,
        extraData: {
            offerId: event.params.offerId,
            orderId: String(offer.orderId || ''),
        },
    });
});
exports.onStoreCreatedPush = (0, firestore_2.onDocumentCreated)('stores/{storeId}', async (event) => {
    const store = event.data?.data();
    if (!store)
        return;
    const masters = await getMasterRecipientUids();
    await Promise.all(masters.map((uid) => sendPushToUser({
        uid,
        eventType: 'store_pending',
        title: 'Nova loja cadastrada',
        body: `${store.name} (/r/${store.slug}) entrou na plataforma.`,
        url: '/master',
        tag: `store-new-${event.params.storeId}`,
    })));
});
exports.onSupportTicketCreatedPush = (0, firestore_2.onDocumentCreated)('supportTickets/{ticketId}', async (event) => {
    const ticket = event.data?.data();
    if (!ticket)
        return;
    const masters = await getMasterRecipientUids();
    await Promise.all(masters.map((uid) => sendPushToUser({
        uid,
        eventType: 'support_ticket',
        title: 'Novo chamado de suporte',
        body: `${ticket.title || 'Ocorrência'} (${ticket.reporterName || 'Usuário'})`,
        url: '/master',
        tag: `ticket-${event.params.ticketId}`,
        highPriority: ticket.priority === 'alta',
    })));
});
exports.onPlatformInvoiceUpdatedPush = (0, firestore_3.onDocumentUpdated)('platformInvoices/{invoiceId}', async (event) => {
    const before = event.data?.before.data();
    const after = event.data?.after.data();
    if (!before || !after)
        return;
    const periodLabel = String(after.periodKey || after.monthRef || '');
    if (!before.proofNotifiedAt && after.proofNotifiedAt) {
        const masters = await getMasterRecipientUids();
        await Promise.all(masters.map((uid) => sendPushToUser({
            uid,
            eventType: 'invoice_status',
            title: `Comprovante de mensalidade (${after.storeName || 'Loja'})`,
            body: `Competência ${periodLabel}. Confira em Assinaturas Master.`,
            url: '/master/financeiro',
            tag: `inv-proof-${event.params.invoiceId}`,
        })));
    }
    if (before.status !== 'vencida' && after.status === 'vencida') {
        const recipients = await getStoreRecipientUids(String(after.storeId));
        await Promise.all(recipients.map((uid) => sendPushToUser({
            uid,
            eventType: 'invoice_status',
            title: 'Fatura da mensalidade vencida',
            body: `Regularize sua mensalidade (${periodLabel}) via Pix para evitar o bloqueio da loja.`,
            url: '/painel/assinatura',
            tag: `inv-overdue-${event.params.invoiceId}`,
        })));
    }
    if (before.status !== 'paga' && after.status === 'paga') {
        const recipients = await getStoreRecipientUids(String(after.storeId));
        await Promise.all(recipients.map((uid) => sendPushToUser({
            uid,
            eventType: 'invoice_status',
            title: 'Pagamento da mensalidade confirmado',
            body: `Sua fatura (${periodLabel}) foi confirmada e sua loja está 100% liberada.`,
            url: '/painel/assinatura',
            tag: `inv-paid-${event.params.invoiceId}`,
        })));
    }
});
/**
 * Scheduled monthly subscription invoice generator (idempotent per storeId + YYYYMM).
 * Generates flat monthly invoices respecting trial, custom price (with expiration), exemption/courtesy, and billingStartDate.
 */
exports.generateMonthlySubscriptionInvoices = (0, scheduler_1.onSchedule)('every day 06:00', async () => {
    const now = new Date();
    const nowMs = now.getTime();
    const periodKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const [cfgSnap, storesSnap] = await Promise.all([
        db.doc('platformConfig/global').get(),
        db.collection('stores').limit(500).get(),
    ]);
    const cfgData = cfgSnap.exists ? cfgSnap.data() || {} : {};
    const defaultFeeCents = typeof cfgData.mensalidadeCentavos === 'number'
        ? Math.max(0, Math.round(cfgData.mensalidadeCentavos))
        : DEFAULT_MENSALIDADE_CENTAVOS;
    for (const storeDoc of storesSnap.docs) {
        const store = storeDoc.data() || {};
        const storeId = storeDoc.id;
        const invoiceId = `inv_${storeId}_${periodKey.replace('-', '')}`;
        const invoiceRef = db.collection('platformInvoices').doc(invoiceId);
        const existing = await invoiceRef.get();
        if (existing.exists)
            continue;
        const sub = store.subscription || {};
        const billingStartDate = typeof sub.billingStartDate === 'string' ? sub.billingStartDate : '';
        if (billingStartDate) {
            const startMs = new Date(`${billingStartDate}T00:00:00`).getTime();
            if (Number.isFinite(startMs) && startMs > nowMs)
                continue;
        }
        const billingDayRaw = typeof sub.billingDay === 'number' ? Math.round(sub.billingDay) : 10;
        const billingDay = Math.min(28, Math.max(1, billingDayRaw));
        const dueDate = `${periodKey}-${String(billingDay).padStart(2, '0')}`;
        const dueAt = new Date(`${dueDate}T23:59:59`).getTime();
        const isExempt = Boolean(sub.isExempt || store.subscriptionStatus === 'exempt');
        const trialEndsAt = typeof sub.trialEndsAt === 'number'
            ? sub.trialEndsAt
            : typeof store.trialEndsAt === 'number'
                ? store.trialEndsAt
                : 0;
        const inTrial = trialEndsAt > nowMs;
        let amountCents = defaultFeeCents;
        let status = 'aberta';
        let priceLabel = 'Mensalidade padrão';
        let exemptReason;
        if (isExempt) {
            amountCents = 0;
            status = 'isenta';
            exemptReason = String(sub.exemptReason || 'Isenção / cortesia');
            priceLabel = `Isenta (${exemptReason})`;
        }
        else if (inTrial) {
            amountCents = 0;
            status = 'isenta';
            exemptReason = `Período de teste grátis (${DEFAULT_TRIAL_DAYS} dias)`;
            priceLabel = 'Período de teste grátis';
        }
        else if (typeof sub.customPriceCents === 'number' &&
            sub.customPriceCents >= 0 &&
            (typeof sub.customPriceEndsAt !== 'number' || sub.customPriceEndsAt > nowMs)) {
            amountCents = Math.round(sub.customPriceCents);
            status = amountCents === 0 ? 'isenta' : 'aberta';
            priceLabel = String(sub.customPriceLabel || 'Preço personalizado');
            if (status === 'isenta')
                exemptReason = priceLabel;
        }
        else if (defaultFeeCents === 0) {
            status = 'isenta';
            exemptReason = 'Mensalidade zerada';
        }
        await invoiceRef.set({
            id: invoiceId,
            storeId,
            storeName: String(store.name || 'Loja'),
            periodKey,
            amountCents,
            monthlyFeeCents: amountCents,
            commissionCents: 0,
            fixedFeesCents: 0,
            platformSubsidyCents: 0,
            totalDueCents: amountCents,
            priceLabel,
            ...(exemptReason ? { exemptReason } : {}),
            dueDate,
            dueAt,
            status,
            createdAt: firestore_1.FieldValue.serverTimestamp(),
            updatedAt: firestore_1.FieldValue.serverTimestamp(),
        });
        if (status === 'aberta' && amountCents > 0) {
            const recipients = await getStoreRecipientUids(storeId);
            await Promise.all(recipients.map((uid) => sendPushToUser({
                uid,
                eventType: 'invoice_status',
                title: `Nova fatura de mensalidade (${periodKey})`,
                body: `Valor R$ ${(amountCents / 100).toFixed(2).replace('.', ',')} · Vencimento ${dueDate}. Pague via Pix em /painel/assinatura.`,
                url: '/painel/assinatura',
                tag: `inv-open-${invoiceId}`,
            })));
        }
    }
});
/**
 * Daily automated delinquency ruler:
 * - Sends reminder push before due date & on due date.
 * - Marks overdue invoices as 'vencida'.
 * - Moves stores to 'grace_period' (with pre-block warning) and 'blocked' after delinquencyBlockDays.
 * - Exempt / trial stores are never blocked.
 */
exports.runDailyDelinquencyRuler = (0, scheduler_1.onSchedule)('every day 08:00', async () => {
    const nowMs = Date.now();
    const [cfgSnap, storesSnap, openInvSnap] = await Promise.all([
        db.doc('platformConfig/global').get(),
        db.collection('stores').limit(500).get(),
        db.collection('platformInvoices').where('status', 'in', ['aberta', 'vencida']).limit(500).get(),
    ]);
    const cfgData = cfgSnap.exists ? cfgSnap.data() || {} : {};
    const notifyBeforeDays = typeof cfgData.delinquencyNotifyBeforeDays === 'number'
        ? Math.max(0, Math.round(cfgData.delinquencyNotifyBeforeDays))
        : 3;
    const graceDays = typeof cfgData.delinquencyGraceDays === 'number'
        ? Math.max(1, Math.round(cfgData.delinquencyGraceDays))
        : 5;
    const blockDays = typeof cfgData.delinquencyBlockDays === 'number'
        ? Math.max(graceDays + 1, Math.round(cfgData.delinquencyBlockDays))
        : 10;
    const invoicesByStore = new Map();
    for (const invDoc of openInvSnap.docs) {
        const inv = invDoc.data();
        const sid = String(inv.storeId || '');
        if (!sid)
            continue;
        const list = invoicesByStore.get(sid) || [];
        list.push(invDoc);
        invoicesByStore.set(sid, list);
    }
    for (const storeDoc of storesSnap.docs) {
        const store = storeDoc.data() || {};
        const storeId = storeDoc.id;
        const sub = store.subscription || {};
        const isExempt = Boolean(sub.isExempt || store.subscriptionStatus === 'exempt');
        const trialEndsAt = typeof sub.trialEndsAt === 'number'
            ? sub.trialEndsAt
            : typeof store.trialEndsAt === 'number'
                ? store.trialEndsAt
                : 0;
        const inTrial = trialEndsAt > nowMs;
        if (isExempt || inTrial)
            continue;
        const storeInvoices = invoicesByStore.get(storeId) || [];
        if (storeInvoices.length === 0)
            continue;
        let maxOverdueDays = 0;
        for (const invDoc of storeInvoices) {
            const inv = invDoc.data();
            const dueAt = typeof inv.dueAt === 'number' ? inv.dueAt : 0;
            if (!dueAt)
                continue;
            if (dueAt < nowMs) {
                const overdue = Math.max(1, Math.floor((nowMs - dueAt) / DAY_MS));
                if (overdue > maxOverdueDays)
                    maxOverdueDays = overdue;
                if (inv.status === 'aberta') {
                    await invDoc.ref.update({
                        status: 'vencida',
                        updatedAt: firestore_1.FieldValue.serverTimestamp(),
                    });
                }
            }
            else {
                const daysUntilDue = Math.ceil((dueAt - nowMs) / DAY_MS);
                if (daysUntilDue === notifyBeforeDays || daysUntilDue === 0) {
                    const recipients = await getStoreRecipientUids(storeId);
                    await Promise.all(recipients.map((uid) => sendPushToUser({
                        uid,
                        eventType: 'invoice_status',
                        title: daysUntilDue === 0
                            ? 'Sua mensalidade vence hoje'
                            : `Sua mensalidade vence em ${daysUntilDue} dia(s)`,
                        body: `Competência ${inv.periodKey || ''}. Acesse /painel/assinatura para pagar via Pix.`,
                        url: '/painel/assinatura',
                        tag: `inv-remind-${invDoc.id}-${daysUntilDue}`,
                    })));
                }
            }
        }
        if (maxOverdueDays === 0)
            continue;
        const nextSubStatus = maxOverdueDays >= blockDays ? 'blocked' : 'grace_period';
        const currentSubStatus = String(store.subscriptionStatus || 'active');
        if (currentSubStatus !== nextSubStatus || store.overdueDays !== maxOverdueDays) {
            await storeDoc.ref.update({
                subscriptionStatus: nextSubStatus,
                overdueDays: maxOverdueDays,
                ...(nextSubStatus === 'blocked' ? { status: 'blocked', isOpen: false } : {}),
                updatedAt: firestore_1.FieldValue.serverTimestamp(),
            });
            if (currentSubStatus !== nextSubStatus) {
                const auditRef = db.collection('auditLogs').doc();
                await auditRef.set({
                    id: auditRef.id,
                    actorUid: 'system_delinquency_ruler',
                    actorName: 'Régua Automática',
                    action: 'DELINQUENCY_RULER_APPLIED',
                    targetCollection: 'stores',
                    targetId: storeId,
                    storeId,
                    details: `Loja ${store.name || storeId}: ${currentSubStatus} -> ${nextSubStatus} (${maxOverdueDays} dia(s) de atraso).`,
                    createdAt: firestore_1.FieldValue.serverTimestamp(),
                });
            }
            if (nextSubStatus === 'blocked' || maxOverdueDays === Math.max(1, blockDays - 2)) {
                const recipients = await getStoreRecipientUids(storeId);
                await Promise.all(recipients.map((uid) => sendPushToUser({
                    uid,
                    eventType: 'invoice_status',
                    title: nextSubStatus === 'blocked'
                        ? 'Loja bloqueada por mensalidade em atraso'
                        : 'Aviso pré-bloqueio: regularize sua mensalidade',
                    body: nextSubStatus === 'blocked'
                        ? 'A loja pública foi pausada. Pague via Pix em /painel/assinatura para desbloqueio imediato.'
                        : `Faltam ${Math.max(1, blockDays - maxOverdueDays)} dia(s) para o bloqueio da loja. Regularize em /painel/assinatura.`,
                    url: '/painel/assinatura',
                    tag: `delinquency-${storeId}-${nextSubStatus}`,
                    highPriority: true,
                })));
            }
        }
    }
});
/**
 * Daily LGPD cleanup:
 * 1) Purges courier GPS coordinates from delivered/cancelled orders older than 1 hour.
 * 2) Anonymizes personal customer identifiers on closed orders older than 180 days while keeping financialSnapshot intact.
 */
exports.cleanupLgpdGpsAndAnonymizeOldOrders = (0, scheduler_1.onSchedule)('every 24 hours', async () => {
    const now = Date.now();
    const oneHourAgo = now - 60 * 60 * 1000;
    const retentionCutoff = now - 180 * 24 * 60 * 60 * 1000;
    const closedSnap = await db
        .collection('orders')
        .where('status', 'in', ['ENTREGUE', 'RETIRADO', 'CANCELADO'])
        .limit(200)
        .get();
    const batch = db.batch();
    let updates = 0;
    for (const d of closedSnap.docs) {
        const o = d.data();
        const updatedMs = o.updatedAt?.toMillis ? o.updatedAt.toMillis() : 0;
        if (typeof o.courierLat === 'number' && updatedMs > 0 && updatedMs < oneHourAgo) {
            batch.update(d.ref, {
                courierLat: firestore_1.FieldValue.delete(),
                courierLng: firestore_1.FieldValue.delete(),
                courierLocationUpdatedAt: firestore_1.FieldValue.delete(),
            });
            updates += 1;
        }
        if (!o.lgpdAnonymizedAt && updatedMs > 0 && updatedMs < retentionCutoff) {
            batch.update(d.ref, {
                customerDisplayName: 'Cliente Anonimizado (LGPD)',
                deliverySummary: 'Endereço anonimizado (LGPD)',
                lgpdAnonymizedAt: now,
            });
            batch.delete(d.ref.collection('private').doc('customer'));
            updates += 1;
        }
    }
    if (updates > 0) {
        await batch.commit();
    }
});
function escapeHtmlAttr(str) {
    return str
        .replace(/&/g, '&amp;')
        .replace(/"/g, '&quot;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}
/**
 * Dynamic Open Graph & Schema.org Restaurant renderer for /r/:slug (wired via firebase.json hosting rewrite).
 * Solves SPA social sharing previews on WhatsApp, Instagram, Facebook, Telegram, and search crawlers.
 */
exports.renderStoreMeta = (0, https_1.onRequest)(async (req, res) => {
    const match = req.path.match(/^\/r\/([a-z0-9-]+)\/?$/i);
    const slug = match ? match[1].toLowerCase() : '';
    const host = req.headers['x-forwarded-host'] || req.headers.host || 'entregaja.web.app';
    const proto = req.headers['x-forwarded-proto'] || 'https';
    const origin = `${proto}://${host}`;
    let title = 'EntregaJá · Peça nos melhores restaurantes da cidade';
    let description = 'Cardápio digital completo com Pix direto na loja, dinheiro ou cartão na entrega.';
    let image = `${origin}/pwa-512x512.png`;
    let canonical = `${origin}${req.path}`;
    let jsonLd = {
        '@context': 'https://schema.org',
        '@type': 'WebApplication',
        name: 'EntregaJá',
        url: origin,
    };
    if (slug) {
        try {
            const slugSnap = await db.collection('storeSlugs').doc(slug).get();
            if (slugSnap.exists) {
                const storeId = String(slugSnap.data()?.storeId || '');
                const storeSnap = storeId ? await db.collection('stores').doc(storeId).get() : null;
                if (storeSnap?.exists) {
                    const s = storeSnap.data();
                    const theme = (s.theme || {});
                    const displayName = String(theme.displayName || s.name || 'Loja');
                    title = `${displayName} · Peça online | EntregaJá`;
                    description = String(theme.slogan || s.description || theme.welcomeMessage || `Peça online em ${displayName} pelo EntregaJá.`).slice(0, 160);
                    const rawImg = String(theme.bannerUrl || theme.logoUrl || '/pwa-512x512.png');
                    image = rawImg.startsWith('http') ? rawImg : `${origin}${rawImg.startsWith('/') ? '' : '/'}${rawImg}`;
                    canonical = `${origin}/r/${slug}`;
                    jsonLd = {
                        '@context': 'https://schema.org',
                        '@type': 'Restaurant',
                        name: displayName,
                        description,
                        url: canonical,
                        image,
                        servesCuisine: String(s.category || 'Delivery'),
                        ...(s.address ? { address: { '@type': 'PostalAddress', streetAddress: String(s.address), addressCountry: 'BR' } } : {}),
                        ...(typeof s.rating === 'number'
                            ? { aggregateRating: { '@type': 'AggregateRating', ratingValue: Number(s.rating.toFixed(1)), reviewCount: Math.max(1, Number(s.reviewCount || 1)) } }
                            : {}),
                    };
                }
            }
        }
        catch {
            // Fall back cleanly to platform metadata
        }
    }
    const ua = String(req.headers['user-agent'] || '').toLowerCase();
    const isCrawler = /whatsapp|facebookexternalhit|twitterbot|telegrambot|slackbot|linkedinbot|googlebot|bingbot|discordbot/i.test(ua);
    res.set('Cache-Control', 'public, max-age=300, s-maxage=600');
    res.set('Content-Type', 'text/html; charset=utf-8');
    if (isCrawler) {
        res.status(200).send(`<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtmlAttr(title)}</title>
  <meta name="description" content="${escapeHtmlAttr(description)}" />
  <link rel="canonical" href="${escapeHtmlAttr(canonical)}" />
  <meta property="og:type" content="website" />
  <meta property="og:locale" content="pt_BR" />
  <meta property="og:site_name" content="EntregaJá" />
  <meta property="og:title" content="${escapeHtmlAttr(title)}" />
  <meta property="og:description" content="${escapeHtmlAttr(description)}" />
  <meta property="og:image" content="${escapeHtmlAttr(image)}" />
  <meta property="og:url" content="${escapeHtmlAttr(canonical)}" />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="${escapeHtmlAttr(title)}" />
  <meta name="twitter:description" content="${escapeHtmlAttr(description)}" />
  <meta name="twitter:image" content="${escapeHtmlAttr(image)}" />
  <script type="application/ld+json">${JSON.stringify(jsonLd)}</script>
</head>
<body><h1>${escapeHtmlAttr(title)}</h1><p>${escapeHtmlAttr(description)}</p></body>
</html>`);
        return;
    }
    // For regular browsers, redirect cleanly to the SPA bundle entry with hash-free path preserved via hosting index
    res.redirect(302, `${origin}/?redirect=${encodeURIComponent(req.path)}`);
});
const ENABLE_ORDER_DIAGNOSTICS = process.env?.['ENABLE_ORDER_DIAGNOSTICS'] === 'true';
/**
 * Master-only diagnostic Cloud Function (disabled by default in production unless
 * ENABLE_ORDER_DIAGNOSTICS="true"). Uses service-account credentials against the
 * Firebase Rules REST API (`firebaserules.googleapis.com/v1`) to fetch the PUBLISHED
 * ruleset bound to `FIRESTORE_DATABASE_ID` and run `testRuleset` to report the exact
 * line/column of any denied rule expression.
 */
exports.diagnoseOrderRules = (0, https_1.onCall)({ region: 'southamerica-east1', enforceAppCheck: ENFORCE_APP_CHECK }, async (request) => {
    if (!ENABLE_ORDER_DIAGNOSTICS) {
        throw new https_1.HttpsError('failed-precondition', 'Diagnóstico de regras desativado em produção por padrão (defina ENABLE_ORDER_DIAGNOSTICS=true apenas em ambiente de diagnóstico).');
    }
    if (!request.auth) {
        throw new https_1.HttpsError('unauthenticated', 'Autenticação Master obrigatória.');
    }
    const tokenEmail = String(request.auth.token.email || '');
    const emailVerified = request.auth.token.email_verified === true;
    let isMaster = tokenEmail === BOOTSTRAP_MASTER_EMAIL && emailVerified;
    if (!isMaster) {
        const admSnap = await db.collection('admins').doc(request.auth.uid).get();
        isMaster = admSnap.exists && admSnap.data()?.active !== false;
    }
    if (!isMaster) {
        throw new https_1.HttpsError('permission-denied', 'Apenas usuários Master podem executar o diagnóstico.');
    }
    const payload = (request.data || {});
    const projectId = process.env?.['GCLOUD_PROJECT'] || process.env?.['GCP_PROJECT'] || 'modular-bongo-7m2sj';
    const tokenInfo = await (0, app_1.applicationDefault)().getAccessToken();
    const accessToken = tokenInfo.access_token;
    // 1. Resolve the ACTUAL PUBLISHED release for this named Firestore database
    const releaseName = `projects/${projectId}/releases/cloud.firestore/${FIRESTORE_DATABASE_ID}`;
    const releaseRes = await fetch(`https://firebaserules.googleapis.com/v1/${releaseName}`, {
        headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!releaseRes.ok) {
        return {
            available: false,
            databaseId: FIRESTORE_DATABASE_ID,
            error: `Não foi possível consultar o release publicado (${releaseRes.status}).`,
        };
    }
    const releaseJson = (await releaseRes.json());
    const rulesetName = releaseJson.rulesetName;
    if (!rulesetName) {
        return {
            available: false,
            databaseId: FIRESTORE_DATABASE_ID,
            error: 'Release publicado sem rulesetName associado.',
        };
    }
    const storeId = String(payload.storeId || 'store-brava-burger').replace(/[^a-zA-Z0-9_-]/g, '');
    const orderSource = payload.orderSource === 'manual' ? 'manual' : 'web';
    const customerId = String(payload.customerId || request.auth.uid).replace(/[^a-zA-Z0-9_-]/g, '');
    const testOrderId = 'diag_rules_api_ord';
    const testKey = 'diag_rules_api_key';
    const authContext = {
        uid: request.auth.uid,
        token: {
            sub: request.auth.uid,
            ...(tokenEmail ? { email: tokenEmail } : {}),
            ...(emailVerified ? { email_verified: true } : {}),
        },
    };
    const testCases = [
        {
            stepId: 'isolated_order',
            path: `/databases/${FIRESTORE_DATABASE_ID}/documents/orders/${testOrderId}`,
            operation: 'create',
            resource: {
                id: testOrderId,
                orderNumber: '0001',
                storeId,
                storeName: 'Diag Store',
                storeSlug: 'diag-store',
                storeWhatsapp: '5511999990000',
                customerId,
                customerDisplayName: 'Diag Customer',
                status: 'RECEBIDO',
                statusHistory: [{ status: 'RECEBIDO', at: 1700000000000 }],
                items: [{ productId: 'prod_diag', quantity: 1, unitPrice: 10, lineTotal: 10 }],
                deliveryType: 'pickup',
                source: orderSource,
                subtotal: 10,
                deliveryFee: 0,
                discount: 0,
                total: 10,
                paymentMethod: 'DINHEIRO',
                paymentStatus: 'pending',
                idempotencyKey: testKey,
            },
        },
        {
            stepId: 'isolated_private',
            path: `/databases/${FIRESTORE_DATABASE_ID}/documents/orders/${testOrderId}/private/customer`,
            operation: 'create',
            resource: {
                orderId: testOrderId,
                storeId,
                customerId,
                customerName: 'Diag Customer',
                customerPhone: '(11) 99999-0000',
            },
        },
        {
            stepId: 'isolated_idempotency',
            path: `/databases/${FIRESTORE_DATABASE_ID}/documents/orderIdempotency/${testKey}`,
            operation: 'create',
            resource: {
                key: testKey,
                orderId: testOrderId,
                customerId,
            },
        },
        {
            stepId: 'isolated_counter',
            path: `/databases/${FIRESTORE_DATABASE_ID}/documents/storeCounters/${storeId}`,
            operation: 'create',
            resource: {
                storeId,
                nextOrderNumber: 1,
            },
        },
    ];
    const testRes = await fetch(`https://firebaserules.googleapis.com/v1/${rulesetName}:test`, {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify({
            testSuite: {
                testCases: testCases.map((tc) => ({
                    expectation: 'ALLOW',
                    request: {
                        auth: authContext,
                        method: tc.operation,
                        path: tc.path,
                        resource: { data: tc.resource },
                    },
                    expressionReportLevel: 'SHORT',
                    pathEncoding: 'PLAIN',
                })),
            },
        }),
    });
    if (!testRes.ok) {
        return {
            available: false,
            rulesetName,
            releaseUpdateTime: releaseJson.updateTime,
            databaseId: FIRESTORE_DATABASE_ID,
            error: `firebaserules testRuleset retornou HTTP ${testRes.status}.`,
        };
    }
    const testJson = (await testRes.json());
    const steps = testCases.map((tc, idx) => {
        const tr = testJson.testResults?.[idx];
        const failedVisit = tr?.visitedExpressions?.find((v) => v.value === false);
        const pos = tr?.errorPosition || failedVisit?.sourcePosition;
        return {
            stepId: tc.stepId,
            path: tc.path.replace(`/databases/${FIRESTORE_DATABASE_ID}/documents/`, ''),
            operation: tc.operation,
            state: tr?.state === 'SUCCESS' ? 'ALLOW' : 'DENY',
            ...(pos?.line ? { exactLine: pos.line } : {}),
            ...(pos?.column ? { exactColumn: pos.column } : {}),
            ...(tr?.debugMessages && tr.debugMessages.length > 0
                ? { debugMessages: tr.debugMessages }
                : {}),
        };
    });
    return {
        available: true,
        rulesetName,
        releaseUpdateTime: releaseJson.updateTime,
        databaseId: FIRESTORE_DATABASE_ID,
        steps,
    };
});
//# sourceMappingURL=index.js.map