import React, { useEffect, useMemo, useState } from 'react';
import { collection, doc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Compass,
  Info,
  Lock,
  MapPin,
  Navigation,
  Radar,
  Route as RouteIcon,
  Search,
  XCircle,
} from 'lucide-react';
import { AddressMapPicker } from '../AddressMapPicker';
import { CityPickerField, ServedCitiesEditor } from '../CitySelector';
import { useAuth } from '../../contexts/AuthContext';
import { useCity } from '../../contexts/CityContext';
import {
  buildServedCityIds,
  findCityById,
  findCityByNameAndState,
  inferStoreCityFromLegacy,
  suggestActiveCitiesWithinRadius,
} from '../../lib/cities';
import {
  calculateDeliveryFee,
  DEFAULT_CITY_MAX_RADIUS_KM,
  estimateFallbackRouteKm,
  estimateRouteDistanceKm,
  MIN_STORE_RADIUS_KM,
  resolveEffectiveStoreRadiusKm,
  revalidateDistanceTiersForRadius,
  validateStoreRadiusAgainstLimits,
} from '../../lib/deliveryCalc';
import { getDevE2EData } from '../../lib/e2eHarness';
import { db } from '../../lib/firebase';
import {
  CoordinatesCityCheckResult,
  verifyCoordinatesInsideCity,
} from '../../lib/geocodingService';
import { getPlatformGlobalConfig } from '../../lib/platformMasterService';
import { DEFAULT_PLATFORM_GLOBAL_CONFIG } from '../../lib/subscriptionEngine';
import { formatCurrencyBRL, sanitizeText } from '../../lib/validators';
import {
  DistanceCalculationMode,
  OrderAddressSnapshot,
  PlatformGlobalConfig,
  Store,
} from '../../types/domain';

interface StoreCoverageAreaPanelProps {
  store: Store;
  canEdit: boolean;
  onUpdated: () => Promise<void>;
}

export function StoreCoverageAreaPanel({
  store,
  canEdit,
  onUpdated,
}: StoreCoverageAreaPanelProps) {
  const { firebaseUser, profile } = useAuth();
  const { activeCities, platformCities, getPlatformCityById } = useCity();

  const [globalCfg, setGlobalCfg] = useState<PlatformGlobalConfig>(
    DEFAULT_PLATFORM_GLOBAL_CONFIG
  );

  useEffect(() => {
    const dev = getDevE2EData();
    if (dev?.platformConfig) {
      setGlobalCfg(dev.platformConfig);
      return;
    }
    void getPlatformGlobalConfig().then(setGlobalCfg);
  }, []);

  const initialCityObj =
    (store.cityId ? findCityById(store.cityId) : undefined) ||
    inferStoreCityFromLegacy(store);

  const [baseCityId, setBaseCityId] = useState<string>(
    store.cityId || initialCityObj?.cityId || activeCities[0]?.cityId || ''
  );
  const [baseCityName, setBaseCityName] = useState<string>(
    store.city || initialCityObj?.city || activeCities[0]?.name || ''
  );
  const [baseStateUf, setBaseStateUf] = useState<string>(
    store.state || initialCityObj?.state || activeCities[0]?.state || ''
  );
  const [address, setAddress] = useState<string>(store.address || '');
  const [lat, setLat] = useState<number>(
    store.lat ?? initialCityObj?.lat ?? activeCities[0]?.lat ?? -23.5535
  );
  const [lng, setLng] = useState<number>(
    store.lng ?? initialCityObj?.lng ?? activeCities[0]?.lng ?? -46.6565
  );
  const [radiusKm, setRadiusKm] = useState<number>(
    resolveEffectiveStoreRadiusKm(store)
  );
  const [distanceMode, setDistanceMode] = useState<DistanceCalculationMode>(
    store.distanceMode || 'straight_line'
  );
  const [servedCityIds, setServedCityIds] = useState<string[]>(
    store.servedCityIds && store.servedCityIds.length > 0
      ? store.servedCityIds
      : baseCityId
        ? [baseCityId]
        : []
  );
  const [trimExceededTiers, setTrimExceededTiers] = useState<boolean>(false);

  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [savedNotice, setSavedNotice] = useState('');
  const [pinCityCheckBusy, setPinCityCheckBusy] = useState(false);
  const [pinCityCheck, setPinCityCheck] = useState<CoordinatesCityCheckResult | null>(null);

  // "Teste um endereço" simulator state
  const [testNeighborhood, setTestNeighborhood] = useState('Centro');
  const [testCityName, setTestCityName] = useState(baseCityName || 'São Paulo');
  const [testStateUf, setTestStateUf] = useState(baseStateUf || 'SP');
  const [testLat, setTestLat] = useState<number>(lat + 0.012);
  const [testLng, setTestLng] = useState<number>(lng + 0.012);
  const [testAddressText, setTestAddressText] = useState('');

  const selectedCityDoc = useMemo(
    () => getPlatformCityById(baseCityId),
    [getPlatformCityById, baseCityId]
  );

  // Validate that the store's map pin falls inside the chosen active base city
  useEffect(() => {
    if (!baseCityId || !baseCityName || !baseStateUf) {
      setPinCityCheck(null);
      return;
    }
    let cancelled = false;
    setPinCityCheckBusy(true);
    const timer = window.setTimeout(async () => {
      const result = await verifyCoordinatesInsideCity({
        lat,
        lng,
        expectedCityId: baseCityId,
        expectedName: baseCityName,
        expectedState: baseStateUf,
        context: 'store_address',
      });
      if (!cancelled) {
        setPinCityCheck(result);
        setPinCityCheckBusy(false);
      }
    }, 450);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [baseCityId, baseCityName, baseStateUf, lat, lng]);

  const cityMaxRadiusKm =
    selectedCityDoc?.maxRadiusKm ??
    globalCfg.defaultStoreRadiusKm ??
    DEFAULT_CITY_MAX_RADIUS_KM;

  const radiusValidation = useMemo(
    () =>
      validateStoreRadiusAgainstLimits(
        radiusKm,
        cityMaxRadiusKm,
        globalCfg.absoluteMaxRadiusKm ?? 30,
        store.maxAllowedRadiusKm
      ),
    [radiusKm, cityMaxRadiusKm, globalCfg.absoluteMaxRadiusKm, store.maxAllowedRadiusKm]
  );

  const suggestedNeighbors = useMemo(() => {
    if (!baseCityId) return [];
    return suggestActiveCitiesWithinRadius({
      lat,
      lng,
      radiusKm,
      baseCityId,
      activeCities: platformCities,
      allowBeyondCityLimits: globalCfg.allowRadiusBeyondCityLimits !== false,
    });
  }, [lat, lng, radiusKm, baseCityId, platformCities, globalCfg.allowRadiusBeyondCityLimits]);

  const tierRevalidation = useMemo(
    () => revalidateDistanceTiersForRadius(store.deliveryConfig?.distanceTiers, radiusKm),
    [store.deliveryConfig?.distanceTiers, radiusKm]
  );

  // Live preview store object for "Teste um endereço" simulator
  const draftStoreForSimulation = useMemo<Store>(() => {
    const baseDelivery = store.deliveryConfig || {
      mode: 'radius',
      maxRadiusKm: radiusKm,
      neighborhoods: [],
      distanceTiers: [],
      pickupEnabled: true,
    };
    return {
      ...store,
      cityId: baseCityId,
      city: baseCityName,
      state: baseStateUf,
      servedCityIds: buildServedCityIds(baseCityId, servedCityIds),
      lat,
      lng,
      radiusKm,
      distanceMode,
      deliveryConfig: {
        ...baseDelivery,
        maxRadiusKm: radiusKm,
        distanceTiers: trimExceededTiers
          ? tierRevalidation.validTiers
          : baseDelivery.distanceTiers,
      },
    };
  }, [
    store,
    baseCityId,
    baseCityName,
    baseStateUf,
    servedCityIds,
    lat,
    lng,
    radiusKm,
    distanceMode,
    trimExceededTiers,
    tierRevalidation.validTiers,
  ]);

  const [simDirectionsKm, setSimDirectionsKm] = useState<number | null>(null);

  useEffect(() => {
    if (distanceMode !== 'route') {
      setSimDirectionsKm(null);
      return;
    }
    let cancelled = false;
    estimateRouteDistanceKm(lat, lng, testLat, testLng)
      .then((km) => {
        if (!cancelled) setSimDirectionsKm(km);
      })
      .catch(() => {
        if (!cancelled) setSimDirectionsKm(null);
      });
    return () => {
      cancelled = true;
    };
  }, [distanceMode, lat, lng, testLat, testLng]);

  const simulationResult = useMemo(() => {
    const matchedTestCity = findCityByNameAndState(testCityName, testStateUf);
    const addr: OrderAddressSnapshot = {
      cep: '01000-000',
      street: testAddressText || 'Endereço simulado',
      number: '100',
      neighborhood: testNeighborhood || 'Centro',
      city: testCityName || baseCityName,
      state: (testStateUf || baseStateUf || 'SP').toUpperCase(),
      cityId: matchedTestCity?.cityId || baseCityId,
      lat: testLat,
      lng: testLng,
    };

    const routeKm =
      distanceMode === 'route'
        ? simDirectionsKm ?? estimateFallbackRouteKm(lat, lng, testLat, testLng)
        : undefined;

    return calculateDeliveryFee(draftStoreForSimulation, addr, {
      routeDistanceKm: routeKm,
    });
  }, [
    draftStoreForSimulation,
    testAddressText,
    testNeighborhood,
    testCityName,
    testStateUf,
    testLat,
    testLng,
    baseCityId,
    baseCityName,
    baseStateUf,
    distanceMode,
    simDirectionsKm,
    lat,
    lng,
  ]);

  const handleToggleSuggestedCity = (cityId: string) => {
    if (!canEdit || cityId === baseCityId) return;
    setServedCityIds((prev) =>
      prev.includes(cityId)
        ? prev.filter((id) => id !== cityId)
        : Array.from(new Set([...prev, baseCityId, cityId]))
    );
  };

  const handleApplyQuickSimulation = (kind: 'inside' | 'outside') => {
    // ~0.009 deg latitude ≈ 1 km
    const targetKm = kind === 'inside' ? Math.max(0.4, radiusKm * 0.45) : radiusKm + 3;
    const degDelta = targetKm / 111;
    setTestLat(Number((lat + degDelta).toFixed(5)));
    setTestLng(Number(lng.toFixed(5)));
    setTestCityName(baseCityName);
    setTestStateUf(baseStateUf);
    setTestAddressText(
      kind === 'inside'
        ? `Ponto de teste dentro do raio (~${targetKm.toFixed(1)} km)`
        : `Ponto de teste fora do raio (~${targetKm.toFixed(1)} km)`
    );
  };

  const handleSaveCoverage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit) return;
    setErrorMsg('');
    setSavedNotice('');

    const activeCityDoc = activeCities.find((c) => c.cityId === baseCityId);
    if (!baseCityId || !activeCityDoc) {
      setErrorMsg(
        'Selecione uma cidade sede ATIVA cadastrada pelo Master na plataforma.'
      );
      return;
    }

    if (!radiusValidation.valid) {
      setErrorMsg(radiusValidation.error || 'Raio de cobertura inválido.');
      return;
    }

    // Verify store pin falls inside the chosen base city before saving
    const finalPinCheck =
      pinCityCheck && pinCityCheck.status !== 'unverified'
        ? pinCityCheck
        : await verifyCoordinatesInsideCity({
            lat,
            lng,
            expectedCityId: activeCityDoc.cityId,
            expectedName: activeCityDoc.name,
            expectedState: activeCityDoc.state,
            context: 'store_address',
          });
    setPinCityCheck(finalPinCheck);
    if (finalPinCheck.status === 'mismatch') {
      setErrorMsg(finalPinCheck.message);
      return;
    }

    const activeSet = new Set(activeCities.map((c) => c.cityId));
    const filteredServed = buildServedCityIds(
      baseCityId,
      servedCityIds.filter((id) => activeSet.has(id))
    );

    const existingDeliveryConfig = store.deliveryConfig || {
      mode: 'radius' as const,
      maxRadiusKm: radiusKm,
      neighborhoods: [],
      distanceTiers: [],
      pickupEnabled: true,
    };

    const nextTiers = trimExceededTiers
      ? tierRevalidation.validTiers
      : existingDeliveryConfig.distanceTiers;

    const cleanRadius = Math.round(radiusKm * 10) / 10;

    setSaving(true);
    try {
      await updateDoc(doc(db, 'stores', store.id), {
        city: activeCityDoc.name,
        state: activeCityDoc.state,
        cityId: activeCityDoc.cityId,
        servedCityIds: filteredServed,
        address: sanitizeText(address, 200),
        lat: Number(lat.toFixed(6)),
        lng: Number(lng.toFixed(6)),
        radiusKm: cleanRadius,
        distanceMode,
        deliveryConfig: {
          ...existingDeliveryConfig,
          maxRadiusKm: cleanRadius,
          distanceTiers: nextTiers,
        },
        updatedAt: serverTimestamp(),
      });

      if (firebaseUser) {
        const auditRef = doc(collection(db, 'auditLogs'));
        await setDoc(auditRef, {
          id: auditRef.id,
          actorUid: firebaseUser.uid,
          actorName: profile?.displayName || 'Responsável da loja',
          action: 'STORE_COVERAGE_UPDATED',
          targetCollection: 'stores',
          targetId: store.id,
          storeId: store.id,
          details: `Área de atendimento atualizada: cidade sede ${activeCityDoc.name}-${activeCityDoc.state}, raio ${cleanRadius} km (${distanceMode === 'route' ? 'rota' : 'linha reta'}), ${filteredServed.length} cidade(s) atendida(s).`,
          before: {
            cityId: store.cityId || null,
            radiusKm: resolveEffectiveStoreRadiusKm(store),
            distanceMode: store.distanceMode || 'straight_line',
            servedCityIds: store.servedCityIds || [],
          },
          after: {
            cityId: activeCityDoc.cityId,
            radiusKm: cleanRadius,
            distanceMode,
            servedCityIds: filteredServed,
          },
          createdAt: serverTimestamp(),
        }).catch(() => {});
      }

      await onUpdated();
      setSavedNotice(
        `Área de atendimento salva com sucesso! Entregas ativas até ${cleanRadius} km em ${activeCityDoc.name} - ${activeCityDoc.state}.`
      );
      setTimeout(() => setSavedNotice(''), 4500);
    } catch (err: unknown) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Não foi possível salvar a área de atendimento.';
      setErrorMsg(msg);
      console.error('[StoreCoverageAreaPanel] save failed:', {
        error: msg,
        storeId: store.id,
        uid: firebaseUser?.uid || null,
        emailVerified: firebaseUser?.emailVerified ?? null,
        cityId: activeCityDoc.cityId,
        radiusKm: cleanRadius,
        distanceMode,
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      onSubmit={handleSaveCoverage}
      className="space-y-6"
      data-testid="store-coverage-panel"
    >
      {!canEdit && (
        <div className="p-4 rounded-2xl bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 flex items-center gap-2.5">
          <Lock className="w-4 h-4 shrink-0 text-amber-600" />
          <span>
            Modo somente leitura: você precisa da permissão <strong>Editar área de entrega</strong> (ou ser Dono) para alterar cidade sede, localização ou raio.
          </span>
        </div>
      )}

      {/* 1. Base City & Location */}
      <section className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-5 sm:p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-extrabold flex items-center gap-2">
              <Radar className="w-5 h-5 text-[#EA1D2C]" />
              Área de Atendimento & Raio de Entrega
            </h2>
            <p className="text-xs text-stone-500 dark:text-stone-400">
              Defina a cidade sede ativa, o ponto exato da loja no mapa e o raio máximo onde você realiza entregas.
            </p>
          </div>
          <span className="px-3 py-1.5 rounded-xl bg-stone-100 dark:bg-stone-800 text-xs font-bold font-mono">
            Limite da cidade: até {radiusValidation.effectiveMaxKm} km
          </span>
        </div>

        <div className="grid sm:grid-cols-2 gap-4">
          <CityPickerField
            label="Cidade sede (somente cidades ATIVAS da plataforma)"
            valueCityId={baseCityId}
            onlyActiveCities={activeCities}
            disabled={!canEdit}
            required
            onSelect={(c) => {
              setBaseCityId(c.cityId);
              setBaseCityName(c.city);
              setBaseStateUf(c.state);
              setLat(c.lat);
              setLng(c.lng);
              setServedCityIds((prev) => buildServedCityIds(c.cityId, prev));
              const cityDoc = getPlatformCityById(c.cityId);
              if (cityDoc && radiusKm > cityDoc.maxRadiusKm) {
                setRadiusKm(cityDoc.maxRadiusKm);
              }
            }}
          />

          <div>
            <label className="block text-xs font-semibold mb-1.5">
              Endereço do estabelecimento
            </label>
            <input
              type="text"
              disabled={!canEdit}
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="Rua, número e bairro da loja"
              className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-sm disabled:opacity-60"
            />
          </div>
        </div>

        {/* Radius Slider + Numeric Input */}
        <div className="p-4 rounded-2xl bg-stone-50 dark:bg-stone-800/50 border border-stone-200 dark:border-stone-700 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <label
                htmlFor="store-radius-input"
                className="block text-xs font-bold text-stone-900 dark:text-stone-100"
              >
                Raio de atendimento (km)
              </label>
              <p className="text-[11px] text-stone-500">
                Mínimo {MIN_STORE_RADIUS_KM} km · Máximo permitido nesta cidade: {radiusValidation.effectiveMaxKm} km
              </p>
            </div>
            <div className="flex items-center gap-2">
              <input
                id="store-radius-input"
                data-testid="store-radius-number-input"
                type="number"
                disabled={!canEdit}
                min={MIN_STORE_RADIUS_KM}
                max={50}
                step={0.5}
                value={radiusKm}
                onChange={(e) => setRadiusKm(Number(e.target.value))}
                className="w-24 px-3 py-2 min-h-[42px] rounded-xl border border-stone-300 dark:border-stone-600 bg-white dark:bg-stone-900 text-sm font-mono font-bold text-center"
              />
              <span className="text-xs font-bold text-stone-600 dark:text-stone-300">km</span>
            </div>
          </div>

          <input
            aria-label="Ajustar raio de entrega em quilômetros"
            data-testid="store-radius-slider"
            type="range"
            disabled={!canEdit}
            min={MIN_STORE_RADIUS_KM}
            max={radiusValidation.effectiveMaxKm}
            step={0.5}
            value={Math.min(radiusValidation.effectiveMaxKm, Math.max(MIN_STORE_RADIUS_KM, radiusKm))}
            onChange={(e) => setRadiusKm(Number(e.target.value))}
            className="w-full accent-[#EA1D2C] cursor-pointer disabled:opacity-50"
          />

          <div className="flex justify-between text-[11px] font-mono text-stone-400">
            <span>{MIN_STORE_RADIUS_KM} km</span>
            <span>{(radiusValidation.effectiveMaxKm / 2).toFixed(1)} km</span>
            <span>{radiusValidation.effectiveMaxKm} km (teto)</span>
          </div>

          {!radiusValidation.valid && radiusValidation.error && (
            <div
              role="alert"
              data-testid="radius-limit-error"
              className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs font-semibold text-red-700 dark:text-red-300 flex items-center gap-2"
            >
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{radiusValidation.error}</span>
            </div>
          )}
        </div>

        {/* Live Map with Coverage Circle */}
        <div className="space-y-2">
          <p className="text-xs font-bold flex items-center gap-1.5">
            <MapPin className="w-4 h-4 text-[#EA1D2C]" />
            Localização da loja e círculo de cobertura em tempo real
          </p>
          {pinCityCheckBusy ? (
            <p className="text-[11px] text-stone-500">
              Conferindo se o endereço/pino pertence a {baseCityName} - {baseStateUf}...
            </p>
          ) : pinCityCheck?.status === 'mismatch' ? (
            <div
              role="alert"
              data-testid="store-city-mismatch-alert"
              className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs font-semibold text-red-700 dark:text-red-300 flex items-start gap-2"
            >
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                {pinCityCheck.message} Ajuste o pino no mapa ou selecione a cidade sede correta antes de salvar.
              </span>
            </div>
          ) : pinCityCheck?.status === 'matched' ? (
            <p className="text-[11px] text-emerald-700 dark:text-emerald-400 font-semibold flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              {pinCityCheck.message}
            </p>
          ) : null}
          <AddressMapPicker
            lat={lat}
            lng={lng}
            radiusKm={radiusValidation.valid ? radiusKm : radiusValidation.effectiveMaxKm}
            heightClass="h-72"
            searchPlaceholder="Buscar endereço da loja ou arrastar o pino no mapa..."
            onChangePosition={(picked) => {
              if (!canEdit) return;
              setLat(picked.lat);
              setLng(picked.lng);
              if (picked.formattedAddress) setAddress(picked.formattedAddress);
            }}
          />
        </div>

        {/* Distance Calculation Mode */}
        <div className="space-y-2.5 pt-3 border-t border-stone-200 dark:border-stone-800">
          <label className="block text-xs font-bold">
            Modo de cálculo de distância
          </label>
          <div className="grid sm:grid-cols-2 gap-3">
            <button
              type="button"
              disabled={!canEdit}
              onClick={() => setDistanceMode('straight_line')}
              className={`p-3.5 rounded-2xl border text-left transition-colors ${
                distanceMode === 'straight_line'
                  ? 'border-[#EA1D2C] bg-red-50/70 dark:bg-red-950/30'
                  : 'border-stone-200 dark:border-stone-700'
              }`}
            >
              <p className="text-xs font-bold flex items-center gap-1.5">
                <Compass className="w-4 h-4 text-[#EA1D2C]" />
                Linha reta (Haversine · padrão)
              </p>
              <p className="text-[11px] text-stone-500 mt-1">
                Cálculo imediato e exato do centro do círculo até o endereço do cliente, sem depender de cotas de rota.
              </p>
            </button>
            <button
              type="button"
              disabled={!canEdit}
              onClick={() => setDistanceMode('route')}
              className={`p-3.5 rounded-2xl border text-left transition-colors ${
                distanceMode === 'route'
                  ? 'border-[#EA1D2C] bg-red-50/70 dark:bg-red-950/30'
                  : 'border-stone-200 dark:border-stone-700'
              }`}
            >
              <p className="text-xs font-bold flex items-center gap-1.5">
                <RouteIcon className="w-4 h-4 text-[#EA1D2C]" />
                Distância por rota (quando disponível)
              </p>
              <p className="text-[11px] text-stone-500 mt-1">
                Considera o trajeto viário estimado (~1,28× sobre linha reta quando a API de rotas não estiver ativa).
              </p>
            </button>
          </div>
        </div>

        {/* Distance Tiers Revalidation Alert */}
        {tierRevalidation.hasExceeded && (
          <div className="p-4 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 space-y-2.5 text-xs text-amber-950 dark:text-amber-200">
            <div className="flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <div>
                <p className="font-bold">
                  {tierRevalidation.exceededTiers.length} faixa(s) de km excedem o raio de {radiusKm} km
                </p>
                <p className="text-[11px] opacity-90 mt-0.5">
                  Faixas acima de {radiusKm} km ({tierRevalidation.exceededTiers.map((t) => `até ${t.upToKm} km`).join(', ')}) não serão oferecidas no checkout porque o raio máximo tem prioridade.
                </p>
              </div>
            </div>
            <label className="flex items-center gap-2 font-semibold cursor-pointer">
              <input
                type="checkbox"
                checked={trimExceededTiers}
                onChange={(e) => setTrimExceededTiers(e.target.checked)}
                className="w-4 h-4 accent-[#EA1D2C]"
              />
              <span>Remover automaticamente faixas acima de {radiusKm} km ao salvar</span>
            </label>
          </div>
        )}
      </section>

      {/* 2. Neighbor Cities within Radius (Manual Confirmation Required) */}
      <section className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-5 sm:p-6 space-y-4">
        <div>
          <h3 className="font-display text-base font-extrabold flex items-center gap-2">
            <Navigation className="w-4 h-4 text-[#EA1D2C]" />
            Cidades vizinhas atendidas (confirmação manual)
          </h3>
          <p className="text-xs text-stone-500">
            A cidade sede está sempre incluída. Cidades inativas ou "Em breve" não podem ser selecionadas.
          </p>
        </div>

        {suggestedNeighbors.length > 0 && (
          <div className="p-4 rounded-2xl bg-stone-50 dark:bg-stone-800/50 border border-stone-200 dark:border-stone-700 space-y-2.5">
            <p className="text-xs font-bold flex items-center gap-1.5">
              <Info className="w-4 h-4 text-[#EA1D2C]" />
              Cidades ativas sugeridas dentro do raio de {radiusKm} km:
            </p>
            <div className="grid sm:grid-cols-2 gap-2">
              {suggestedNeighbors.map(({ city, distanceKm }) => {
                const checked = servedCityIds.includes(city.cityId);
                return (
                  <label
                    key={city.cityId}
                    className={`flex items-center justify-between gap-2 p-3 rounded-xl border text-xs cursor-pointer transition-colors ${
                      checked
                        ? 'border-emerald-400 bg-emerald-50/70 dark:bg-emerald-950/30'
                        : 'border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900'
                    }`}
                  >
                    <span className="flex items-center gap-2 font-semibold">
                      <input
                        type="checkbox"
                        disabled={!canEdit}
                        checked={checked}
                        onChange={() => handleToggleSuggestedCity(city.cityId)}
                        className="w-4 h-4 accent-[#EA1D2C]"
                      />
                      {city.name} - {city.state}
                    </span>
                    <span className="font-mono text-[11px] text-stone-500">
                      ~{distanceKm.toFixed(1)} km
                    </span>
                  </label>
                );
              })}
            </div>
          </div>
        )}

        <ServedCitiesEditor
          primaryCityId={baseCityId}
          servedCityIds={servedCityIds}
          onlyActiveCities={activeCities}
          disabled={!canEdit}
          onChange={setServedCityIds}
        />
      </section>

      {/* 3. Interactive "Teste um endereço" Simulator */}
      <section
        className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-5 sm:p-6 space-y-4"
        data-testid="address-coverage-simulator"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-display text-base font-extrabold flex items-center gap-2">
              <Search className="w-4 h-4 text-[#EA1D2C]" />
              Teste um endereço
            </h3>
            <p className="text-xs text-stone-500">
              Simule qualquer endereço ou coordenada para conferir se está dentro do raio de {radiusKm} km e qual taxa será cobrada.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => handleApplyQuickSimulation('inside')}
              className="px-3 py-1.5 min-h-[36px] rounded-xl border border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 text-xs font-bold hover:bg-emerald-50 dark:hover:bg-emerald-950/30"
            >
              Simular dentro do raio
            </button>
            <button
              type="button"
              onClick={() => handleApplyQuickSimulation('outside')}
              className="px-3 py-1.5 min-h-[36px] rounded-xl border border-red-300 dark:border-red-800 text-red-700 dark:text-red-300 text-xs font-bold hover:bg-red-50 dark:hover:bg-red-950/30"
            >
              Simular fora do raio
            </button>
          </div>
        </div>

        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="sm:col-span-2">
            <label className="block text-[11px] font-semibold mb-1">Endereço / Referência</label>
            <input
              type="text"
              value={testAddressText}
              onChange={(e) => setTestAddressText(e.target.value)}
              placeholder="Ex.: Av. Paulista, 1000"
              className="w-full px-3 py-2 min-h-[40px] rounded-xl border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-950 text-xs"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold mb-1">Bairro</label>
            <input
              type="text"
              value={testNeighborhood}
              onChange={(e) => setTestNeighborhood(e.target.value)}
              placeholder="Centro"
              className="w-full px-3 py-2 min-h-[40px] rounded-xl border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-950 text-xs"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold mb-1">Cidade / UF</label>
            <div className="flex gap-1.5">
              <input
                type="text"
                value={testCityName}
                onChange={(e) => setTestCityName(e.target.value)}
                className="flex-1 min-w-0 px-2.5 py-2 min-h-[40px] rounded-xl border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-950 text-xs"
              />
              <input
                type="text"
                maxLength={2}
                value={testStateUf}
                onChange={(e) => setTestStateUf(e.target.value.toUpperCase())}
                className="w-14 px-2 py-2 min-h-[40px] rounded-xl border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-950 text-xs font-mono uppercase text-center"
              />
            </div>
          </div>
          <div>
            <label className="block text-[11px] font-semibold mb-1">Latitude do cliente</label>
            <input
              type="number"
              step="0.0001"
              value={testLat}
              onChange={(e) => setTestLat(Number(e.target.value))}
              className="w-full px-3 py-2 min-h-[40px] rounded-xl border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-950 text-xs font-mono"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold mb-1">Longitude do cliente</label>
            <input
              type="number"
              step="0.0001"
              value={testLng}
              onChange={(e) => setTestLng(Number(e.target.value))}
              className="w-full px-3 py-2 min-h-[40px] rounded-xl border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-950 text-xs font-mono"
            />
          </div>
          <div className="sm:col-span-2 flex items-end">
            <div
              data-testid="simulator-result-box"
              className={`w-full p-3 rounded-2xl border text-xs flex items-center justify-between gap-3 ${
                simulationResult.allowed
                  ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-900 dark:text-emerald-200'
                  : 'border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/30 text-red-900 dark:text-red-200'
              }`}
            >
              <div className="flex items-start gap-2 min-w-0">
                {simulationResult.allowed ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                ) : (
                  <XCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                )}
                <div className="min-w-0">
                  <p className="font-bold">
                    {simulationResult.allowed ? 'Dentro da área de entrega' : 'Fora da área de entrega'}
                    {typeof simulationResult.distanceKm === 'number'
                      ? ` · ${simulationResult.distanceKm.toFixed(1)} km`
                      : ''}
                  </p>
                  <p className="text-[11px] opacity-90">
                    {simulationResult.allowed
                      ? `Taxa estimada: ${formatCurrencyBRL(simulationResult.fee)} (${simulationResult.distanceModeUsed === 'route' ? 'por rota' : 'linha reta'})`
                      : simulationResult.reason}
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {errorMsg && (
        <p className="p-3.5 rounded-2xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs font-semibold text-red-700 dark:text-red-300">
          {errorMsg}
        </p>
      )}
      {savedNotice && (
        <p className="p-3.5 rounded-2xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 text-xs font-semibold text-emerald-800 dark:text-emerald-300 flex items-center gap-2">
          <Check className="w-4 h-4" />
          {savedNotice}
        </p>
      )}

      {canEdit && (
        <div className="flex justify-end">
          <button
            type="submit"
            disabled={saving || !radiusValidation.valid || pinCityCheck?.status === 'mismatch'}
            data-testid="save-coverage-btn"
            className="px-6 py-3 min-h-[48px] rounded-xl bg-[#EA1D2C] text-white text-sm font-bold hover:bg-red-700 disabled:opacity-50"
          >
            {saving ? 'Salvando área de atendimento...' : 'Salvar área de atendimento'}
          </button>
        </div>
      )}
    </form>
  );
}
