import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  collection,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  AlertTriangle,
  Award,
  Bell,
  Bike,
  Camera,
  CheckCircle2,
  ClipboardCopy,
  Clock,
  DollarSign,
  ExternalLink,
  History,
  Home,
  Lock,
  LogOut,
  Map as MapIcon,
  MessageCircle,
  Navigation,
  Phone,
  Power,
  Shield,
  Star,
  Store as StoreIcon,
  User,
  Volume2,
  WifiOff,
} from 'lucide-react';
import { CourierLiveMapModal } from '../components/courier/CourierLiveMapModal';
import { CourierOfferOverlay } from '../components/courier/CourierOfferOverlay';
import { NotificationSettingsPanel } from '../components/NotificationSettingsPanel';
import { CourierOnboardingGuide } from '../components/OnboardingChecklist';
import { useAuth } from '../contexts/AuthContext';
import {
  advanceDeliveryStage,
  getCourierRegistrationStatus,
  reportCourierIncident,
  sendCourierHeartbeat,
  toggleCourierOnlineStatus,
  updateCourierGpsLocation,
} from '../lib/dispatchService';
import { db } from '../lib/firebase';
import { listCourierOwnPayoutBatches } from '../lib/financialService';
import { uploadCourierImage } from '../lib/imageUpload';
import { formatCentsBRL } from '../lib/money';
import { getTimestampMillis } from '../lib/orderStateMachine';
import { isAudioContextUnlocked, unlockAudioContext } from '../lib/soundAlerts';
import { formatCurrencyBRL, formatPhoneBR, sanitizeText } from '../lib/validators';
import { buildWhatsAppLink, renderCourierWhatsAppMessage } from '../lib/whatsapp';
import {
  Courier,
  CourierPayoutBatch,
  CourierPrivateInfo,
  CourierQueueEntry,
  CourierRating,
  DeliveryStage,
  DispatchOffer,
  Order,
  OrderPrivateCustomer,
  Store,
} from '../types/domain';

type CourierTab = 'home' | 'deliveries' | 'earnings' | 'profile';
type EarningsPeriod = 'today' | 'week' | 'month';

const STAGE_SEQUENCE: { key: DeliveryStage; label: string; cta: string }[] = [
  { key: 'A_CAMINHO_LOJA', label: 'A caminho da loja', cta: 'Cheguei na loja' },
  { key: 'CHEGUEI_LOJA', label: 'Cheguei na loja', cta: 'Coletei o pedido (Sair p/ entrega)' },
  { key: 'COLETEI', label: 'Pedido coletado', cta: 'A caminho do cliente' },
  { key: 'A_CAMINHO_CLIENTE', label: 'A caminho do cliente', cta: 'Cheguei no cliente' },
  { key: 'CHEGUEI_CLIENTE', label: 'No local do cliente', cta: 'Finalizar entrega' },
  { key: 'ENTREGUE', label: 'Entregue', cta: 'Concluída' },
];

export function CourierPage() {
  const { authReady, firebaseUser, signOutUser } = useAuth();
  const [tab, setTab] = useState<CourierTab>('home');
  const [courier, setCourier] = useState<Courier | null>(null);
  const [privateInfo, setPrivateInfo] = useState<CourierPrivateInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [queueEntries, setQueueEntries] = useState<CourierQueueEntry[]>([]);
  const [pendingOffer, setPendingOffer] = useState<DispatchOffer | null>(null);
  const [courierOrders, setCourierOrders] = useState<Order[]>([]);
  const [activeStore, setActiveStore] = useState<Store | null>(null);
  const [activePrivateCustomer, setActivePrivateCustomer] = useState<OrderPrivateCustomer | null>(null);
  const [ratings, setRatings] = useState<CourierRating[]>([]);
  const [payoutBatches, setPayoutBatches] = useState<CourierPayoutBatch[]>([]);

  // Operational controls
  const [busyToggle, setBusyToggle] = useState(false);
  const [actionError, setActionError] = useState('');
  const [actionSuccess, setActionSuccess] = useState('');
  const [isOnlineNet, setIsOnlineNet] = useState(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [soundUnlocked, setSoundUnlocked] = useState(() => isAudioContextUnlocked());
  const [wakeLockActive, setWakeLockActive] = useState(false);
  const wakeLockRef = useRef<{ release: () => Promise<void> } | null>(null);

  // GPS state
  const [gpsEnabled, setGpsEnabled] = useState(true);
  const [gpsError, setGpsError] = useState('');
  const [mapModalOpen, setMapModalOpen] = useState(false);

  // Delivery confirmation / incident modals
  const [confirmModalOpen, setConfirmModalOpen] = useState(false);
  const [codeInput, setCodeInput] = useState('');
  const [proofPhotoUrl, setProofPhotoUrl] = useState('');
  const [uploadingProof, setUploadingProof] = useState(false);
  const [advancingStage, setAdvancingStage] = useState(false);

  const [incidentOpen, setIncidentOpen] = useState(false);
  const [incidentType, setIncidentType] = useState('Cliente ausente no local');
  const [incidentNotes, setIncidentNotes] = useState('');
  const [incidentReturnQueue, setIncidentReturnQueue] = useState(true);
  const [incidentBusy, setIncidentBusy] = useState(false);

  // Earnings filter & profile edit
  const [earningsPeriod, setEarningsPeriod] = useState<EarningsPeriod>('week');
  const [editPhone, setEditPhone] = useState('');
  const [editVehicle, setEditVehicle] = useState<'moto' | 'bicicleta' | 'carro'>('moto');
  const [editPlate, setEditPlate] = useState('');
  const [editPix, setEditPix] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);

  // Monitor browser connectivity
  useEffect(() => {
    const up = () => setIsOnlineNet(true);
    const down = () => setIsOnlineNet(false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    return () => {
      window.removeEventListener('online', up);
      window.removeEventListener('offline', down);
    };
  }, []);

  // Load courier profile, queue, offers, orders, ratings
  useEffect(() => {
    if (!authReady) return;
    if (!firebaseUser) {
      setLoading(false);
      return;
    }

    const uid = firebaseUser.uid;
    setLoading(true);

    const unsubCourier = onSnapshot(
      doc(db, 'couriers', uid),
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() as Courier;
          setCourier(data);
          setEditPhone(formatPhoneBR(data.phone || ''));
          setEditVehicle(data.vehicleType || 'moto');
          setEditPlate(data.vehiclePlate || '');
        } else {
          setCourier(null);
        }
        setLoading(false);
      },
      () => setLoading(false)
    );

    getDoc(doc(db, 'couriers', uid, 'private', 'info'))
      .then((snap) => {
        if (snap.exists()) {
          const p = snap.data() as CourierPrivateInfo;
          setPrivateInfo(p);
          setEditPix(p.pixKey || '');
        }
      })
      .catch(() => {});

    listCourierOwnPayoutBatches(uid)
      .then((batches) => setPayoutBatches(batches))
      .catch(() => {});

    const unsubQueue = onSnapshot(
      query(collection(db, 'courierQueue'), where('status', '==', 'ONLINE_LIVRE'), limit(100)),
      (snap) => {
        const list = snap.docs.map((d) => d.data() as CourierQueueEntry);
        setQueueEntries(list);
      },
      () => {}
    );

    const unsubOffers = onSnapshot(
      query(
        collection(db, 'dispatchOffers'),
        where('courierId', '==', uid),
        where('status', '==', 'PENDENTE'),
        limit(5)
      ),
      (snap) => {
        if (snap.empty) {
          setPendingOffer(null);
        } else {
          const sorted = snap.docs
            .map((d) => d.data() as DispatchOffer)
            .sort((a, b) => b.expiresAt - a.expiresAt);
          setPendingOffer(sorted[0]);
        }
      },
      () => {}
    );

    const unsubOrders = onSnapshot(
      query(collection(db, 'orders'), where('courierId', '==', uid), limit(60)),
      (snap) => {
        const list = snap.docs
          .map((d) => d.data() as Order)
          .sort((a, b) => getTimestampMillis(b.createdAt) - getTimestampMillis(a.createdAt));
        setCourierOrders(list);
      },
      () => {}
    );

    const unsubRatings = onSnapshot(
      query(collection(db, 'courierRatings'), where('courierId', '==', uid), limit(30)),
      (snap) => {
        setRatings(snap.docs.map((d) => d.data() as CourierRating));
      },
      () => {}
    );

    return () => {
      unsubCourier();
      unsubQueue();
      unsubOffers();
      unsubOrders();
      unsubRatings();
    };
  }, [authReady, firebaseUser]);

  const activeOrder = useMemo(() => {
    if (!courier) return null;
    return (
      courierOrders.find(
        (o) =>
          (courier.currentOrderId && o.id === courier.currentOrderId) ||
          (o.status !== 'ENTREGUE' && o.status !== 'CANCELADO' && o.status !== 'RETIRADO')
      ) || null
    );
  }, [courier, courierOrders]);

  // Load active order store + private customer address when activeOrder exists
  useEffect(() => {
    if (!activeOrder) {
      setActiveStore(null);
      setActivePrivateCustomer(null);
      return;
    }

    let cancelled = false;
    Promise.all([
      getDoc(doc(db, 'stores', activeOrder.storeId)),
      getDoc(doc(db, 'orders', activeOrder.id, 'private', 'customer')),
    ])
      .then(([storeSnap, privSnap]) => {
        if (cancelled) return;
        if (storeSnap.exists()) setActiveStore(storeSnap.data() as Store);
        if (privSnap.exists()) setActivePrivateCustomer(privSnap.data() as OrderPrivateCustomer);
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [activeOrder]);

  // Heartbeat every 30s when online
  useEffect(() => {
    if (!courier || courier.status === 'OFFLINE') return;
    void sendCourierHeartbeat(courier).catch(() => {});
    const id = window.setInterval(() => {
      void sendCourierHeartbeat(courier).catch(() => {});
    }, 30000);
    return () => window.clearInterval(id);
  }, [courier]);

  // Live GPS tracking (~10s throttle inside dispatchService) during EM_ENTREGA
  useEffect(() => {
    if (!courier || courier.status !== 'EM_ENTREGA' || !activeOrder || !gpsEnabled) return;
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGpsError('Geolocalização indisponível neste navegador. Use a simulação no mapa.');
      return;
    }

    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        setGpsError('');
        void updateCourierGpsLocation({
          courier,
          orderId: activeOrder.id,
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
        }).catch(() => {});
      },
      (err) => {
        setGpsError(
          err.code === err.PERMISSION_DENIED
            ? 'Permissão de localização negada. Libere o GPS ou simule pelo botão do mapa.'
            : 'Sinal de GPS fraco no momento.'
        );
      },
      { enableHighAccuracy: true, maximumAge: 10000, timeout: 15000 }
    );

    return () => navigator.geolocation.clearWatch(watchId);
  }, [courier, activeOrder, gpsEnabled]);

  const queueRankInfo = useMemo(() => {
    if (!courier || courier.status !== 'ONLINE_LIVRE') return null;
    const eligible = queueEntries
      .filter((e) => {
        if (e.registrationStatus !== 'APROVADO') return false;
        if (courier.affiliationType === 'store') {
          return e.affiliationType === 'store' && e.storeId === courier.storeId;
        }
        return e.affiliationType === 'platform';
      })
      .sort((a, b) => (a.queueSince || 0) - (b.queueSince || 0));

    const idx = eligible.findIndex((e) => e.uid === courier.uid);
    return {
      position: idx >= 0 ? idx + 1 : 1,
      total: Math.max(eligible.length, 1),
    };
  }, [courier, queueEntries]);

  const handleToggleOnline = async () => {
    if (!courier) return;
    setActionError('');
    setActionSuccess('');
    setBusyToggle(true);
    try {
      const goOnline = courier.status === 'OFFLINE';
      await unlockAudioContext().then((ok) => setSoundUnlocked(ok));
      const res = await toggleCourierOnlineStatus(courier, goOnline);
      if (goOnline && res.dispatchedOrderId) {
        setActionSuccess('Você entrou na fila e já há um pedido aguardando oferta para você!');
      } else {
        setActionSuccess(
          goOnline ? 'Você está ONLINE na fila FIFO!' : 'Você ficou OFFLINE com segurança.'
        );
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Erro ao alterar disponibilidade.');
    } finally {
      setBusyToggle(false);
    }
  };

  const handleToggleWakeLock = async () => {
    const nav = navigator as unknown as {
      wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
    };
    if (!nav.wakeLock) {
      setActionError('Seu navegador não suporta manter a tela ativa automaticamente.');
      return;
    }
    if (wakeLockActive && wakeLockRef.current) {
      await wakeLockRef.current.release().catch(() => {});
      wakeLockRef.current = null;
      setWakeLockActive(false);
    } else {
      try {
        wakeLockRef.current = await nav.wakeLock.request('screen');
        setWakeLockActive(true);
      } catch {
        setActionError('Não foi possível ativar bloqueio de tela.');
      }
    }
  };

  const handleRequestNotifications = () => {
    setTab('profile');
  };

  const handleAdvanceStage = async (nextStage: DeliveryStage) => {
    if (!courier || !activeOrder) return;
    setActionError('');
    if (nextStage === 'ENTREGUE') {
      setConfirmModalOpen(true);
      return;
    }
    setAdvancingStage(true);
    try {
      await advanceDeliveryStage({
        order: activeOrder,
        courier,
        nextStage,
        store: activeStore,
      });
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Erro ao avançar etapa.');
    } finally {
      setAdvancingStage(false);
    }
  };

  const handleProofUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !courier) return;
    setUploadingProof(true);
    setActionError('');
    try {
      const url = await uploadCourierImage(file, courier.uid, 'proof');
      setProofPhotoUrl(url);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Erro ao subir foto.');
    } finally {
      setUploadingProof(false);
    }
  };

  const handleConfirmFinalDelivery = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!courier || !activeOrder) return;
    setAdvancingStage(true);
    setActionError('');
    try {
      const res = await advanceDeliveryStage({
        order: activeOrder,
        courier,
        nextStage: 'ENTREGUE',
        store: activeStore,
        confirmationCodeInput: codeInput,
        proofPhotoUrl: proofPhotoUrl || undefined,
      });
      setConfirmModalOpen(false);
      setCodeInput('');
      setProofPhotoUrl('');
      setActionSuccess(
        res.dispatchedNextOrderId
          ? 'Entrega concluída! Coordenadas GPS removidas (LGPD) e novo pedido enviado para você.'
          : 'Entrega finalizada! Coordenadas GPS removidas (LGPD) e você voltou ao fim da fila.'
      );
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Não foi possível finalizar entrega.');
    } finally {
      setAdvancingStage(false);
    }
  };

  const handleSubmitIncident = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!courier || !activeOrder) return;
    setIncidentBusy(true);
    setActionError('');
    try {
      await reportCourierIncident({
        order: activeOrder,
        courier,
        incidentType,
        notes: incidentNotes,
        returnToDispatch: incidentReturnQueue,
      });
      setIncidentOpen(false);
      setIncidentNotes('');
      setActionSuccess('Ocorrência registrada e comunicada à loja.');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Erro ao registrar ocorrência.');
    } finally {
      setIncidentBusy(false);
    }
  };

  const handleCopyDeliverySummary = useCallback(async () => {
    if (!activeOrder) return;
    const msg = renderCourierWhatsAppMessage({
      order: activeOrder,
      customerPrivate: activePrivateCustomer,
      storeAddress: activeStore?.address,
      trackingUrl: `${window.location.origin}/pedido/${activeOrder.id}`,
    });
    await navigator.clipboard.writeText(msg).catch(() => {});
    setActionSuccess('Dados da entrega copiados para a área de transferência!');
  }, [activeOrder, activePrivateCustomer, activeStore]);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!courier) return;
    setSavingProfile(true);
    setActionError('');
    try {
      await updateDoc(doc(db, 'couriers', courier.uid), {
        phone: sanitizeText(editPhone, 30),
        vehicleType: editVehicle,
        ...(editPlate.trim() ? { vehiclePlate: editPlate.trim().toUpperCase().slice(0, 12) } : {}),
        updatedAt: serverTimestamp(),
      });
      await setDoc(
        doc(db, 'couriers', courier.uid, 'private', 'info'),
        {
          uid: courier.uid,
          pixKey: sanitizeText(editPix, 120),
          lgpdAccepted: true,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
      setPrivateInfo((prev) => ({
        uid: courier.uid,
        ...(prev || { lgpdAccepted: true }),
        pixKey: sanitizeText(editPix, 120),
      }));
      setActionSuccess('Perfil atualizado!');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Erro ao salvar perfil.');
    } finally {
      setSavingProfile(false);
    }
  };

  const completedDeliveriesList = useMemo(
    () => courierOrders.filter((o) => o.status === 'ENTREGUE' || o.status === 'CANCELADO'),
    [courierOrders]
  );

  const earningsSummary = useMemo(() => {
    const now = Date.now();
    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);
    const cutoff =
      earningsPeriod === 'today'
        ? startOfDay.getTime()
        : earningsPeriod === 'week'
          ? now - 7 * 86_400_000
          : now - 30 * 86_400_000;

    const delivered = courierOrders.filter(
      (o) => o.status === 'ENTREGUE' && getTimestampMillis(o.createdAt) >= cutoff
    );

    const totalEarned = delivered.reduce((acc, o) => acc + Number(o.courierPayout || 0), 0);
    const paidEarned = delivered
      .filter((o) => o.courierPayoutStatus === 'paid')
      .reduce((acc, o) => acc + Number(o.courierPayout || 0), 0);
    const pendingEarned = Math.max(0, totalEarned - paidEarned);

    return { delivered, totalEarned, paidEarned, pendingEarned };
  }, [courierOrders, earningsPeriod]);

  if (!authReady || loading) {
    return (
      <div className="max-w-lg mx-auto p-4 space-y-4">
        <div className="h-44 rounded-3xl bg-stone-200 dark:bg-stone-800 animate-pulse" />
        <div className="h-44 rounded-3xl bg-stone-200 dark:bg-stone-800 animate-pulse" />
      </div>
    );
  }

  if (!firebaseUser) {
    return (
      <div className="max-w-md mx-auto px-4 py-12">
        <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-7 text-center space-y-4">
          <Bike className="w-10 h-10 text-[#EA1D2C] mx-auto" />
          <h1 className="font-display text-2xl font-extrabold">App do Entregador</h1>
          <p className="text-sm text-stone-600 dark:text-stone-400">
            Receba corridas em tempo real, acompanhe sua posição na fila e controle seus ganhos.
          </p>
          <div className="space-y-2.5 pt-2">
            <Link
              to="/entregador/cadastro"
              className="w-full inline-flex items-center justify-center px-6 py-3.5 min-h-[50px] rounded-2xl bg-[#EA1D2C] text-white text-sm font-bold"
            >
              Cadastrar / Entrar por SMS ou Google
            </Link>
            <Link
              to="/entrar"
              className="w-full inline-flex items-center justify-center px-6 py-3 min-h-[46px] rounded-2xl border border-stone-200 dark:border-stone-700 text-xs font-semibold"
            >
              Já tenho conta EntregaJá
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (!courier) {
    return (
      <div className="max-w-md mx-auto px-4 py-12">
        <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-7 text-center space-y-4">
          <Bike className="w-10 h-10 text-[#EA1D2C] mx-auto" />
          <h1 className="font-display text-xl font-extrabold">Complete seu perfil de entregador</h1>
          <p className="text-sm text-stone-600 dark:text-stone-400">
            Você ainda não possui cadastro de entregador vinculado a esta conta.
          </p>
          <Link
            to="/entregador/cadastro"
            className="w-full inline-flex items-center justify-center px-6 py-3.5 min-h-[50px] rounded-2xl bg-[#EA1D2C] text-white text-sm font-bold"
          >
            Fazer cadastro de entregador
          </Link>
        </div>
      </div>
    );
  }

  const regStatus = getCourierRegistrationStatus(courier);
  const currentStageIndex = activeOrder?.deliveryStage
    ? STAGE_SEQUENCE.findIndex((s) => s.key === activeOrder.deliveryStage)
    : 0;
  const safeStageIndex = currentStageIndex >= 0 ? currentStageIndex : 0;
  const currentStageObj = STAGE_SEQUENCE[safeStageIndex];
  const nextStageObj = STAGE_SEQUENCE[safeStageIndex + 1];

  const shareDeliveryWhatsAppUrl =
    activeOrder && courier.phone
      ? buildWhatsAppLink(
          courier.phone,
          renderCourierWhatsAppMessage({
            order: activeOrder,
            customerPrivate: activePrivateCustomer,
            storeAddress: activeStore?.address,
            trackingUrl: `${window.location.origin}/pedido/${activeOrder.id}`,
          })
        )
      : '';

  const customerWhatsAppUrl =
    activePrivateCustomer?.customerPhone && activeOrder
      ? buildWhatsAppLink(
          activePrivateCustomer.customerPhone,
          `Olá ${activePrivateCustomer.customerName}, sou ${courier.name}, entregador do seu pedido #${activeOrder.orderNumber} (${activeOrder.storeName}).`
        )
      : '';

  const confirmMode = activeStore?.deliveryConfirmMode || 'code';

  return (
    <div className="max-w-lg mx-auto px-4 py-4 pb-24 space-y-4">
      {/* Offer Overlay */}
      {pendingOffer && (
        <CourierOfferOverlay offer={pendingOffer} courierUid={courier.uid} />
      )}

      {/* Connectivity Warning */}
      {!isOnlineNet && (
        <div
          role="alert"
          className="p-3 rounded-2xl bg-red-600 text-white text-xs font-semibold flex items-center gap-2.5"
        >
          <WifiOff className="w-4 h-4 shrink-0" />
          <span>
            Sem conexão! Sem sinal por 2 minutos você sairá da fila e perderá sua posição.
          </span>
        </div>
      )}

      {/* Feedback messages */}
      {actionError && (
        <div className="p-3 rounded-2xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-center justify-between gap-2">
          <span>{actionError}</span>
          <button type="button" onClick={() => setActionError('')} className="font-bold px-2">
            ×
          </button>
        </div>
      )}
      {actionSuccess && (
        <div className="p-3 rounded-2xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-700 dark:text-emerald-300 flex items-center justify-between gap-2">
          <span>{actionSuccess}</span>
          <button type="button" onClick={() => setActionSuccess('')} className="font-bold px-2">
            ×
          </button>
        </div>
      )}

      {/* TAB 1: INÍCIO */}
      {tab === 'home' && (
        <div className="space-y-4">
          <CourierOnboardingGuide />

          {/* Header status card */}
          <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-5 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-12 h-12 rounded-2xl bg-stone-100 dark:bg-stone-800 overflow-hidden flex items-center justify-center shrink-0">
                  {courier.photoUrl ? (
                    <img src={courier.photoUrl} alt={courier.name} className="w-full h-full object-cover" />
                  ) : (
                    <Bike className="w-6 h-6 text-[#EA1D2C]" />
                  )}
                </div>
                <div className="min-w-0">
                  <h1 className="font-display text-lg font-extrabold truncate">{courier.name}</h1>
                  <p className="text-xs text-stone-500 truncate">
                    {courier.affiliationType === 'store'
                      ? `Próprio · ${courier.storeName || 'Loja'}`
                      : 'Plataforma (Multi-lojas)'}{' '}
                    · {courier.vehicleType.toUpperCase()}
                  </p>
                </div>
              </div>
              <span
                className={`font-mono text-[11px] font-bold px-2.5 py-1 rounded-lg ${
                  courier.status === 'ONLINE_LIVRE'
                    ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                    : courier.status === 'EM_ENTREGA'
                      ? 'bg-sky-100 text-sky-800 dark:bg-sky-950/60 dark:text-sky-300'
                      : courier.status === 'OFERTA_PENDENTE'
                        ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                        : 'bg-stone-100 text-stone-700 dark:bg-stone-800 dark:text-stone-300'
                }`}
              >
                {courier.status}
              </span>
            </div>

            {regStatus !== 'APROVADO' && (
              <div className="p-3.5 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 space-y-1">
                <p className="font-bold">
                  Cadastro {regStatus === 'PENDENTE' ? 'aguardando aprovação' : regStatus}
                </p>
                <p>
                  {regStatus === 'PENDENTE'
                    ? courier.affiliationType === 'store'
                      ? 'Aguarde o gerente da loja ou Master aprovar seu perfil para ficar online.'
                      : 'Aguarde o administrador Master aprovar seu perfil para entrar na fila.'
                    : courier.rejectionReason || 'Entre em contato com o suporte.'}
                </p>
              </div>
            )}

            {/* Big ONLINE/OFFLINE button */}
            {courier.status !== 'EM_ENTREGA' && (
              <button
                type="button"
                disabled={busyToggle || regStatus !== 'APROVADO'}
                onClick={handleToggleOnline}
                className={`w-full py-4 min-h-[58px] rounded-2xl font-display text-base font-extrabold flex items-center justify-center gap-3 transition-colors disabled:opacity-50 ${
                  courier.status === 'OFFLINE'
                    ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                    : 'bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900'
                }`}
              >
                <Power className="w-5 h-5" />
                {busyToggle
                  ? 'Atualizando...'
                  : courier.status === 'OFFLINE'
                    ? 'FICAR ONLINE NA FILA'
                    : 'FICAR OFFLINE'}
              </button>
            )}

            {/* FIFO Rank & Heartbeat Notice */}
            {courier.status === 'ONLINE_LIVRE' && queueRankInfo && (
              <div className="p-3.5 rounded-2xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 flex items-center justify-between gap-3">
                <div>
                  <p className="text-xs font-bold text-emerald-800 dark:text-emerald-200">
                    Você é o {queueRankInfo.position}º da fila
                  </p>
                  <p className="text-[11px] text-emerald-700/80 dark:text-emerald-300/80">
                    Ordem de chegada (FIFO) · {queueRankInfo.total} online agora
                  </p>
                </div>
                <Clock className="w-5 h-5 text-emerald-600 shrink-0" />
              </div>
            )}

            {/* Quick utility toggles */}
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={async () => {
                  const ok = await unlockAudioContext();
                  setSoundUnlocked(ok);
                }}
                className={`px-2.5 py-2 min-h-[44px] rounded-xl border text-[11px] font-semibold flex items-center justify-center gap-1.5 ${
                  soundUnlocked
                    ? 'border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 bg-emerald-50/50 dark:bg-emerald-950/20'
                    : 'border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/30'
                }`}
              >
                <Volume2 className="w-3.5 h-3.5" />
                {soundUnlocked ? 'Som ativo' : 'Ativar som'}
              </button>
              <button
                type="button"
                onClick={handleToggleWakeLock}
                className={`px-2.5 py-2 min-h-[44px] rounded-xl border text-[11px] font-semibold flex items-center justify-center gap-1.5 ${
                  wakeLockActive
                    ? 'border-sky-300 dark:border-sky-800 text-sky-700 dark:text-sky-300'
                    : 'border-stone-200 dark:border-stone-700 text-stone-600 dark:text-stone-300'
                }`}
              >
                <Clock className="w-3.5 h-3.5" />
                {wakeLockActive ? 'Tela ativa' : 'Manter tela'}
              </button>
              <button
                type="button"
                onClick={handleRequestNotifications}
                className="px-2.5 py-2 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 text-stone-600 dark:text-stone-300 text-[11px] font-semibold flex items-center justify-center gap-1.5"
              >
                <Bell className="w-3.5 h-3.5" />
                Notificações
              </button>
            </div>
          </div>

          {/* Active Delivery Card */}
          {activeOrder ? (
            <div className="bg-white dark:bg-stone-900 border-2 border-[#EA1D2C] rounded-3xl p-5 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <span className="text-[11px] font-bold uppercase tracking-wider text-[#EA1D2C]">
                    Entrega em andamento
                  </span>
                  <h2 className="font-display text-xl font-extrabold">
                    Pedido #{activeOrder.orderNumber} · {activeOrder.storeName}
                  </h2>
                </div>
                <span className="px-2.5 py-1 rounded-lg bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 text-xs font-bold tabular-nums">
                  +{formatCurrencyBRL(activeOrder.courierPayout || 0)}
                </span>
              </div>

              {/* Stage Progress */}
              <div className="p-3.5 rounded-2xl bg-stone-50 dark:bg-stone-800/70 border border-stone-200 dark:border-stone-700 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-stone-500">Etapa atual:</span>
                  <span className="font-bold text-[#EA1D2C]">{currentStageObj.label}</span>
                </div>
                <div className="grid grid-cols-6 gap-1">
                  {STAGE_SEQUENCE.map((st, idx) => (
                    <div
                      key={st.key}
                      className={`h-1.5 rounded-full ${
                        idx <= safeStageIndex
                          ? 'bg-[#EA1D2C]'
                          : 'bg-stone-200 dark:bg-stone-700'
                      }`}
                    />
                  ))}
                </div>
              </div>

              {/* Pickup & Customer Address */}
              <div className="space-y-3 text-xs">
                <div className="p-3 rounded-2xl bg-amber-50/70 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-900">
                  <p className="font-bold text-amber-900 dark:text-amber-200 flex items-center gap-1.5">
                    <StoreIcon className="w-3.5 h-3.5" /> Coleta na loja
                  </p>
                  <p className="mt-0.5 text-stone-700 dark:text-stone-300">
                    {activeStore?.address || activeOrder.storeName}
                  </p>
                </div>

                <div className="p-3 rounded-2xl bg-stone-50 dark:bg-stone-800/60 border border-stone-200 dark:border-stone-700 space-y-1">
                  <p className="font-bold flex items-center gap-1.5">
                    <Navigation className="w-3.5 h-3.5 text-[#EA1D2C]" />
                    Cliente: {activePrivateCustomer?.customerName || activeOrder.customerDisplayName}
                  </p>
                  {activePrivateCustomer?.address ? (
                    <>
                      <p className="text-stone-700 dark:text-stone-300">
                        {activePrivateCustomer.address.street}, {activePrivateCustomer.address.number}
                        {activePrivateCustomer.address.complement
                          ? ` - ${activePrivateCustomer.address.complement}`
                          : ''}
                      </p>
                      <p className="text-stone-500">
                        {activePrivateCustomer.address.neighborhood} ·{' '}
                        {activePrivateCustomer.address.city}/{activePrivateCustomer.address.state}
                      </p>
                      {activePrivateCustomer.address.reference && (
                        <p className="text-amber-700 dark:text-amber-300 font-medium">
                          Ref.: {activePrivateCustomer.address.reference}
                        </p>
                      )}
                    </>
                  ) : (
                    <p className="text-stone-500">{activeOrder.deliverySummary}</p>
                  )}

                  <div className="pt-2 flex items-center justify-between border-t border-stone-200 dark:border-stone-700 mt-2">
                    <span>Pagamento: {activeOrder.paymentMethod}</span>
                    <strong className="tabular-nums">
                      {activeOrder.paymentMethod === 'DINHEIRO' ||
                      activeOrder.paymentMethod === 'CARTAO_NA_ENTREGA'
                        ? `Cobrar ${formatCurrencyBRL(activeOrder.total)}`
                        : 'Pix direto p/ loja'}
                    </strong>
                  </div>
                </div>
              </div>

              {/* Quick Actions */}
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setMapModalOpen(true)}
                  className="py-2.5 min-h-[48px] rounded-xl border border-stone-200 dark:border-stone-700 hover:bg-stone-50 dark:hover:bg-stone-800 text-xs font-bold flex items-center justify-center gap-1.5"
                >
                  <MapIcon className="w-4 h-4 text-[#EA1D2C]" />
                  Mapa e GPS
                </button>
                {activePrivateCustomer?.customerPhone ? (
                  <a
                    href={`tel:${activePrivateCustomer.customerPhone.replace(/\D/g, '')}`}
                    className="py-2.5 min-h-[48px] rounded-xl border border-stone-200 dark:border-stone-700 hover:bg-stone-50 dark:hover:bg-stone-800 text-xs font-bold flex items-center justify-center gap-1.5"
                  >
                    <Phone className="w-4 h-4 text-emerald-600" />
                    Ligar cliente
                  </a>
                ) : (
                  <div className="py-2.5 min-h-[48px] rounded-xl border border-stone-200 dark:border-stone-700 text-xs text-stone-400 flex items-center justify-center">
                    Sem telefone
                  </div>
                )}

                {customerWhatsAppUrl && (
                  <a
                    href={customerWhatsAppUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="py-2.5 min-h-[48px] rounded-xl bg-emerald-600 text-white text-xs font-bold flex items-center justify-center gap-1.5"
                  >
                    <MessageCircle className="w-4 h-4" />
                    WhatsApp cliente
                  </a>
                )}

                {shareDeliveryWhatsAppUrl && (
                  <a
                    href={shareDeliveryWhatsAppUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="py-2.5 min-h-[48px] rounded-xl border border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 text-xs font-bold flex items-center justify-center gap-1.5"
                  >
                    <ExternalLink className="w-4 h-4" />
                    Enviar p/ meu WhatsApp
                  </a>
                )}
              </div>

              <button
                type="button"
                onClick={handleCopyDeliverySummary}
                className="w-full py-2 min-h-[44px] rounded-xl bg-stone-100 dark:bg-stone-800 text-xs font-semibold flex items-center justify-center gap-1.5"
              >
                <ClipboardCopy className="w-3.5 h-3.5" />
                Copiar dados completos da entrega
              </button>

              {/* GPS LGPD Notice & Status */}
              <div className="p-2.5 rounded-xl bg-stone-50 dark:bg-stone-800/60 border border-stone-200 dark:border-stone-700 text-[11px] text-stone-500 flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5">
                  <Shield className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  {gpsError ||
                    (gpsEnabled
                      ? 'GPS compartilhado com a loja/cliente e apagado ao concluir (LGPD).'
                      : 'GPS pausado manualmente.')}
                </span>
                <button
                  type="button"
                  onClick={() => setGpsEnabled((prev) => !prev)}
                  className="font-bold text-[#EA1D2C] shrink-0"
                >
                  {gpsEnabled ? 'Pausar GPS' : 'Ativar GPS'}
                </button>
              </div>

              {/* Primary Next Stage Button */}
              {nextStageObj && (
                <button
                  type="button"
                  disabled={advancingStage}
                  onClick={() => handleAdvanceStage(nextStageObj.key)}
                  className="w-full py-4 min-h-[56px] rounded-2xl bg-[#EA1D2C] hover:bg-[#d01725] text-white font-display text-base font-extrabold flex items-center justify-center gap-2 disabled:opacity-60"
                >
                  <CheckCircle2 className="w-5 h-5" />
                  {advancingStage ? 'Atualizando etapa...' : nextStageObj.cta}
                </button>
              )}

              <button
                type="button"
                onClick={() => setIncidentOpen(true)}
                className="w-full py-2.5 min-h-[44px] rounded-xl text-xs font-semibold text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 flex items-center justify-center gap-1.5"
              >
                <AlertTriangle className="w-4 h-4" />
                Reportar ocorrência
              </button>
            </div>
          ) : (
            <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-6 text-center space-y-2">
              <p className="font-display font-bold text-sm">
                {courier.status === 'ONLINE_LIVRE'
                  ? 'Aguardando novas corridas...'
                  : 'Você está offline'}
              </p>
              <p className="text-xs text-stone-500">
                {courier.status === 'ONLINE_LIVRE'
                  ? 'Mantenha esta tela aberta para ouvir o alerta sonoro e não perder o heartbeat de 2 minutos.'
                  : 'Toque no botão verde acima para entrar na fila e receber pedidos.'}
              </p>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: ENTREGAS */}
      {tab === 'deliveries' && (
        <div className="space-y-3">
          <h1 className="font-display text-xl font-extrabold">Histórico de Entregas</h1>
          {completedDeliveriesList.length === 0 ? (
            <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-8 text-center text-xs text-stone-500">
              Nenhuma entrega finalizada ainda.
            </div>
          ) : (
            completedDeliveriesList.map((o) => (
              <div
                key={o.id}
                className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-2xl p-4 flex items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <p className="text-xs font-bold truncate">
                    #{o.orderNumber} · {o.storeName}
                  </p>
                  <p className="text-[11px] text-stone-500 truncate">{o.deliverySummary}</p>
                  <p className="text-[11px] text-stone-400 mt-0.5">
                    {new Date(getTimestampMillis(o.createdAt)).toLocaleString('pt-BR')}
                  </p>
                </div>
                <div className="text-right shrink-0">
                  <p className="font-mono text-sm font-bold text-emerald-600 tabular-nums">
                    {formatCurrencyBRL(o.courierPayout || 0)}
                  </p>
                  <span className="text-[10px] font-semibold uppercase text-stone-500">
                    {o.status}
                  </span>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* TAB 3: GANHOS */}
      {tab === 'earnings' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h1 className="font-display text-xl font-extrabold">Meus Ganhos</h1>
            <div className="flex gap-1 bg-stone-100 dark:bg-stone-800 p-1 rounded-xl">
              {(['today', 'week', 'month'] as EarningsPeriod[]).map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setEarningsPeriod(p)}
                  className={`px-2.5 py-1.5 min-h-[36px] max-md:min-h-[44px] rounded-lg text-xs font-semibold ${
                    earningsPeriod === p
                      ? 'bg-white dark:bg-stone-900 text-stone-900 dark:text-white'
                      : 'text-stone-500'
                  }`}
                >
                  {p === 'today' ? 'Hoje' : p === 'week' ? '7d' : '30d'}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 rounded-2xl p-4">
              <p className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                Total no período
              </p>
              <p className="font-display text-2xl font-extrabold text-emerald-700 dark:text-emerald-300 tabular-nums mt-1">
                {formatCurrencyBRL(earningsSummary.totalEarned)}
              </p>
              <p className="text-[11px] text-emerald-700/80 mt-0.5">
                {earningsSummary.delivered.length} entrega(s)
              </p>
            </div>
            <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-2xl p-4 space-y-1">
              <p className="text-[11px] text-stone-500 font-semibold">Repasses</p>
              <p className="text-xs flex justify-between">
                <span>Pendente:</span>
                <strong className="tabular-nums text-amber-600">
                  {formatCurrencyBRL(earningsSummary.pendingEarned)}
                </strong>
              </p>
              <p className="text-xs flex justify-between">
                <span>Já pago:</span>
                <strong className="tabular-nums text-emerald-600">
                  {formatCurrencyBRL(earningsSummary.paidEarned)}
                </strong>
              </p>
            </div>
          </div>

          <div className="space-y-2">
            {earningsSummary.delivered.map((o) => (
              <div
                key={o.id}
                className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-2xl p-3.5 flex items-center justify-between gap-3"
              >
                <div>
                  <p className="text-xs font-bold">
                    Pedido #{o.orderNumber} · {o.storeName}
                  </p>
                  <p className="text-[11px] text-stone-500">
                    {o.courierPayoutStatus === 'paid' ? 'Repasse pago' : 'Repasse pendente'}
                  </p>
                </div>
                <span className="font-mono text-sm font-bold tabular-nums text-emerald-600">
                  {formatCurrencyBRL(o.courierPayout || 0)}
                </span>
              </div>
            ))}
          </div>

          {payoutBatches.length > 0 && (
            <div className="space-y-2.5 pt-2">
              <h2 className="font-display text-sm font-bold">Lotes de Repasse Recebidos</h2>
              {payoutBatches.map((b) => (
                <div
                  key={b.id}
                  className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-2xl p-4 space-y-1 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold">
                      {b.orderIds.length} entrega(s) · {b.paymentMethod}
                    </span>
                    <span className="font-mono text-sm font-extrabold text-emerald-600 tabular-nums">
                      {formatCentsBRL(b.netPaidCents)}
                    </span>
                  </div>
                  <p className="text-[11px] text-stone-500 tabular-nums">
                    Bruto: {formatCentsBRL(b.grossPayoutCents)}
                    {b.cashCollectedOffsetCents > 0
                      ? ` · Abatido dinheiro retido: -${formatCentsBRL(b.cashCollectedOffsetCents)}`
                      : ''}{' '}
                    · {new Date(b.paidAt).toLocaleDateString('pt-BR')}
                  </p>
                  {b.receiptNote && (
                    <p className="text-[11px] text-stone-400">Obs.: {b.receiptNote}</p>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 4: PERFIL */}
      {tab === 'profile' && (
        <div className="space-y-4">
          <div className="grid grid-cols-3 gap-2.5">
            <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-2xl p-3 text-center">
              <Award className="w-4 h-4 text-[#EA1D2C] mx-auto mb-1" />
              <p className="font-display text-lg font-extrabold tabular-nums">
                {courier.completedDeliveries || 0}
              </p>
              <p className="text-[10px] text-stone-500">Entregas</p>
            </div>
            <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-2xl p-3 text-center">
              <Star className="w-4 h-4 text-amber-500 mx-auto mb-1" />
              <p className="font-display text-lg font-extrabold tabular-nums">
                {ratings.length > 0
                  ? (ratings.reduce((a, r) => a + r.stars, 0) / ratings.length).toFixed(1)
                  : (courier.ratingAvg || 5).toFixed(1)}
              </p>
              <p className="text-[10px] text-stone-500">Nota ({ratings.length})</p>
            </div>
            <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-2xl p-3 text-center">
              <Clock className="w-4 h-4 text-stone-500 mx-auto mb-1" />
              <p className="font-display text-lg font-extrabold tabular-nums">
                {(courier.totalRefusals || 0) + (courier.totalExpirations || 0)}
              </p>
              <p className="text-[10px] text-stone-500">Recusas/Exp.</p>
            </div>
          </div>

          <form
            onSubmit={handleSaveProfile}
            className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-5 space-y-3"
          >
            <h2 className="font-display text-base font-bold">Dados operacionais & Pix</h2>
            <div>
              <label className="block text-xs font-semibold mb-1">WhatsApp</label>
              <input
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                value={editPhone}
                onChange={(e) => setEditPhone(formatPhoneBR(e.target.value))}
                className="w-full px-3.5 py-2.5 min-h-[46px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-sm"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Veículo</label>
                <select
                  value={editVehicle}
                  onChange={(e) => setEditVehicle(e.target.value as 'moto' | 'bicicleta' | 'carro')}
                  className="w-full px-3.5 py-2.5 min-h-[46px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-sm"
                >
                  <option value="moto">Moto</option>
                  <option value="bicicleta">Bicicleta</option>
                  <option value="carro">Carro</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Placa</label>
                <input
                  type="text"
                  value={editPlate}
                  onChange={(e) => setEditPlate(e.target.value.toUpperCase())}
                  className="w-full px-3.5 py-2.5 min-h-[46px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-sm font-mono"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">
                Chave Pix (privada — visível só para você e repasses)
              </label>
              <input
                type="text"
                value={editPix}
                onChange={(e) => setEditPix(e.target.value)}
                placeholder={privateInfo?.pixKey || 'Informe sua chave Pix'}
                className="w-full px-3.5 py-2.5 min-h-[46px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-sm"
              />
            </div>
            <button
              type="submit"
              disabled={savingProfile}
              className="w-full py-3 min-h-[48px] rounded-xl bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 text-xs font-bold"
            >
              {savingProfile ? 'Salvando...' : 'Salvar alterações'}
            </button>
          </form>

          {ratings.length > 0 && (
            <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-5 space-y-2.5">
              <h3 className="font-display text-sm font-bold">Avaliações recentes</h3>
              {ratings.slice(0, 5).map((r) => (
                <div key={r.id} className="text-xs border-b border-stone-100 dark:border-stone-800 pb-2">
                  <div className="flex items-center gap-1 text-amber-500 font-bold">
                    <Star className="w-3.5 h-3.5 fill-amber-400" />
                    <span>{r.stars}/5</span>
                  </div>
                  {r.comment && <p className="text-stone-600 dark:text-stone-400 mt-0.5">{r.comment}</p>}
                </div>
              ))}
            </div>
          )}

          <NotificationSettingsPanel scope="entregador" />

          <div className="flex items-center justify-between gap-3 pt-2">
            <Link to="/privacidade" className="text-xs font-semibold text-stone-500 underline">
              Privacidade e LGPD
            </Link>
            <button
              type="button"
              onClick={signOutUser}
              className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 text-xs font-semibold text-red-600"
            >
              <LogOut className="w-4 h-4" />
              Sair da conta
            </button>
          </div>
        </div>
      )}

      {/* Map Modal */}
      <CourierLiveMapModal
        open={mapModalOpen}
        onClose={() => setMapModalOpen(false)}
        store={activeStore}
        customerPrivate={activePrivateCustomer}
        courierLat={courier.lat}
        courierLng={courier.lng}
        onSimulateGpsStep={async (lat, lng) => {
          if (!activeOrder) return;
          const sent = await updateCourierGpsLocation({
            courier: { ...courier, lastGpsAt: 0 },
            orderId: activeOrder.id,
            lat,
            lng,
          });
          if (sent) {
            setActionSuccess(`Posição GPS simulada enviada (${lat.toFixed(4)}, ${lng.toFixed(4)}).`);
          }
        }}
      />

      {/* Final Confirmation Modal (4-digit code or Photo proof) */}
      {confirmModalOpen && activeOrder && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-stone-950/80 flex items-end sm:items-center justify-center p-4 max-md:p-0"
        >
          <form
            onSubmit={handleConfirmFinalDelivery}
            className="w-full max-w-md bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl max-md:rounded-b-none max-md:max-h-[90dvh] max-md:overflow-y-auto max-md:pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))] p-5 space-y-4"
          >
            <h3 className="font-display text-lg font-extrabold flex items-center gap-2">
              <Lock className="w-5 h-5 text-[#EA1D2C]" />
              Confirmar Entrega #{activeOrder.orderNumber}
            </h3>

            {confirmMode === 'code' ? (
              <div>
                <label className="block text-xs font-semibold mb-1.5">
                  Peça ao cliente o código de 4 dígitos exibido no rastreamento
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={4}
                  required
                  value={codeInput}
                  onChange={(e) => setCodeInput(e.target.value.replace(/\D/g, '').slice(0, 4))}
                  placeholder="0000"
                  className="w-full px-4 py-3.5 min-h-[54px] rounded-2xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-950 text-center font-mono text-2xl font-extrabold tracking-[0.4em]"
                />
              </div>
            ) : confirmMode === 'photo' ? (
              <div className="space-y-2">
                <label className="block text-xs font-semibold">
                  Foto comprovante da entrega *
                </label>
                <label className="w-full py-4 min-h-[54px] rounded-2xl border border-dashed border-stone-300 dark:border-stone-700 flex items-center justify-center gap-2 text-xs font-semibold cursor-pointer">
                  <Camera className="w-4 h-4 text-[#EA1D2C]" />
                  {uploadingProof ? 'Enviando foto...' : proofPhotoUrl ? 'Foto anexada (trocar)' : 'Tirar / anexar foto'}
                  <input type="file" accept="image/*" onChange={handleProofUpload} className="hidden" />
                </label>
                {proofPhotoUrl && (
                  <img
                    src={proofPhotoUrl}
                    alt="Comprovante"
                    className="w-full h-36 object-cover rounded-xl border border-stone-200 dark:border-stone-700"
                  />
                )}
              </div>
            ) : (
              <p className="text-xs text-stone-600 dark:text-stone-400">
                Confirme que o pedido foi entregue diretamente ao cliente.
              </p>
            )}

            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setConfirmModalOpen(false)}
                className="py-3 min-h-[48px] rounded-xl border border-stone-200 dark:border-stone-700 text-xs font-bold"
              >
                Voltar
              </button>
              <button
                type="submit"
                disabled={advancingStage || uploadingProof}
                className="py-3 min-h-[48px] rounded-xl bg-emerald-600 text-white text-xs font-bold"
              >
                {advancingStage ? 'Finalizando...' : 'Confirmar Entrega'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Incident Modal */}
      {incidentOpen && activeOrder && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-stone-950/80 flex items-end sm:items-center justify-center p-4 max-md:p-0"
        >
          <form
            onSubmit={handleSubmitIncident}
            className="w-full max-w-md bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl max-md:rounded-b-none max-md:max-h-[90dvh] max-md:overflow-y-auto max-md:pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))] p-5 space-y-4"
          >
            <h3 className="font-display text-lg font-extrabold flex items-center gap-2 text-red-600">
              <AlertTriangle className="w-5 h-5" />
              Reportar Ocorrência
            </h3>
            <div>
              <label className="block text-xs font-semibold mb-1">Motivo</label>
              <select
                value={incidentType}
                onChange={(e) => setIncidentType(e.target.value)}
                className="w-full px-3.5 py-2.5 min-h-[48px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-sm"
              >
                <option value="Cliente ausente no local">Cliente ausente no local</option>
                <option value="Endereço incorreto ou não localizado">Endereço incorreto ou não localizado</option>
                <option value="Problema com o veículo">Problema com o veículo</option>
                <option value="Avaria ou problema no pedido">Avaria ou problema no pedido</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Detalhes para a loja</label>
              <textarea
                rows={3}
                value={incidentNotes}
                onChange={(e) => setIncidentNotes(e.target.value)}
                placeholder="Descreva rapidamente o ocorrido..."
                className="w-full px-3.5 py-2.5 rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-sm"
              />
            </div>
            <label className="flex items-center gap-2.5 text-xs">
              <input
                type="checkbox"
                checked={incidentReturnQueue}
                onChange={(e) => setIncidentReturnQueue(e.target.checked)}
                className="w-4 h-4 accent-[#EA1D2C]"
              />
              Devolver pedido para a fila de despacho (liberar minha corrida)
            </label>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setIncidentOpen(false)}
                className="py-3 min-h-[48px] rounded-xl border border-stone-200 dark:border-stone-700 text-xs font-bold"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={incidentBusy}
                className="py-3 min-h-[48px] rounded-xl bg-red-600 text-white text-xs font-bold"
              >
                {incidentBusy ? 'Enviando...' : 'Enviar ocorrência'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Single Mobile-First Bottom Nav for /entregador */}
      <nav
        aria-label="Menu do entregador"
        className="fixed bottom-0 left-0 right-0 z-40 bg-white/95 dark:bg-stone-900/95 backdrop-blur-md border-t border-stone-200 dark:border-stone-800 pb-safe"
      >
        <div className="max-w-lg mx-auto grid grid-cols-4 h-16 mobile-landscape-compact-bar items-center">
          <button
            type="button"
            onClick={() => setTab('home')}
            className={`min-h-[48px] flex flex-col items-center justify-center gap-0.5 ${
              tab === 'home' ? 'text-[#EA1D2C]' : 'text-stone-500'
            }`}
          >
            <Home className="w-5 h-5" />
            <span className="text-[11px] font-semibold">Início</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('deliveries')}
            className={`min-h-[48px] flex flex-col items-center justify-center gap-0.5 ${
              tab === 'deliveries' ? 'text-[#EA1D2C]' : 'text-stone-500'
            }`}
          >
            <History className="w-5 h-5" />
            <span className="text-[11px] font-semibold">Entregas</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('earnings')}
            className={`min-h-[48px] flex flex-col items-center justify-center gap-0.5 ${
              tab === 'earnings' ? 'text-[#EA1D2C]' : 'text-stone-500'
            }`}
          >
            <DollarSign className="w-5 h-5" />
            <span className="text-[11px] font-semibold">Ganhos</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('profile')}
            className={`min-h-[48px] flex flex-col items-center justify-center gap-0.5 ${
              tab === 'profile' ? 'text-[#EA1D2C]' : 'text-stone-500'
            }`}
          >
            <User className="w-5 h-5" />
            <span className="text-[11px] font-semibold">Perfil</span>
          </button>
        </div>
      </nav>
    </div>
  );
}
