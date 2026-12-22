import React, { useEffect, useMemo, useState } from 'react';
import { AdvancedMarker, APIProvider, Map, Pin } from '@vis.gl/react-google-maps';
import {
  collection,
  doc,
  getDoc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  AlertTriangle,
  Bike,
  Check,
  CheckCircle2,
  Clock,
  DollarSign,
  FlaskConical,
  KeyRound,
  MapPin,
  Play,
  Plus,
  RefreshCw,
  ShieldAlert,
  UserPlus,
  Wallet,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import {
  advanceOfferClockForDemo,
  calculateCourierPayout,
  getCourierRegistrationStatus,
  markOrderCourierPayoutPaid,
  sortCouriersByFifoPriority,
} from '../../lib/dispatchService';
import { db } from '../../lib/firebase';
import { simulateDemoOrder, transitionOrderStatus } from '../../lib/orderService';
import { getTimestampMillis } from '../../lib/orderStateMachine';
import { formatCurrencyBRL, formatPhoneBR, isValidPhoneBR, sanitizeText, toE164Brazil } from '../../lib/validators';
import { DEFAULT_COURIER_WHATSAPP_TEMPLATE } from '../../lib/whatsapp';
import {
  Courier,
  CourierMode,
  CourierPayoutMode,
  CourierPrivateInfo,
  CourierRegistrationStatus,
  DeliveryConfirmMode,
  DispatchLog,
  Order,
  Store,
} from '../../types/domain';

interface StoreCouriersPanelProps {
  store: Store;
  onStoreUpdated?: () => Promise<void>;
}

export function StoreCouriersPanel({ store, onStoreUpdated }: StoreCouriersPanelProps) {
  const { firebaseUser, profile } = useAuth();
  const apiKey = import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined;
  const [quotaError, setQuotaError] = useState(false);

  const [ownCouriers, setOwnCouriers] = useState<Courier[]>([]);
  const [platformCouriers, setPlatformCouriers] = useState<Courier[]>([]);
  const [dispatchLogs, setDispatchLogs] = useState<DispatchLog[]>([]);
  const [deliveredOrders, setDeliveredOrders] = useState<Order[]>([]);
  const [privatePixMap, setPrivatePixMap] = useState<Record<string, string>>({});

  // Invite / add own courier state
  const [newUid, setNewUid] = useState('');
  const [newName, setNewName] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newVehicle, setNewVehicle] = useState<'moto' | 'bicicleta' | 'carro'>('moto');
  const [newPlate, setNewPlate] = useState('');
  const [newPixKey, setNewPixKey] = useState('');
  const [savingCourier, setSavingCourier] = useState(false);

  // Dispatch settings state
  const [courierMode, setCourierMode] = useState<CourierMode>(
    store.courierMode || 'both_own_first'
  );
  const [dispatchMode, setDispatchMode] = useState<'auto' | 'manual'>(
    store.dispatchMode || 'auto'
  );
  const [dispatchTriggerStatus, setDispatchTriggerStatus] = useState<'confirmed' | 'ready'>(
    store.dispatchTriggerStatus || 'ready'
  );
  const [offerTimeoutSeconds, setOfferTimeoutSeconds] = useState<number>(
    store.offerTimeoutSeconds ?? 30
  );
  const [maxDispatchLoops, setMaxDispatchLoops] = useState<number>(store.maxDispatchLoops ?? 2);
  const [requireCourierAccept, setRequireCourierAccept] = useState<boolean>(
    store.requireCourierAccept ?? false
  );
  const [deliveryConfirmMode, setDeliveryConfirmMode] = useState<DeliveryConfirmMode>(
    store.deliveryConfirmMode || 'code'
  );
  const [courierPayoutMode, setCourierPayoutMode] = useState<CourierPayoutMode>(
    store.courierPayoutMode || 'fixed'
  );
  const [courierFixedFee, setCourierFixedFee] = useState<number>(store.courierFixedFee ?? 7);
  const [courierBaseFee, setCourierBaseFee] = useState<number>(store.courierBaseFee ?? 4.5);
  const [courierPerKmFee, setCourierPerKmFee] = useState<number>(store.courierPerKmFee ?? 1.5);
  const [courierWhatsappTemplate, setCourierWhatsappTemplate] = useState<string>(
    store.courierWhatsappTemplate || DEFAULT_COURIER_WHATSAPP_TEMPLATE
  );
  const [autoOpenCourierWhatsapp, setAutoOpenCourierWhatsapp] = useState<boolean>(
    store.autoOpenCourierWhatsapp ?? false
  );
  const [savingSettings, setSavingSettings] = useState(false);

  // Simulation & feedback
  const [simBusy, setSimBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    const onQuota = () => setQuotaError(true);
    window.addEventListener('gmp-quota-exceeded', onQuota);
    return () => window.removeEventListener('gmp-quota-exceeded', onQuota);
  }, []);

  useEffect(() => {
    const unsubOwn = onSnapshot(
      query(
        collection(db, 'couriers'),
        where('storeId', '==', store.id),
        where('affiliationType', '==', 'store'),
        limit(50)
      ),
      (snap) => {
        setOwnCouriers(snap.docs.map((d) => d.data() as Courier));
      },
      () => {}
    );

    const unsubPlat = onSnapshot(
      query(collection(db, 'couriers'), where('affiliationType', '==', 'platform'), limit(80)),
      (snap) => {
        setPlatformCouriers(snap.docs.map((d) => d.data() as Courier));
      },
      () => {}
    );

    const unsubLogs = onSnapshot(
      query(
        collection(db, 'dispatchLogs'),
        where('storeId', '==', store.id),
        orderBy('createdAt', 'desc'),
        limit(30)
      ),
      (snap) => {
        setDispatchLogs(snap.docs.map((d) => d.data() as DispatchLog));
      },
      () => {}
    );

    const unsubOrders = onSnapshot(
      query(
        collection(db, 'orders'),
        where('storeId', '==', store.id),
        orderBy('createdAt', 'desc'),
        limit(40)
      ),
      (snap) => {
        setDeliveredOrders(
          snap.docs
            .map((d) => d.data() as Order)
            .filter((o) => o.deliveryType === 'delivery' && o.courierId && o.status === 'ENTREGUE')
        );
      },
      () => {}
    );

    return () => {
      unsubOwn();
      unsubPlat();
      unsubLogs();
      unsubOrders();
    };
  }, [store.id]);

  // Fetch private Pix keys for own store couriers
  useEffect(() => {
    ownCouriers.forEach((c) => {
      if (privatePixMap[c.uid] !== undefined) return;
      getDoc(doc(db, 'couriers', c.uid, 'private', 'info'))
        .then((snap) => {
          if (snap.exists()) {
            const p = snap.data() as CourierPrivateInfo;
            setPrivatePixMap((prev) => ({ ...prev, [c.uid]: p.pixKey || '' }));
          } else {
            setPrivatePixMap((prev) => ({ ...prev, [c.uid]: '' }));
          }
        })
        .catch(() => {});
    });
  }, [ownCouriers, privatePixMap]);

  const allRelevantCouriers = useMemo(() => {
    const map: Record<string, Courier> = {};
    ownCouriers.forEach((c) => {
      map[c.uid] = c;
    });
    if (courierMode !== 'own_only') {
      platformCouriers.forEach((c) => {
        if (!map[c.uid]) map[c.uid] = c;
      });
    }
    return Object.values(map);
  }, [ownCouriers, platformCouriers, courierMode]);

  const fifoOnlineQueue = useMemo(() => {
    const eligible = allRelevantCouriers.filter(
      (c) => c.approved && getCourierRegistrationStatus(c) === 'APROVADO' && c.status === 'ONLINE_LIVRE'
    );
    return sortCouriersByFifoPriority(eligible, { ...store, courierMode });
  }, [allRelevantCouriers, store, courierMode]);

  const activeDeliveries = useMemo(
    () => allRelevantCouriers.filter((c) => c.status === 'EM_ENTREGA' || c.status === 'OFERTA_PENDENTE'),
    [allRelevantCouriers]
  );

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    setFeedback(null);
    try {
      await updateDoc(doc(db, 'stores', store.id), {
        courierMode,
        dispatchMode,
        dispatchTriggerStatus,
        offerTimeoutSeconds: Math.max(15, Math.min(180, Number(offerTimeoutSeconds) || 30)),
        maxDispatchLoops: Math.max(1, Math.min(5, Number(maxDispatchLoops) || 2)),
        requireCourierAccept,
        deliveryConfirmMode,
        courierPayoutMode,
        courierFixedFee: Number(courierFixedFee) || 0,
        courierBaseFee: Number(courierBaseFee) || 0,
        courierPerKmFee: Number(courierPerKmFee) || 0,
        courierWhatsappTemplate: courierWhatsappTemplate.trim(),
        autoOpenCourierWhatsapp,
        updatedAt: serverTimestamp(),
      });
      await onStoreUpdated?.();
      setFeedback({ type: 'ok', text: 'Regras de despacho e entregadores atualizadas!' });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Erro ao salvar configurações.',
      });
    } finally {
      setSavingSettings(false);
    }
  };

  const handleCreateOwnCourier = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    if (!isValidPhoneBR(newPhone)) {
      setFeedback({ type: 'err', text: 'Informe um telefone válido com DDD.' });
      return;
    }
    setSavingCourier(true);
    try {
      const uid =
        newUid.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) ||
        `own_${store.id.slice(0, 8)}_${Date.now().toString(36)}`;
      const now = Date.now();
      await setDoc(
        doc(db, 'couriers', uid),
        {
          uid,
          name: sanitizeText(newName, 80),
          phone: toE164Brazil(newPhone).slice(0, 30),
          vehicleType: newVehicle,
          ...(newPlate.trim() ? { vehiclePlate: newPlate.trim().toUpperCase().slice(0, 12) } : {}),
          affiliationType: 'store',
          storeId: store.id,
          storeName: store.name,
          registrationStatus: 'APROVADO',
          approved: true,
          status: 'OFFLINE',
          onlineSince: 0,
          queueSince: 0,
          lgpdAccepted: true,
          lgpdAcceptedAt: now,
          completedDeliveries: 0,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );

      await setDoc(
        doc(db, 'courierQueue', uid),
        {
          uid,
          affiliationType: 'store',
          storeId: store.id,
          registrationStatus: 'APROVADO',
          status: 'OFFLINE',
          queueSince: 0,
          lastHeartbeatAt: 0,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );

      if (newPixKey.trim()) {
        await setDoc(
          doc(db, 'couriers', uid, 'private', 'info'),
          {
            uid,
            pixKey: sanitizeText(newPixKey, 120),
            lgpdAccepted: true,
            lgpdAcceptedAt: now,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );
      }

      setNewUid('');
      setNewName('');
      setNewPhone('');
      setNewPlate('');
      setNewPixKey('');
      setFeedback({ type: 'ok', text: 'Entregador próprio cadastrado e aprovado!' });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Erro ao cadastrar entregador.',
      });
    } finally {
      setSavingCourier(false);
    }
  };

  const handleSetOwnRegistrationStatus = async (
    courier: Courier,
    nextReg: CourierRegistrationStatus
  ) => {
    try {
      const approved = nextReg === 'APROVADO';
      await updateDoc(doc(db, 'couriers', courier.uid), {
        registrationStatus: nextReg,
        approved,
        ...(approved ? {} : { status: 'OFFLINE', currentOfferId: '' }),
        updatedAt: serverTimestamp(),
      });
      await setDoc(
        doc(db, 'courierQueue', courier.uid),
        {
          uid: courier.uid,
          affiliationType: courier.affiliationType,
          ...(courier.storeId ? { storeId: courier.storeId } : {}),
          registrationStatus: nextReg,
          status: approved ? courier.status || 'OFFLINE' : 'OFFLINE',
          queueSince: Number(courier.queueSince || 0),
          lastHeartbeatAt: Number(courier.lastHeartbeatAt || 0),
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
      setFeedback({ type: 'ok', text: `${courier.name} atualizado para ${nextReg}.` });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Sem permissão para alterar status.',
      });
    }
  };

  // SIMULATION PANEL HANDLERS
  const handleSimulateCouriersOnline = async () => {
    setSimBusy(true);
    setFeedback(null);
    try {
      const now = Date.now();
      const baseLat = store.lat ?? -23.5614;
      const baseLng = store.lng ?? -46.6558;
      const samples = [
        {
          uid: `demo_store_${store.id.slice(0, 8)}_1`,
          name: 'Diego Próprio (Demo)',
          phone: '+5511991112201',
          vehicleType: 'moto' as const,
          vehiclePlate: 'MOT1A22',
          affiliationType: 'store' as const,
          storeId: store.id,
          storeName: store.name,
          queueSince: now - 120_000,
          lat: baseLat + 0.002,
          lng: baseLng - 0.002,
        },
        {
          uid: `demo_store_${store.id.slice(0, 8)}_2`,
          name: 'Camila Bike (Demo)',
          phone: '+5511991112202',
          vehicleType: 'bicicleta' as const,
          affiliationType: 'store' as const,
          storeId: store.id,
          storeName: store.name,
          queueSince: now - 60_000,
          lat: baseLat - 0.003,
          lng: baseLng + 0.001,
        },
      ];

      for (const s of samples) {
        await setDoc(
          doc(db, 'couriers', s.uid),
          {
            ...s,
            registrationStatus: 'APROVADO',
            approved: true,
            status: 'ONLINE_LIVRE',
            onlineSince: s.queueSince,
            lastHeartbeatAt: now,
            lgpdAccepted: true,
            completedDeliveries: 14,
            ratingAvg: 4.9,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );
        await setDoc(
          doc(db, 'courierQueue', s.uid),
          {
            uid: s.uid,
            affiliationType: s.affiliationType,
            storeId: s.storeId,
            registrationStatus: 'APROVADO',
            status: 'ONLINE_LIVRE',
            queueSince: s.queueSince,
            lastHeartbeatAt: now,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );
      }

      setFeedback({
        type: 'ok',
        text: 'Entregadores demo colocados ONLINE_LIVRE na fila FIFO!',
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Erro ao simular entregadores.',
      });
    } finally {
      setSimBusy(false);
    }
  };

  const handleSimulateReadyOrder = async () => {
    setSimBusy(true);
    setFeedback(null);
    try {
      const created = await simulateDemoOrder(store);
      const actorUid = firebaseUser?.uid || 'sim';
      const actorName = profile?.displayName || 'Simulador';
      await transitionOrderStatus({
        order: created.order,
        nextStatus: 'CONFIRMADO',
        actorUid,
        actorName,
        estimatedMinutes: 30,
      });
      await transitionOrderStatus({
        order: { ...created.order, status: 'CONFIRMADO' },
        nextStatus: 'EM_PREPARO',
        actorUid,
        actorName,
      });
      await transitionOrderStatus({
        order: { ...created.order, status: 'EM_PREPARO' },
        nextStatus: 'PRONTO',
        actorUid,
        actorName,
      });
      setFeedback({
        type: 'ok',
        text: `Pedido #${created.orderNumber} criado e avançado para PRONTO (despacho automático acionado se ativo)!`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Erro ao simular pedido pronto.',
      });
    } finally {
      setSimBusy(false);
    }
  };

  const handleAdvanceOfferClock = async () => {
    setSimBusy(true);
    setFeedback(null);
    try {
      const count = await advanceOfferClockForDemo(store.id);
      setFeedback({
        type: 'ok',
        text:
          count > 0
            ? `${count} oferta(s) pendente(s) expirada(s) e repassada(s) para o próximo entregador da fila.`
            : 'Nenhuma oferta pendente no momento.',
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Erro ao avançar relógio das ofertas.',
      });
    } finally {
      setSimBusy(false);
    }
  };

  const payoutPreview = calculateCourierPayout(
    {
      ...store,
      courierPayoutMode,
      courierFixedFee,
      courierBaseFee,
      courierPerKmFee,
    },
    3.5
  );

  return (
    <div className="space-y-6">
      {feedback && (
        <div
          className={`p-3.5 rounded-2xl border text-xs font-semibold flex items-center justify-between gap-2 ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-900 text-emerald-800 dark:text-emerald-200'
              : 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-900 text-red-700 dark:text-red-300'
          }`}
        >
          <span>{feedback.text}</span>
          <button type="button" onClick={() => setFeedback(null)} className="font-bold px-2">
            ×
          </button>
        </div>
      )}

      {/* SIMULATION PANEL */}
      <section className="bg-amber-50/70 dark:bg-amber-950/20 border border-amber-300 dark:border-amber-800 rounded-3xl p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-base font-extrabold flex items-center gap-2 text-amber-900 dark:text-amber-200">
              <FlaskConical className="w-4 h-4" />
              Painel de Simulação Logística (Teste completo)
            </h2>
            <p className="text-xs text-amber-800/80 dark:text-amber-300/80">
              Teste a fila FIFO, disparo automático/manual e expiração de ofertas sem precisar de vários aparelhos.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2.5">
          <button
            type="button"
            disabled={simBusy}
            onClick={handleSimulateCouriersOnline}
            className="px-4 py-2.5 min-h-[44px] rounded-xl bg-white dark:bg-stone-900 border border-amber-300 dark:border-amber-700 text-xs font-bold flex items-center gap-1.5 hover:bg-amber-100/50"
          >
            <Bike className="w-4 h-4 text-emerald-600" />
            Simular entregadores online
          </button>
          <button
            type="button"
            disabled={simBusy}
            onClick={handleSimulateReadyOrder}
            className="px-4 py-2.5 min-h-[44px] rounded-xl bg-white dark:bg-stone-900 border border-amber-300 dark:border-amber-700 text-xs font-bold flex items-center gap-1.5 hover:bg-amber-100/50"
          >
            <Play className="w-4 h-4 text-[#EA1D2C]" />
            Simular pedido pronto
          </button>
          <button
            type="button"
            disabled={simBusy}
            onClick={handleAdvanceOfferClock}
            className="px-4 py-2.5 min-h-[44px] rounded-xl bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 text-xs font-bold flex items-center gap-1.5"
          >
            <Clock className="w-4 h-4" />
            Avançar relógio das ofertas
          </button>
        </div>
      </section>

      {/* LIVE MAP + FIFO QUEUE */}
      <div className="grid lg:grid-cols-2 gap-6">
        <section className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-5 space-y-3">
          <h3 className="font-display text-base font-bold flex items-center gap-2">
            <MapPin className="w-4 h-4 text-[#EA1D2C]" />
            Mapa ao vivo da frota ({fifoOnlineQueue.length + activeDeliveries.length} ativos)
          </h3>

          {apiKey && !quotaError && typeof store.lat === 'number' && typeof store.lng === 'number' ? (
            <div className="w-full h-64 rounded-2xl overflow-hidden border border-stone-200 dark:border-stone-700">
              <APIProvider apiKey={apiKey} libraries={['marker']}>
                <Map
                  mapId="DEMO_MAP_ID"
                  defaultCenter={{ lat: store.lat, lng: store.lng }}
                  defaultZoom={13}
                  gestureHandling="cooperative"
                  disableDefaultUI
                  internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
                >
                  <AdvancedMarker position={{ lat: store.lat, lng: store.lng }} title={store.name}>
                    <Pin background="#EA1D2C" borderColor="#991B1B" glyphColor="#FFFFFF" />
                  </AdvancedMarker>
                  {allRelevantCouriers
                    .filter((c) => c.status !== 'OFFLINE' && typeof c.lat === 'number' && typeof c.lng === 'number')
                    .map((c) => (
                      <AdvancedMarker
                        key={c.uid}
                        position={{ lat: c.lat!, lng: c.lng! }}
                        title={`${c.name} (${c.status})`}
                      >
                        <Pin
                          background={c.status === 'EM_ENTREGA' ? '#0284C7' : '#059669'}
                          borderColor="#064E3B"
                          glyphColor="#FFFFFF"
                        />
                      </AdvancedMarker>
                    ))}
                </Map>
              </APIProvider>
            </div>
          ) : (
            <div className="p-4 rounded-2xl bg-stone-50 dark:bg-stone-800/60 border border-stone-200 dark:border-stone-700 text-xs space-y-1.5">
              <p className="font-semibold">Resumo geográfico da frota:</p>
              {allRelevantCouriers.filter((c) => c.status !== 'OFFLINE').length === 0 ? (
                <p className="text-stone-500">Nenhum entregador online no momento.</p>
              ) : (
                allRelevantCouriers
                  .filter((c) => c.status !== 'OFFLINE')
                  .map((c) => (
                    <p key={c.uid} className="font-mono text-[11px]">
                      {c.name} · {c.status}{' '}
                      {typeof c.lat === 'number' ? `(${c.lat.toFixed(4)}, ${c.lng?.toFixed(4)})` : ''}
                    </p>
                  ))
              )}
            </div>
          )}
        </section>

        <section className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-display text-base font-bold">
              Fila FIFO Online ({fifoOnlineQueue.length})
            </h3>
            <span className="text-[11px] text-stone-500">Ordem do próximo disparo</span>
          </div>

          {fifoOnlineQueue.length === 0 ? (
            <p className="text-xs text-stone-500 py-8 text-center">
              Nenhum entregador ONLINE_LIVRE disponível para o modo atual ({courierMode}).
            </p>
          ) : (
            <ol className="space-y-2 max-h-64 overflow-y-auto">
              {fifoOnlineQueue.map((c, idx) => {
                const waitMins = Math.max(
                  0,
                  Math.floor((Date.now() - (c.queueSince || c.onlineSince || Date.now())) / 60_000)
                );
                return (
                  <li
                    key={c.uid}
                    className="p-3 rounded-2xl border border-stone-200 dark:border-stone-800 flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="w-7 h-7 rounded-xl bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-200 font-mono font-extrabold flex items-center justify-center shrink-0">
                        {idx + 1}º
                      </span>
                      <div className="min-w-0">
                        <p className="font-bold truncate">{c.name}</p>
                        <p className="text-[11px] text-stone-500">
                          {c.affiliationType === 'store' ? 'Próprio da loja' : 'Plataforma'} ·{' '}
                          {c.vehicleType}
                        </p>
                      </div>
                    </div>
                    <span className="font-mono text-[11px] text-stone-500 shrink-0 tabular-nums">
                      {waitMins} min na fila
                    </span>
                  </li>
                );
              })}
            </ol>
          )}
        </section>
      </div>

      {/* OWN COURIERS MANAGEMENT & INVITE */}
      <section className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-6 space-y-5">
        <div>
          <h3 className="font-display text-lg font-bold flex items-center gap-2">
            <UserPlus className="w-5 h-5 text-[#EA1D2C]" />
            Entregadores Próprios da Loja ({ownCouriers.length})
          </h3>
          <p className="text-xs text-stone-500">
            Cadastre ou aprove entregadores exclusivos da loja. Novos interessados também podem se cadastrar em{' '}
            <code className="font-mono">/entregador/cadastro</code> escolhendo vínculo próprio com {store.name}.
          </p>
        </div>

        <form
          onSubmit={handleCreateOwnCourier}
          className="p-4 rounded-2xl bg-stone-50 dark:bg-stone-800/40 border border-stone-200 dark:border-stone-700 grid sm:grid-cols-3 gap-3"
        >
          <input
            type="text"
            required
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="Nome completo *"
            className="px-3 py-2 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 text-xs"
          />
          <input
            type="tel"
            required
            value={newPhone}
            onChange={(e) => setNewPhone(formatPhoneBR(e.target.value))}
            placeholder="WhatsApp (11) 99999-9999 *"
            className="px-3 py-2 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 text-xs"
          />
          <select
            value={newVehicle}
            onChange={(e) => setNewVehicle(e.target.value as 'moto' | 'bicicleta' | 'carro')}
            className="px-3 py-2 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 text-xs"
          >
            <option value="moto">Moto</option>
            <option value="bicicleta">Bicicleta</option>
            <option value="carro">Carro</option>
          </select>
          <input
            type="text"
            value={newPlate}
            onChange={(e) => setNewPlate(e.target.value.toUpperCase())}
            placeholder="Placa (opcional)"
            className="px-3 py-2 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 text-xs font-mono"
          />
          <input
            type="text"
            value={newPixKey}
            onChange={(e) => setNewPixKey(e.target.value)}
            placeholder="Chave Pix (privada)"
            className="px-3 py-2 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 text-xs"
          />
          <button
            type="submit"
            disabled={savingCourier}
            className="px-4 py-2 min-h-[44px] rounded-xl bg-[#EA1D2C] text-white text-xs font-bold flex items-center justify-center gap-1.5"
          >
            <Plus className="w-4 h-4" />
            {savingCourier ? 'Salvando...' : 'Adicionar próprio'}
          </button>
        </form>

        <div className="space-y-2.5">
          {ownCouriers.map((c) => {
            const reg = getCourierRegistrationStatus(c);
            return (
              <div
                key={c.uid}
                className="p-3.5 rounded-2xl border border-stone-200 dark:border-stone-800 flex flex-wrap items-center justify-between gap-3 text-xs"
              >
                <div>
                  <p className="font-bold text-sm">
                    {c.name}{' '}
                    <span className="font-mono text-[11px] font-normal text-stone-500">
                      · {c.vehicleType} {c.vehiclePlate || ''} · {c.status}
                    </span>
                  </p>
                  <p className="text-stone-500">
                    {c.phone} · Entregas: {c.completedDeliveries || 0}
                    {privatePixMap[c.uid] ? ` · Pix: ${privatePixMap[c.uid]}` : ''}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`px-2.5 py-1 rounded-lg font-mono font-bold text-[11px] ${
                      reg === 'APROVADO'
                        ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                        : reg === 'PENDENTE'
                          ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                          : 'bg-red-100 text-red-800 dark:bg-red-950/60 dark:text-red-300'
                    }`}
                  >
                    {reg}
                  </span>
                  {reg !== 'APROVADO' && (
                    <button
                      type="button"
                      onClick={() => void handleSetOwnRegistrationStatus(c, 'APROVADO')}
                      className="px-3 py-1.5 min-h-[36px] rounded-xl bg-emerald-600 text-white font-semibold"
                    >
                      Aprovar
                    </button>
                  )}
                  {reg !== 'BLOQUEADO' && (
                    <button
                      type="button"
                      onClick={() => void handleSetOwnRegistrationStatus(c, 'BLOQUEADO')}
                      className="px-3 py-1.5 min-h-[36px] rounded-xl border border-red-200 dark:border-red-900 text-red-600 font-semibold"
                    >
                      Bloquear
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* DISPATCH & PAYOUT SETTINGS */}
      <form
        onSubmit={handleSaveSettings}
        className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-6 space-y-5"
      >
        <div>
          <h3 className="font-display text-lg font-bold">
            Regras de Despacho, Pagamento ao Entregador e WhatsApp
          </h3>
          <p className="text-xs text-stone-500">
            Configure como a fila FIFO escolhe entregadores, calcula repasses e formata mensagens.
          </p>
        </div>

        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4 text-xs">
          <div>
            <label className="block font-semibold mb-1">Frota utilizada pela loja</label>
            <select
              value={courierMode}
              onChange={(e) => setCourierMode(e.target.value as CourierMode)}
              className="w-full px-3 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950"
            >
              <option value="both_own_first">Próprios primeiro + Plataforma</option>
              <option value="own_only">Somente entregadores próprios</option>
              <option value="platform_only">Somente entregadores da plataforma</option>
            </select>
          </div>

          <div>
            <label className="block font-semibold mb-1">Modo de despacho</label>
            <select
              value={dispatchMode}
              onChange={(e) => setDispatchMode(e.target.value as 'auto' | 'manual')}
              className="w-full px-3 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950"
            >
              <option value="auto">Automático (fila FIFO)</option>
              <option value="manual">Manual pela loja</option>
            </select>
          </div>

          <div>
            <label className="block font-semibold mb-1">Gatilho do despacho automático</label>
            <select
              value={dispatchTriggerStatus}
              onChange={(e) => setDispatchTriggerStatus(e.target.value as 'confirmed' | 'ready')}
              className="w-full px-3 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950"
            >
              <option value="ready">Quando pedido ficar PRONTO</option>
              <option value="confirmed">Quando pedido for CONFIRMADO</option>
            </select>
          </div>

          <div>
            <label className="block font-semibold mb-1">Tempo para aceitar oferta (seg)</label>
            <input
              type="number"
              min={15}
              max={180}
              value={offerTimeoutSeconds}
              onChange={(e) => setOfferTimeoutSeconds(Number(e.target.value))}
              className="w-full px-3 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 font-mono"
            />
          </div>

          <div>
            <label className="block font-semibold mb-1">Voltas máximas na fila</label>
            <input
              type="number"
              min={1}
              max={5}
              value={maxDispatchLoops}
              onChange={(e) => setMaxDispatchLoops(Number(e.target.value))}
              className="w-full px-3 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 font-mono"
            />
          </div>

          <div>
            <label className="block font-semibold mb-1">Confirmação na entrega</label>
            <select
              value={deliveryConfirmMode}
              onChange={(e) => setDeliveryConfirmMode(e.target.value as DeliveryConfirmMode)}
              className="w-full px-3 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950"
            >
              <option value="code">Código de 4 dígitos do cliente</option>
              <option value="photo">Foto comprovante</option>
              <option value="none">Sem confirmação extra</option>
            </select>
          </div>
        </div>

        {/* Payout rules */}
        <div className="p-4 rounded-2xl bg-stone-50 dark:bg-stone-800/40 border border-stone-200 dark:border-stone-700 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-bold flex items-center gap-1.5">
              <DollarSign className="w-4 h-4 text-emerald-600" />
              Cálculo do repasse ao entregador
            </span>
            <span className="font-mono text-emerald-700 dark:text-emerald-300 font-bold">
              Prévia (3,5 km): {formatCurrencyBRL(payoutPreview)}
            </span>
          </div>

          <div className="grid sm:grid-cols-3 gap-3">
            <div>
              <label className="block font-semibold mb-1">Modelo de repasse</label>
              <select
                value={courierPayoutMode}
                onChange={(e) => setCourierPayoutMode(e.target.value as CourierPayoutMode)}
                className="w-full px-3 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900"
              >
                <option value="fixed">Valor fixo por entrega</option>
                <option value="per_km">Base + por km</option>
                <option value="tiers">Faixas de distância</option>
              </select>
            </div>
            {courierPayoutMode === 'fixed' ? (
              <div>
                <label className="block font-semibold mb-1">Valor fixo (R$)</label>
                <input
                  type="number"
                  step="0.5"
                  min={0}
                  value={courierFixedFee}
                  onChange={(e) => setCourierFixedFee(Number(e.target.value))}
                  className="w-full px-3 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 font-mono"
                />
              </div>
            ) : (
              <>
                <div>
                  <label className="block font-semibold mb-1">Base (R$)</label>
                  <input
                    type="number"
                    step="0.5"
                    min={0}
                    value={courierBaseFee}
                    onChange={(e) => setCourierBaseFee(Number(e.target.value))}
                    className="w-full px-3 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Adicional por km (R$)</label>
                  <input
                    type="number"
                    step="0.25"
                    min={0}
                    value={courierPerKmFee}
                    onChange={(e) => setCourierPerKmFee(Number(e.target.value))}
                    className="w-full px-3 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 font-mono"
                  />
                </div>
              </>
            )}
          </div>
        </div>

        {/* Checkboxes & WhatsApp Template */}
        <div className="space-y-3 text-xs">
          <label className="flex items-center gap-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={requireCourierAccept}
              onChange={(e) => setRequireCourierAccept(e.target.checked)}
              className="w-4 h-4 accent-[#EA1D2C]"
            />
            Exigir aceite do entregador mesmo em atribuição manual pela loja
          </label>
          <label className="flex items-start gap-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={autoOpenCourierWhatsapp}
              onChange={(e) => setAutoOpenCourierWhatsapp(e.target.checked)}
              className="mt-0.5 w-4 h-4 accent-[#EA1D2C]"
            />
            <span>
              Destacar botão instantâneo do WhatsApp ao vincular entregador
              <span className="block text-[11px] text-stone-500">
                Nota: sem WhatsApp Business API oficial, o envio via wa.me exige que você clique no botão e confirme o envio no WhatsApp Web.
              </span>
            </span>
          </label>

          <div>
            <label className="block font-semibold mb-1">
              Template WhatsApp para entregador (placeholders: {'{{numero}}'}, {'{{endereco_cliente}}'}, {'{{valor_cobrar}}'}, {'{{codigo_entrega}}'}, {'{{link_maps}}'}, {'{{link_waze}}'})
            </label>
            <textarea
              rows={5}
              value={courierWhatsappTemplate}
              onChange={(e) => setCourierWhatsappTemplate(e.target.value)}
              className="w-full p-3 rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 font-mono text-[11px]"
            />
          </div>
        </div>

        <button
          type="submit"
          disabled={savingSettings}
          className="px-6 py-3 min-h-[48px] rounded-xl bg-[#EA1D2C] text-white text-xs font-bold"
        >
          {savingSettings ? 'Salvando...' : 'Salvar configurações logísticas'}
        </button>
      </form>

      {/* PAYOUT SETTLEMENT + DISPATCH LOGS */}
      <div className="grid lg:grid-cols-2 gap-6">
        <section className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-5 space-y-3">
          <h3 className="font-display text-base font-bold flex items-center gap-2">
            <Wallet className="w-4 h-4 text-emerald-600" />
            Repasses de entregas concluídas ({deliveredOrders.length})
          </h3>
          {deliveredOrders.length === 0 ? (
            <p className="text-xs text-stone-500 py-6 text-center">Nenhuma entrega concluída ainda.</p>
          ) : (
            <div className="space-y-2 max-h-72 overflow-y-auto">
              {deliveredOrders.slice(0, 15).map((o) => (
                <div
                  key={o.id}
                  className="p-3 rounded-2xl border border-stone-200 dark:border-stone-800 flex items-center justify-between gap-2 text-xs"
                >
                  <div>
                    <p className="font-bold">
                      #{o.orderNumber} · {o.courierName || o.courierId}
                    </p>
                    <p className="text-[11px] text-stone-500 font-mono tabular-nums">
                      {formatCurrencyBRL(o.courierPayout || 0)}
                    </p>
                  </div>
                  {o.courierPayoutStatus === 'paid' ? (
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 font-semibold">
                      <CheckCircle2 className="w-3.5 h-3.5" /> Pago
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void markOrderCourierPayoutPaid(o.id)}
                      className="px-3 py-1.5 min-h-[36px] rounded-xl bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 font-semibold"
                    >
                      Marcar pago
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-5 space-y-3">
          <h3 className="font-display text-base font-bold flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-[#EA1D2C]" />
            Auditoria de Despacho ({dispatchLogs.length})
          </h3>
          {dispatchLogs.length === 0 ? (
            <p className="text-xs text-stone-500 py-6 text-center">Nenhum evento de despacho ainda.</p>
          ) : (
            <div className="space-y-2 max-h-72 overflow-y-auto">
              {dispatchLogs.map((log) => (
                <div
                  key={log.id}
                  className="p-3 rounded-xl bg-stone-50 dark:bg-stone-800/50 text-xs space-y-0.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-bold text-[11px]">
                      #{log.orderNumber} · {log.event}
                    </span>
                    <span className="text-[10px] text-stone-400">
                      {new Date(getTimestampMillis(log.createdAt)).toLocaleTimeString('pt-BR', {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </div>
                  <p className="text-stone-600 dark:text-stone-300">{log.details}</p>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
