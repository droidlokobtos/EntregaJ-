import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AdvancedMarker,
  APIProvider,
  Map,
  MapMouseEvent,
  Pin,
  useMap,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
import { Crosshair, MapPin, Maximize2, Search, X } from 'lucide-react';
import { useAutocompleteSuggestions } from '../hooks/useAutocompleteSuggestions';

export interface PickedPlaceData {
  lat: number;
  lng: number;
  street?: string;
  number?: string;
  neighborhood?: string;
  city?: string;
  state?: string;
  cep?: string;
  formattedAddress?: string;
}

interface AddressMapPickerProps {
  lat?: number;
  lng?: number;
  radiusKm?: number;
  onChangePosition: (data: PickedPlaceData) => void;
  heightClass?: string;
  searchPlaceholder?: string;
}

const DEFAULT_CENTER = { lat: -23.561414, lng: -46.655881 }; // Av. Paulista, São Paulo

function extractAddressPart(
  components: google.maps.places.AddressComponent[] | undefined,
  type: string,
  useShort = false
): string | undefined {
  const match = components?.find((c) => c.types.includes(type));
  return match ? (useShort ? match.shortText || match.longText || undefined : match.longText || undefined) : undefined;
}

function MapPickerInner({
  lat,
  lng,
  radiusKm,
  onChangePosition,
  heightClass = 'h-64',
  searchPlaceholder = 'Buscar rua, avenida ou ponto de referência...',
}: AddressMapPickerProps) {
  const placesLib = useMapsLibrary('places');
  const map = useMap();
  const circleRef = useRef<google.maps.Circle | null>(null);
  const [searchText, setSearchText] = useState('');
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [expandedMobile, setExpandedMobile] = useState(false);

  const markerPos =
    typeof lat === 'number' && typeof lng === 'number'
      ? { lat, lng }
      : DEFAULT_CENTER;

  useEffect(() => {
    if (map && typeof lat === 'number' && typeof lng === 'number') {
      map.panTo({ lat, lng });
    }
  }, [map, lat, lng]);

  // Live Google Maps Circle overlay whenever radiusKm is provided
  useEffect(() => {
    if (!map || typeof google === 'undefined' || !google.maps?.Circle) return;
    if (!(typeof radiusKm === 'number' && radiusKm > 0)) {
      if (circleRef.current) {
        circleRef.current.setMap(null);
        circleRef.current = null;
      }
      return;
    }

    const radiusMeters = Math.round(radiusKm * 1000);
    if (!circleRef.current) {
      circleRef.current = new google.maps.Circle({
        map,
        center: markerPos,
        radius: radiusMeters,
        strokeColor: '#EA1D2C',
        strokeOpacity: 0.9,
        strokeWeight: 2,
        fillColor: '#EA1D2C',
        fillOpacity: 0.14,
        clickable: false,
      });
    } else {
      circleRef.current.setMap(map);
      circleRef.current.setCenter(markerPos);
      circleRef.current.setRadius(radiusMeters);
    }

    const bounds = circleRef.current.getBounds();
    if (bounds) {
      map.fitBounds(bounds, 28);
    }
  }, [map, markerPos.lat, markerPos.lng, radiusKm]);

  useEffect(() => {
    return () => {
      if (circleRef.current) {
        circleRef.current.setMap(null);
        circleRef.current = null;
      }
    };
  }, []);

  const { suggestions, isLoading, error, retry, resetSession } =
    useAutocompleteSuggestions(searchText, {
      includedRegionCodes: ['br'],
      language: 'pt-BR',
    });

  const handleSelectSuggestion = useCallback(
    async (suggestion: google.maps.places.AutocompleteSuggestion) => {
      if (!placesLib || !suggestion.placePrediction) return;
      const place = suggestion.placePrediction.toPlace();
      try {
        await place.fetchFields({
          fields: ['formattedAddress', 'location', 'addressComponents'],
        });
        const loc = place.location;
        if (loc) {
          const comps = place.addressComponents;
          const street = extractAddressPart(comps, 'route');
          const number = extractAddressPart(comps, 'street_number');
          const neighborhood =
            extractAddressPart(comps, 'sublocality_level_1') ||
            extractAddressPart(comps, 'sublocality') ||
            extractAddressPart(comps, 'neighborhood');
          const city =
            extractAddressPart(comps, 'administrative_area_level_2') ||
            extractAddressPart(comps, 'locality');
          const state = extractAddressPart(comps, 'administrative_area_level_1', true);
          const cep = extractAddressPart(comps, 'postal_code');

          onChangePosition({
            lat: loc.lat(),
            lng: loc.lng(),
            street,
            number,
            neighborhood,
            city,
            state,
            cep,
            formattedAddress: place.formattedAddress || undefined,
          });
        }
        setSearchText(suggestion.placePrediction.text.text);
        setDropdownOpen(false);
        resetSession();
      } catch (err) {
        console.error('Erro ao obter detalhes do endereço:', err);
      }
    },
    [placesLib, onChangePosition, resetSession]
  );

  const handleMapClick = useCallback(
    (e: MapMouseEvent) => {
      const latLng = e.detail.latLng;
      if (!latLng) return;
      onChangePosition({ lat: latLng.lat, lng: latLng.lng });
    },
    [onChangePosition]
  );

  const handleUseCurrentLocation = () => {
    if (!navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        onChangePosition({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
        });
      },
      () => {
        // Ignore denial gracefully
      },
      { enableHighAccuracy: true, timeout: 8000 }
    );
  };

  return (
    <div className="space-y-2.5">
      <div className="flex gap-2 relative">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-stone-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchText}
            onFocus={() => setDropdownOpen(true)}
            onChange={(e) => {
              setSearchText(e.target.value);
              setDropdownOpen(true);
            }}
            placeholder={searchPlaceholder}
            className="w-full pl-10 pr-4 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 text-sm"
          />

          {dropdownOpen && (suggestions.length > 0 || error || isLoading) && (
            <div className="absolute left-0 right-0 top-full mt-1 z-30 bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-700 rounded-2xl shadow-lg overflow-hidden max-h-60 overflow-y-auto">
              {isLoading && (
                <div className="px-4 py-3 text-xs text-stone-500">Buscando endereços...</div>
              )}
              {error && (
                <div className="px-4 py-3 text-xs text-amber-700 dark:text-amber-400 flex items-center justify-between gap-2">
                  <span>Não foi possível buscar sugestões agora.</span>
                  <button
                    type="button"
                    onClick={retry}
                    className="font-semibold underline shrink-0"
                  >
                    Tentar novamente
                  </button>
                </div>
              )}
              {suggestions.map((sug) => {
                const pred = sug.placePrediction;
                if (!pred) return null;
                return (
                  <button
                    key={pred.placeId || pred.text.text}
                    type="button"
                    onClick={() => void handleSelectSuggestion(sug)}
                    className="w-full text-left px-4 py-3 text-xs hover:bg-stone-50 dark:hover:bg-stone-800 border-b last:border-b-0 border-stone-100 dark:border-stone-800 flex items-start gap-2.5"
                  >
                    <MapPin className="w-4 h-4 text-[#EA1D2C] shrink-0 mt-0.5" />
                    <span className="text-stone-800 dark:text-stone-200">
                      {pred.text.text}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={handleUseCurrentLocation}
          title="Usar minha localização atual"
          className="inline-flex items-center gap-1.5 px-3.5 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 text-xs font-semibold hover:bg-stone-50 dark:hover:bg-stone-800 shrink-0"
        >
          <Crosshair className="w-4 h-4 text-[#EA1D2C]" />
          <span className="hidden sm:inline">GPS</span>
        </button>
      </div>

      <div
        className={
          expandedMobile
            ? 'fixed inset-0 z-50 bg-stone-950 flex flex-col h-[100dvh]'
            : `w-full ${heightClass} max-md:h-[40dvh] rounded-2xl overflow-hidden border border-stone-200 dark:border-stone-700 relative`
        }
      >
        {expandedMobile && (
          <div className="px-4 py-3 pt-[calc(0.75rem+env(safe-area-inset-top,0px))] bg-stone-900 text-white flex items-center justify-between gap-3 shrink-0">
            <span className="text-sm font-bold">Ajustar ponto no mapa</span>
            <button
              type="button"
              onClick={() => setExpandedMobile(false)}
              className="px-3.5 min-h-[44px] rounded-xl bg-white/15 text-white text-xs font-bold inline-flex items-center gap-1.5"
            >
              <X className="w-4 h-4" />
              Fechar
            </button>
          </div>
        )}

        <div className="relative flex-1 w-full h-full">
          <Map
            mapId="DEMO_MAP_ID"
            defaultCenter={markerPos}
            defaultZoom={15}
            gestureHandling={expandedMobile ? 'greedy' : 'cooperative'}
            disableDefaultUI={false}
            streetViewControl={false}
            mapTypeControl={false}
            onClick={handleMapClick}
            internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
          >
            <AdvancedMarker
              position={markerPos}
              draggable
              onDragEnd={(e) => {
                if (e.latLng) {
                  onChangePosition({ lat: e.latLng.lat(), lng: e.latLng.lng() });
                }
              }}
              title="Arraste para ajustar o ponto exato"
            >
              <Pin background="#EA1D2C" borderColor="#991B1B" glyphColor="#FFFFFF" />
            </AdvancedMarker>
          </Map>

          {!expandedMobile && (
            <button
              type="button"
              onClick={() => setExpandedMobile(true)}
              className="md:hidden absolute bottom-3 right-3 z-10 inline-flex items-center gap-1.5 px-3 min-h-[44px] rounded-xl bg-white/95 dark:bg-stone-900/95 text-stone-900 dark:text-white border border-stone-200 dark:border-stone-700 shadow-md text-xs font-bold"
            >
              <Maximize2 className="w-3.5 h-3.5 text-[#EA1D2C]" />
              Expandir
            </button>
          )}
        </div>

        {expandedMobile && (
          <div className="p-4 pb-[calc(1rem+env(safe-area-inset-bottom,0px))] bg-stone-900 border-t border-stone-800 shrink-0">
            <button
              type="button"
              onClick={() => setExpandedMobile(false)}
              className="w-full min-h-[48px] rounded-xl bg-[#EA1D2C] text-white text-sm font-bold"
            >
              Confirmar ponto selecionado
            </button>
          </div>
        )}
      </div>

      <p className="text-[11px] text-stone-500 dark:text-stone-400 font-mono tabular-nums">
        Toque no mapa ou arraste o pino vermelho para ajustar ({markerPos.lat.toFixed(5)},{' '}
        {markerPos.lng.toFixed(5)})
        {typeof radiusKm === 'number' && radiusKm > 0
          ? ` · Raio desenhado: ${radiusKm} km`
          : ''}
        .
      </p>
    </div>
  );
}

export function AddressMapPicker(props: AddressMapPickerProps) {
  const apiKey = import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined;
  const [quotaError, setQuotaError] = useState(false);

  useEffect(() => {
    const onQuota = () => setQuotaError(true);
    window.addEventListener('gmp-quota-exceeded', onQuota);
    return () => window.removeEventListener('gmp-quota-exceeded', onQuota);
  }, []);

  if (!apiKey || quotaError) {
    const lat = props.lat ?? DEFAULT_CENTER.lat;
    const lng = props.lng ?? DEFAULT_CENTER.lng;
    return (
      <div className="p-4 rounded-2xl border border-amber-200 dark:border-amber-900 bg-amber-50/70 dark:bg-amber-950/30 space-y-3">
        <p className="text-xs font-semibold text-amber-800 dark:text-amber-300">
          {quotaError
            ? 'Limite temporário do mapa atingido. Você pode ajustar as coordenadas manualmente ou seguir com o CEP.'
            : 'Chave do Google Maps não configurada neste ambiente.'}
        </p>
        {typeof props.radiusKm === 'number' && props.radiusKm > 0 && (
          <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs">
            <span className="font-bold text-[#EA1D2C]">
              Círculo de cobertura configurado: {props.radiusKm} km
            </span>
            <span className="font-mono text-[11px] text-stone-600 dark:text-stone-300">
              Centro ({lat.toFixed(4)}, {lng.toFixed(4)})
            </span>
          </div>
        )}
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-[11px] font-semibold mb-1">Latitude</label>
            <input
              type="number"
              inputMode="decimal"
              step="0.0001"
              value={lat}
              onChange={(e) =>
                props.onChangePosition({ lat: Number(e.target.value), lng })
              }
              className="w-full px-3 py-2 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 text-xs font-mono"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold mb-1">Longitude</label>
            <input
              type="number"
              inputMode="decimal"
              step="0.0001"
              value={lng}
              onChange={(e) =>
                props.onChangePosition({ lat, lng: Number(e.target.value) })
              }
              className="w-full px-3 py-2 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 text-xs font-mono"
            />
          </div>
        </div>
      </div>
    );
  }

  return (
    <APIProvider apiKey={apiKey} libraries={['places', 'marker']}>
      <MapPickerInner {...props} />
    </APIProvider>
  );
}
