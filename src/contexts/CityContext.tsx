import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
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
  DEFAULT_CITY,
  findCityById,
  findCityByNameAndState,
  readStoredCity,
  reverseGeocodeToCity,
  writeStoredCity,
} from '../lib/cities';
import { db } from '../lib/firebase';
import { CustomerAddress } from '../types/domain';
import { useAuth } from './AuthContext';

interface CityContextValue {
  selectedCity: CityCatalogItem;
  hasExplicitCity: boolean;
  selectorOpen: boolean;
  setSelectorOpen: (open: boolean) => void;
  setSelectedCity: (city: CityCatalogItem) => void;
  detectCityByGeolocation: () => Promise<CityCatalogItem | null>;
  geoBusy: boolean;
  geoError: string;
  clearGeoError: () => void;
}

const CityContext = createContext<CityContextValue | null>(null);

export function CityProvider({ children }: { children: React.ReactNode }) {
  const { firebaseUser, profile, authReady } = useAuth();
  const initialStored = readStoredCity();
  const [selectedCity, setSelectedCityState] = useState<CityCatalogItem>(
    initialStored || DEFAULT_CITY
  );
  const [hasExplicitCity, setHasExplicitCity] = useState<boolean>(Boolean(initialStored));
  const [selectorOpen, setSelectorOpen] = useState(false);
  const [geoBusy, setGeoBusy] = useState(false);
  const [geoError, setGeoError] = useState('');
  const syncedUidRef = useRef<string | null>(null);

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
    (city: CityCatalogItem) => {
      setSelectedCityState(city);
      setHasExplicitCity(true);
      setGeoError('');
      writeStoredCity(city);
      if (firebaseUser) {
        void persistToProfile(firebaseUser.uid, city);
      }
    },
    [firebaseUser, persistToProfile]
  );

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
      // 1. User profile preferredCityId takes priority when present
      const profileCity =
        findCityById(profile?.preferredCityId) ||
        findCityByNameAndState(profile?.preferredCity, profile?.preferredState);
      if (profileCity) {
        if (!cancelled) {
          setSelectedCityState(profileCity);
          setHasExplicitCity(true);
          writeStoredCity(profileCity);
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
          const addrCity =
            findCityById(firstAddr.cityId) ||
            findCityByNameAndState(firstAddr.city, firstAddr.state);
          if (addrCity) {
            setSelectedCityState(addrCity);
            setHasExplicitCity(true);
            writeStoredCity(addrCity);
            void persistToProfile(uid, addrCity);
            return;
          }
        }
      } catch {
        // Ignore if user has no addresses yet
      }

      // 3. If user already picked a city on this device before logging in, persist it to profile
      const localCity = readStoredCity();
      if (localCity && !cancelled) {
        void persistToProfile(uid, localCity);
      }
    }

    void syncFromUserAccount();
    return () => {
      cancelled = true;
    };
  }, [authReady, firebaseUser, profile?.preferredCityId, profile?.preferredCity, profile?.preferredState, persistToProfile]);

  const detectCityByGeolocation = useCallback(async (): Promise<CityCatalogItem | null> => {
    setGeoError('');
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGeoError('Seu navegador não suporta geolocalização. Escolha sua cidade pela busca.');
      return null;
    }

    setGeoBusy(true);
    try {
      const pos = await new Promise<GeolocationPosition>((resolve, reject) => {
        navigator.geolocation.getCurrentPosition(resolve, reject, {
          enableHighAccuracy: false,
          timeout: 10_000,
          maximumAge: 300_000,
        });
      });

      const resolved = await reverseGeocodeToCity(pos.coords.latitude, pos.coords.longitude);
      if (!resolved) {
        setGeoError('Não foi possível identificar sua cidade automaticamente. Selecione na lista.');
        return null;
      }

      setSelectedCity(resolved);
      return resolved;
    } catch (err) {
      const code = (err as { code?: number })?.code;
      if (code === 1) {
        setGeoError('Permissão de localização recusada. Você pode escolher sua cidade na busca abaixo.');
      } else {
        setGeoError('Não foi possível obter sua localização agora. Selecione sua cidade manualmente.');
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
        selectorOpen,
        setSelectorOpen,
        setSelectedCity,
        detectCityByGeolocation,
        geoBusy,
        geoError,
        clearGeoError,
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
