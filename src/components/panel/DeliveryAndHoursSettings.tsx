import React, { useState } from 'react';
import { doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import {
  AlertTriangle,
  Check,
  Clock,
  MapPin,
  MessageCircle,
  Plus,
  RotateCcw,
  Trash2,
  Truck,
} from 'lucide-react';
import {
  buildServedCityIds,
  findCityById,
  findCityByNameAndState,
  inferStoreCityFromLegacy,
  isStoreMissingCity,
} from '../../lib/cities';
import {
  DAY_LABELS_PT,
  DEFAULT_CITY_MAX_RADIUS_KM,
  MIN_STORE_RADIUS_KM,
  resolveEffectiveStoreRadiusKm,
  revalidateDistanceTiersForRadius,
  validateStoreRadiusAgainstLimits,
} from '../../lib/deliveryCalc';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { formatPhoneBR, isValidPhoneBR, sanitizeText } from '../../lib/validators';
import { DEFAULT_WHATSAPP_TEMPLATE } from '../../lib/whatsapp';
import { useCity } from '../../contexts/CityContext';
import {
  DayKey,
  DeliveryConfig,
  DeliveryMode,
  OperatingHourSlot,
  Store,
  VALIDATION_LIMITS,
} from '../../types/domain';
import { AddressMapPicker } from '../AddressMapPicker';
import { CityPickerField, ServedCitiesEditor } from '../CitySelector';

interface DeliveryAndHoursSettingsProps {
  store: Store;
  onUpdated: () => Promise<void>;
}

const ORDERED_DAYS: DayKey[] = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];

const DEFAULT_HOURS: Record<string, OperatingHourSlot> = {
  mon: { open: '11:00', close: '23:00', closed: false },
  tue: { open: '11:00', close: '23:00', closed: false },
  wed: { open: '11:00', close: '23:00', closed: false },
  thu: { open: '11:00', close: '23:00', closed: false },
  fri: { open: '11:00', close: '23:59', closed: false },
  sat: { open: '11:00', close: '23:59', closed: false },
  sun: { open: '12:00', close: '22:30', closed: false },
};

export function DeliveryAndHoursSettings({
  store,
  onUpdated,
}: DeliveryAndHoursSettingsProps) {
  const { activeCities, getPlatformCityById } = useCity();
  const initialCityObj =
    (store.cityId ? findCityById(store.cityId) : undefined) ||
    inferStoreCityFromLegacy(store);

  const [isOpen, setIsOpen] = useState<boolean>(store.isOpen);
  const [allowScheduled, setAllowScheduled] = useState<boolean>(
    Boolean(store.allowScheduledOrders ?? true)
  );
  const [minOrderValue, setMinOrderValue] = useState<string>(
    String(store.minOrderValue ?? 0)
  );
  const [deliveryFeeBase, setDeliveryFeeBase] = useState<string>(
    String(store.deliveryFeeBase ?? 7.9)
  );
  const [estimatedTimeMin, setEstimatedTimeMin] = useState<string>(
    String(store.estimatedTimeMin ?? 25)
  );
  const [estimatedTimeMax, setEstimatedTimeMax] = useState<string>(
    String(store.estimatedTimeMax ?? 45)
  );
  const [storeAddress, setStoreAddress] = useState<string>(store.address || '');
  const [storeCityId, setStoreCityId] = useState<string>(
    store.cityId || initialCityObj?.cityId || ''
  );
  const [storeCity, setStoreCity] = useState<string>(
    store.city || initialCityObj?.city || ''
  );
  const [storeState, setStoreState] = useState<string>(
    store.state || initialCityObj?.state || ''
  );
  const [servedCityIds, setServedCityIds] = useState<string[]>(
    store.servedCityIds && store.servedCityIds.length > 0
      ? store.servedCityIds
      : store.cityId
        ? [store.cityId]
        : initialCityObj
          ? [initialCityObj.cityId]
          : []
  );
  const [storeLat, setStoreLat] = useState<number>(store.lat ?? initialCityObj?.lat ?? -23.5535);
  const [storeLng, setStoreLng] = useState<number>(store.lng ?? initialCityObj?.lng ?? -46.6565);

  const initialEffectiveRadius = resolveEffectiveStoreRadiusKm(store);
  const initialConfig: DeliveryConfig = store.deliveryConfig
    ? {
        ...store.deliveryConfig,
        maxRadiusKm: initialEffectiveRadius,
      }
    : {
        mode: 'radius',
        maxRadiusKm: initialEffectiveRadius,
        neighborhoods: [
          { id: 'nb-1', neighborhood: 'Centro', fee: 6.9, active: true },
          { id: 'nb-2', neighborhood: 'Consolação', fee: 7.9, active: true },
        ],
        distanceTiers: [
          { id: 'tier-1', upToKm: 3, fee: 5.9 },
          { id: 'tier-2', upToKm: 7, fee: 9.9 },
          { id: 'tier-3', upToKm: Math.min(12, initialEffectiveRadius), fee: 14.9 },
        ],
        pickupEnabled: true,
      };

  const [deliveryConfig, setDeliveryConfig] = useState<DeliveryConfig>(initialConfig);
  const [operatingHours, setOperatingHours] = useState<Record<string, OperatingHourSlot>>(
    store.operatingHours || DEFAULT_HOURS
  );
  const [whatsapp, setWhatsapp] = useState<string>(formatPhoneBR(store.whatsapp));
  const [whatsappTemplate, setWhatsappTemplate] = useState<string>(
    store.whatsappMessageTemplate || DEFAULT_WHATSAPP_TEMPLATE
  );

  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const missingCityOnStore = isStoreMissingCity(store);
  const selectedCityDoc = getPlatformCityById(storeCityId);
  const cityMaxKm = selectedCityDoc?.maxRadiusKm ?? DEFAULT_CITY_MAX_RADIUS_KM;
  const radiusCheck = validateStoreRadiusAgainstLimits(
    deliveryConfig.maxRadiusKm,
    cityMaxKm,
    undefined,
    store.maxAllowedRadiusKm
  );
  const tierCheck = revalidateDistanceTiersForRadius(
    deliveryConfig.distanceTiers,
    deliveryConfig.maxRadiusKm
  );

  const handleSaveAll = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setSavedNotice('');

    const activeCityDoc = activeCities.find((c) => c.cityId === storeCityId);
    if (!storeCityId || !storeCity || !storeState || !activeCityDoc) {
      setErrorMsg(
        'Selecione uma cidade sede ATIVA cadastrada pelo Master para publicar no marketplace.'
      );
      return;
    }

    if (!radiusCheck.valid) {
      setErrorMsg(radiusCheck.error || 'Raio máximo de entrega inválido para esta cidade.');
      return;
    }

    if (deliveryConfig.mode === 'distance_tiers' && tierCheck.hasExceeded) {
      setErrorMsg(
        `Existem faixas de km acima do raio de ${deliveryConfig.maxRadiusKm} km (${tierCheck.exceededTiers.map((t) => `${t.upToKm} km`).join(', ')}). Ajuste ou remova as faixas excedentes antes de salvar.`
      );
      return;
    }

    if (!isValidPhoneBR(whatsapp)) {
      setErrorMsg('Informe um número de WhatsApp válido com DDD.');
      return;
    }

    const digits = whatsapp.replace(/\D/g, '');
    const normalizedWhatsapp = digits.startsWith('55') ? digits : `55${digits}`;
    const activeSet = new Set(activeCities.map((c) => c.cityId));
    const normalizedServed = buildServedCityIds(
      storeCityId,
      servedCityIds.filter((id) => activeSet.has(id))
    );
    const cleanRadius = Math.round(deliveryConfig.maxRadiusKm * 10) / 10;

    setSaving(true);
    try {
      await updateDoc(doc(db, 'stores', store.id), {
        isOpen,
        allowScheduledOrders: allowScheduled,
        minOrderValue: Math.max(0, Number(minOrderValue) || 0),
        deliveryFeeBase: Math.max(0, Number(deliveryFeeBase) || 0),
        estimatedTimeMin: Math.max(5, Number(estimatedTimeMin) || 25),
        estimatedTimeMax: Math.max(10, Number(estimatedTimeMax) || 45),
        address: sanitizeText(storeAddress, 200),
        city: activeCityDoc.name,
        state: activeCityDoc.state,
        cityId: activeCityDoc.cityId,
        servedCityIds: normalizedServed,
        lat: storeLat,
        lng: storeLng,
        radiusKm: cleanRadius,
        deliveryConfig: {
          ...deliveryConfig,
          maxRadiusKm: cleanRadius,
        },
        operatingHours,
        whatsapp: normalizedWhatsapp.slice(0, VALIDATION_LIMITS.WHATSAPP_MAX),
        whatsappMessageTemplate: whatsappTemplate.slice(0, 2000),
        updatedAt: serverTimestamp(),
      });
      await onUpdated();
      setSavedNotice('Configurações de cidade, entrega, horários e WhatsApp salvas com sucesso.');
      setTimeout(() => setSavedNotice(''), 3500);
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `stores/${store.id}`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={handleSaveAll} className="space-y-6">
      {/* Status & Basic Delivery Params */}
      <section className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-lg font-bold flex items-center gap-2">
              <Truck className="w-5 h-5 text-[#EA1D2C]" />
              Regras de Entrega e Funcionamento
            </h2>
            <p className="text-xs text-stone-500 dark:text-stone-400">
              Configure área de entrega, cálculo de frete, retirada no balcão e ponto da loja no mapa.
            </p>
          </div>
          <label className="inline-flex items-center gap-2.5 px-4 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 cursor-pointer text-xs font-bold">
            <input
              type="checkbox"
              checked={isOpen}
              onChange={(e) => setIsOpen(e.target.checked)}
              className="w-4 h-4 accent-[#EA1D2C]"
            />
            {isOpen ? 'Loja ABERTA manualmente' : 'Loja FECHADA manualmente'}
          </label>
        </div>

        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label className="block text-xs font-semibold mb-1">Pedido mínimo (R$)</label>
            <input
              type="number"
              step="0.01"
              min="0"
              value={minOrderValue}
              onChange={(e) => setMinOrderValue(e.target.value)}
              className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-sm font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Taxa base (R$)</label>
            <input
              type="number"
              step="0.01"
              min="0"
              value={deliveryFeeBase}
              onChange={(e) => setDeliveryFeeBase(e.target.value)}
              className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-sm font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Tempo mín. (min)</label>
            <input
              type="number"
              min="5"
              value={estimatedTimeMin}
              onChange={(e) => setEstimatedTimeMin(e.target.value)}
              className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-sm font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Tempo máx. (min)</label>
            <input
              type="number"
              min="10"
              value={estimatedTimeMax}
              onChange={(e) => setEstimatedTimeMax(e.target.value)}
              className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-sm font-mono"
            />
          </div>
        </div>

        <div className="flex flex-wrap gap-6 pt-1">
          <label className="flex items-center gap-2 text-xs font-semibold cursor-pointer">
            <input
              type="checkbox"
              checked={deliveryConfig.pickupEnabled}
              onChange={(e) =>
                setDeliveryConfig((prev) => ({ ...prev, pickupEnabled: e.target.checked }))
              }
              className="w-4 h-4 accent-[#EA1D2C]"
            />
            Permitir retirada no balcão
          </label>
          <label className="flex items-center gap-2 text-xs font-semibold cursor-pointer">
            <input
              type="checkbox"
              checked={allowScheduled}
              onChange={(e) => setAllowScheduled(e.target.checked)}
              className="w-4 h-4 accent-[#EA1D2C]"
            />
            Permitir agendamento de pedidos
          </label>
        </div>

        {/* Store Location & Structured IBGE City */}
        <div className="space-y-4 pt-3 border-t border-stone-200 dark:border-stone-800">
          {missingCityOnStore && (
            <div className="p-3.5 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <div>
                <p className="font-bold">Loja oculta no marketplace — cidade não definida</p>
                <p className="text-[11px] opacity-90">
                  Selecione a cidade e o estado oficiais (IBGE) abaixo e salve para que clientes da sua região encontrem sua loja.
                </p>
              </div>
            </div>
          )}

          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold mb-1">Endereço da loja</label>
              <input
                type="text"
                value={storeAddress}
                onChange={(e) => setStoreAddress(e.target.value)}
                placeholder="Rua, número e bairro"
                className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-sm"
              />
            </div>
            <CityPickerField
              label="Cidade sede da loja (cidades ativas)"
              valueCityId={storeCityId}
              onlyActiveCities={activeCities}
              required
              onSelect={(c) => {
                setStoreCityId(c.cityId);
                setStoreCity(c.city);
                setStoreState(c.state);
                setServedCityIds((prev) => buildServedCityIds(c.cityId, prev));
              }}
            />
          </div>

          <ServedCitiesEditor
            primaryCityId={storeCityId}
            servedCityIds={servedCityIds}
            onlyActiveCities={activeCities}
            onChange={setServedCityIds}
          />

          <div className="space-y-1.5">
            <p className="text-xs font-semibold flex items-center gap-1.5">
              <MapPin className="w-4 h-4 text-[#EA1D2C]" />
              Localização exata da cozinha (usada no cálculo de km e raio de {deliveryConfig.maxRadiusKm} km)
            </p>
            <AddressMapPicker
              lat={storeLat}
              lng={storeLng}
              radiusKm={deliveryConfig.maxRadiusKm}
              heightClass="h-52"
              searchPlaceholder="Buscar endereço do estabelecimento..."
              onChangePosition={(picked) => {
                setStoreLat(picked.lat);
                setStoreLng(picked.lng);
                if (picked.formattedAddress) setStoreAddress(picked.formattedAddress);
                if (picked.city) {
                  const matched = findCityByNameAndState(picked.city, picked.state);
                  if (matched && activeCities.some((ac) => ac.cityId === matched.cityId)) {
                    setStoreCityId(matched.cityId);
                    setStoreCity(matched.city);
                    setStoreState(matched.state);
                    setServedCityIds((prev) => buildServedCityIds(matched.cityId, prev));
                  }
                }
              }}
            />
          </div>
        </div>

        {/* Fee Mode Selection */}
        <div className="space-y-4 pt-3 border-t border-stone-200 dark:border-stone-800">
          <div>
            <label className="block text-xs font-bold mb-2">
              Modo de cobrança da taxa de entrega
            </label>
            <div className="grid sm:grid-cols-3 gap-2.5">
              {(
                [
                  { id: 'neighborhood', title: 'Por bairro', desc: 'Taxa fixa por bairro atendido' },
                  { id: 'radius', title: 'Por raio (taxa única)', desc: 'Taxa base até o raio máximo' },
                  { id: 'distance_tiers', title: 'Por faixas de km', desc: 'Valor progressivo por distância' },
                ] as { id: DeliveryMode; title: string; desc: string }[]
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setDeliveryConfig((prev) => ({ ...prev, mode: m.id }))}
                  className={`p-3.5 rounded-2xl border text-left transition-colors ${
                    deliveryConfig.mode === m.id
                      ? 'border-[#EA1D2C] bg-red-50/70 dark:bg-red-950/30'
                      : 'border-stone-200 dark:border-stone-700'
                  }`}
                >
                  <p className="text-xs font-bold">{m.title}</p>
                  <p className="text-[11px] text-stone-500 dark:text-stone-400">{m.desc}</p>
                </button>
              ))}
            </div>
          </div>

          {deliveryConfig.mode === 'neighborhood' && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold">Bairros atendidos</p>
                <button
                  type="button"
                  onClick={() =>
                    setDeliveryConfig((prev) => ({
                      ...prev,
                      neighborhoods: [
                        ...prev.neighborhoods,
                        { id: `nb-${Date.now()}`, neighborhood: '', fee: 7.9, active: true },
                      ],
                    }))
                  }
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#EA1D2C]"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Adicionar bairro
                </button>
              </div>
              {deliveryConfig.neighborhoods.map((nb, idx) => (
                <div key={nb.id} className="flex items-center gap-2">
                  <input
                    type="text"
                    value={nb.neighborhood}
                    onChange={(e) =>
                      setDeliveryConfig((prev) => ({
                        ...prev,
                        neighborhoods: prev.neighborhoods.map((item, i) =>
                          i === idx ? { ...item, neighborhood: e.target.value } : item
                        ),
                      }))
                    }
                    placeholder="Nome do bairro"
                    className="flex-1 px-3 py-2 min-h-[40px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-xs"
                  />
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={nb.fee}
                    onChange={(e) =>
                      setDeliveryConfig((prev) => ({
                        ...prev,
                        neighborhoods: prev.neighborhoods.map((item, i) =>
                          i === idx ? { ...item, fee: Number(e.target.value) } : item
                        ),
                      }))
                    }
                    className="w-24 px-3 py-2 min-h-[40px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-xs font-mono"
                  />
                  <label className="text-xs flex items-center gap-1">
                    <input
                      type="checkbox"
                      checked={nb.active}
                      onChange={(e) =>
                        setDeliveryConfig((prev) => ({
                          ...prev,
                          neighborhoods: prev.neighborhoods.map((item, i) =>
                            i === idx ? { ...item, active: e.target.checked } : item
                          ),
                        }))
                      }
                      className="accent-[#EA1D2C]"
                    />
                    Ativo
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      setDeliveryConfig((prev) => ({
                        ...prev,
                        neighborhoods: prev.neighborhoods.filter((_, i) => i !== idx),
                      }))
                    }
                    className="p-2 text-red-600"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* Active Radius Cap Notice across all fee modes */}
          <div className="p-3 rounded-2xl bg-stone-50 dark:bg-stone-800/60 border border-stone-200 dark:border-stone-700 text-xs flex flex-wrap items-center justify-between gap-2">
            <span>
              <strong>Raio máximo ativo:</strong> {deliveryConfig.maxRadiusKm} km (teto da cidade:{' '}
              {radiusCheck.effectiveMaxKm} km). Regras por bairro e faixas de km se aplicam estritamente dentro deste raio.
            </span>
          </div>

          <div className="space-y-3">
            <div className="max-w-xs">
              <label className="block text-xs font-semibold mb-1">
                Raio máximo de entrega (km · mín. {MIN_STORE_RADIUS_KM}, máx. {radiusCheck.effectiveMaxKm})
              </label>
              <input
                type="number"
                step="0.5"
                min={MIN_STORE_RADIUS_KM}
                max={radiusCheck.effectiveMaxKm}
                value={deliveryConfig.maxRadiusKm}
                onChange={(e) =>
                  setDeliveryConfig((prev) => ({
                    ...prev,
                    maxRadiusKm: Number(e.target.value),
                  }))
                }
                className="w-full px-3.5 py-2 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-sm font-mono"
              />
              {!radiusCheck.valid && radiusCheck.error && (
                <p className="text-[11px] font-semibold text-red-600 mt-1">{radiusCheck.error}</p>
              )}
            </div>

            {deliveryConfig.mode === 'distance_tiers' && (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-semibold">
                    Faixas de quilometragem (limite até {deliveryConfig.maxRadiusKm} km)
                  </p>
                  <button
                    type="button"
                    onClick={() =>
                      setDeliveryConfig((prev) => ({
                        ...prev,
                        distanceTiers: [
                          ...prev.distanceTiers,
                          {
                            id: `tier-${Date.now()}`,
                            upToKm: Math.min(prev.maxRadiusKm, 10),
                            fee: 12.9,
                          },
                        ],
                      }))
                    }
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[#EA1D2C]"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Adicionar faixa
                  </button>
                </div>
                {tierCheck.hasExceeded && (
                  <p className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 text-[11px] font-semibold text-amber-900 dark:text-amber-200">
                    Atenção: faixas destacadas em vermelho ultrapassam o raio máximo de {deliveryConfig.maxRadiusKm} km e devem ser ajustadas ou removidas.
                  </p>
                )}
                {deliveryConfig.distanceTiers.map((tier, idx) => {
                  const exceeds = tier.upToKm > deliveryConfig.maxRadiusKm;
                  return (
                    <div
                      key={tier.id}
                      className={`flex flex-wrap items-center gap-2 p-2 rounded-xl ${
                        exceeds ? 'bg-red-50 dark:bg-red-950/30 border border-red-300 dark:border-red-900' : ''
                      }`}
                    >
                      <span className="text-xs text-stone-500">Até</span>
                      <input
                        type="number"
                        step="0.5"
                        min="0.5"
                        max={deliveryConfig.maxRadiusKm}
                        value={tier.upToKm}
                        onChange={(e) =>
                          setDeliveryConfig((prev) => ({
                            ...prev,
                            distanceTiers: prev.distanceTiers.map((t, i) =>
                              i === idx ? { ...t, upToKm: Number(e.target.value) } : t
                            ),
                          }))
                        }
                        className="w-24 px-3 py-2 rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-xs font-mono"
                      />
                      <span className="text-xs text-stone-500">km = R$</span>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={tier.fee}
                        onChange={(e) =>
                          setDeliveryConfig((prev) => ({
                            ...prev,
                            distanceTiers: prev.distanceTiers.map((t, i) =>
                              i === idx ? { ...t, fee: Number(e.target.value) } : t
                            ),
                          }))
                        }
                        className="w-24 px-3 py-2 rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-xs font-mono"
                      />
                      {exceeds && (
                        <span className="text-[10px] font-bold text-red-600">
                          Excede raio ({deliveryConfig.maxRadiusKm} km)
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          setDeliveryConfig((prev) => ({
                            ...prev,
                            distanceTiers: prev.distanceTiers.filter((_, i) => i !== idx),
                          }))
                        }
                        className="p-2 text-red-600"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Operating Hours */}
      <section className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-6 space-y-4">
        <h3 className="font-display text-base font-bold flex items-center gap-2">
          <Clock className="w-4 h-4 text-[#EA1D2C]" />
          Horários de funcionamento
        </h3>
        <div className="space-y-2.5">
          {ORDERED_DAYS.map((day) => {
            const slot = operatingHours[day] || { open: '11:00', close: '23:00', closed: false };
            return (
              <div
                key={day}
                className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-2xl border border-stone-200 dark:border-stone-800"
              >
                <span className="text-xs font-bold w-32">{DAY_LABELS_PT[day]}</span>
                <div className="flex items-center gap-2">
                  <input
                    type="time"
                    disabled={slot.closed}
                    value={slot.open}
                    onChange={(e) =>
                      setOperatingHours((prev) => ({
                        ...prev,
                        [day]: { ...slot, open: e.target.value },
                      }))
                    }
                    className="px-2.5 py-1.5 rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-xs disabled:opacity-40"
                  />
                  <span className="text-xs text-stone-400">às</span>
                  <input
                    type="time"
                    disabled={slot.closed}
                    value={slot.close}
                    onChange={(e) =>
                      setOperatingHours((prev) => ({
                        ...prev,
                        [day]: { ...slot, close: e.target.value },
                      }))
                    }
                    className="px-2.5 py-1.5 rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-xs disabled:opacity-40"
                  />
                </div>
                <label className="flex items-center gap-2 text-xs cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(slot.closed)}
                    onChange={(e) =>
                      setOperatingHours((prev) => ({
                        ...prev,
                        [day]: { ...slot, closed: e.target.checked },
                      }))
                    }
                    className="accent-[#EA1D2C]"
                  />
                  Fechado neste dia
                </label>
              </div>
            );
          })}
        </div>
      </section>

      {/* WhatsApp Template */}
      <section className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-display text-base font-bold flex items-center gap-2">
              <MessageCircle className="w-4 h-4 text-emerald-600" />
              WhatsApp de recebimento & Mensagem automática
            </h3>
            <p className="text-xs text-stone-500">
              Variáveis disponíveis: {'{{numero}}'}, {'{{loja}}'}, {'{{cliente}}'}, {'{{telefone}}'},{' '}
              {'{{entrega_ou_retirada}}'}, {'{{endereco_bloco}}'}, {'{{agendamento_bloco}}'},{' '}
              {'{{itens}}'}, {'{{pagamento}}'}, {'{{subtotal}}'}, {'{{taxa_entrega}}'}, {'{{total}}'},{' '}
              {'{{observacoes_bloco}}'}, {'{{link_pedido}}'}.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setWhatsappTemplate(DEFAULT_WHATSAPP_TEMPLATE)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-stone-200 dark:border-stone-700 text-xs font-semibold"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Restaurar padrão
          </button>
        </div>

        <div className="max-w-xs">
          <label className="block text-xs font-semibold mb-1">Número do WhatsApp da loja</label>
          <input
            type="tel"
            required
            value={whatsapp}
            onChange={(e) => setWhatsapp(formatPhoneBR(e.target.value))}
            placeholder="(11) 99999-9999"
            className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-sm"
          />
        </div>

        <div>
          <label className="block text-xs font-semibold mb-1">Template da mensagem do pedido</label>
          <textarea
            rows={8}
            value={whatsappTemplate}
            onChange={(e) => setWhatsappTemplate(e.target.value)}
            className="w-full px-3.5 py-2.5 rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-xs font-mono"
          />
        </div>
      </section>

      {errorMsg && <p className="text-xs font-semibold text-red-600">{errorMsg}</p>}
      {savedNotice && (
        <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 flex items-center gap-1.5">
          <Check className="w-4 h-4" />
          {savedNotice}
        </p>
      )}

      <div className="flex justify-end">
        <button
          type="submit"
          disabled={saving}
          className="px-6 py-3 min-h-[48px] rounded-xl bg-[#EA1D2C] text-white text-sm font-semibold hover:bg-red-700 disabled:opacity-50"
        >
          {saving ? 'Salvando alterações...' : 'Salvar regras de entrega e WhatsApp'}
        </button>
      </div>
    </form>
  );
}
