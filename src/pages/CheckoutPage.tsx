import React, { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import {
  ArrowLeft,
  BookmarkPlus,
  CalendarClock,
  Check,
  CheckCircle2,
  Copy,
  CreditCard,
  MapPin,
  MessageCircle,
  ShoppingBag,
  Store as StoreIcon,
  Tag,
  Truck,
  User,
  X,
} from 'lucide-react';
const AddressMapPicker = lazy(() =>
  import('../components/AddressMapPicker').then((m) => ({ default: m.AddressMapPicker }))
);
import { PixManualPaymentCard } from '../components/PixManualPaymentCard';
import { TechnicalErrorDetails } from '../components/TechnicalErrorDetails';
import { useAuth } from '../contexts/AuthContext';
import { useCart } from '../contexts/CartContext';
import { useCity } from '../contexts/CityContext';
import { doesStoreServeCity, findCityByNameAndState } from '../lib/cities';
import {
  listAvailableActiveCoupons,
  validateCouponRealtime,
} from '../lib/couponService';
import {
  calculateDeliveryFee,
  estimateFallbackRouteKm,
  estimateRouteDistanceKm,
  getAvailableScheduleSlots,
  isStoreCurrentlyOpen,
  resolveEffectiveStoreRadiusKm,
} from '../lib/deliveryCalc';
import { getDevE2EData } from '../lib/e2eHarness';
import { db } from '../lib/firebase';
import { centsToReais, formatCentsBRL, reaisToCents } from '../lib/money';
import { createOrder, CreateOrderResult, generateIdempotencyKey } from '../lib/orderService';
import {
  buildPermissionDiagnostic,
  extractPermissionDiagnostic,
  isPermissionDeniedError,
  PermissionErrorDiagnostic,
} from '../lib/permissionDiagnostics';
import { isStorePixActive, PAYMENT_METHOD_LABELS } from '../lib/pixPaymentService';
import { PricedLineItemInput } from '../lib/pricingEngine';
import {
  formatCEP,
  formatCurrencyBRL,
  formatPhoneBR,
  isValidCEP,
  isValidPhoneBR,
  sanitizeText,
} from '../lib/validators';
import { buildWhatsAppLink, renderWhatsAppOrderMessage } from '../lib/whatsapp';
import {
  Coupon,
  CustomerAddress,
  DeliveryType,
  OrderAddressSnapshot,
  OrderFinancialSnapshot,
  PaymentMethod,
  Product,
  Store,
} from '../types/domain';

type CheckoutStep = 1 | 2 | 3 | 4;

export function CheckoutPage() {
  const { firebaseUser, profile, privateInfo, guestSession, loginAsGuest, effectiveRole, isMaster } =
    useAuth();
  const { store: cartStore, items, subtotal, clearCart } = useCart();
  const { selectedCity } = useCity();
  const isPermanentAccount = Boolean(firebaseUser && !firebaseUser.isAnonymous);

  const [liveStore, setLiveStore] = useState<Store | null>(null);
  const [loadingStore, setLoadingStore] = useState(true);
  const [step, setStep] = useState<CheckoutStep>(1);

  // Step 1: Identification
  const [customerName, setCustomerName] = useState(
    profile?.displayName || guestSession?.name || ''
  );
  const [customerPhone, setCustomerPhone] = useState(
    privateInfo?.phone || guestSession?.phone || ''
  );

  // Step 2: Delivery & Schedule
  const [deliveryType, setDeliveryType] = useState<DeliveryType>('delivery');
  const [savedAddresses, setSavedAddresses] = useState<CustomerAddress[]>([]);
  const [saveAddressChecked, setSaveAddressChecked] = useState(false);
  const [addressLabel, setAddressLabel] = useState('Casa');
  const [cep, setCep] = useState('');
  const [loadingCep, setLoadingCep] = useState(false);
  const [street, setStreet] = useState('');
  const [number, setNumber] = useState('');
  const [complement, setComplement] = useState('');
  const [neighborhood, setNeighborhood] = useState('');
  const [city, setCity] = useState(selectedCity.city);
  const [stateUf, setStateUf] = useState(selectedCity.state);
  const [addressCityId, setAddressCityId] = useState<string>(selectedCity.cityId);
  const [reference, setReference] = useState('');
  const [lat, setLat] = useState<number | undefined>(selectedCity.lat ?? -23.561414);
  const [lng, setLng] = useState<number | undefined>(selectedCity.lng ?? -46.655881);

  const [scheduleEnabled, setScheduleEnabled] = useState(false);
  const [scheduledFor, setScheduledFor] = useState('');

  // Step 3: Payment & Coupon (strictly PIX_MANUAL, DINHEIRO, CARTAO_NA_ENTREGA)
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('PIX_MANUAL');
  const [changeFor, setChangeFor] = useState('');
  const [couponCode, setCouponCode] = useState('');
  const [appliedCouponCode, setAppliedCouponCode] = useState('');
  const [availableCoupons, setAvailableCoupons] = useState<Coupon[]>([]);
  const [storeProductsMap, setStoreProductsMap] = useState<Record<string, Product>>({});
  const [validatingCoupon, setValidatingCoupon] = useState(false);
  const [couponError, setCouponError] = useState('');
  const [couponNotice, setCouponNotice] = useState('');
  const [pricingSnapshot, setPricingSnapshot] = useState<OrderFinancialSnapshot | null>(null);

  // Step 4: Review & Submission
  const [generalNotes, setGeneralNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [submitDiagnostic, setSubmitDiagnostic] = useState<PermissionErrorDiagnostic | null>(null);
  const [idempotencyKey] = useState(() => generateIdempotencyKey());

  // Confirmed order + WhatsApp screen
  const [confirmed, setConfirmed] = useState<{
    result: CreateOrderResult;
    whatsappMessage: string;
    whatsappUrl: string;
  } | null>(null);
  const [copiedMsg, setCopiedMsg] = useState(false);

  // Sync user data if loaded asynchronously
  useEffect(() => {
    if (profile?.displayName && !customerName) setCustomerName(profile.displayName);
    if (privateInfo?.phone && !customerPhone) setCustomerPhone(formatPhoneBR(privateInfo.phone));
  }, [profile, privateInfo, customerName, customerPhone]);

  // Load live store & saved addresses
  useEffect(() => {
    let active = true;
    async function load() {
      if (!cartStore?.storeId) {
        setLoadingStore(false);
        return;
      }
      setLoadingStore(true);
      try {
        const devFixture = getDevE2EData();
        if (devFixture?.stores) {
          const matched = devFixture.stores.find((s) => s.id === cartStore.storeId);
          if (matched && active) {
            setLiveStore(matched);
            if (!doesStoreServeCity(matched, selectedCity.cityId) && matched.deliveryConfig?.pickupEnabled !== false) {
              setDeliveryType('pickup');
            }
            if (typeof matched.lat === 'number' && typeof matched.lng === 'number') {
              setLat(matched.lat);
              setLng(matched.lng);
            }
          }
          if (active) setLoadingStore(false);
          return;
        }

        const [snap, prodSnap, activeCoupons] = await Promise.all([
          getDoc(doc(db, 'stores', cartStore.storeId)).catch((err) => {
            if (import.meta.env.DEV) {
              console.error('[CheckoutDebug][DENIED]', {
                step: 'checkout_load_store',
                operation: 'get',
                path: `stores/${cartStore.storeId}`,
                error: err,
              });
            }
            throw err;
          }),
          getDocs(
            query(
              collection(db, 'stores', cartStore.storeId, 'products'),
              where('available', '==', true),
              limit(120)
            )
          ).catch((err) => {
            if (import.meta.env.DEV) {
              console.error('[CheckoutDebug][DENIED]', {
                step: 'checkout_load_products',
                operation: 'list',
                path: `stores/${cartStore.storeId}/products?available=true`,
                error: err,
              });
            }
            return null;
          }),
          listAvailableActiveCoupons(cartStore.storeId).catch((err) => {
            if (import.meta.env.DEV) {
              console.error('[CheckoutDebug][DENIED]', {
                step: 'checkout_load_coupons',
                operation: 'list',
                path: `coupons?active=true`,
                error: err,
              });
            }
            return [];
          }),
        ]);
        if (snap.exists() && active) {
          const s = snap.data() as Store;
          setLiveStore(s);
          const pixEnabled = isStorePixActive(s);
          const cashEnabled = s.paymentConfig?.acceptCash !== false;
          const cardEnabled = s.paymentConfig?.acceptCardOnDelivery !== false;
          if (pixEnabled) setPaymentMethod('PIX_MANUAL');
          else if (cashEnabled) setPaymentMethod('DINHEIRO');
          else if (cardEnabled) setPaymentMethod('CARTAO_NA_ENTREGA');
          const openState = isStoreCurrentlyOpen(s);
          if (!openState.open && s.allowScheduledOrders) {
            setScheduleEnabled(true);
          }
          if (!doesStoreServeCity(s, selectedCity.cityId) && s.deliveryConfig?.pickupEnabled !== false) {
            setDeliveryType('pickup');
          }
          if (typeof s.lat === 'number' && typeof s.lng === 'number') {
            setLat(s.lat);
            setLng(s.lng);
          }
        }
        if (prodSnap && active) {
          const map: Record<string, Product> = {};
          prodSnap.docs.forEach((d) => {
            const p = d.data() as Product;
            map[p.id] = p;
          });
          setStoreProductsMap(map);
        }
        if (active) {
          setAvailableCoupons(activeCoupons);
        }
        if (isPermanentAccount && firebaseUser) {
          try {
            const addrSnap = await getDocs(
              query(collection(db, 'users', firebaseUser.uid, 'addresses'), limit(10))
            );
            if (active) {
              setSavedAddresses(addrSnap.docs.map((d) => d.data() as CustomerAddress));
            }
          } catch (err) {
            if (import.meta.env.DEV) {
              console.error('[CheckoutDebug][DENIED]', {
                step: 'checkout_load_addresses',
                operation: 'list',
                path: `users/${firebaseUser.uid}/addresses`,
                error: err,
              });
            }
          }
        }
      } finally {
        if (active) setLoadingStore(false);
      }
    }
    load();

    // Real-time store coverage listener so open carts revalidate immediately if the store changes radiusKm or servedCityIds
    let unsubStore: (() => void) | null = null;
    if (cartStore?.storeId && !getDevE2EData()?.stores) {
      unsubStore = onSnapshot(
        doc(db, 'stores', cartStore.storeId),
        (snap) => {
          if (!active || !snap.exists()) return;
          const updatedStore = snap.data() as Store;
          setLiveStore((prev) => {
            if (
              prev &&
              resolveEffectiveStoreRadiusKm(prev) !== resolveEffectiveStoreRadiusKm(updatedStore)
            ) {
              setSubmitError(
                `A loja atualizou seu raio de entrega para até ${resolveEffectiveStoreRadiusKm(updatedStore)} km. Confira seu endereço antes de finalizar.`
              );
            }
            return updatedStore;
          });
        },
        () => {
          // Ignore snapshot listener transient errors
        }
      );
    }

    return () => {
      active = false;
      unsubStore?.();
    };
  }, [cartStore?.storeId, firebaseUser, isPermanentAccount]);

  const scheduleSlots = useMemo(
    () => (liveStore ? getAvailableScheduleSlots(liveStore) : []),
    [liveStore]
  );

  useEffect(() => {
    if (scheduleEnabled && !scheduledFor && scheduleSlots.length > 0) {
      setScheduledFor(scheduleSlots[0].value);
    }
  }, [scheduleEnabled, scheduledFor, scheduleSlots]);

  const addressSnapshot: OrderAddressSnapshot = useMemo(() => {
    const resolvedCity = findCityByNameAndState(city, stateUf);
    const effectiveCityId = resolvedCity?.cityId || addressCityId;
    return {
      cep: formatCEP(cep),
      street: sanitizeText(street, 140),
      number: sanitizeText(number, 20),
      ...(complement.trim() ? { complement: sanitizeText(complement, 80) } : {}),
      neighborhood: sanitizeText(neighborhood, 80),
      city: sanitizeText(city, 80),
      state: sanitizeText(stateUf, 4).toUpperCase() || 'SP',
      ...(effectiveCityId ? { cityId: effectiveCityId } : {}),
      ...(reference.trim() ? { reference: sanitizeText(reference, 140) } : {}),
      ...(typeof lat === 'number' ? { lat } : {}),
      ...(typeof lng === 'number' ? { lng } : {}),
    };
  }, [cep, street, number, complement, neighborhood, city, stateUf, addressCityId, reference, lat, lng]);

  const [checkoutDirectionsKm, setCheckoutDirectionsKm] = useState<number | null>(null);

  useEffect(() => {
    if (
      !liveStore ||
      deliveryType === 'pickup' ||
      liveStore.distanceMode !== 'route' ||
      typeof liveStore.lat !== 'number' ||
      typeof liveStore.lng !== 'number' ||
      typeof addressSnapshot.lat !== 'number' ||
      typeof addressSnapshot.lng !== 'number'
    ) {
      setCheckoutDirectionsKm(null);
      return;
    }
    let cancelled = false;
    estimateRouteDistanceKm(
      liveStore.lat,
      liveStore.lng,
      addressSnapshot.lat,
      addressSnapshot.lng
    )
      .then((km) => {
        if (!cancelled) setCheckoutDirectionsKm(km);
      })
      .catch(() => {
        if (!cancelled) setCheckoutDirectionsKm(null);
      });
    return () => {
      cancelled = true;
    };
  }, [liveStore, deliveryType, addressSnapshot.lat, addressSnapshot.lng]);

  const deliveryCalc = useMemo(() => {
    if (!liveStore) return { allowed: true, fee: 0 };
    if (deliveryType === 'pickup') return { allowed: true, fee: 0 };
    const routeDistanceKm =
      liveStore.distanceMode === 'route' &&
      typeof liveStore.lat === 'number' &&
      typeof liveStore.lng === 'number' &&
      typeof addressSnapshot.lat === 'number' &&
      typeof addressSnapshot.lng === 'number'
        ? checkoutDirectionsKm ??
          estimateFallbackRouteKm(
            liveStore.lat,
            liveStore.lng,
            addressSnapshot.lat,
            addressSnapshot.lng
          )
        : undefined;
    return calculateDeliveryFee(liveStore, addressSnapshot, { routeDistanceKm });
  }, [liveStore, deliveryType, addressSnapshot, checkoutDirectionsKm]);

  const pricedLineItems: PricedLineItemInput[] = useMemo(
    () =>
      items.map((item) => {
        const prod = storeProductsMap[item.productId];
        const hasPromo =
          Boolean(prod) &&
          !item.variationId &&
          typeof prod?.promoPrice === 'number' &&
          prod.promoPrice > 0 &&
          prod.promoPrice < prod.price;
        return {
          productId: item.productId,
          categoryId: prod?.categoryId,
          name: item.name,
          quantity: item.quantity,
          unitPriceCents: reaisToCents(item.unitPrice),
          isPromoPrice: hasPromo,
        };
      }),
    [items, storeProductsMap]
  );

  const deliveryFeeCents = useMemo(
    () => (deliveryType === 'delivery' && deliveryCalc.allowed ? reaisToCents(deliveryCalc.fee) : 0),
    [deliveryType, deliveryCalc]
  );

  // Re-evaluate automatic promotions & applied coupon whenever cart/delivery/payment/phone change
  useEffect(() => {
    if (!liveStore || pricedLineItems.length === 0) {
      setPricingSnapshot(null);
      return;
    }
    let active = true;
    const rateSubject = firebaseUser?.uid || 'anon';
    validateCouponRealtime({
      store: liveStore,
      code: appliedCouponCode,
      items: pricedLineItems,
      deliveryFeeCents,
      deliveryType,
      paymentMethod,
      customerId: firebaseUser?.uid,
      customerPhone,
      rateLimitSubject: rateSubject,
    })
      .then((res) => {
        if (!active) return;
        setPricingSnapshot(res.snapshot);
        if (appliedCouponCode) {
          if (res.valid) {
            setCouponError('');
            setCouponNotice(
              `Cupom ${appliedCouponCode} ativo · economia de ${formatCentsBRL(
                res.snapshot.discounts
                  .filter((d) => d.origin === 'coupon')
                  .reduce((s, d) => s + d.amountCents, 0)
              )}`
            );
          } else {
            setAppliedCouponCode('');
            setCouponNotice('');
            setCouponError(res.reason || 'Cupom não elegível com as opções atuais.');
          }
        }
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, [
    liveStore,
    pricedLineItems,
    deliveryFeeCents,
    deliveryType,
    paymentMethod,
    customerPhone,
    appliedCouponCode,
    firebaseUser?.uid,
  ]);

  const handleApplyCoupon = async (overrideCode?: string) => {
    if (!liveStore) return;
    const codeToTry = (overrideCode ?? couponCode).trim().toUpperCase();
    if (overrideCode !== undefined) setCouponCode(codeToTry);
    setCouponError('');
    setCouponNotice('');

    if (!codeToTry) {
      setAppliedCouponCode('');
      return;
    }

    setValidatingCoupon(true);
    try {
      const rateSubject = firebaseUser?.uid || 'anon';
      const res = await validateCouponRealtime({
        store: liveStore,
        code: codeToTry,
        items: pricedLineItems,
        deliveryFeeCents,
        deliveryType,
        paymentMethod,
        customerId: firebaseUser?.uid,
        customerPhone,
        rateLimitSubject: rateSubject,
      });
      setPricingSnapshot(res.snapshot);
      if (res.valid) {
        setAppliedCouponCode(codeToTry);
        const couponDiscCents = res.snapshot.discounts
          .filter((d) => d.origin === 'coupon')
          .reduce((s, d) => s + d.amountCents, 0);
        setCouponNotice(
          `Cupom ${codeToTry} aplicado! Você economizou ${formatCentsBRL(couponDiscCents)}.`
        );
      } else {
        setAppliedCouponCode('');
        setCouponError(res.reason || 'Cupom inválido.');
      }
    } catch (err) {
      setAppliedCouponCode('');
      setCouponError(err instanceof Error ? err.message : 'Erro ao validar cupom.');
    } finally {
      setValidatingCoupon(false);
    }
  };

  const total = pricingSnapshot
    ? centsToReais(pricingSnapshot.totalCents)
    : Math.round((subtotal + (deliveryCalc.allowed ? deliveryCalc.fee : 0)) * 100) / 100;

  const handleCepLookup = async (rawCep: string) => {
    const formatted = formatCEP(rawCep);
    setCep(formatted);
    const digits = formatted.replace(/\D/g, '');
    if (digits.length !== 8) return;

    setLoadingCep(true);
    try {
      const res = await fetch(`https://viacep.com.br/ws/${digits}/json/`);
      const data = (await res.json()) as {
        erro?: boolean;
        logradouro?: string;
        bairro?: string;
        localidade?: string;
        uf?: string;
      };
      if (!data.erro) {
        if (data.logradouro) setStreet(data.logradouro);
        if (data.bairro) setNeighborhood(data.bairro);
        if (data.localidade) setCity(data.localidade);
        if (data.uf) setStateUf(data.uf);
        const matched = findCityByNameAndState(data.localidade, data.uf);
        setAddressCityId(matched?.cityId || '');
      }
    } catch {
      // Ignore ViaCEP failure gracefully
    } finally {
      setLoadingCep(false);
    }
  };

  const applySavedAddress = (addr: CustomerAddress) => {
    setCep(addr.cep);
    setStreet(addr.street);
    setNumber(addr.number);
    setComplement(addr.complement || '');
    setNeighborhood(addr.neighborhood);
    setCity(addr.city);
    setStateUf(addr.state);
    setAddressCityId(addr.cityId || findCityByNameAndState(addr.city, addr.state)?.cityId || '');
    setReference(addr.reference || '');
    if (typeof addr.lat === 'number' && typeof addr.lng === 'number') {
      setLat(addr.lat);
      setLng(addr.lng);
    }
  };

  const validateStep = (targetStep: CheckoutStep): string | null => {
    if (targetStep >= 2) {
      if (customerName.trim().length < 2) return 'Informe seu nome completo.';
      if (!isValidPhoneBR(customerPhone)) return 'Informe um WhatsApp/telefone válido com DDD.';
    }
    if (targetStep >= 3) {
      if (deliveryType === 'delivery') {
        if (!isValidCEP(cep)) return 'Informe um CEP válido com 8 dígitos.';
        if (street.trim().length < 2) return 'Informe o nome da rua/avenida.';
        if (!number.trim()) return 'Informe o número do endereço.';
        if (!neighborhood.trim()) return 'Informe o bairro.';
        if (!city.trim()) return 'Informe a cidade do endereço.';
        if (!deliveryCalc.allowed) {
          return deliveryCalc.reason || 'Endereço fora da área de entrega.';
        }
      }
      if (scheduleEnabled && !scheduledFor) {
        return 'Selecione uma janela de horário para agendamento.';
      }
    }
    if (targetStep >= 4) {
      if (paymentMethod === 'DINHEIRO' && changeFor.trim()) {
        const val = Number(changeFor.replace(',', '.'));
        if (Number.isNaN(val) || val < total) {
          return 'O valor para troco deve ser maior ou igual ao total do pedido.';
        }
      }
    }
    return null;
  };

  const goToStep = (next: CheckoutStep) => {
    setSubmitError('');
    setSubmitDiagnostic(null);
    if (next > step) {
      const err = validateStep(next);
      if (err) {
        setSubmitError(err);
        return;
      }
    }
    if (step === 1 && (!firebaseUser || firebaseUser.isAnonymous)) {
      void loginAsGuest(customerName, formatPhoneBR(customerPhone)).catch((authErr) => {
        setSubmitError(
          authErr instanceof Error
            ? authErr.message
            : 'Não foi possível iniciar sua sessão de convidado.'
        );
      });
    }
    setStep(next);
  };

  const handleConfirmOrder = async () => {
    if (!liveStore || submitting) return;
    setSubmitError('');
    setSubmitDiagnostic(null);

    const err = validateStep(4);
    if (err) {
      setSubmitError(err);
      return;
    }

    setSubmitting(true);
    try {
      // Save address if authenticated with a permanent account & opted-in (never blocks order creation if optional save fails)
      if (isPermanentAccount && firebaseUser && deliveryType === 'delivery' && saveAddressChecked) {
        const addrRef = doc(collection(db, 'users', firebaseUser.uid, 'addresses'));
        try {
          if (import.meta.env.DEV) {
            console.debug('[CheckoutDebug]', {
              step: 'checkout_save_address',
              operation: 'create',
              path: `users/${firebaseUser.uid}/addresses/${addrRef.id}`,
            });
          }
          await setDoc(addrRef, {
            id: addrRef.id,
            uid: firebaseUser.uid,
            label: sanitizeText(addressLabel.trim() || 'Casa', 50) || 'Casa',
            ...addressSnapshot,
            city: addressSnapshot.city || selectedCity.city,
            state:
              addressSnapshot.state && addressSnapshot.state.length >= 2
                ? addressSnapshot.state
                : selectedCity.state,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } catch (addrErr) {
          if (import.meta.env.DEV) {
            console.error('[CheckoutDebug][DENIED]', {
              step: 'checkout_save_address',
              operation: 'create',
              path: `users/${firebaseUser.uid}/addresses/${addrRef.id}`,
              error: addrErr,
            });
          }
        }
      }

      const result = await createOrder({
        storeId: liveStore.id,
        idempotencyKey,
        customerName,
        customerPhone: formatPhoneBR(customerPhone),
        deliveryType,
        ...(scheduleEnabled && scheduledFor ? { scheduledFor } : {}),
        ...(deliveryType === 'delivery' ? { address: addressSnapshot } : {}),
        paymentMethod,
        ...(paymentMethod === 'DINHEIRO' && changeFor.trim()
          ? { changeFor: Number(changeFor.replace(',', '.')) }
          : {}),
        ...(appliedCouponCode ? { couponCode: appliedCouponCode } : {}),
        ...(generalNotes.trim() ? { notes: generalNotes.trim() } : {}),
        actorRole: effectiveRole,
        items: items.map((item) => {
          const grouped = new Map<string, string[]>();
          item.addons.forEach((a) => {
            const list = grouped.get(a.groupId) || [];
            list.push(a.optionId);
            grouped.set(a.groupId, list);
          });
          return {
            productId: item.productId,
            quantity: item.quantity,
            ...(item.variationId ? { variationId: item.variationId } : {}),
            selectedAddons: Array.from(grouped.entries()).map(([groupId, optionIds]) => ({
              groupId,
              optionIds,
            })),
            ...(item.notes ? { notes: item.notes } : {}),
          };
        }),
      });

      const trackingUrl = `${window.location.origin}/pedido/${result.orderId}`;
      const whatsappMessage = renderWhatsAppOrderMessage(
        result.order,
        result.customerPrivate,
        trackingUrl,
        liveStore.whatsappMessageTemplate
      );
      const whatsappUrl = buildWhatsAppLink(liveStore.whatsapp, whatsappMessage);

      clearCart();
      setConfirmed({ result, whatsappMessage, whatsappUrl });

      // For non-Pix orders, open WhatsApp order summary directly; for Pix Manual, keep customer on the "Pague com Pix" screen
      if (paymentMethod !== 'PIX_MANUAL') {
        const anchor = document.createElement('a');
        anchor.href = whatsappUrl;
        anchor.target = '_blank';
        anchor.rel = 'noopener noreferrer';
        anchor.click();
      }
    } catch (err) {
      const diag =
        extractPermissionDiagnostic(err) ||
        (isPermissionDeniedError(err)
          ? buildPermissionDiagnostic({
              step: 'checkout_confirm_order',
              operation: 'transaction',
              path: `orders/*`,
              role: effectiveRole,
              error: err,
            })
          : null);
      setSubmitDiagnostic(diag);
      setSubmitError(
        err instanceof Error ? err.message : 'Não foi possível finalizar seu pedido.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  if (confirmed) {
    const isPixOrder = confirmed.result.order.paymentMethod === 'PIX_MANUAL';
    return (
      <div className="max-w-2xl mx-auto px-4 sm:px-6 py-8 space-y-6">
        <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-6 sm:p-8 space-y-6">
          <div className="flex items-start gap-4">
            <div className="w-12 h-12 rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 flex items-center justify-center shrink-0">
              <CheckCircle2 className="w-6 h-6" />
            </div>
            <div className="space-y-1">
              <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                Pedido registrado com sucesso
              </p>
              <h1 className="font-display text-2xl font-extrabold font-mono">
                Pedido #{confirmed.result.orderNumber}
              </h1>
              <p className="text-sm text-stone-600 dark:text-stone-400">
                {isPixOrder ? (
                  <>
                    Faça o Pix abaixo para <strong>{confirmed.result.order.storeName}</strong> e envie o comprovante no WhatsApp da loja.
                  </>
                ) : (
                  <>
                    Envie o resumo para o WhatsApp de <strong>{confirmed.result.order.storeName}</strong> e acompanhe a preparação ao vivo.
                  </>
                )}
              </p>
            </div>
          </div>

          {isPixOrder ? (
            <PixManualPaymentCard
              order={confirmed.result.order}
              store={liveStore}
              customerPhone={confirmed.result.customerPrivate.customerPhone}
            />
          ) : (
            <div className="flex flex-col sm:flex-row gap-3">
              <a
                href={confirmed.whatsappUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="flex-1 inline-flex items-center justify-center gap-2 px-5 py-3.5 min-h-[48px] rounded-xl bg-emerald-600 text-white text-sm font-bold hover:bg-emerald-700"
              >
                <MessageCircle className="w-5 h-5" />
                Enviar pedido pelo WhatsApp
              </a>
              <button
                type="button"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(confirmed.whatsappMessage);
                    setCopiedMsg(true);
                    setTimeout(() => setCopiedMsg(false), 2000);
                  } catch {
                    // ignore
                  }
                }}
                className="inline-flex items-center justify-center gap-2 px-4 py-3.5 min-h-[48px] rounded-xl border border-stone-200 dark:border-stone-700 text-sm font-semibold"
              >
                {copiedMsg ? <Check className="w-4 h-4 text-emerald-600" /> : <Copy className="w-4 h-4" />}
                {copiedMsg ? 'Copiado!' : 'Copiar mensagem'}
              </button>
            </div>
          )}

          <details className="p-4 rounded-2xl bg-stone-50 dark:bg-stone-800/50 border border-stone-200 dark:border-stone-700 text-xs">
            <summary className="font-semibold cursor-pointer">
              Visualizar resumo completo do pedido
            </summary>
            <pre className="mt-3 whitespace-pre-wrap font-mono text-[11px] text-stone-700 dark:text-stone-300">
              {confirmed.whatsappMessage}
            </pre>
          </details>

          <Link
            to={`/pedido/${confirmed.result.orderId}`}
            className="w-full inline-flex items-center justify-center gap-2 px-5 py-3.5 min-h-[48px] rounded-xl bg-[#EA1D2C] text-white text-sm font-bold hover:bg-red-700"
          >
            Acompanhar pedido em tempo real
          </Link>
        </div>
      </div>
    );
  }

  if (loadingStore) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-8">
        <div className="h-64 rounded-3xl bg-stone-200 dark:bg-stone-800 animate-pulse" />
      </div>
    );
  }

  if (!cartStore || items.length === 0 || !liveStore) {
    return (
      <div className="max-w-lg mx-auto px-4 py-16 text-center space-y-4">
        <ShoppingBag className="w-10 h-10 text-stone-300 dark:text-stone-700 mx-auto" />
        <h1 className="font-display text-2xl font-bold">Sua sacola está vazia</h1>
        <p className="text-sm text-stone-500">
          Adicione itens de um estabelecimento antes de finalizar o pedido.
        </p>
        <Link
          to="/"
          className="inline-flex items-center gap-2 px-5 py-3 min-h-[44px] rounded-xl bg-[#EA1D2C] text-white text-sm font-semibold"
        >
          <ArrowLeft className="w-4 h-4" />
          Explorar lojas
        </Link>
      </div>
    );
  }

  if (liveStore.status !== 'active' || liveStore.subscriptionStatus === 'blocked') {
    return (
      <div className="max-w-lg mx-auto px-4 py-16 text-center space-y-4">
        <StoreIcon className="w-10 h-10 text-amber-500 mx-auto" />
        <h1 className="font-display text-2xl font-bold">Loja temporariamente indisponível</h1>
        <p className="text-sm text-stone-500">
          {liveStore.name} não está recebendo novos pedidos neste momento.
        </p>
        <Link
          to="/"
          className="inline-flex items-center gap-2 px-5 py-3 min-h-[44px] rounded-xl bg-[#EA1D2C] text-white text-sm font-semibold"
        >
          <ArrowLeft className="w-4 h-4" />
          Explorar outras lojas
        </Link>
      </div>
    );
  }

  const openStatus = isStoreCurrentlyOpen(liveStore);
  const storePixActive = isStorePixActive(liveStore);
  const enabledPaymentOptions: { id: PaymentMethod; title: string; desc: string }[] = [
    ...(storePixActive
      ? [
          {
            id: 'PIX_MANUAL' as PaymentMethod,
            title: 'Pix (pagar e enviar comprovante)',
            desc: 'Você recebe a chave e QR Code da loja e envia o comprovante no WhatsApp',
          },
        ]
      : []),
    ...(liveStore.paymentConfig?.acceptCash !== false
      ? [
          {
            id: 'DINHEIRO' as PaymentMethod,
            title: 'Dinheiro na entrega',
            desc: 'Pague ao receber (informe troco se precisar)',
          },
        ]
      : []),
    ...(liveStore.paymentConfig?.acceptCardOnDelivery !== false
      ? [
          {
            id: 'CARTAO_NA_ENTREGA' as PaymentMethod,
            title: 'Cartão na entrega',
            desc: 'Maquininha de débito/crédito com o entregador',
          },
        ]
      : []),
  ];

  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 py-6 space-y-6 pb-20">
      <div className="flex items-center justify-between gap-4">
        <Link
          to={`/r/${liveStore.slug}`}
          className="inline-flex items-center gap-2 text-xs font-semibold text-stone-600 dark:text-stone-400"
        >
          <ArrowLeft className="w-4 h-4" />
          Voltar para {liveStore.name}
        </Link>
        <span className="text-xs font-mono font-bold tabular-nums text-stone-600 dark:text-stone-400">
          {items.reduce((s, i) => s + i.quantity, 0)} itens · {formatCurrencyBRL(subtotal)}
        </span>
      </div>

      {/* 4-Step Progress Bar */}
      <div className="grid grid-cols-4 gap-2 max-md:gap-1.5">
        {(
          [
            { id: 1, label: 'Identificação' },
            { id: 2, label: 'Entrega' },
            { id: 3, label: 'Pagamento' },
            { id: 4, label: 'Revisão' },
          ] as { id: CheckoutStep; label: string }[]
        ).map((s) => {
          const active = step === s.id;
          const done = step > s.id;
          return (
            <button
              key={s.id}
              type="button"
              onClick={() => {
                if (s.id < step) setStep(s.id);
              }}
              className={`p-2.5 max-md:px-1.5 max-md:py-2 max-md:min-h-[48px] rounded-xl border text-left transition-colors ${
                active
                  ? 'border-[#EA1D2C] bg-red-50/70 dark:bg-red-950/30 text-[#EA1D2C]'
                  : done
                    ? 'border-emerald-200 dark:border-emerald-900 bg-emerald-50/40 dark:bg-emerald-950/20 text-emerald-700 dark:text-emerald-400'
                    : 'border-stone-200 dark:border-stone-800 text-stone-400'
              }`}
            >
              <span className="block text-[11px] font-mono font-bold">0{s.id}</span>
              <span className="block text-xs max-md:text-[11px] font-semibold truncate">{s.label}</span>
            </button>
          );
        })}
      </div>

      {/* STEP 1: IDENTIFICAÇÃO */}
      {step === 1 && (
        <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-6 max-md:p-4 space-y-5">
          <div className="flex items-center gap-2.5">
            <User className="w-5 h-5 text-[#EA1D2C]" />
            <div>
              <h1 className="font-display text-lg font-bold">1. Identificação</h1>
              <p className="text-xs text-stone-500">
                {isPermanentAccount
                  ? 'Pedido vinculado à sua conta autenticada.'
                  : 'Peça rapidamente como convidado ou entre com sua conta.'}
              </p>
            </div>
          </div>

          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold mb-1">Seu nome completo *</label>
              <input
                type="text"
                autoComplete="name"
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                placeholder="Nome para o entregador"
                className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">WhatsApp / Telefone *</label>
              <input
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                value={customerPhone}
                onChange={(e) => setCustomerPhone(formatPhoneBR(e.target.value))}
                placeholder="(11) 99999-9999"
                className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-sm"
              />
            </div>
          </div>

          {!isPermanentAccount && (
            <p className="text-xs text-stone-500">
              Prefere salvar endereços na sua conta?{' '}
              <Link to="/entrar" className="font-semibold text-[#EA1D2C] underline">
                Entrar com Google ou telefone
              </Link>
            </p>
          )}

          {submitError && <p className="text-xs font-semibold text-red-600">{submitError}</p>}

          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => goToStep(2)}
              className="max-md:w-full px-6 py-3 min-h-[48px] rounded-xl bg-[#EA1D2C] text-white text-sm font-bold hover:bg-red-700"
            >
              Continuar para entrega
            </button>
          </div>
        </div>
      )}

      {/* STEP 2: ENTREGA */}
      {step === 2 && (
        <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-6 space-y-5">
          <h2 className="font-display text-lg font-bold">2. Entrega e Horário</h2>

          {!doesStoreServeCity(liveStore, selectedCity.cityId) && (
            <div className="p-3.5 rounded-2xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 text-xs text-amber-900 dark:text-amber-200">
              <strong>Atenção:</strong> {liveStore.name} não entrega em {selectedCity.city} - {selectedCity.state}.{' '}
              {liveStore.deliveryConfig?.pickupEnabled !== false
                ? 'Você pode optar por Retirar no balcão ou informar um endereço dentro da cidade atendida pela loja.'
                : 'Informe um endereço dentro da cidade atendida pela loja.'}
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => setDeliveryType('delivery')}
              className={`p-3.5 rounded-2xl border flex items-center gap-2.5 text-left ${
                deliveryType === 'delivery'
                  ? 'border-[#EA1D2C] bg-red-50/70 dark:bg-red-950/30'
                  : 'border-stone-200 dark:border-stone-700'
              }`}
            >
              <Truck className="w-5 h-5 text-[#EA1D2C] shrink-0" />
              <div>
                <p className="text-xs font-bold">Entrega</p>
                <p className="text-[11px] text-stone-500">No seu endereço</p>
              </div>
            </button>

            <button
              type="button"
              disabled={liveStore.deliveryConfig?.pickupEnabled === false}
              onClick={() => setDeliveryType('pickup')}
              className={`p-3.5 rounded-2xl border flex items-center gap-2.5 text-left disabled:opacity-40 ${
                deliveryType === 'pickup'
                  ? 'border-[#EA1D2C] bg-red-50/70 dark:bg-red-950/30'
                  : 'border-stone-200 dark:border-stone-700'
              }`}
            >
              <StoreIcon className="w-5 h-5 text-[#EA1D2C] shrink-0" />
              <div>
                <p className="text-xs font-bold">Retirar no balcão</p>
                <p className="text-[11px] text-stone-500">Taxa grátis</p>
              </div>
            </button>
          </div>

          {deliveryType === 'delivery' && (
            <div className="space-y-4">
              {savedAddresses.length > 0 && (
                <div className="space-y-2">
                  <p className="text-xs font-bold">Endereços salvos</p>
                  <div className="grid sm:grid-cols-2 gap-2">
                    {savedAddresses.map((addr) => (
                      <button
                        key={addr.id}
                        type="button"
                        onClick={() => applySavedAddress(addr)}
                        className="p-3 rounded-2xl border border-stone-200 dark:border-stone-700 text-left hover:border-[#EA1D2C] text-xs"
                      >
                        <p className="font-bold">{addr.label}</p>
                        <p className="text-stone-500 truncate">
                          {addr.street}, {addr.number} · {addr.neighborhood}
                        </p>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="grid sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">
                    CEP * {loadingCep && <span className="text-stone-400">(buscando...)</span>}
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    autoComplete="postal-code"
                    value={cep}
                    onChange={(e) => void handleCepLookup(e.target.value)}
                    placeholder="00000-000"
                    className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-sm font-mono"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold mb-1">Rua / Avenida *</label>
                  <input
                    type="text"
                    autoComplete="street-address"
                    value={street}
                    onChange={(e) => setStreet(e.target.value)}
                    placeholder="Rua Augusta"
                    className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">Número *</label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={number}
                    onChange={(e) => setNumber(e.target.value)}
                    placeholder="1420"
                    className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Complemento</label>
                  <input
                    type="text"
                    value={complement}
                    onChange={(e) => setComplement(e.target.value)}
                    placeholder="Apto 42"
                    className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-sm"
                  />
                </div>
                <div className="col-span-2">
                  <label className="block text-xs font-semibold mb-1">Bairro *</label>
                  <input
                    type="text"
                    value={neighborhood}
                    onChange={(e) => setNeighborhood(e.target.value)}
                    placeholder="Consolação"
                    className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-sm"
                  />
                </div>
              </div>

              <div className="grid sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">Cidade *</label>
                  <input
                    type="text"
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">UF</label>
                  <input
                    type="text"
                    maxLength={2}
                    value={stateUf}
                    onChange={(e) => setStateUf(e.target.value.toUpperCase())}
                    className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-sm uppercase"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Ponto de referência</label>
                  <input
                    type="text"
                    value={reference}
                    onChange={(e) => setReference(e.target.value)}
                    placeholder="Portão azul"
                    className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-sm"
                  />
                </div>
              </div>

              {/* Map Pin Confirmation */}
              <div className="space-y-2 pt-2">
                <p className="text-xs font-bold flex items-center gap-1.5">
                  <MapPin className="w-4 h-4 text-[#EA1D2C]" />
                  Confirme o pino exato no mapa
                </p>
                <Suspense
                  fallback={
                    <div className="h-60 rounded-2xl bg-stone-100 dark:bg-stone-800 animate-pulse flex items-center justify-center text-xs text-stone-500">
                      Carregando mapa...
                    </div>
                  }
                >
                  <AddressMapPicker
                    lat={lat}
                    lng={lng}
                    onChangePosition={(picked) => {
                      setLat(picked.lat);
                      setLng(picked.lng);
                      if (picked.street) setStreet(picked.street);
                      if (picked.number) setNumber(picked.number);
                      if (picked.neighborhood) setNeighborhood(picked.neighborhood);
                      if (picked.city) setCity(picked.city);
                      if (picked.state) setStateUf(picked.state);
                      if (picked.cep) setCep(formatCEP(picked.cep));
                    }}
                  />
                </Suspense>
              </div>

              {/* Calculated Delivery Fee / Block */}
              <div
                className={`p-3.5 rounded-2xl border text-xs ${
                  deliveryCalc.allowed
                    ? 'border-emerald-200 dark:border-emerald-900 bg-emerald-50/60 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300'
                    : 'border-red-200 dark:border-red-900 bg-red-50/70 dark:bg-red-950/30 text-red-700 dark:text-red-300'
                }`}
              >
                {deliveryCalc.allowed ? (
                  <p className="font-semibold">
                    Taxa de entrega calculada: {formatCurrencyBRL(deliveryCalc.fee)}
                    {typeof deliveryCalc.distanceKm === 'number'
                      ? ` (${deliveryCalc.distanceKm.toFixed(1)} km da loja)`
                      : ''}
                  </p>
                ) : (
                  <p className="font-semibold">{deliveryCalc.reason}</p>
                )}
              </div>

              {isPermanentAccount && (
                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <label className="inline-flex items-center gap-2 text-xs font-semibold cursor-pointer">
                    <input
                      type="checkbox"
                      checked={saveAddressChecked}
                      onChange={(e) => setSaveAddressChecked(e.target.checked)}
                      className="accent-[#EA1D2C]"
                    />
                    <BookmarkPlus className="w-4 h-4 text-stone-500" />
                    Salvar este endereço na minha conta
                  </label>
                  {saveAddressChecked && (
                    <input
                      type="text"
                      value={addressLabel}
                      onChange={(e) => setAddressLabel(e.target.value)}
                      placeholder="Ex.: Casa, Trabalho"
                      className="px-3 py-1.5 rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-xs"
                    />
                  )}
                </div>
              )}
            </div>
          )}

          {/* Optional Scheduling */}
          {(liveStore.allowScheduledOrders || !openStatus.open) && (
            <div className="p-4 rounded-2xl bg-stone-50 dark:bg-stone-800/50 border border-stone-200 dark:border-stone-700 space-y-3">
              <label className="flex items-center gap-2.5 text-xs font-bold cursor-pointer">
                <input
                  type="checkbox"
                  disabled={!openStatus.open}
                  checked={scheduleEnabled}
                  onChange={(e) => setScheduleEnabled(e.target.checked)}
                  className="accent-[#EA1D2C]"
                />
                <CalendarClock className="w-4 h-4 text-[#EA1D2C]" />
                {openStatus.open
                  ? 'Agendar entrega/retirada para outro horário'
                  : 'Agendamento obrigatório (loja fechada agora)'}
              </label>

              {scheduleEnabled && (
                <select
                  value={scheduledFor}
                  onChange={(e) => setScheduledFor(e.target.value)}
                  className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 text-xs"
                >
                  {scheduleSlots.length === 0 ? (
                    <option value="">Sem janelas disponíveis hoje/amanhã</option>
                  ) : (
                    scheduleSlots.map((slot) => (
                      <option key={slot.value} value={slot.value}>
                        {slot.label}
                      </option>
                    ))
                  )}
                </select>
              )}
            </div>
          )}

          {submitError && <p className="text-xs font-semibold text-red-600">{submitError}</p>}

          <div className="flex justify-between gap-3">
            <button
              type="button"
              onClick={() => setStep(1)}
              className="px-4 py-3 min-h-[48px] rounded-xl border border-stone-200 dark:border-stone-700 text-xs font-semibold"
            >
              Voltar
            </button>
            <button
              type="button"
              onClick={() => goToStep(3)}
              className="px-6 py-3 min-h-[48px] rounded-xl bg-[#EA1D2C] text-white text-sm font-bold hover:bg-red-700"
            >
              Continuar para pagamento
            </button>
          </div>
        </div>
      )}

      {/* STEP 3: PAGAMENTO */}
      {step === 3 && (
        <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-6 space-y-5">
          <h2 className="font-display text-lg font-bold flex items-center gap-2">
            <CreditCard className="w-5 h-5 text-[#EA1D2C]" />
            3. Pagamento e Cupom
          </h2>

          <div className="grid sm:grid-cols-2 gap-3">
            {enabledPaymentOptions.map((pm) => (
              <button
                key={pm.id}
                type="button"
                onClick={() => setPaymentMethod(pm.id)}
                className={`p-4 rounded-2xl border text-left transition-colors ${
                  paymentMethod === pm.id
                    ? 'border-[#EA1D2C] bg-red-50/70 dark:bg-red-950/30'
                    : 'border-stone-200 dark:border-stone-700'
                }`}
              >
                <p className="text-sm font-bold">{pm.title}</p>
                <p className="text-[11px] text-stone-500 dark:text-stone-400">{pm.desc}</p>
              </button>
            ))}
          </div>

          {!storePixActive && (
            <p className="text-[11px] text-stone-500">
              Pagamento via Pix indisponível nesta loja no momento. Escolha pagamento na entrega/retirada.
            </p>
          )}

          {paymentMethod === 'DINHEIRO' && (
            <div className="max-w-xs">
              <label className="block text-xs font-semibold mb-1">
                Troco para quanto? (deixe vazio se não precisar)
              </label>
              <input
                type="number"
                inputMode="decimal"
                step="0.01"
                min={total}
                value={changeFor}
                onChange={(e) => setChangeFor(e.target.value)}
                placeholder={`Ex.: ${Math.ceil(total / 10) * 10}`}
                className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-sm font-mono"
              />
            </div>
          )}

          {/* Real-time Coupon Validation & Quick Suggestions */}
          <div className="p-4 rounded-2xl bg-stone-50 dark:bg-stone-800/50 border border-stone-200 dark:border-stone-700 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-bold flex items-center gap-1.5">
                <Tag className="w-3.5 h-3.5 text-[#EA1D2C]" />
                Cupom de desconto
              </label>
              {appliedCouponCode && (
                <button
                  type="button"
                  onClick={() => {
                    setAppliedCouponCode('');
                    setCouponCode('');
                    setCouponNotice('');
                    setCouponError('');
                  }}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-stone-500 hover:text-red-600 max-md:min-h-[44px]"
                >
                  <X className="w-3 h-3" />
                  Remover
                </button>
              )}
            </div>

            <div className="flex gap-2">
              <input
                type="text"
                value={couponCode}
                onChange={(e) => setCouponCode(e.target.value.toUpperCase())}
                placeholder="Digite o código"
                className="flex-1 min-w-0 px-3.5 py-2 min-h-[40px] max-md:min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 text-xs font-mono uppercase"
              />
              <button
                type="button"
                disabled={validatingCoupon || !couponCode.trim()}
                onClick={() => void handleApplyCoupon()}
                className="px-4 py-2 min-h-[40px] max-md:min-h-[44px] rounded-xl bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 text-xs font-semibold disabled:opacity-50 shrink-0"
              >
                {validatingCoupon ? 'Validando...' : 'Aplicar'}
              </button>
            </div>

            {availableCoupons.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-0.5">
                {availableCoupons.slice(0, 4).map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => void handleApplyCoupon(c.code)}
                    className={`px-2.5 py-1 rounded-lg border text-[11px] font-mono font-bold transition-colors ${
                      appliedCouponCode === c.code
                        ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                        : 'border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 hover:border-[#EA1D2C]'
                    }`}
                  >
                    {c.code}
                  </button>
                ))}
              </div>
            )}

            {couponNotice && (
              <p className="text-xs font-semibold text-emerald-600">{couponNotice}</p>
            )}
            {couponError && (
              <p className="text-xs font-semibold text-red-600">{couponError}</p>
            )}
            {pricingSnapshot && pricingSnapshot.discounts.some((d) => d.origin === 'auto_promo') && (
              <div className="text-[11px] text-emerald-700 dark:text-emerald-300 space-y-0.5">
                {pricingSnapshot.discounts
                  .filter((d) => d.origin === 'auto_promo')
                  .map((d) => (
                    <p key={d.id}>
                      Promoção automática aplicada: <strong>{d.label}</strong> (-
                      {formatCentsBRL(d.amountCents)})
                    </p>
                  ))}
              </div>
            )}
          </div>

          {submitError && <p className="text-xs font-semibold text-red-600">{submitError}</p>}

          <div className="flex justify-between gap-3">
            <button
              type="button"
              onClick={() => setStep(2)}
              className="px-4 py-3 min-h-[48px] rounded-xl border border-stone-200 dark:border-stone-700 text-xs font-semibold"
            >
              Voltar
            </button>
            <button
              type="button"
              onClick={() => goToStep(4)}
              className="px-6 py-3 min-h-[48px] rounded-xl bg-[#EA1D2C] text-white text-sm font-bold hover:bg-red-700"
            >
              Revisar pedido
            </button>
          </div>
        </div>
      )}

      {/* STEP 4: REVISÃO */}
      {step === 4 && (
        <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-6 space-y-5">
          <h2 className="font-display text-lg font-bold">4. Revisão final</h2>

          <div className="divide-y divide-stone-200 dark:divide-stone-800 text-sm">
            {items.map((item) => (
              <div key={item.cartItemId} className="py-3 flex justify-between gap-3">
                <div>
                  <p className="font-semibold">
                    {item.quantity}x {item.name}
                    {item.variationName ? ` (${item.variationName})` : ''}
                  </p>
                  {item.addons.map((a) => (
                    <p key={`${a.groupId}-${a.optionId}`} className="text-xs text-stone-500">
                      + {a.optionName}
                    </p>
                  ))}
                  {item.notes && <p className="text-xs italic text-stone-500">Obs.: {item.notes}</p>}
                </div>
                <span className="font-mono font-bold tabular-nums shrink-0">
                  {formatCurrencyBRL(item.unitPrice * item.quantity)}
                </span>
              </div>
            ))}
          </div>

          <div className="p-4 rounded-2xl bg-stone-50 dark:bg-stone-800/50 space-y-1.5 text-xs">
            <p>
              <strong>Cliente:</strong> {customerName} ({customerPhone})
            </p>
            <p>
              <strong>Modalidade:</strong>{' '}
              {deliveryType === 'delivery'
                ? `${street}, ${number} - ${neighborhood}, ${city}/${stateUf}`
                : 'Retirada no balcão'}
            </p>
            {scheduleEnabled && scheduledFor && (
              <p>
                <strong>Agendamento:</strong> {scheduledFor}
              </p>
            )}
            <p>
              <strong>Pagamento:</strong> {PAYMENT_METHOD_LABELS[paymentMethod]}
              {paymentMethod === 'DINHEIRO' && changeFor
                ? ` (Troco para ${formatCurrencyBRL(Number(changeFor))})`
                : ''}
            </p>
          </div>

          <div>
            <label className="block text-xs font-semibold mb-1">Observações gerais (opcional)</label>
            <textarea
              rows={2}
              maxLength={400}
              value={generalNotes}
              onChange={(e) => setGeneralNotes(e.target.value)}
              placeholder="Ex.: Interfone quebrado, ligar ao chegar..."
              className="w-full px-3.5 py-2.5 rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-xs"
            />
          </div>

          <div className="border-t border-stone-200 dark:border-stone-800 pt-4 space-y-2 text-sm tabular-nums">
            <div className="flex justify-between text-stone-600 dark:text-stone-400">
              <span>Subtotal</span>
              <span className="font-mono">
                {pricingSnapshot
                  ? formatCentsBRL(pricingSnapshot.subtotalCents)
                  : formatCurrencyBRL(subtotal)}
              </span>
            </div>

            {pricingSnapshot &&
              pricingSnapshot.discounts.map((d) => (
                <div
                  key={`${d.origin}_${d.id}`}
                  className="flex justify-between text-emerald-600 font-semibold text-xs sm:text-sm"
                >
                  <span>
                    {d.origin === 'coupon' ? `Cupom ${d.code}` : d.label}
                  </span>
                  <span className="font-mono">-{formatCentsBRL(d.amountCents)}</span>
                </div>
              ))}

            <div className="flex justify-between text-stone-600 dark:text-stone-400">
              <span>Taxa de entrega</span>
              <span className="font-mono">
                {deliveryType === 'pickup'
                  ? 'Grátis'
                  : pricingSnapshot
                    ? pricingSnapshot.deliveryFeeChargedCents === 0
                      ? 'Grátis'
                      : formatCentsBRL(pricingSnapshot.deliveryFeeChargedCents)
                    : deliveryCalc.fee === 0
                      ? 'Grátis'
                      : formatCurrencyBRL(deliveryCalc.fee)}
              </span>
            </div>

            {pricingSnapshot && pricingSnapshot.serviceFeeCents > 0 && (
              <div className="flex justify-between text-stone-600 dark:text-stone-400">
                <span>Taxa de serviço</span>
                <span className="font-mono">
                  {formatCentsBRL(pricingSnapshot.serviceFeeCents)}
                </span>
              </div>
            )}

            <div className="flex justify-between font-display text-lg font-extrabold pt-2 border-t border-stone-200 dark:border-stone-800">
              <span>Total</span>
              <span className="font-mono text-[#EA1D2C]">{formatCurrencyBRL(total)}</span>
            </div>
          </div>

          {submitError && <p className="text-xs font-semibold text-red-600">{submitError}</p>}
          <TechnicalErrorDetails
            diagnostic={submitDiagnostic}
            role={effectiveRole}
            isMaster={isMaster}
          />

          <div className="flex justify-between gap-3">
            <button
              type="button"
              onClick={() => setStep(3)}
              className="px-4 py-3 min-h-[48px] rounded-xl border border-stone-200 dark:border-stone-700 text-xs font-semibold"
            >
              Voltar
            </button>
            <button
              type="button"
              disabled={submitting}
              onClick={() => void handleConfirmOrder()}
              className="flex-1 px-6 py-3 min-h-[48px] rounded-xl bg-[#EA1D2C] text-white text-sm font-bold hover:bg-red-700 disabled:opacity-50"
            >
              {submitting
                ? 'Registrando pedido...'
                : paymentMethod === 'PIX_MANUAL'
                  ? 'Confirmar pedido e gerar Pix'
                  : 'Confirmar pedido e enviar no WhatsApp'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
