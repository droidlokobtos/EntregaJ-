import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  Building2,
  CheckCircle2,
  Clock,
  Crosshair,
  Download,
  Edit3,
  Globe2,
  MapPin,
  MessageCircle,
  PauseCircle,
  PlayCircle,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import { AddressMapPicker } from '../AddressMapPicker';
import {
  BRAZIL_TIMEZONES,
  CityCatalogItem,
  formatCityLabel,
  normalizeCityText,
  searchCities,
} from '../../lib/cities';
import {
  auditCitiesAndStores,
  CityAuditIssue,
  CityAuditReport,
} from '../../lib/cityAudit';
import {
  buildCityLaunchWhatsAppUrl,
  canDeletePlatformCity,
  computeCityMetrics,
  createPlatformCity,
  exportCityWaitlistCsv,
  fixCityFromAudit,
  fixStoreCityFromAudit,
  markCityLeadNotified,
  migrateStoresWithoutRadius,
  updateCityLeadOptOut,
  updatePlatformCity,
} from '../../lib/cityService';
import {
  DEFAULT_CITY_MAX_RADIUS_KM,
  HARD_PLATFORM_MAX_RADIUS_KM,
  MIN_STORE_RADIUS_KM,
} from '../../lib/deliveryCalc';
import {
  CoordinatesCityCheckResult,
  forwardGeocodeCityCenter,
  verifyCoordinatesInsideCity,
} from '../../lib/geocodingService';
import {
  getDefaultTimezoneForUf,
  IbgeMunicipality,
  isIbgeCatalogLoaded,
  loadIbgeCatalog,
  lookupIbgeByCode,
  lookupIbgeByCodeSync,
  validateIbgeCityTriplet,
} from '../../lib/ibgeCatalog';
import { formatCentsBRL } from '../../lib/money';
import { savePlatformGlobalConfig } from '../../lib/platformMasterService';
import {
  CityInterestLead,
  Courier,
  Order,
  PlatformCity,
  PlatformCityStatus,
  PlatformGlobalConfig,
  Store,
} from '../../types/domain';

interface MasterCitiesPanelProps {
  cities: PlatformCity[];
  stores: Store[];
  orders: Order[];
  couriers: Courier[];
  leads: CityInterestLead[];
  globalConfig: PlatformGlobalConfig;
  actorUid: string;
  actorName: string;
  onChanged: () => Promise<void>;
  onGlobalConfigSaved: (cfg: PlatformGlobalConfig) => void;
}

const STATUS_BADGE: Record<PlatformCityStatus, { label: string; className: string }> = {
  ATIVA: {
    label: 'ATIVA',
    className:
      'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800',
  },
  EM_BREVE: {
    label: 'EM BREVE',
    className:
      'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800',
  },
  INATIVA: {
    label: 'INATIVA',
    className:
      'bg-stone-100 dark:bg-stone-800 text-stone-600 dark:text-stone-400 border-stone-200 dark:border-stone-700',
  },
};

export function MasterCitiesPanel({
  cities,
  stores,
  orders,
  couriers,
  leads,
  globalConfig,
  actorUid,
  actorName,
  onChanged,
  onGlobalConfigSaved,
}: MasterCitiesPanelProps) {
  // Search & filter state
  const [searchText, setSearchText] = useState('');
  const [ufFilter, setUfFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | PlatformCityStatus>('ALL');

  // Global coverage settings state
  const [defaultRadiusKm, setDefaultRadiusKm] = useState<number>(
    globalConfig.defaultStoreRadiusKm ?? DEFAULT_CITY_MAX_RADIUS_KM
  );
  const [absoluteMaxKm, setAbsoluteMaxKm] = useState<number>(
    globalConfig.absoluteMaxRadiusKm ?? 30
  );
  const [allowBeyondLimits, setAllowBeyondLimits] = useState<boolean>(
    globalConfig.allowRadiusBeyondCityLimits !== false
  );
  const [savingGlobal, setSavingGlobal] = useState(false);

  // Migration state
  const [migratingRadius, setMigratingRadius] = useState(false);

  // Feedback banner
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Add / Edit modal state
  const [ibgeCatalogReady, setIbgeCatalogReady] = useState<boolean>(() => isIbgeCatalogLoaded());
  const [modalMode, setModalMode] = useState<'create' | 'edit' | null>(null);
  const [editingCity, setEditingCity] = useState<PlatformCity | null>(null);
  const [ibgeSearch, setIbgeSearch] = useState('');
  const [formCityId, setFormCityId] = useState('');
  const [formName, setFormName] = useState('');
  const [formState, setFormState] = useState('');
  const [formLat, setFormLat] = useState<number>(-23.55052);
  const [formLng, setFormLng] = useState<number>(-46.63331);
  const [formStatus, setFormStatus] = useState<PlatformCityStatus>('EM_BREVE');
  const [formLaunchDate, setFormLaunchDate] = useState('');
  const [formComingSoonMsg, setFormComingSoonMsg] = useState('');
  const [formComingSoonImg, setFormComingSoonImg] = useState('');
  const [formMaxRadiusKm, setFormMaxRadiusKm] = useState<number>(
    globalConfig.defaultStoreRadiusKm ?? DEFAULT_CITY_MAX_RADIUS_KM
  );
  const [formTimezone, setFormTimezone] = useState('America/Sao_Paulo');
  const [formError, setFormError] = useState('');
  const [formSaving, setFormSaving] = useState(false);

  // Authoritative IBGE + coordinate verification state
  const [ibgeLookupBusy, setIbgeLookupBusy] = useState(false);
  const [ibgeConversionWarning, setIbgeConversionWarning] = useState('');
  const [validatedIbge, setValidatedIbge] = useState<{
    official: IbgeMunicipality;
    source: 'api' | 'embedded';
  } | null>(null);
  const [coordCheckBusy, setCoordCheckBusy] = useState(false);
  const [coordCheck, setCoordCheck] = useState<CoordinatesCityCheckResult | null>(null);
  const [geocodeCenterBusy, setGeocodeCenterBusy] = useState(false);
  const lastAutoFilledCodeRef = useRef<string>('');

  // Assisted "Auditar cidades" state
  const [auditOpen, setAuditOpen] = useState(false);
  const [auditVerifyCoords, setAuditVerifyCoords] = useState(false);
  const [auditBusy, setAuditBusy] = useState(false);
  const [auditReport, setAuditReport] = useState<CityAuditReport | null>(null);
  const [auditFixingId, setAuditFixingId] = useState<string | null>(null);

  // Status confirmation modal state
  const [statusConfirmTarget, setStatusConfirmTarget] = useState<{
    city: PlatformCity;
    nextStatus: PlatformCityStatus;
    affectedStoresCount: number;
  } | null>(null);
  const [statusConfirmBusy, setStatusConfirmBusy] = useState(false);

  // Waitlist modal state
  const [waitlistCity, setWaitlistCity] = useState<PlatformCity | null>(null);
  const [leadBusyId, setLeadBusyId] = useState<string | null>(null);

  // Load full 5,571-municipality IBGE catalog on mount
  useEffect(() => {
    let active = true;
    void loadIbgeCatalog({ refreshFromApi: true }).then(() => {
      if (active) setIbgeCatalogReady(true);
    });
    return () => {
      active = false;
    };
  }, []);

  const metricsMap = useMemo(
    () =>
      computeCityMetrics({
        cities,
        stores,
        orders,
        couriers,
        leads,
      }),
    [cities, stores, orders, couriers, leads]
  );

  const legacyRadiusStores = useMemo(
    () => stores.filter((s) => !(typeof s.radiusKm === 'number' && s.radiusKm >= MIN_STORE_RADIUS_KM)),
    [stores]
  );

  const availableUfs = useMemo(() => {
    const set = new Set(cities.map((c) => c.state).filter(Boolean));
    return Array.from(set).sort();
  }, [cities]);

  const filteredCities = useMemo(() => {
    const q = normalizeCityText(searchText);
    return cities
      .filter((c) => {
        if (ufFilter !== 'ALL' && c.state !== ufFilter) return false;
        if (statusFilter !== 'ALL' && c.status !== statusFilter) return false;
        if (q) {
          const hay = normalizeCityText(`${c.name} ${c.state} ${c.cityId}`);
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const order: Record<PlatformCityStatus, number> = { ATIVA: 0, EM_BREVE: 1, INATIVA: 2 };
        if (order[a.status] !== order[b.status]) return order[a.status] - order[b.status];
        return a.name.localeCompare(b.name, 'pt-BR');
      });
  }, [cities, searchText, ufFilter, statusFilter]);

  const ibgeSuggestions = useMemo(() => {
    void ibgeCatalogReady;
    const existingIds = new Set(cities.map((c) => c.cityId));
    return searchCities(ibgeSearch, 20).map((item) => ({
      ...item,
      alreadyExists: existingIds.has(item.cityId),
    }));
  }, [ibgeSearch, cities, ibgeCatalogReady]);

  const locateCityCenterOnMap = useCallback(async (cityName: string, stateUf: string) => {
    if (!cityName.trim() || !stateUf.trim()) return;
    setGeocodeCenterBusy(true);
    try {
      const geo = await forwardGeocodeCityCenter(cityName, stateUf);
      if (geo.ok) {
        setFormLat(geo.lat);
        setFormLng(geo.lng);
      }
    } finally {
      setGeocodeCenterBusy(false);
    }
  }, []);

  // Continuously validate IBGE code × name × UF in create mode
  useEffect(() => {
    if (modalMode !== 'create') return;
    const digits = formCityId.replace(/\D/g, '');
    if (digits.length !== 7) {
      setValidatedIbge(null);
      return;
    }

    let cancelled = false;
    const timer = window.setTimeout(async () => {
      const res = await validateIbgeCityTriplet({
        cityId: digits,
        name: formName,
        state: formState,
        existingCityIds: cities.map((c) => c.cityId),
        queryApi: false,
      });
      if (cancelled) return;
      if (res.valid && res.official) {
        setValidatedIbge({
          official: res.official,
          source: res.source === 'api' ? 'api' : 'embedded',
        });
        setFormError('');
      } else {
        setValidatedIbge(null);
        if (formName.trim() && formState.trim()) {
          setFormError(res.error || 'Código IBGE, nome e UF não conferem.');
        }
      }
    }, 180);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [modalMode, formCityId, formName, formState, cities]);

  // Verify via reverse geocoding that the map pin falls inside the target municipality
  useEffect(() => {
    if (!modalMode) return;
    const targetId = formCityId.replace(/\D/g, '');
    if (targetId.length !== 7 || !formName.trim() || !formState.trim()) {
      setCoordCheck(null);
      return;
    }
    if (modalMode === 'create' && !validatedIbge) {
      setCoordCheck(null);
      return;
    }

    let cancelled = false;
    setCoordCheckBusy(true);
    const timer = window.setTimeout(async () => {
      const check = await verifyCoordinatesInsideCity({
        lat: formLat,
        lng: formLng,
        expectedCityId: targetId,
        expectedName: formName.trim(),
        expectedState: formState.trim().toUpperCase(),
        context: 'city_center',
      });
      if (!cancelled) {
        setCoordCheck(check);
        setCoordCheckBusy(false);
      }
    }, 450);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [modalMode, formCityId, formName, formState, formLat, formLng, validatedIbge]);

  const openCreateModal = () => {
    setModalMode('create');
    setEditingCity(null);
    setIbgeSearch('');
    setFormCityId('');
    setFormName('');
    setFormState('');
    setFormLat(-23.55052);
    setFormLng(-46.63331);
    setFormStatus('EM_BREVE');
    setFormLaunchDate('');
    setFormComingSoonMsg('');
    setFormComingSoonImg('');
    setFormMaxRadiusKm(globalConfig.defaultStoreRadiusKm ?? DEFAULT_CITY_MAX_RADIUS_KM);
    setFormTimezone('America/Sao_Paulo');
    setFormError('');
    setIbgeConversionWarning('');
    setValidatedIbge(null);
    setCoordCheck(null);
    lastAutoFilledCodeRef.current = '';
  };

  const openEditModal = (city: PlatformCity) => {
    setModalMode('edit');
    setEditingCity(city);
    setFormCityId(city.cityId);
    setFormName(city.name);
    setFormState(city.state);
    setFormLat(city.lat);
    setFormLng(city.lng);
    setFormStatus(city.status);
    setFormLaunchDate(city.launchDate || '');
    setFormComingSoonMsg(city.comingSoonMessage || '');
    setFormComingSoonImg(city.comingSoonImageUrl || '');
    setFormMaxRadiusKm(city.maxRadiusKm || DEFAULT_CITY_MAX_RADIUS_KM);
    setFormTimezone(city.timezone || 'America/Sao_Paulo');
    setFormError('');
    setIbgeConversionWarning('');
    const syncOfficial = lookupIbgeByCodeSync(city.cityId).municipality;
    setValidatedIbge(
      syncOfficial ? { official: syncOfficial, source: 'embedded' } : null
    );
    setCoordCheck(null);
  };

  const handleSelectIbgeCity = (item: CityCatalogItem & { alreadyExists?: boolean }) => {
    if (item.alreadyExists) {
      setFormError(`A cidade ${formatCityLabel(item)} já está cadastrada.`);
      return;
    }
    setFormError('');
    setIbgeConversionWarning('');
    setFormCityId(item.cityId);
    setFormName(item.city);
    setFormState(item.state);
    setFormTimezone(getDefaultTimezoneForUf(item.state));
    setIbgeSearch(formatCityLabel(item));
    lastAutoFilledCodeRef.current = item.cityId;

    const official = lookupIbgeByCodeSync(item.cityId).municipality || {
      cityId: item.cityId,
      city: item.city,
      state: item.state,
      region: item.region || 'Brasil',
    };
    setValidatedIbge({ official, source: 'embedded' });

    if (item.lat && item.lng) {
      setFormLat(item.lat);
      setFormLng(item.lng);
    } else {
      void locateCityCenterOnMap(item.city, item.state);
    }
  };

  const handleLookupByIbgeCode = async (rawCode: string, forceFill = false) => {
    const digits = rawCode.replace(/\D/g, '');
    setIbgeConversionWarning('');
    if (digits.length !== 6 && digits.length !== 7) {
      setValidatedIbge(null);
      if (digits.length > 0) {
        setFormError('O código IBGE deve conter exatamente 7 dígitos numéricos.');
      }
      return;
    }

    setIbgeLookupBusy(true);
    try {
      const lookup = await lookupIbgeByCode(digits, { queryApi: true });
      if (!lookup.municipality) {
        setValidatedIbge(null);
        setFormError(`O código IBGE ${digits} não existe no catálogo oficial do IBGE.`);
        return;
      }

      const official = lookup.municipality;
      if (lookup.convertedFrom6Digits && lookup.warning) {
        setIbgeConversionWarning(lookup.warning);
        setFormCityId(official.cityId);
      }

      const canAutoFillFields =
        forceFill ||
        (!formName.trim() && !formState.trim()) ||
        (lastAutoFilledCodeRef.current !== '' && lastAutoFilledCodeRef.current !== official.cityId);

      if (canAutoFillFields) {
        setFormName(official.city);
        setFormState(official.state);
        setFormTimezone(getDefaultTimezoneForUf(official.state));
        setIbgeSearch(`${official.city} - ${official.state}`);
        lastAutoFilledCodeRef.current = official.cityId;
        setValidatedIbge({
          official,
          source: lookup.source === 'api' ? 'api' : 'embedded',
        });
        setFormError('');
        if (cities.some((c) => c.cityId === official.cityId)) {
          setFormError(
            `A cidade ${official.city} - ${official.state} (IBGE ${official.cityId}) já está cadastrada.`
          );
        } else {
          void locateCityCenterOnMap(official.city, official.state);
        }
      } else {
        // User already typed a Name/UF — validate triplet strictly without silently masking mismatch!
        const check = await validateIbgeCityTriplet({
          cityId: official.cityId,
          name: formName,
          state: formState,
          existingCityIds: cities.map((c) => c.cityId),
          queryApi: false,
        });
        if (!check.valid) {
          setValidatedIbge(null);
          setFormError(check.error || 'Código IBGE não corresponde ao nome e UF informados.');
        } else {
          setValidatedIbge({
            official,
            source: lookup.source === 'api' ? 'api' : 'embedded',
          });
          setFormError('');
          void locateCityCenterOnMap(official.city, official.state);
        }
      }
    } finally {
      setIbgeLookupBusy(false);
    }
  };

  const handleSaveCity = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');

    if (modalMode === 'create') {
      const ibgeValidation = await validateIbgeCityTriplet({
        cityId: formCityId,
        name: formName,
        state: formState,
        existingCityIds: cities.map((c) => c.cityId),
        queryApi: true,
      });
      if (!ibgeValidation.valid || !ibgeValidation.official) {
        setFormError(
          ibgeValidation.error || 'Código IBGE, nome e UF não conferem com o catálogo oficial.'
        );
        return;
      }
      if (ibgeValidation.normalizedCode7 && ibgeValidation.normalizedCode7 !== formCityId) {
        setFormCityId(ibgeValidation.normalizedCode7);
      }
      setValidatedIbge({
        official: ibgeValidation.official,
        source: ibgeValidation.source === 'api' ? 'api' : 'embedded',
      });
    }

    if (formMaxRadiusKm > absoluteMaxKm) {
      setFormError(
        `O raio máximo da cidade (${formMaxRadiusKm} km) não pode ultrapassar o teto global da plataforma (${absoluteMaxKm} km).`
      );
      return;
    }

    // Final reverse-geocode coordinate gate: pin MUST fall inside the target municipality
    const finalCoordCheck =
      coordCheck && coordCheck.status !== 'unverified'
        ? coordCheck
        : await verifyCoordinatesInsideCity({
            lat: formLat,
            lng: formLng,
            expectedCityId: formCityId.trim(),
            expectedName: formName.trim(),
            expectedState: formState.trim().toUpperCase(),
            context: 'city_center',
          });
    setCoordCheck(finalCoordCheck);
    if (finalCoordCheck.status === 'mismatch') {
      setFormError(finalCoordCheck.message);
      return;
    }

    setFormSaving(true);
    try {
      if (modalMode === 'create') {
        const created = await createPlatformCity({
          cityId: formCityId,
          name: formName,
          state: formState,
          status: formStatus,
          lat: formLat,
          lng: formLng,
          maxRadiusKm: formMaxRadiusKm,
          timezone: formTimezone,
          launchDate: formLaunchDate || undefined,
          comingSoonMessage: formComingSoonMsg || undefined,
          comingSoonImageUrl: formComingSoonImg || undefined,
          actorUid,
          actorName,
        });
        setFeedback({
          type: 'ok',
          text: `Cidade ${created.name} - ${created.state} (IBGE ${created.cityId}) cadastrada com sucesso.`,
        });
      } else if (editingCity) {
        const metrics = metricsMap[editingCity.cityId];
        await updatePlatformCity({
          previous: editingCity,
          status: formStatus,
          lat: formLat,
          lng: formLng,
          maxRadiusKm: formMaxRadiusKm,
          timezone: formTimezone,
          launchDate: formLaunchDate || undefined,
          comingSoonMessage: formComingSoonMsg || undefined,
          comingSoonImageUrl: formComingSoonImg || undefined,
          actorUid,
          actorName,
          affectedStoresCount: metrics?.totalStoresCount ?? 0,
        });
        setFeedback({
          type: 'ok',
          text: `Cidade ${editingCity.name} - ${editingCity.state} atualizada.`,
        });
      }
      setModalMode(null);
      setEditingCity(null);
      await onChanged();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Erro ao salvar cidade.');
    } finally {
      setFormSaving(false);
    }
  };

  const handleRunCityAudit = async (verifyCoordsOverride?: boolean) => {
    setAuditOpen(true);
    setAuditBusy(true);
    try {
      const report = await auditCitiesAndStores({
        cities,
        stores,
        verifyCoordinates: verifyCoordsOverride ?? auditVerifyCoords,
      });
      setAuditReport(report);
    } finally {
      setAuditBusy(false);
    }
  };

  const handleApplyAuditFix = async (issue: CityAuditIssue) => {
    if (!issue.suggestedFix) return;
    setAuditFixingId(issue.id);
    setFeedback(null);
    try {
      if (issue.targetType === 'city') {
        const targetCity = cities.find((c) => c.id === issue.targetId || c.cityId === issue.targetId);
        if (!targetCity) throw new Error('Cidade não encontrada para correção.');
        await fixCityFromAudit({
          city: targetCity,
          officialName: issue.suggestedFix.name,
          officialState: issue.suggestedFix.state,
          lat: issue.suggestedFix.lat,
          lng: issue.suggestedFix.lng,
          actorUid,
          actorName,
        });
      } else {
        const targetStore = stores.find((s) => s.id === issue.targetId);
        if (!targetStore) throw new Error('Loja não encontrada para correção.');
        await fixStoreCityFromAudit({
          store: targetStore,
          cityId: issue.suggestedFix.cityId,
          city: issue.suggestedFix.name,
          state: issue.suggestedFix.state,
          servedCityIds: issue.suggestedFix.servedCityIds,
          actorUid,
          actorName,
        });
      }
      setFeedback({
        type: 'ok',
        text: `Correção aplicada: ${issue.suggestedFix.description}.`,
      });
      await onChanged();
      await handleRunCityAudit(auditVerifyCoords);
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Não foi possível aplicar a correção.',
      });
    } finally {
      setAuditFixingId(null);
    }
  };

  const handleApplyAllAuditFixes = async () => {
    if (!auditReport) return;
    const fixable = auditReport.issues.filter((i) => Boolean(i.suggestedFix));
    if (fixable.length === 0) return;
    setAuditFixingId('__ALL__');
    setFeedback(null);
    let fixedCount = 0;
    try {
      for (const issue of fixable) {
        if (!issue.suggestedFix) continue;
        if (issue.targetType === 'city') {
          const targetCity = cities.find((c) => c.id === issue.targetId || c.cityId === issue.targetId);
          if (!targetCity) continue;
          await fixCityFromAudit({
            city: targetCity,
            officialName: issue.suggestedFix.name,
            officialState: issue.suggestedFix.state,
            lat: issue.suggestedFix.lat,
            lng: issue.suggestedFix.lng,
            actorUid,
            actorName,
          });
          fixedCount += 1;
        } else {
          const targetStore = stores.find((s) => s.id === issue.targetId);
          if (!targetStore) continue;
          await fixStoreCityFromAudit({
            store: targetStore,
            cityId: issue.suggestedFix.cityId,
            city: issue.suggestedFix.name,
            state: issue.suggestedFix.state,
            servedCityIds: issue.suggestedFix.servedCityIds,
            actorUid,
            actorName,
          });
          fixedCount += 1;
        }
      }
      setFeedback({
        type: 'ok',
        text: `${fixedCount} divergência(s) corrigida(s) automaticamente conforme o catálogo oficial do IBGE.`,
      });
      await onChanged();
      await handleRunCityAudit(auditVerifyCoords);
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Erro ao aplicar correções em lote.',
      });
    } finally {
      setAuditFixingId(null);
    }
  };

  const handleConfirmStatusChange = async () => {
    if (!statusConfirmTarget) return;
    setStatusConfirmBusy(true);
    setFeedback(null);
    try {
      await updatePlatformCity({
        previous: statusConfirmTarget.city,
        status: statusConfirmTarget.nextStatus,
        lat: statusConfirmTarget.city.lat,
        lng: statusConfirmTarget.city.lng,
        maxRadiusKm: statusConfirmTarget.city.maxRadiusKm,
        timezone: statusConfirmTarget.city.timezone,
        launchDate: statusConfirmTarget.city.launchDate,
        comingSoonMessage: statusConfirmTarget.city.comingSoonMessage,
        comingSoonImageUrl: statusConfirmTarget.city.comingSoonImageUrl,
        actorUid,
        actorName,
        affectedStoresCount: statusConfirmTarget.affectedStoresCount,
      });
      setFeedback({
        type: 'ok',
        text: `Status de ${statusConfirmTarget.city.name} - ${statusConfirmTarget.city.state} alterado para ${statusConfirmTarget.nextStatus}.`,
      });
      setStatusConfirmTarget(null);
      await onChanged();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Não foi possível alterar o status da cidade.',
      });
    } finally {
      setStatusConfirmBusy(false);
    }
  };

  const handleSaveGlobalCoverage = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    const cleanDefault = Math.max(MIN_STORE_RADIUS_KM, Math.min(HARD_PLATFORM_MAX_RADIUS_KM, defaultRadiusKm));
    const cleanAbs = Math.max(cleanDefault, Math.min(HARD_PLATFORM_MAX_RADIUS_KM, absoluteMaxKm));
    setSavingGlobal(true);
    try {
      const nextCfg: PlatformGlobalConfig = {
        ...globalConfig,
        defaultStoreRadiusKm: cleanDefault,
        absoluteMaxRadiusKm: cleanAbs,
        allowRadiusBeyondCityLimits: allowBeyondLimits,
      };
      await savePlatformGlobalConfig(nextCfg, actorUid, actorName);
      onGlobalConfigSaved(nextCfg);
      setFeedback({
        type: 'ok',
        text: `Parâmetros globais de cobertura salvos (padrão ${cleanDefault} km · teto absoluto ${cleanAbs} km).`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Erro ao salvar parâmetros globais.',
      });
    } finally {
      setSavingGlobal(false);
    }
  };

  const handleMigrateLegacyRadius = async () => {
    setMigratingRadius(true);
    setFeedback(null);
    try {
      const res = await migrateStoresWithoutRadius({
        stores,
        cities,
        defaultCityMaxKm: defaultRadiusKm,
        actorUid,
        actorName,
      });
      await onChanged();
      setFeedback({
        type: 'ok',
        text:
          res.migratedCount > 0
            ? `${res.migratedCount} loja(s) com raio revisado e padronizado (>= 5 km, sem quebrar faixas já atendidas).`
            : 'Todas as lojas já possuem raio de atendimento configurado.',
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Erro ao migrar raio das lojas.',
      });
    } finally {
      setMigratingRadius(false);
    }
  };

  const waitlistLeadsForSelectedCity = useMemo(() => {
    if (!waitlistCity) return [];
    return leads.filter((l) => l.cityId === waitlistCity.cityId);
  }, [waitlistCity, leads]);

  const handleDownloadWaitlistCsv = (city: PlatformCity, cityLeads: CityInterestLead[]) => {
    const csv = exportCityWaitlistCsv(city, cityLeads);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `lista-espera-${city.cityId}-${city.state.toLowerCase()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleToggleLeadOptOut = async (lead: CityInterestLead) => {
    setLeadBusyId(lead.id);
    try {
      await updateCityLeadOptOut({
        leadId: lead.id,
        optedOut: !lead.optedOut,
        actorUid,
        actorName,
      });
      await onChanged();
    } finally {
      setLeadBusyId(null);
    }
  };

  const handleMarkNotified = async (lead: CityInterestLead) => {
    setLeadBusyId(lead.id);
    try {
      await markCityLeadNotified({ leadId: lead.id, actorUid });
      await onChanged();
    } finally {
      setLeadBusyId(null);
    }
  };

  const summaryCounts = useMemo(() => {
    let active = 0;
    let soon = 0;
    let inactive = 0;
    cities.forEach((c) => {
      if (c.status === 'ATIVA') active += 1;
      else if (c.status === 'EM_BREVE') soon += 1;
      else inactive += 1;
    });
    return { active, soon, inactive, totalLeads: leads.filter((l) => !l.optedOut).length };
  }, [cities, leads]);

  return (
    <div className="space-y-6" data-testid="master-cities-panel">
      {/* Header + Primary CTA */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-xl sm:text-2xl font-extrabold flex items-center gap-2">
            <MapPin className="w-5 h-5 text-[#EA1D2C]" />
            Gestão de Cidades & Cobertura
          </h2>
          <p className="text-xs sm:text-sm text-stone-600 dark:text-stone-400">
            Controle cidades ativas, "Em breve" e inativas, raio máximo por praça, lista de espera LGPD e métricas por cidade.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-testid="master-audit-cities-btn"
            disabled={auditBusy}
            onClick={() => void handleRunCityAudit()}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[44px] rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-900 text-stone-800 dark:text-stone-100 text-xs font-bold hover:bg-stone-50 dark:hover:bg-stone-800 disabled:opacity-60"
          >
            <ShieldCheck className="w-4 h-4 text-[#EA1D2C]" />
            {auditBusy ? 'Auditando IBGE...' : 'Auditar cidades'}
          </button>
          <button
            type="button"
            data-testid="add-city-btn"
            onClick={openCreateModal}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[44px] rounded-xl bg-[#EA1D2C] text-white text-xs font-bold hover:bg-red-700"
          >
            <Plus className="w-4 h-4" />
            Adicionar cidade
          </button>
        </div>
      </div>

      {/* Assisted City & Store IBGE Audit Report */}
      {auditOpen && (
        <section
          data-testid="master-audit-report"
          className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-2xl p-4 sm:p-5 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-extrabold flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-[#EA1D2C]" />
                Auditoria de Cidades e Lojas (Catálogo Oficial IBGE)
              </h3>
              <p className="text-xs text-stone-500">
                Compara código IBGE (7 dígitos), nome oficial, UF, servedCityIds e coordenadas contra os 5.571 municípios do IBGE.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <label className="inline-flex items-center gap-1.5 text-xs font-semibold cursor-pointer px-2.5 py-1.5 rounded-xl bg-stone-50 dark:bg-stone-800 border border-stone-200 dark:border-stone-700">
                <input
                  type="checkbox"
                  checked={auditVerifyCoords}
                  onChange={(e) => setAuditVerifyCoords(e.target.checked)}
                  className="w-3.5 h-3.5 accent-[#EA1D2C]"
                />
                <span>Conferir coordenadas no mapa</span>
              </label>
              <button
                type="button"
                disabled={auditBusy}
                onClick={() => void handleRunCityAudit(auditVerifyCoords)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] rounded-xl bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 text-xs font-bold disabled:opacity-60"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${auditBusy ? 'animate-spin' : ''}`} />
                Reexecutar
              </button>
              {auditReport && auditReport.issues.some((i) => Boolean(i.suggestedFix)) && (
                <button
                  type="button"
                  disabled={auditFixingId !== null}
                  data-testid="audit-fix-all-btn"
                  onClick={() => void handleApplyAllAuditFixes()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] rounded-xl bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700 disabled:opacity-60"
                >
                  <Wrench className="w-3.5 h-3.5" />
                  {auditFixingId === '__ALL__'
                    ? 'Corrigindo todas...'
                    : `Corrigir todas (${auditReport.issues.filter((i) => Boolean(i.suggestedFix)).length})`}
                </button>
              )}
              <button
                type="button"
                onClick={() => setAuditOpen(false)}
                aria-label="Fechar relatório de auditoria"
                className="w-8 h-8 rounded-lg hover:bg-stone-100 dark:hover:bg-stone-800 flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {auditBusy ? (
            <p className="text-xs text-stone-500 py-4">
              Verificando cidades e lojas cadastradas contra o catálogo oficial do IBGE...
            </p>
          ) : auditReport ? (
            <div className="space-y-3">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                <div className="p-2.5 rounded-xl bg-stone-50 dark:bg-stone-800/60">
                  <span className="text-[10px] font-bold uppercase text-stone-500 block">Cidades</span>
                  <span className="font-bold text-sm tabular-nums">{auditReport.citiesChecked}</span>
                </div>
                <div className="p-2.5 rounded-xl bg-stone-50 dark:bg-stone-800/60">
                  <span className="text-[10px] font-bold uppercase text-stone-500 block">Lojas</span>
                  <span className="font-bold text-sm tabular-nums">{auditReport.storesChecked}</span>
                </div>
                <div className="p-2.5 rounded-xl bg-red-50 dark:bg-red-950/30">
                  <span className="text-[10px] font-bold uppercase text-red-700 dark:text-red-300 block">Erros</span>
                  <span className="font-bold text-sm tabular-nums text-red-700 dark:text-red-300">
                    {auditReport.errorCount}
                  </span>
                </div>
                <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/30">
                  <span className="text-[10px] font-bold uppercase text-amber-700 dark:text-amber-300 block">Avisos</span>
                  <span className="font-bold text-sm tabular-nums text-amber-700 dark:text-amber-300">
                    {auditReport.warningCount}
                  </span>
                </div>
              </div>

              {auditReport.issues.length === 0 ? (
                <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 text-xs font-semibold text-emerald-800 dark:text-emerald-300 flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>
                    Tudo certo! Nenhuma divergência encontrada entre as cidades/lojas cadastradas e o catálogo oficial do IBGE.
                  </span>
                </div>
              ) : (
                <div className="divide-y divide-stone-100 dark:divide-stone-800 border border-stone-200 dark:border-stone-800 rounded-xl overflow-hidden">
                  {auditReport.issues.map((issue) => (
                    <div
                      key={issue.id}
                      className="p-3.5 flex flex-wrap items-start justify-between gap-3 text-xs"
                    >
                      <div className="space-y-1 min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`px-2 py-0.5 rounded-md text-[10px] font-bold uppercase ${
                              issue.severity === 'error'
                                ? 'bg-red-100 dark:bg-red-950/50 text-red-700 dark:text-red-300'
                                : 'bg-amber-100 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300'
                            }`}
                          >
                            {issue.targetType === 'city' ? 'Cidade' : 'Loja'} · {issue.severity === 'error' ? 'Erro' : 'Aviso'}
                          </span>
                          <span className="font-bold">{issue.targetLabel}</span>
                        </div>
                        <p className="text-stone-600 dark:text-stone-300">{issue.message}</p>
                        {issue.suggestedFix && (
                          <p className="text-[11px] text-emerald-700 dark:text-emerald-400 font-semibold">
                            Sugestão: {issue.suggestedFix.description}
                          </p>
                        )}
                      </div>
                      {issue.suggestedFix && (
                        <button
                          type="button"
                          disabled={auditFixingId === issue.id}
                          data-testid={`audit-fix-${issue.id}`}
                          onClick={() => void handleApplyAuditFix(issue)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] rounded-xl bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700 disabled:opacity-60 shrink-0"
                        >
                          <Wrench className="w-3.5 h-3.5" />
                          {auditFixingId === issue.id ? 'Corrigindo...' : 'Corrigir'}
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : null}
        </section>
      )}

      {feedback && (
        <div
          role="status"
          className={`p-3.5 rounded-2xl border text-xs font-semibold flex items-center justify-between gap-2 ${
            feedback.type === 'ok'
              ? 'border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300'
              : 'border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300'
          }`}
        >
          <span>{feedback.text}</span>
          <button type="button" onClick={() => setFeedback(null)} className="font-bold px-1">
            ×
          </button>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="p-4 rounded-2xl bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800">
          <p className="text-[11px] font-bold uppercase tracking-wide text-stone-500">Cidades ativas</p>
          <p className="font-display text-2xl font-extrabold text-emerald-600 dark:text-emerald-400 tabular-nums mt-1">
            {summaryCounts.active}
          </p>
        </div>
        <div className="p-4 rounded-2xl bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800">
          <p className="text-[11px] font-bold uppercase tracking-wide text-stone-500">Em breve</p>
          <p className="font-display text-2xl font-extrabold text-amber-600 dark:text-amber-400 tabular-nums mt-1">
            {summaryCounts.soon}
          </p>
        </div>
        <div className="p-4 rounded-2xl bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800">
          <p className="text-[11px] font-bold uppercase tracking-wide text-stone-500">Inativas</p>
          <p className="font-display text-2xl font-extrabold text-stone-600 dark:text-stone-400 tabular-nums mt-1">
            {summaryCounts.inactive}
          </p>
        </div>
        <div className="p-4 rounded-2xl bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800">
          <p className="text-[11px] font-bold uppercase tracking-wide text-stone-500">
            Lista de espera (opt-in)
          </p>
          <p className="font-display text-2xl font-extrabold text-[#EA1D2C] tabular-nums mt-1">
            {summaryCounts.totalLeads}
          </p>
        </div>
      </div>

      {/* Legacy Store Radius Migration Banner */}
      {legacyRadiusStores.length > 0 && (
        <div className="p-4 rounded-2xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 text-xs text-amber-950 dark:text-amber-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 max-w-2xl">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <div>
              <p className="font-bold">
                Migração de cobertura: {legacyRadiusStores.length} loja(s) ainda sem raio estruturado (lojas com raio revisado)
              </p>
              <p className="text-[11px] opacity-90 mt-0.5">
                A migração segura define o raio mínimo de 5 km preservando automaticamente o maior raio/faixa já atendido por cada loja, sem quebrar pedidos existentes.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={migratingRadius}
            onClick={() => void handleMigrateLegacyRadius()}
            className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-xl bg-amber-600 text-white text-xs font-bold hover:bg-amber-700 disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${migratingRadius ? 'animate-spin' : ''}`} />
            {migratingRadius ? 'Revisando raios...' : 'Aplicar raio seguro nas lojas'}
          </button>
        </div>
      )}

      {/* Global Coverage Governance Settings */}
      <form
        onSubmit={handleSaveGlobalCoverage}
        className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-2xl p-4 sm:p-5 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold flex items-center gap-2">
            <Settings2 className="w-4 h-4 text-[#EA1D2C]" />
            Limites globais de raio de entrega
          </h3>
          <span className="text-[11px] text-stone-500">
            Validado também nas Security Rules e no servidor
          </span>
        </div>

        <div className="grid sm:grid-cols-3 gap-3 items-end">
          <div>
            <label className="block text-xs font-semibold mb-1">
              Raio máximo padrão por cidade (km)
            </label>
            <input
              type="number"
              min={MIN_STORE_RADIUS_KM}
              max={HARD_PLATFORM_MAX_RADIUS_KM}
              step={0.5}
              value={defaultRadiusKm}
              onChange={(e) => setDefaultRadiusKm(Number(e.target.value))}
              className="w-full px-3 py-2 min-h-[42px] rounded-xl border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-950 text-sm font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">
              Teto absoluto da plataforma (km)
            </label>
            <input
              type="number"
              min={MIN_STORE_RADIUS_KM}
              max={HARD_PLATFORM_MAX_RADIUS_KM}
              step={1}
              value={absoluteMaxKm}
              onChange={(e) => setAbsoluteMaxKm(Number(e.target.value))}
              className="w-full px-3 py-2 min-h-[42px] rounded-xl border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-950 text-sm font-mono"
            />
          </div>
          <label className="flex items-center gap-2.5 p-2.5 min-h-[42px] rounded-xl border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-950 text-xs font-semibold cursor-pointer">
            <input
              type="checkbox"
              checked={allowBeyondLimits}
              onChange={(e) => setAllowBeyondLimits(e.target.checked)}
              className="w-4 h-4 accent-[#EA1D2C]"
            />
            <span>Permitir raio cruzar divisa (cidades vizinhas ativas)</span>
          </label>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={savingGlobal}
            className="px-4 py-2 min-h-[40px] rounded-xl bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 text-xs font-bold hover:opacity-90 disabled:opacity-60"
          >
            {savingGlobal ? 'Salvando...' : 'Salvar regras globais de raio'}
          </button>
        </div>
      </form>

      {/* Search & Filter Toolbar */}
      <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-2xl p-4 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            placeholder="Buscar cidade, UF ou código IBGE..."
            data-testid="master-city-search"
            className="w-full pl-9 pr-3 py-2 min-h-[42px] rounded-xl border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-950 text-xs"
          />
        </div>
        <select
          aria-label="Filtrar por UF"
          value={ufFilter}
          onChange={(e) => setUfFilter(e.target.value)}
          className="px-3 py-2 min-h-[42px] rounded-xl border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-950 text-xs font-semibold"
        >
          <option value="ALL">Todas UFs</option>
          {availableUfs.map((uf) => (
            <option key={uf} value={uf}>
              {uf}
            </option>
          ))}
        </select>
        <select
          aria-label="Filtrar por status"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as 'ALL' | PlatformCityStatus)}
          className="px-3 py-2 min-h-[42px] rounded-xl border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-950 text-xs font-semibold"
        >
          <option value="ALL">Todos status</option>
          <option value="ATIVA">ATIVA</option>
          <option value="EM_BREVE">EM BREVE</option>
          <option value="INATIVA">INATIVA</option>
        </select>
      </div>

      {/* City List */}
      <div className="space-y-3" data-testid="master-cities-list">
        {filteredCities.length === 0 ? (
          <div className="p-8 rounded-2xl bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 text-center text-xs text-stone-500">
            Nenhuma cidade encontrada para os filtros selecionados.
          </div>
        ) : (
          filteredCities.map((city) => {
            const m = metricsMap[city.cityId] || {
              activeStoresCount: 0,
              totalStoresCount: 0,
              waitlistCount: 0,
              activeWaitlistCount: 0,
              ordersCount: 0,
              gmvCents: 0,
              onlineCouriersCount: 0,
            };
            const badge = STATUS_BADGE[city.status];
            const deleteInfo = canDeletePlatformCity(city.cityId, stores, orders);
            const nextToggleStatus: PlatformCityStatus =
              city.status === 'ATIVA' ? 'INATIVA' : 'ATIVA';

            return (
              <div
                key={city.cityId}
                data-testid={`city-row-${city.cityId}`}
                className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-2xl p-4 sm:p-5 space-y-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-display text-base font-extrabold">
                        {city.name} - {city.state}
                      </h3>
                      <span
                        className={`px-2.5 py-0.5 rounded-lg border text-[11px] font-bold ${badge.className}`}
                      >
                        {badge.label}
                      </span>
                      <span className="text-[11px] font-mono text-stone-400">
                        IBGE {city.cityId}
                      </span>
                    </div>
                    <p className="text-xs text-stone-500 dark:text-stone-400 flex flex-wrap items-center gap-x-3 gap-y-1">
                      <span>Raio máx.: <strong className="text-stone-800 dark:text-stone-200">{city.maxRadiusKm} km</strong></span>
                      <span>Fuso: {city.timezone}</span>
                      {city.launchDate && (
                        <span className="inline-flex items-center gap-1">
                          <Clock className="w-3 h-3" />
                          Lançamento: {city.launchDate.split('-').reverse().join('/')}
                        </span>
                      )}
                      <span className="font-mono text-[11px]">
                        ({city.lat.toFixed(4)}, {city.lng.toFixed(4)})
                      </span>
                    </p>
                  </div>

                  {/* Action Buttons */}
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => openEditModal(city)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] rounded-xl border border-stone-200 dark:border-stone-700 text-xs font-semibold hover:bg-stone-50 dark:hover:bg-stone-800"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      Editar
                    </button>
                    <button
                      type="button"
                      data-testid={`toggle-city-status-${city.cityId}`}
                      onClick={() =>
                        setStatusConfirmTarget({
                          city,
                          nextStatus: nextToggleStatus,
                          affectedStoresCount: m.totalStoresCount,
                        })
                      }
                      className={`inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] rounded-xl text-xs font-bold border ${
                        city.status === 'ATIVA'
                          ? 'border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/40'
                          : 'border-emerald-300 dark:border-emerald-800 bg-emerald-600 text-white hover:bg-emerald-700'
                      }`}
                    >
                      {city.status === 'ATIVA' ? (
                        <>
                          <PauseCircle className="w-3.5 h-3.5" />
                          Inativar
                        </>
                      ) : (
                        <>
                          <PlayCircle className="w-3.5 h-3.5" />
                          Ativar cidade
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      data-testid={`waitlist-btn-${city.cityId}`}
                      onClick={() => setWaitlistCity(city)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] rounded-xl border border-stone-200 dark:border-stone-700 text-xs font-semibold hover:bg-stone-50 dark:hover:bg-stone-800"
                    >
                      <Users className="w-3.5 h-3.5 text-[#EA1D2C]" />
                      Lista de espera ({m.waitlistCount})
                    </button>
                    <button
                      type="button"
                      disabled
                      title={deleteInfo.reason}
                      className="inline-flex items-center gap-1 px-2.5 py-2 min-h-[38px] rounded-xl border border-stone-200 dark:border-stone-800 text-stone-400 text-xs cursor-not-allowed opacity-60"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* City Metrics Grid */}
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 pt-3 border-t border-stone-100 dark:border-stone-800 text-xs">
                  <div className="p-2.5 rounded-xl bg-stone-50 dark:bg-stone-800/60">
                    <span className="text-[10px] uppercase font-bold text-stone-500 block">
                      Lojas ativas
                    </span>
                    <span className="font-bold text-sm tabular-nums">
                      {m.activeStoresCount}{' '}
                      <span className="text-[11px] font-normal text-stone-500">
                        / {m.totalStoresCount}
                      </span>
                    </span>
                  </div>
                  <div className="p-2.5 rounded-xl bg-stone-50 dark:bg-stone-800/60">
                    <span className="text-[10px] uppercase font-bold text-stone-500 block">
                      Lista de espera
                    </span>
                    <span className="font-bold text-sm tabular-nums">
                      {m.activeWaitlistCount}{' '}
                      <span className="text-[11px] font-normal text-stone-500">
                        opt-in
                      </span>
                    </span>
                  </div>
                  <div className="p-2.5 rounded-xl bg-stone-50 dark:bg-stone-800/60">
                    <span className="text-[10px] uppercase font-bold text-stone-500 block">
                      Pedidos
                    </span>
                    <span className="font-bold text-sm tabular-nums">{m.ordersCount}</span>
                  </div>
                  <div className="p-2.5 rounded-xl bg-stone-50 dark:bg-stone-800/60">
                    <span className="text-[10px] uppercase font-bold text-stone-500 block">
                      GMV cidade
                    </span>
                    <span className="font-bold text-sm tabular-nums">
                      {formatCentsBRL(m.gmvCents)}
                    </span>
                  </div>
                  <div className="p-2.5 rounded-xl bg-stone-50 dark:bg-stone-800/60">
                    <span className="text-[10px] uppercase font-bold text-stone-500 block">
                      Entregadores online
                    </span>
                    <span className="font-bold text-sm tabular-nums">
                      {m.onlineCouriersCount}
                    </span>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Add / Edit City Modal */}
      {modalMode && (
        <div
          className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-end md:items-center justify-center p-0 md:p-4"
          role="dialog"
          aria-modal="true"
          aria-label={modalMode === 'create' ? 'Adicionar cidade' : 'Editar cidade'}
        >
          <form
            onSubmit={handleSaveCity}
            className="bg-white dark:bg-stone-900 w-full md:max-w-2xl rounded-t-3xl md:rounded-3xl border border-stone-200 dark:border-stone-800 shadow-2xl max-h-[92dvh] flex flex-col overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-stone-200 dark:border-stone-800 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Globe2 className="w-5 h-5 text-[#EA1D2C]" />
                <h3 className="font-display text-base font-extrabold">
                  {modalMode === 'create'
                    ? 'Adicionar cidade (Catálogo IBGE)'
                    : `Editar ${editingCity?.name} - ${editingCity?.state}`}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setModalMode(null)}
                className="w-9 h-9 rounded-xl hover:bg-stone-100 dark:hover:bg-stone-800 flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4 flex-1">
              {modalMode === 'create' && (
                <div className="space-y-2">
                  <label className="block text-xs font-bold">
                    Buscar município no catálogo oficial IBGE (todos os 5.570 municípios)
                  </label>
                  <div className="relative">
                    <Search className="w-4 h-4 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={ibgeSearch}
                      onChange={(e) => setIbgeSearch(e.target.value)}
                      data-testid="master-city-ibge-search"
                      placeholder="Buscar por nome + UF ou código IBGE (ex.: Barretos SP, 3505500)..."
                      className="w-full pl-9 pr-3 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-950 text-sm"
                    />
                  </div>
                  <div className="max-h-40 overflow-y-auto rounded-xl border border-stone-200 dark:border-stone-800 divide-y divide-stone-100 dark:divide-stone-800">
                    {ibgeSuggestions.length === 0 ? (
                      <p className="p-3 text-xs text-stone-500">
                        Nenhum município encontrado para "{ibgeSearch}".
                      </p>
                    ) : (
                      ibgeSuggestions.map((item) => (
                        <button
                          key={item.cityId}
                          type="button"
                          disabled={item.alreadyExists}
                          data-testid={`master-ibge-option-${item.cityId}`}
                          onClick={() => handleSelectIbgeCity(item)}
                          className={`w-full px-3.5 py-2 text-left text-xs flex items-center justify-between gap-2 ${
                            item.alreadyExists
                              ? 'opacity-50 cursor-not-allowed bg-stone-50 dark:bg-stone-900'
                              : formCityId === item.cityId
                                ? 'bg-red-50 dark:bg-red-950/30 text-[#EA1D2C] font-bold'
                                : 'hover:bg-stone-50 dark:hover:bg-stone-800'
                          }`}
                        >
                          <span>{formatCityLabel(item)}</span>
                          <span className="font-mono text-[10px]">
                            {item.alreadyExists ? 'Já cadastrada' : `IBGE ${item.cityId}`}
                          </span>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}

              <div className="grid sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">
                    Código IBGE (7 dígitos) *
                  </label>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      required
                      readOnly={modalMode === 'edit'}
                      data-testid="master-city-code-input"
                      value={formCityId}
                      onChange={(e) => {
                        const digits = e.target.value.replace(/\D/g, '').slice(0, 7);
                        setFormCityId(digits);
                        if (modalMode === 'create' && digits.length === 7) {
                          void handleLookupByIbgeCode(digits, false);
                        }
                      }}
                      onBlur={() => {
                        if (modalMode === 'create' && (formCityId.length === 6 || formCityId.length === 7)) {
                          void handleLookupByIbgeCode(formCityId, false);
                        }
                      }}
                      placeholder="Ex.: 3505500"
                      className="flex-1 min-w-0 px-3 py-2 min-h-[42px] rounded-xl border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-950 text-xs font-mono read-only:opacity-70"
                    />
                    {modalMode === 'create' && (
                      <button
                        type="button"
                        disabled={ibgeLookupBusy || formCityId.length < 6}
                        onClick={() => void handleLookupByIbgeCode(formCityId, true)}
                        title="Consultar e preencher pelo código IBGE"
                        className="px-2.5 py-2 min-h-[42px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 text-[11px] font-bold hover:bg-stone-50 dark:hover:bg-stone-800 disabled:opacity-50 shrink-0"
                      >
                        {ibgeLookupBusy ? '...' : 'IBGE'}
                      </button>
                    )}
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Nome oficial *</label>
                  <input
                    type="text"
                    required
                    readOnly={modalMode === 'edit'}
                    data-testid="master-city-name-input"
                    value={formName}
                    onChange={(e) => {
                      lastAutoFilledCodeRef.current = '';
                      setFormName(e.target.value);
                    }}
                    placeholder="Ex.: Barretos"
                    className="w-full px-3 py-2 min-h-[42px] rounded-xl border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-950 text-xs read-only:opacity-70"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">UF *</label>
                  <input
                    type="text"
                    required
                    readOnly={modalMode === 'edit'}
                    data-testid="master-city-uf-input"
                    maxLength={2}
                    value={formState}
                    onChange={(e) => {
                      lastAutoFilledCodeRef.current = '';
                      setFormState(e.target.value.toUpperCase());
                    }}
                    placeholder="SP"
                    className="w-full px-3 py-2 min-h-[42px] rounded-xl border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-950 text-xs font-mono uppercase read-only:opacity-70"
                  />
                </div>
              </div>

              {ibgeConversionWarning && (
                <p className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-[11px] font-semibold text-amber-800 dark:text-amber-200">
                  {ibgeConversionWarning}
                </p>
              )}

              {/* Validated Official IBGE City Summary Card */}
              {validatedIbge && (
                <div
                  data-testid="master-city-validated-summary"
                  className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 text-xs flex flex-wrap items-center justify-between gap-2"
                >
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    <div>
                      <p className="font-bold text-emerald-900 dark:text-emerald-200">
                        {validatedIbge.official.city} - {validatedIbge.official.state}
                      </p>
                      <p className="text-[11px] text-emerald-800/80 dark:text-emerald-300/80 font-mono">
                        IBGE {validatedIbge.official.cityId} · Região {validatedIbge.official.region}
                      </p>
                    </div>
                  </div>
                  <span className="px-2 py-0.5 rounded-md bg-emerald-600 text-white text-[10px] font-bold">
                    {validatedIbge.source === 'api'
                      ? 'Validado via API IBGE'
                      : 'Validado via Catálogo IBGE'}
                  </span>
                </div>
              )}

              <div className="grid sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">Status *</label>
                  <select
                    value={formStatus}
                    onChange={(e) => setFormStatus(e.target.value as PlatformCityStatus)}
                    className="w-full px-3 py-2 min-h-[42px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-xs font-semibold"
                  >
                    <option value="ATIVA">ATIVA (lojas visíveis)</option>
                    <option value="EM_BREVE">EM BREVE (lista de espera)</option>
                    <option value="INATIVA">INATIVA (ocultar lojas)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">
                    Raio máximo permitido (km) *
                  </label>
                  <input
                    type="number"
                    required
                    min={MIN_STORE_RADIUS_KM}
                    max={absoluteMaxKm}
                    step={0.5}
                    value={formMaxRadiusKm}
                    onChange={(e) => setFormMaxRadiusKm(Number(e.target.value))}
                    className="w-full px-3 py-2 min-h-[42px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Data de lançamento</label>
                  <input
                    type="date"
                    value={formLaunchDate}
                    onChange={(e) => setFormLaunchDate(e.target.value)}
                    className="w-full px-3 py-2 min-h-[42px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-xs"
                  />
                </div>
              </div>

              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">Fuso horário *</label>
                  <select
                    value={formTimezone}
                    onChange={(e) => setFormTimezone(e.target.value)}
                    className="w-full px-3 py-2 min-h-[42px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-xs"
                  >
                    {BRAZIL_TIMEZONES.map((tz) => (
                      <option key={tz.value} value={tz.value}>
                        {tz.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">
                    Imagem da tela "Em breve" (URL opcional)
                  </label>
                  <input
                    type="url"
                    value={formComingSoonImg}
                    onChange={(e) => setFormComingSoonImg(e.target.value)}
                    placeholder="https://..."
                    className="w-full px-3 py-2 min-h-[42px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-xs"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold mb-1">
                  Texto personalizado da tela "Em breve" / cidade inativa
                </label>
                <textarea
                  rows={2}
                  maxLength={400}
                  value={formComingSoonMsg}
                  onChange={(e) => setFormComingSoonMsg(e.target.value)}
                  placeholder="Ex.: Estamos chegando em breve com restaurantes locais selecionados! Cadastre-se para ganhar cupom de inauguração."
                  className="w-full px-3 py-2 rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-xs"
                />
              </div>

              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="text-xs font-bold">
                    Centro geográfico da cidade (validado por geocodificação reversa)
                  </label>
                  <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
                    <button
                      type="button"
                      disabled={geocodeCenterBusy || !formName.trim() || !formState.trim()}
                      onClick={() => void locateCityCenterOnMap(formName, formState)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-800 font-sans text-[11px] font-bold hover:bg-stone-50 dark:hover:bg-stone-700 disabled:opacity-50"
                    >
                      <Crosshair className="w-3 h-3 text-[#EA1D2C]" />
                      {geocodeCenterBusy ? 'Buscando centro...' : 'Centralizar no município'}
                    </button>
                    <label className="inline-flex items-center gap-1">
                      Lat:
                      <input
                        type="number"
                        step="0.0001"
                        value={formLat}
                        onChange={(e) => setFormLat(Number(e.target.value))}
                        className="w-24 px-2 py-1 rounded-lg border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-950"
                      />
                    </label>
                    <label className="inline-flex items-center gap-1">
                      Lng:
                      <input
                        type="number"
                        step="0.0001"
                        value={formLng}
                        onChange={(e) => setFormLng(Number(e.target.value))}
                        className="w-24 px-2 py-1 rounded-lg border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-950"
                      />
                    </label>
                  </div>
                </div>

                {/* Reverse-geocoding verification indicator */}
                {coordCheckBusy ? (
                  <p className="text-[11px] text-stone-500">
                    Verificando se o ponto cai dentro de {formName} - {formState}...
                  </p>
                ) : coordCheck ? (
                  <div
                    data-testid="master-city-coord-status"
                    className={`p-2.5 rounded-xl border text-[11px] font-semibold flex items-start gap-2 ${
                      coordCheck.status === 'matched'
                        ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300'
                        : coordCheck.status === 'mismatch'
                          ? 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-900 text-red-700 dark:text-red-300'
                          : 'bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-300'
                    }`}
                  >
                    {coordCheck.status === 'matched' ? (
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    ) : (
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    )}
                    <span>{coordCheck.message}</span>
                  </div>
                ) : null}

                <AddressMapPicker
                  lat={formLat}
                  lng={formLng}
                  radiusKm={formMaxRadiusKm}
                  heightClass="h-52"
                  searchPlaceholder="Ajustar centro geográfico da cidade no mapa..."
                  onChangePosition={(pos) => {
                    setFormLat(pos.lat);
                    setFormLng(pos.lng);
                  }}
                />
              </div>

              {formError && (
                <p
                  role="alert"
                  data-testid="master-city-form-error"
                  className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs font-semibold text-red-700 dark:text-red-300"
                >
                  {formError}
                </p>
              )}
            </div>

            <div className="px-5 py-3.5 border-t border-stone-200 dark:border-stone-800 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setModalMode(null)}
                className="px-4 py-2 min-h-[42px] rounded-xl text-xs font-semibold text-stone-600 dark:text-stone-400"
              >
                Cancelar
              </button>
              <button
                type="submit"
                data-testid="master-city-submit-btn"
                disabled={
                  formSaving ||
                  coordCheck?.status === 'mismatch'
                }
                className="px-5 py-2 min-h-[42px] rounded-xl bg-[#EA1D2C] text-white text-xs font-bold hover:bg-red-700 disabled:opacity-50"
              >
                {formSaving ? 'Salvando...' : modalMode === 'create' ? 'Cadastrar cidade' : 'Salvar alterações'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Status Toggle Confirmation Modal */}
      {statusConfirmTarget && (
        <div
          className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white dark:bg-stone-900 w-full max-w-md rounded-3xl border border-stone-200 dark:border-stone-800 shadow-2xl p-5 space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-amber-50 dark:bg-amber-950/40 text-amber-600 flex items-center justify-center shrink-0">
                <ShieldAlert className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <h3 className="font-display text-base font-extrabold">
                  {statusConfirmTarget.nextStatus === 'ATIVA'
                    ? `Ativar ${statusConfirmTarget.city.name} - ${statusConfirmTarget.city.state}?`
                    : `Inativar ${statusConfirmTarget.city.name} - ${statusConfirmTarget.city.state}?`}
                </h3>
                <p className="text-xs text-stone-600 dark:text-stone-400 leading-relaxed">
                  {statusConfirmTarget.nextStatus === 'ATIVA' ? (
                    <>
                      As <strong>{statusConfirmTarget.affectedStoresCount} loja(s)</strong> vinculadas a esta cidade voltarão a ser listadas no marketplace para clientes.
                    </>
                  ) : (
                    <>
                      <strong>{statusConfirmTarget.affectedStoresCount} loja(s)</strong> vinculadas a esta cidade serão <strong>preservadas no banco</strong>, mas ficarão <strong>ocultas</strong> no marketplace. Clientes verão a tela "Ainda não chegamos em {statusConfirmTarget.city.name}" com a lista de espera.
                    </>
                  )}
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setStatusConfirmTarget(null)}
                className="px-4 py-2 min-h-[40px] rounded-xl text-xs font-semibold text-stone-600 dark:text-stone-400"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={statusConfirmBusy}
                onClick={() => void handleConfirmStatusChange()}
                className={`px-4 py-2 min-h-[40px] rounded-xl text-xs font-bold text-white disabled:opacity-60 ${
                  statusConfirmTarget.nextStatus === 'ATIVA'
                    ? 'bg-emerald-600 hover:bg-emerald-700'
                    : 'bg-amber-600 hover:bg-amber-700'
                }`}
              >
                {statusConfirmBusy ? 'Aplicando...' : 'Confirmar alteração'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* City Waitlist & Launch Notification Modal */}
      {waitlistCity && (
        <div
          className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-end md:items-center justify-center p-0 md:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Lista de espera da cidade"
        >
          <div className="bg-white dark:bg-stone-900 w-full md:max-w-2xl rounded-t-3xl md:rounded-3xl border border-stone-200 dark:border-stone-800 shadow-2xl max-h-[88dvh] flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-stone-200 dark:border-stone-800 flex items-center justify-between gap-3">
              <div>
                <h3 className="font-display text-base font-extrabold flex items-center gap-2">
                  <Bell className="w-4 h-4 text-[#EA1D2C]" />
                  Lista de espera · {waitlistCity.name} - {waitlistCity.state}
                </h3>
                <p className="text-[11px] text-stone-500">
                  {waitlistLeadsForSelectedCity.length} interessado(s) ·{' '}
                  {waitlistLeadsForSelectedCity.filter((l) => !l.optedOut).length} elegível(is) com consentimento LGPD
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={waitlistLeadsForSelectedCity.length === 0}
                  onClick={() =>
                    handleDownloadWaitlistCsv(waitlistCity, waitlistLeadsForSelectedCity)
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] rounded-xl border border-stone-200 dark:border-stone-700 text-xs font-semibold disabled:opacity-50"
                >
                  <Download className="w-3.5 h-3.5" />
                  Exportar CSV
                </button>
                <button
                  type="button"
                  onClick={() => setWaitlistCity(null)}
                  className="w-9 h-9 rounded-xl hover:bg-stone-100 dark:hover:bg-stone-800 flex items-center justify-center"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="p-5 overflow-y-auto space-y-3 flex-1">
              <div className="p-3 rounded-xl bg-stone-50 dark:bg-stone-800/70 border border-stone-200 dark:border-stone-700 text-xs text-stone-600 dark:text-stone-300">
                <strong>Notificar interessados (LGPD):</strong> Cada contato abaixo autorizou ser avisado quando{' '}
                <strong>{waitlistCity.name}</strong> for ativada. Contatos marcados como <strong>Opt-out</strong> nunca recebem link de aviso. O envio é individual (sem disparo em massa automático).
              </div>

              {waitlistLeadsForSelectedCity.length === 0 ? (
                <div className="py-10 text-center text-xs text-stone-500 space-y-2">
                  <Building2 className="w-8 h-8 mx-auto opacity-40" />
                  <p>Nenhum interessado cadastrado para {waitlistCity.name} até o momento.</p>
                </div>
              ) : (
                <div className="divide-y divide-stone-100 dark:divide-stone-800 border border-stone-200 dark:border-stone-800 rounded-2xl overflow-hidden">
                  {waitlistLeadsForSelectedCity.map((lead) => {
                    const waUrl = buildCityLaunchWhatsAppUrl(lead, waitlistCity);
                    const busy = leadBusyId === lead.id;
                    return (
                      <div
                        key={lead.id}
                        className="p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-bold">{lead.name}</span>
                            {lead.optedOut ? (
                              <span className="px-2 py-0.5 rounded-md bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 text-[10px] font-bold">
                                Opt-out (Não contatar)
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 text-[10px] font-bold">
                                LGPD OK
                              </span>
                            )}
                            {lead.notifiedAt && (
                              <span className="inline-flex items-center gap-1 text-[10px] text-emerald-700 dark:text-emerald-400 font-semibold">
                                <CheckCircle2 className="w-3 h-3" />
                                Notificado
                              </span>
                            )}
                          </div>
                          <p className="text-stone-500 font-mono">{lead.contact}</p>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          {waUrl && (
                            <a
                              href={waUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={() => void handleMarkNotified(lead)}
                              className="inline-flex items-center gap-1 px-3 py-1.5 min-h-[34px] rounded-xl bg-emerald-600 text-white font-bold hover:bg-emerald-700"
                            >
                              <MessageCircle className="w-3.5 h-3.5" />
                              Avisar no WhatsApp
                            </a>
                          )}
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleToggleLeadOptOut(lead)}
                            className="px-2.5 py-1.5 min-h-[34px] rounded-xl border border-stone-200 dark:border-stone-700 font-semibold hover:bg-stone-50 dark:hover:bg-stone-800 disabled:opacity-50"
                          >
                            {lead.optedOut ? 'Reativar contato' : 'Marcar opt-out'}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
