import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  collection,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  updateDoc,
} from 'firebase/firestore';
import {
  CityCatalogItem,
  CitySelectionSource,
  DEFAULT_CITY,
  DEFAULT_PLATFORM_CITIES,
  findCityById,
  findCityByNameAndState,
  ibgeMunicipalityToCatalogItem,
  isValidCityId,
  readStoredCityPreference,
  writeStoredCityPreference,
} from '../lib/cities';
import { listPlatformCities } from '../lib/cityService';
import { getDevE2EData } from '../lib/e2eHarness';
import { db } from '../lib/firebase';
import { reverseGeocodeCoordinatesToIbge } from '../lib/geocodingService';
import { loadIbgeCatalog } from '../lib/ibgeCatalog';
import { CustomerAddress, PlatformCity } from '../types/domain';
import { useAuth } from './AuthContext';

export const IMPRECISE_LOCATION_THRESHOLD_METERS = 5000;

export interface PendingGeoConfirmation {
  city: CityCatalogItem;
  accuracyMeters?: number;
  isImprecise: boolean;
  lat: number;
  lng: number;
}

export interface SetSelectedCityMeta {
  source?: CitySelectionSource;
  accuracyMeters?: number;
  confirmed?: boolean;
}

interface CityContextValue {
  selectedCity: CityCatalogItem;
  hasExplicitCity: boolean;
  citySource: CitySelectionSource;
  cityAccuracyMeters?: number;
  pendingGeoConfirmation: PendingGeoConfirmation | null;
  confirmDetectedCity: () => void;
  dismissGeoConfirmation: () => void;
  ibgeCatalogReady: boolean;
  selectorOpen: boolean;
  setSelectorOpen: (open: boolean) => void;
  setSelectedCity: (city: CityCatalogItem, meta?: SetSelectedCityMeta) => void;
  detectCityByGeolocation: () => Promise<CityCatalogItem | null>;
  geoBusy: boolean;
  geoError: string;
  clearGeoError: () => void;
  platformCities: PlatformCity[];
  activeCities: PlatformCity[];
  citiesLoading: boolean;
  getPlatformCityById: (cityId?: string) => PlatformCity | undefined;
  refreshPlatformCities: () => Promise<void>;
}

const CityContext = createContext<CityContextValue | null>(null);

function getBrowserGeolocationErrorMessage(code?: number): string {
  if (code === 1) {
    return 'Permissão de localização bloqueada. Para ativar, toque no ícone de cadeado na barra do navegador (ou em Ajustes > Privacidade > Localização no celular) e permita o acesso, ou escolha sua cidade pela busca.';
  }
  if (code === 2) {
    return 'Não foi possível obter sua posição (sinal GPS indisponível, VPN ativa ou rede restrita). Escolha sua cidade manualmente pela busca.';
  }
  if (code === 3) {
    return 'Tempo esgotado ao buscar sua localização. Tente novamente em local aberto ou escolha sua cidade manualmente.';
  }
  return 'Não foi possível obter sua localização agora. Escolha sua cidade manualmente pela busca.';
}

async function requestBrowserPosition(): Promise<{
  lat: number;
  lng: number;
  accuracyMeters?: number;
}> {
  // Deterministic test bridge hook (used strictly in automated tests)
  if (typeof window !== 'undefined' && window.__ENTREGAJA_GEO_TEST_BRIDGE__) {
    const bridge = window.__ENTREGAJA_GEO_TEST_BRIDGE__;
    if (bridge.geoErrorCode) {
      const err = new Error('Simulated geolocation error') as Error & { code?: number };
      err.code = bridge.geoErrorCode;
      throw err;
    }
    if (bridge.position) {
      return {
        lat: bridge.position.lat,
        lng: bridge.position.lng,
        accuracyMeters: bridge.position.accuracyMeters,
      };
    }
  }

  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    const err = new Error('Geolocation unsupported') as Error & { unsupported?: boolean };
    err.unsupported = true;
    throw err;
  }

  const getPos = (options: PositionOptions) =>
    new Promise<GeolocationPosition>((resolve, reject) => {
      navigator.geolocation.getCurrentPosition(resolve, reject, options);
    });

  try {
    // High accuracy first so GPS on mobile gives exact municipality instead of IP-level city
    const highAcc = await getPos({
      enableHighAccuracy: true,
      timeout: 12_000,
      maximumAge: 60_000,
    });
    return {
      lat: highAcc.coords.latitude,
      lng: highAcc.coords.longitude,
      accuracyMeters: Number.isFinite(highAcc.coords.accuracy)
        ? Math.round(highAcc.coords.accuracy)
        : undefined,
    };
  } catch (err) {
    const code = (err as { code?: number })?.code;
    // Permission denied must never retry or silently recover
    if (code === 1) throw err;

    // Retry once with standard accuracy (still reports real accuracyMeters so >5 km triggers warning)
    const fallbackPos = await getPos({
      enableHighAccuracy: false,
      timeout: 8_000,
      maximumAge: 120_000,
    });
    return {
      lat: fallbackPos.coords.latitude,
      lng: fallbackPos.coords.longitude,
      accuracyMeters: Number.isFinite(fallbackPos.coords.accuracy)
        ? Math.round(fallbackPos.coords.accuracy)
        : undefined,
    };
  }
}

export function CityProvider({ children }: { children: React.ReactNode }) {
  const { firebaseUser, profile, authReady } = useAuth();
  const initialPref = readStoredCityPreference();

  const [selectedCity, setSelectedCityState] = useState<CityCatalogItem>(
    initialPref?.city || DEFAULT_CITY
  );
  const [hasExplicitCity, setHasExplicitCity] = useState<boolean>(Boolean(initialPref));
  const [citySource, setCitySource] = useState<CitySelectionSource>(
    initialPref?.source || 'manual'
  );
  const [cityAccuracyMeters, setCityAccuracyMeters] = useState<number | undefined>(
    initialPref?.accuracyMeters
  );
  const [pendingGeoConfirmation, setPendingGeoConfirmation] =
    useState<PendingGeoConfirmation | null>(() => {
      if (initialPref && initialPref.source === 'geolocation' && !initialPref.confirmed) {
        const acc = initialPref.accuracyMeters;
        return {
          city: initialPref.city,
          accuracyMeters: acc,
          isImprecise: typeof acc === 'number' && acc > IMPRECISE_LOCATION_THRESHOLD_METERS,
          lat: initialPref.city.lat,
          lng: initialPref.city.lng,
        };
      }
      return null;
    });
  const [ibgeCatalogReady, setIbgeCatalogReady] = useState(false);
  const [selectorOpen, setSelectorOpen] = useState(false);
  const [geoBusy, setGeoBusy] = useState(false);
  const [geoError, setGeoError] = useState('');
  const [platformCities, setPlatformCities] = useState<PlatformCity[]>(() => {
    const devData = getDevE2EData();
    return devData?.cities && devData.cities.length > 0
      ? devData.cities
      : DEFAULT_PLATFORM_CITIES;
  });
  const [citiesLoading, setCitiesLoading] = useState(true);
  const syncedUidRef = useRef<string | null>(null);

  // Lazy-load the complete 5,571-municipality IBGE catalog on mount + refresh from API in background
  useEffect(() => {
    let active = true;
    void loadIbgeCatalog({ refreshFromApi: true })
      .then(() => {
        if (active) setIbgeCatalogReady(true);
      })
      .catch(() => {
        // Non-blocking
      });
    return () => {
      active = false;
    };
  }, []);

  const refreshPlatformCities = useCallback(async () => {
    const devData = getDevE2EData();
    if (devData?.cities && devData.cities.length > 0) {
      setPlatformCities(devData.cities);
      setCitiesLoading(false);
      return;
    }
    setCitiesLoading(true);
    try {
      const list = await listPlatformCities(true);
      setPlatformCities(list);
    } catch {
      setPlatformCities((prev) => (prev.length > 0 ? prev : DEFAULT_PLATFORM_CITIES));
    } finally {
      setCitiesLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshPlatformCities();
  }, [refreshPlatformCities]);

  const activeCities = useMemo(
    () => platformCities.filter((c) => c.status === 'ATIVA'),
    [platformCities]
  );

  const getPlatformCityById = useCallback(
    (cityId?: string) => {
      if (!cityId) return undefined;
      return platformCities.find((c) => c.cityId === cityId);
    },
    [platformCities]
  );

  const persistToProfile = useCallback(
    async (uid: string, city: CityCatalogItem) => {
      try {
        await updateDoc(doc(db, 'users', uid), {
          preferredCityId: city.cityId,
          preferredCity: city.city,
          preferredState: city.state,
          updatedAt: serverTimestamp(),
        });
      } catch {
        // Non-blocking: localStorage always persists the customer's choice
      }
    },
    []
  );

  const setSelectedCity = useCallback(
    (city: CityCatalogItem, meta?: SetSelectedCityMeta) => {
      const source: CitySelectionSource = meta?.source || 'manual';
      const confirmed = meta?.confirmed ?? (source !== 'geolocation');
      const accuracyMeters = meta?.accuracyMeters;

      setSelectedCityState(city);
      setHasExplicitCity(true);
      setCitySource(source);
      setCityAccuracyMeters(accuracyMeters);
      setGeoError('');

      if (confirmed || source !== 'geolocation') {
        setPendingGeoConfirmation(null);
      }

      writeStoredCityPreference({
        city,
        source,
        accuracyMeters,
        confirmed,
      });

      if (firebaseUser) {
        void persistToProfile(firebaseUser.uid, city);
      }
    },
    [firebaseUser, persistToProfile]
  );

  const confirmDetectedCity = useCallback(() => {
    if (!pendingGeoConfirmation) return;
    setPendingGeoConfirmation(null);
    writeStoredCityPreference({
      city: pendingGeoConfirmation.city,
      source: 'geolocation',
      accuracyMeters: pendingGeoConfirmation.accuracyMeters,
      confirmed: true,
    });
  }, [pendingGeoConfirmation]);

  const dismissGeoConfirmation = useCallback(() => {
    setPendingGeoConfirmation(null);
    setSelectorOpen(true);
  }, []);

  // Sync city from logged-in user's profile or default saved address
  useEffect(() => {
    if (!authReady) return;
    if (!firebaseUser) {
      syncedUidRef.current = null;
      return;
    }
    if (syncedUidRef.current === firebaseUser.uid) return;
    syncedUidRef.current = firebaseUser.uid;

    let cancelled = false;
    async function syncFromUserAccount() {
      const uid = firebaseUser!.uid;
      await loadIbgeCatalog().catch(() => undefined);

      // 1. User profile preferredCityId takes priority when present
      let profileCity =
        findCityById(profile?.preferredCityId) ||
        findCityByNameAndState(profile?.preferredCity, profile?.preferredState);
      if (
        !profileCity &&
        isValidCityId(profile?.preferredCityId) &&
        profile?.preferredCity &&
        profile?.preferredState
      ) {
        profileCity = {
          cityId: profile.preferredCityId!.trim(),
          city: profile.preferredCity.trim(),
          state: profile.preferredState.trim().toUpperCase(),
          lat: 0,
          lng: 0,
        };
      }
      if (profileCity) {
        if (!cancelled) {
          setSelectedCityState(profileCity);
          setHasExplicitCity(true);
          setCitySource('manual');
          setCityAccuracyMeters(undefined);
          setPendingGeoConfirmation(null);
          writeStoredCityPreference({
            city: profileCity,
            source: 'manual',
            confirmed: true,
          });
        }
        return;
      }

      // 2. Otherwise check default saved customer address
      try {
        const addrSnap = await getDocs(
          query(collection(db, 'users', uid, 'addresses'), limit(5))
        );
        if (!cancelled && !addrSnap.empty) {
          const firstAddr = addrSnap.docs[0].data() as CustomerAddress;
          let addrCity =
            findCityById(firstAddr.cityId) ||
            findCityByNameAndState(firstAddr.city, firstAddr.state);
          if (!addrCity && isValidCityId(firstAddr.cityId) && firstAddr.city && firstAddr.state) {
            addrCity = {
              cityId: firstAddr.cityId!.trim(),
              city: firstAddr.city.trim(),
              state: firstAddr.state.trim().toUpperCase(),
              lat: firstAddr.lat || 0,
              lng: firstAddr.lng || 0,
            };
          }
          if (addrCity) {
            setSelectedCityState(addrCity);
            setHasExplicitCity(true);
            setCitySource('address');
            setCityAccuracyMeters(undefined);
            setPendingGeoConfirmation(null);
            writeStoredCityPreference({
              city: addrCity,
              source: 'address',
              confirmed: true,
            });
            void persistToProfile(uid, addrCity);
            return;
          }
        }
      } catch {
        // Ignore if user has no addresses yet
      }

      // 3. If user already picked a city on this device before logging in, persist it to profile
      const localPref = readStoredCityPreference();
      if (localPref?.city && !cancelled) {
        void persistToProfile(uid, localPref.city);
      }
    }

    void syncFromUserAccount();
    return () => {
      cancelled = true;
    };
  }, [
    authReady,
    firebaseUser,
    profile?.preferredCityId,
    profile?.preferredCity,
    profile?.preferredState,
    persistToProfile,
  ]);

  /**
   * Detects the user's REAL Brazilian municipality via GPS + reverse geocoding + full IBGE catalog.
   * STRICTLY PROHIBITED: never picks the nearest active city, never uses a fixed default city,
   * and never silently keeps another city as a substitute on failure.
   */
  const detectCityByGeolocation = useCallback(async (): Promise<CityCatalogItem | null> => {
    setGeoError('');

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setGeoError(
        'Sem conexão com a internet para identificar sua cidade. Reconecte-se ou escolha sua cidade manualmente.'
      );
      return null;
    }

    setGeoBusy(true);
    try {
      const pos = await requestBrowserPosition();

      const outcome = await reverseGeocodeCoordinatesToIbge(pos.lat, pos.lng);
      if (!outcome.ok) {
        setGeoError(outcome.message);
        return null;
      }

      const resolved: CityCatalogItem = {
        ...ibgeMunicipalityToCatalogItem(outcome.municipality),
        lat: pos.lat,
        lng: pos.lng,
      };

      const isImprecise =
        typeof pos.accuracyMeters === 'number' &&
        pos.accuracyMeters > IMPRECISE_LOCATION_THRESHOLD_METERS;

      setSelectedCity(resolved, {
        source: 'geolocation',
        accuracyMeters: pos.accuracyMeters,
        confirmed: false,
      });

      setPendingGeoConfirmation({
        city: resolved,
        accuracyMeters: pos.accuracyMeters,
        isImprecise,
        lat: pos.lat,
        lng: pos.lng,
      });

      return resolved;
    } catch (err) {
      const typedErr = err as { code?: number; unsupported?: boolean };
      if (typedErr?.unsupported) {
        setGeoError('Seu navegador não suporta geolocalização. Escolha sua cidade pela busca.');
      } else {
        setGeoError(getBrowserGeolocationErrorMessage(typedErr?.code));
      }
      return null;
    } finally {
      setGeoBusy(false);
    }
  }, [setSelectedCity]);

  const clearGeoError = useCallback(() => setGeoError(''), []);

  return (
    <CityContext.Provider
      value={{
        selectedCity,
        hasExplicitCity,
        citySource,
        cityAccuracyMeters,
        pendingGeoConfirmation,
        confirmDetectedCity,
        dismissGeoConfirmation,
        ibgeCatalogReady,
        selectorOpen,
        setSelectorOpen,
        setSelectedCity,
        detectCityByGeolocation,
        geoBusy,
        geoError,
        clearGeoError,
        platformCities,
        activeCities,
        citiesLoading,
        getPlatformCityById,
        refreshPlatformCities,
      }}
    >
      {children}
    </CityContext.Provider>
  );
}

export function useCity(): CityContextValue {
  const ctx = useContext(CityContext);
  if (!ctx) throw new Error('useCity must be used within CityProvider');
  return ctx;
}
