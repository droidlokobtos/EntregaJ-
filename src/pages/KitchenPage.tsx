import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  collection,
  limit,
  onSnapshot,
  orderBy,
  query,
  where,
} from 'firebase/firestore';
import {
  AlertTriangle,
  ArrowLeft,
  BellOff,
  BellRing,
  Check,
  CheckCircle2,
  ChefHat,
  Clock,
  FlaskConical,
  Monitor,
  Settings,
  Volume2,
  VolumeX,
  WifiOff,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useOrderAlerts } from '../hooks/useOrderAlerts';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  simulateDemoOrder,
  toggleOrderKdsItem,
  transitionOrderStatus,
} from '../lib/orderService';
import {
  canRolePerformTransition,
  getTimestampMillis,
} from '../lib/orderStateMachine';
import { NotificationSettingsPanel } from '../components/NotificationSettingsPanel';
import { isDemoToolsEnabled } from '../lib/seedData';
import { normalizePaymentMethod, normalizePaymentStatus } from '../lib/pixPaymentService';
import { formatCurrencyBRL } from '../lib/validators';
import { Order, OrderItem, OrderStatus } from '../types/domain';

type KdsColumnKey = 'fila' | 'preparo' | 'pronto';

export function KitchenPage() {
  const {
    activeStore,
    firebaseUser,
    profile,
    effectiveRole,
    isMaster,
    activePermissions,
    hasPermission,
  } = useAuth();

  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [busyId, setBusyId] = useState<string | null>(null);
  const [simulating, setSimulating] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [mobileCol, setMobileCol] = useState<KdsColumnKey>('fila');

  const kConfig = activeStore?.kitchenConfig ?? {
    hidePrices: true,
    hideCustomerInfo: false,
    showOrderType: true,
    stationFilter: 'todas',
    stationMap: {},
    kdsWarnMinutes: 12,
    kdsDangerMinutes: 20,
    kdsSoundEnabled: true,
    kdsSoundVolume: 0.85,
  };

  const [stationFilter, setStationFilter] = useState<string>(
    kConfig.stationFilter || 'todas'
  );

  useEffect(() => {
    setStationFilter(kConfig.stationFilter || 'todas');
  }, [kConfig.stationFilter]);

  useEffect(() => {
    const id = window.setInterval(() => setNowTick(Date.now()), 15_000);
    return () => window.clearInterval(id);
  }, []);

  // Bounded real-time listener for store orders
  useEffect(() => {
    if (!activeStore) return;
    setLoading(true);
    const q = query(
      collection(db, 'orders'),
      where('storeId', '==', activeStore.id),
      orderBy('createdAt', 'desc'),
      limit(80)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        setOrders(snap.docs.map((d) => d.data() as Order));
        setLoading(false);
      },
      (err) => {
        setLoading(false);
        handleFirestoreError(err, OperationType.LIST, 'orders');
      }
    );
    return unsub;
  }, [activeStore]);

  const warnMinutes = kConfig.kdsWarnMinutes ?? 12;
  const dangerMinutes = kConfig.kdsDangerMinutes ?? 20;

  const alerts = useOrderAlerts({
    storeId: activeStore?.id || 'none',
    uid: firebaseUser?.uid || 'kds',
    scope: 'kds',
    orders,
    customSoundUrl: activeStore?.customAlertSoundUrl,
    defaultEnabled: kConfig.kdsSoundEnabled ?? true,
    defaultVolume: kConfig.kdsSoundVolume ?? 0.85,
    scheduledWakeMinutes: activeStore?.scheduledWakeMinutes ?? 30,
    dangerMinutes,
    enableWakeLock: true,
  });

  const stationsAvailable = useMemo(() => {
    const set = new Set<string>(['todas']);
    Object.values(kConfig.stationMap || {}).forEach((st) => {
      if (st && st.trim()) set.add(st.trim());
    });
    return Array.from(set);
  }, [kConfig.stationMap]);

  const filterItemsByStation = (items: OrderItem[]): { item: OrderItem; originalIdx: number }[] => {
    const mapped = items.map((item, idx) => ({ item, originalIdx: idx }));
    if (stationFilter === 'todas') return mapped;
    const sMap = kConfig.stationMap || {};
    return mapped.filter(({ item }) => {
      const st = item.categoryId ? sMap[item.categoryId] || 'Geral' : 'Geral';
      return st.toLowerCase() === stationFilter.toLowerCase();
    });
  };

  const isHeldByPixPolicy = (o: Order): boolean =>
    normalizePaymentMethod(o.paymentMethod) === 'PIX_MANUAL' &&
    normalizePaymentStatus(o.paymentStatus) !== 'pago' &&
    o.pixKitchenReleased === false;

  // Sort oldest-first inside kitchen columns (FIFO prep), honoring Pix release policy A
  const kdsColumns = useMemo(() => {
    const cols: Record<KdsColumnKey, Order[]> = {
      fila: [],
      preparo: [],
      pronto: [],
    };
    const activeKitchen = orders.filter(
      (o) => ['CONFIRMADO', 'EM_PREPARO', 'PRONTO'].includes(o.status) && !isHeldByPixPolicy(o)
    );
    const oldestFirst = [...activeKitchen].sort(
      (a, b) => getTimestampMillis(a.createdAt) - getTimestampMillis(b.createdAt)
    );

    for (const o of oldestFirst) {
      if (stationFilter !== 'todas' && filterItemsByStation(o.items).length === 0) {
        continue;
      }
      if (o.status === 'CONFIRMADO') cols.fila.push(o);
      else if (o.status === 'EM_PREPARO') cols.preparo.push(o);
      else if (o.status === 'PRONTO') cols.pronto.push(o);
    }
    return cols;
  }, [orders, stationFilter, kConfig.stationMap]);

  const waitingAcceptCount = useMemo(
    () => orders.filter((o) => o.status === 'RECEBIDO').length,
    [orders]
  );

  const heldPixCount = useMemo(
    () =>
      orders.filter(
        (o) =>
          ['RECEBIDO', 'CONFIRMADO', 'EM_PREPARO'].includes(o.status) && isHeldByPixPolicy(o)
      ).length,
    [orders]
  );

  if (!activeStore) return null;

  const isOwnerOrMaster = isMaster || activeStore.ownerId === firebaseUser?.uid;
  const actorUid = firebaseUser?.uid || 'cozinha';
  const actorName = profile?.displayName || firebaseUser?.email || 'Cozinha';

  const canAdvance = (order: Order, nextStatus: OrderStatus) =>
    canRolePerformTransition({
      role: effectiveRole,
      isOwnerOrMaster,
      permissions: activePermissions,
      fromStatus: order.status,
      toStatus: nextStatus,
      deliveryType: order.deliveryType,
    });

  const handleTransition = async (order: Order, nextStatus: OrderStatus) => {
    setErrorMsg('');
    setBusyId(order.id);
    try {
      await transitionOrderStatus({
        order,
        nextStatus,
        actorUid,
        actorName,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao atualizar pedido na cozinha.');
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleItem = async (order: Order, itemKey: string) => {
    if (!hasPermission('updateOrderStatus') && !isOwnerOrMaster) return;
    const current = Boolean(order.kdsItemDone?.[itemKey]);
    try {
      await toggleOrderKdsItem(order, itemKey, !current);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao marcar item.');
    }
  };

  const handleSimulate = async () => {
    setErrorMsg('');
    setSimulating(true);
    try {
      const created = await simulateDemoOrder(activeStore);
      // If user is allowed to confirm, or leave as RECEBIDO to trigger alarm; if owner/gerente, tell user!
      setErrorMsg(
        `Pedido #${created.orderNumber} criado em Novos! Aceite no Painel de Pedidos para enviar à fila da cozinha.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao simular pedido.');
    } finally {
      setSimulating(false);
    }
  };

  const getPrepChrono = (order: Order) => {
    const confirmedAt =
      order.statusHistory.find((h) => h.status === 'CONFIRMADO' || h.status === 'EM_PREPARO')
        ?.at || getTimestampMillis(order.createdAt);
    const totalSec = Math.max(0, Math.floor((nowTick - confirmedAt) / 1000));
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;
    const formatted = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;

    if (order.status === 'PRONTO') {
      return { formatted, badgeClass: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40' };
    }
    if (mins >= dangerMinutes) {
      return { formatted, badgeClass: 'bg-red-500/25 text-red-200 border-red-500' };
    }
    if (mins >= warnMinutes) {
      return { formatted, badgeClass: 'bg-amber-500/25 text-amber-200 border-amber-400' };
    }
    return { formatted, badgeClass: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' };
  };

  const renderKdsCard = (order: Order) => {
    const chrono = getPrepChrono(order);
    const visibleItems = filterItemsByStation(order.items);
    const busy = busyId === order.id;

    return (
      <article
        key={order.id}
        className="bg-stone-900 border border-stone-800 rounded-2xl p-4 space-y-3.5"
      >
        {/* Top Row: #Order, Type, Timer */}
        <div className="flex items-start justify-between gap-2 border-b border-stone-800 pb-3">
          <div>
            <div className="flex items-center gap-2">
              <span className="font-mono text-2xl font-extrabold tracking-tight text-white tabular-nums">
                #{order.orderNumber}
              </span>
              {kConfig.showOrderType !== false && (
                <span className="text-xs font-bold uppercase tracking-wide px-2 py-0.5 rounded-md bg-stone-800 text-stone-200">
                  {order.deliveryType === 'pickup' ? 'Balcão' : 'Entrega'}
                  {order.scheduledFor ? ' · Agendado' : ''}
                </span>
              )}
            </div>
            {!kConfig.hideCustomerInfo && (
              <p className="text-xs font-semibold text-stone-400 mt-0.5">
                {order.customerDisplayName}
              </p>
            )}
          </div>

          <div
            className={`px-3 py-1.5 rounded-xl border font-mono text-sm font-extrabold tabular-nums flex items-center gap-1.5 ${chrono.badgeClass}`}
          >
            <Clock className="w-3.5 h-3.5" />
            {chrono.formatted}
          </div>
        </div>

        {/* Pending Pix warning when Policy B releases before confirmation */}
        {normalizePaymentMethod(order.paymentMethod) === 'PIX_MANUAL' &&
          normalizePaymentStatus(order.paymentStatus) === 'aguardando_comprovante' && (
            <div className="px-3 py-2 rounded-xl bg-amber-500/20 border border-amber-400/70 text-amber-200 text-xs font-extrabold flex items-center gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              PAGAMENTO PENDENTE (PIX) — aguardando confirmação no caixa
            </div>
          )}

        {/* Scheduled indicator */}
        {order.scheduledFor && (
          <div className="px-3 py-2 rounded-xl bg-sky-500/15 border border-sky-500/40 text-sky-200 text-xs font-bold font-mono">
            AGENDADO:{' '}
            {new Date(order.scheduledFor).toLocaleTimeString('pt-BR', {
              hour: '2-digit',
              minute: '2-digit',
            })}
          </div>
        )}

        {/* Item Checklist */}
        <div className="space-y-2">
          {visibleItems.map(({ item, originalIdx }) => {
            const itemKey = `${order.id}_${originalIdx}`;
            const checked = Boolean(order.kdsItemDone?.[itemKey]);

            return (
              <button
                key={itemKey}
                type="button"
                onClick={() => void handleToggleItem(order, itemKey)}
                className={`w-full text-left p-3 min-h-[52px] rounded-xl border transition-colors flex items-start gap-3 ${
                  checked
                    ? 'bg-emerald-950/30 border-emerald-700/50 text-stone-400'
                    : 'bg-stone-950 border-stone-800 hover:border-stone-600 text-white'
                }`}
              >
                <span
                  className={`w-6 h-6 rounded-lg border flex items-center justify-center shrink-0 mt-0.5 ${
                    checked
                      ? 'bg-emerald-500 border-emerald-500 text-stone-950'
                      : 'border-stone-600 text-transparent'
                  }`}
                >
                  <Check className="w-4 h-4 stroke-[3]" />
                </span>

                <div className="flex-1 min-w-0 space-y-1">
                  <div className="flex items-baseline justify-between gap-2">
                    <span
                      className={`text-base font-extrabold ${checked ? 'line-through' : ''}`}
                    >
                      {item.quantity}x {item.name}
                      {item.variationName ? ` (${item.variationName})` : ''}
                    </span>
                    {!kConfig.hidePrices && (
                      <span className="font-mono text-xs text-stone-400 shrink-0 tabular-nums">
                        {formatCurrencyBRL(item.lineTotal)}
                      </span>
                    )}
                  </div>

                  {item.addons.length > 0 && (
                    <div className="space-y-0.5 text-xs text-stone-300">
                      {item.addons.map((a, aIdx) => (
                        <p key={aIdx}>+ {a.optionName}</p>
                      ))}
                    </div>
                  )}

                  {item.notes && (
                    <p className="mt-1 px-2.5 py-1.5 rounded-lg bg-amber-500/20 border border-amber-400/70 text-amber-200 text-xs font-extrabold uppercase tracking-wide flex items-center gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                      {item.notes}
                    </p>
                  )}
                </div>
              </button>
            );
          })}
        </div>

        {/* General Order Notes Highlight */}
        {order.notes && (
          <div className="p-3 rounded-xl bg-amber-500/20 border border-amber-400 text-amber-100 text-xs font-extrabold uppercase flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
            <span>OBS GERAL: {order.notes}</span>
          </div>
        )}

        {/* Total if not hidden */}
        {!kConfig.hidePrices && (
          <div className="flex justify-between items-center text-xs font-mono text-stone-400 pt-1">
            <span>TOTAL DO PEDIDO</span>
            <strong className="text-sm text-white tabular-nums">
              {formatCurrencyBRL(order.total)}
            </strong>
          </div>
        )}

        {/* Large Touch Action Buttons >= 48px */}
        <div className="pt-1">
          {order.status === 'CONFIRMADO' && canAdvance(order, 'EM_PREPARO') && (
            <button
              type="button"
              disabled={busy || !alerts.isOnline}
              onClick={() => void handleTransition(order, 'EM_PREPARO')}
              className="w-full min-h-[52px] rounded-xl bg-amber-500 hover:bg-amber-400 text-stone-950 font-display text-sm font-extrabold uppercase tracking-wide disabled:opacity-50"
            >
              {busy ? 'Atualizando...' : 'Iniciar preparo'}
            </button>
          )}

          {order.status === 'EM_PREPARO' && canAdvance(order, 'PRONTO') && (
            <button
              type="button"
              disabled={busy || !alerts.isOnline}
              onClick={() => void handleTransition(order, 'PRONTO')}
              className="w-full min-h-[52px] rounded-xl bg-emerald-500 hover:bg-emerald-400 text-stone-950 font-display text-sm font-extrabold uppercase tracking-wide disabled:opacity-50"
            >
              {busy ? 'Atualizando...' : 'Marcar pronto'}
            </button>
          )}

          {order.status === 'PRONTO' && (
            <div className="w-full min-h-[48px] rounded-xl bg-emerald-950/50 border border-emerald-700/60 text-emerald-300 text-xs font-bold flex items-center justify-center gap-2">
              <CheckCircle2 className="w-4 h-4" />
              Aguardando {order.deliveryType === 'pickup' ? 'retirada no balcão' : 'entregador'}
            </div>
          )}
        </div>
      </article>
    );
  };

  return (
    <div className="min-h-[calc(100dvh-3.5rem)] bg-stone-950 text-stone-100 px-4 sm:px-6 py-5 max-md:px-3 max-md:py-3.5 max-md:space-y-3.5 pb-safe space-y-5">
      {/* Offline Warning */}
      {!alerts.isOnline && (
        <div
          role="alert"
          className="p-4 rounded-2xl bg-red-950/80 border border-red-700 text-red-100 flex items-center gap-3 text-xs font-bold"
        >
          <WifiOff className="w-4 h-4 shrink-0" />
          Sem internet. Reconecte para avançar comandas na cozinha.
        </div>
      )}

      {/* Autoplay Unlock Banner */}
      {alerts.audioStatus === 'locked' && (
        <div className="p-4 rounded-2xl bg-amber-950/60 border border-amber-600 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <BellRing className="w-5 h-5 text-amber-400 shrink-0" />
            <div className="text-xs">
              <p className="font-bold text-amber-200">
                Som do KDS aguardando interação do navegador
              </p>
              <p className="text-amber-300/80">
                Toque para ativar os alertas sonoros e manter a tela ligada durante o expediente.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void alerts.unlockAudio()}
            className="px-5 py-3 min-h-[48px] rounded-xl bg-amber-500 hover:bg-amber-400 text-stone-950 text-xs font-extrabold uppercase"
          >
            Ativar alertas sonoros
          </button>
        </div>
      )}

      {/* Top KDS Control Header */}
      <div className="bg-stone-900 border border-stone-800 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <Link
            to="/painel/pedidos"
            className="p-2.5 min-h-[44px] min-w-[44px] rounded-xl bg-stone-800 hover:bg-stone-700 flex items-center justify-center"
            title="Voltar ao Painel de Pedidos"
          >
            <ArrowLeft className="w-4 h-4" />
          </Link>
          <div>
            <p className="text-xs text-stone-400 flex items-center gap-2">
              <span>KDS · {activeStore.name}</span>
              {alerts.wakeLockActive && (
                <span className="inline-flex items-center gap-1 text-emerald-400">
                  · <Monitor className="w-3 h-3" /> Tela sempre ativa
                </span>
              )}
            </p>
            <h1 className="font-display text-xl sm:text-2xl font-extrabold flex items-center gap-2">
              <ChefHat className="w-5 h-5 text-[#EA1D2C]" />
              Painel da Cozinha
              {waitingAcceptCount > 0 && (
                <span className="text-xs font-mono text-amber-400 ml-2">
                  · {waitingAcceptCount} aguardando aceite no caixa
                </span>
              )}
              {heldPixCount > 0 && (
                <span className="text-xs font-mono text-emerald-400 ml-2">
                  · {heldPixCount} Pix retido(s) aguardando pagamento
                </span>
              )}
            </h1>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 text-xs">
          {/* Audio Controls */}
          <button
            type="button"
            onClick={() => {
              if (!alerts.audioUnlocked && !alerts.soundEnabled) {
                void alerts.unlockAudio();
              }
              alerts.setSoundEnabled(!alerts.soundEnabled);
            }}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2.5 min-h-[44px] rounded-xl border font-bold ${
              alerts.audioStatus === 'active'
                ? 'border-emerald-700 bg-emerald-950/40 text-emerald-300'
                : 'border-stone-700 text-stone-400'
            }`}
          >
            {alerts.soundEnabled ? (
              <Volume2 className="w-4 h-4" />
            ) : (
              <VolumeX className="w-4 h-4" />
            )}
            {alerts.audioStatus === 'active'
              ? 'Som ativo'
              : alerts.audioStatus === 'muted'
                ? 'Mudo'
                : 'Bloqueado'}
          </button>

          <input
            type="range"
            min={0.1}
            max={1}
            step={0.1}
            value={alerts.volume}
            onChange={(e) => alerts.setVolume(Number(e.target.value))}
            aria-label="Volume dos alertas da cozinha"
            className="w-20 accent-[#EA1D2C]"
          />

          <button
            type="button"
            onClick={() => void alerts.testSound('new_order')}
            className="px-3.5 py-2.5 min-h-[44px] rounded-xl border border-stone-700 hover:bg-stone-800 font-semibold"
          >
            Testar som
          </button>

          {alerts.unacceptedCount > 0 && (
            <button
              type="button"
              onClick={() =>
                alerts.silenceAllPending(alerts.unacceptedNewOrders.map((o) => o.id))
              }
              className="inline-flex items-center gap-1.5 px-3.5 py-2.5 min-h-[44px] rounded-xl border border-red-800 text-red-300 font-semibold"
            >
              <BellOff className="w-4 h-4" />
              Silenciar
            </button>
          )}

          {isDemoToolsEnabled() && (
            <button
              type="button"
              onClick={handleSimulate}
              disabled={simulating || !alerts.isOnline}
              className="inline-flex items-center gap-1.5 px-3.5 py-2.5 min-h-[44px] rounded-xl border border-stone-700 hover:bg-stone-800 font-semibold"
            >
              <FlaskConical className="w-4 h-4 text-amber-400" />
              {simulating ? 'Gerando...' : 'Simular pedido'}
            </button>
          )}

          {(hasPermission('editStoreTheme') || hasPermission('editMenu') || isOwnerOrMaster) && (
            <Link
              to="/painel/cozinha"
              className="inline-flex items-center gap-1.5 px-3.5 py-2.5 min-h-[44px] rounded-xl bg-stone-800 hover:bg-stone-700 font-semibold"
            >
              <Settings className="w-4 h-4" />
              Configurar
            </Link>
          )}
        </div>
      </div>

      {/* Station Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap max-md:flex-nowrap max-md:overflow-x-auto max-md:no-scrollbar max-md:w-full max-md:pb-1 gap-2">
          {stationsAvailable.map((st) => {
            const active = stationFilter.toLowerCase() === st.toLowerCase();
            return (
              <button
                key={st}
                type="button"
                onClick={() => setStationFilter(st)}
                className={`px-4 py-2 min-h-[44px] rounded-xl text-xs font-bold uppercase tracking-wide border transition-colors shrink-0 whitespace-nowrap ${
                  active
                    ? 'bg-[#EA1D2C] border-[#EA1D2C] text-white'
                    : 'bg-stone-900 border-stone-800 text-stone-300 hover:border-stone-600'
                }`}
              >
                {st === 'todas' ? 'Todas as estações' : st}
              </button>
            );
          })}
        </div>

        <div className="text-xs font-mono text-stone-400 flex flex-wrap items-center gap-3">
          <span>Normal &lt; {warnMinutes}m</span>
          <span className="text-amber-400">Atenção ≥ {warnMinutes}m</span>
          <span className="text-red-400">Atraso ≥ {dangerMinutes}m</span>
        </div>
      </div>

      {/* Mobile-only KDS Column Tabs (phone views 1 full-width column cleanly) */}
      <div className="md:hidden grid grid-cols-3 gap-1.5 bg-stone-900 border border-stone-800 p-1.5 rounded-2xl">
        {(
          [
            { key: 'fila', title: 'Na fila', count: kdsColumns.fila.length },
            { key: 'preparo', title: 'Preparo', count: kdsColumns.preparo.length },
            { key: 'pronto', title: 'Pronto', count: kdsColumns.pronto.length },
          ] as { key: KdsColumnKey; title: string; count: number }[]
        ).map((tab) => {
          const active = mobileCol === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => setMobileCol(tab.key)}
              className={`min-h-[44px] px-2 rounded-xl text-xs font-extrabold uppercase tracking-wide flex items-center justify-center gap-1.5 transition-colors ${
                active
                  ? 'bg-[#EA1D2C] text-white'
                  : 'text-stone-300 hover:bg-stone-800'
              }`}
            >
              <span className="truncate">{tab.title}</span>
              <span className="font-mono tabular-nums px-1.5 py-0.5 rounded-md bg-black/25 text-[11px]">
                {tab.count}
              </span>
            </button>
          );
        })}
      </div>

      {errorMsg && (
        <div className="p-3 rounded-xl bg-stone-900 border border-amber-600/60 text-xs font-semibold text-amber-200">
          {errorMsg}
        </div>
      )}

      {/* 3-Column KDS Board */}
      {loading ? (
        <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-4">
          {[1, 2, 3].map((k) => (
            <div key={k} className="h-72 rounded-2xl bg-stone-900 animate-pulse" />
          ))}
        </div>
      ) : (
        <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-4 items-start">
          {(
            [
              { key: 'fila', title: 'Na fila', tone: 'text-amber-300' },
              { key: 'preparo', title: 'Em preparo', tone: 'text-orange-300' },
              { key: 'pronto', title: 'Pronto', tone: 'text-emerald-300' },
            ] as { key: KdsColumnKey; title: string; tone: string }[]
          ).map((col) => {
            const list = kdsColumns[col.key];
            return (
              <section
                key={col.key}
                className={`bg-stone-900/50 border border-stone-800 rounded-3xl p-3.5 space-y-3 min-h-[460px] max-md:min-h-[300px] ${
                  mobileCol !== col.key ? 'max-md:hidden' : ''
                }`}
              >
                <header className="px-2 py-1 flex items-center justify-between border-b border-stone-800 pb-2.5">
                  <h2 className={`font-display text-sm font-extrabold uppercase tracking-wider ${col.tone}`}>
                    {col.title}
                  </h2>
                  <span className="font-mono text-sm font-extrabold text-stone-300 tabular-nums">
                    {list.length}
                  </span>
                </header>

                {list.length === 0 ? (
                  <div className="py-16 text-center text-xs text-stone-500">
                    Nenhum pedido nesta coluna
                  </div>
                ) : (
                  <div className="space-y-3">{list.map((o) => renderKdsCard(o))}</div>
                )}
              </section>
            );
          })}
        </div>
      )}

      {/* Push & Sound Diagnostics for Kitchen Tablet/Monitor */}
      <div className="pt-2">
        <NotificationSettingsPanel scope="cozinha" compact />
      </div>
    </div>
  );
}
