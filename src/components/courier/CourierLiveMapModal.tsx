import React, { useEffect, useState } from 'react';
import { AdvancedMarker, APIProvider, Map, Pin } from '@vis.gl/react-google-maps';
import { Bike, ExternalLink, MapPin, Navigation, Store as StoreIcon, X } from 'lucide-react';
import { OrderPrivateCustomer, Store } from '../../types/domain';

interface CourierLiveMapModalProps {
  open: boolean;
  onClose: () => void;
  store?: Store | null;
  customerPrivate?: OrderPrivateCustomer | null;
  courierLat?: number;
  courierLng?: number;
  onSimulateGpsStep: (lat: number, lng: number) => Promise<void>;
}

export function CourierLiveMapModal({
  open,
  onClose,
  store,
  customerPrivate,
  courierLat,
  courierLng,
  onSimulateGpsStep,
}: CourierLiveMapModalProps) {
  const apiKey = import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined;
  const [quotaError, setQuotaError] = useState(false);
  const [simStep, setSimStep] = useState(0);
  const [simBusy, setSimBusy] = useState(false);

  useEffect(() => {
    const onQuota = () => setQuotaError(true);
    window.addEventListener('gmp-quota-exceeded', onQuota);
    return () => window.removeEventListener('gmp-quota-exceeded', onQuota);
  }, []);

  if (!open) return null;

  const storeLat = store?.lat ?? -23.5614;
  const storeLng = store?.lng ?? -46.6558;
  const custLat = customerPrivate?.address?.lat ?? storeLat + 0.012;
  const custLng = customerPrivate?.address?.lng ?? storeLng + 0.011;

  const activeCourierLat = courierLat ?? storeLat + 0.002;
  const activeCourierLng = courierLng ?? storeLng + 0.002;

  const addressText = customerPrivate?.address
    ? `${customerPrivate.address.street}, ${customerPrivate.address.number}, ${customerPrivate.address.neighborhood}, ${customerPrivate.address.city}`
    : '';

  const googleMapsUrl =
    typeof customerPrivate?.address?.lat === 'number' &&
    typeof customerPrivate?.address?.lng === 'number'
      ? `https://www.google.com/maps/dir/?api=1&destination=${customerPrivate.address.lat},${customerPrivate.address.lng}`
      : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(addressText || store?.address || '')}`;

  const wazeUrl =
    typeof customerPrivate?.address?.lat === 'number' &&
    typeof customerPrivate?.address?.lng === 'number'
      ? `https://waze.com/ul?ll=${customerPrivate.address.lat},${customerPrivate.address.lng}&navigate=yes`
      : `https://waze.com/ul?q=${encodeURIComponent(addressText || store?.address || '')}&navigate=yes`;

  const handleSimulateMove = async () => {
    setSimBusy(true);
    try {
      const nextStep = (simStep + 1) % 6;
      const ratio = nextStep / 5;
      const nextLat = storeLat + (custLat - storeLat) * ratio;
      const nextLng = storeLng + (custLng - storeLng) * ratio;
      setSimStep(nextStep);
      await onSimulateGpsStep(nextLat, nextLng);
    } finally {
      setSimBusy(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Mapa da entrega"
      className="fixed inset-0 z-50 bg-stone-950/80 backdrop-blur-xs flex items-end sm:items-center justify-center p-3 sm:p-6 max-md:p-0"
    >
      <div className="w-full max-w-lg bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl max-md:rounded-b-none max-md:max-h-[94dvh] max-md:overflow-y-auto max-md:pb-[calc(1rem+env(safe-area-inset-bottom,0px))] overflow-hidden shadow-2xl">
        <div className="md:hidden pt-2.5 pb-1 flex justify-center">
          <div className="w-11 h-1.5 rounded-full bg-stone-300 dark:bg-stone-700" />
        </div>
        <div className="px-5 max-md:px-4 py-3.5 border-b border-stone-200 dark:border-stone-800 flex items-center justify-between">
          <h3 className="font-display text-base font-bold flex items-center gap-2">
            <Navigation className="w-4 h-4 text-[#EA1D2C]" />
            Rota da Entrega
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar mapa"
            className="w-10 h-10 max-md:w-11 max-md:h-11 rounded-xl hover:bg-stone-100 dark:hover:bg-stone-800 flex items-center justify-center"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-4 space-y-3">
          {apiKey && !quotaError ? (
            <div className="w-full h-64 max-md:h-[42dvh] rounded-2xl overflow-hidden border border-stone-200 dark:border-stone-700">
              <APIProvider apiKey={apiKey} libraries={['marker']}>
                <Map
                  mapId="DEMO_MAP_ID"
                  defaultCenter={{ lat: activeCourierLat, lng: activeCourierLng }}
                  defaultZoom={14}
                  gestureHandling="greedy"
                  disableDefaultUI
                  internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
                >
                  <AdvancedMarker position={{ lat: storeLat, lng: storeLng }} title="Loja">
                    <Pin background="#D97706" borderColor="#92400E" glyphColor="#FFFFFF" />
                  </AdvancedMarker>
                  <AdvancedMarker position={{ lat: custLat, lng: custLng }} title="Cliente">
                    <Pin background="#EA1D2C" borderColor="#991B1B" glyphColor="#FFFFFF" />
                  </AdvancedMarker>
                  <AdvancedMarker
                    position={{ lat: activeCourierLat, lng: activeCourierLng }}
                    title="Você"
                  >
                    <Pin background="#059669" borderColor="#065F46" glyphColor="#FFFFFF" />
                  </AdvancedMarker>
                </Map>
              </APIProvider>
            </div>
          ) : (
            <div className="p-4 rounded-2xl bg-stone-50 dark:bg-stone-800/70 border border-stone-200 dark:border-stone-700 space-y-2 text-xs">
              <div className="flex items-center gap-2 text-amber-700 dark:text-amber-300 font-semibold">
                <StoreIcon className="w-4 h-4 shrink-0" />
                <span>Coleta: {store?.address || store?.name || 'Loja'}</span>
              </div>
              <div className="flex items-center gap-2 text-[#EA1D2C] font-semibold">
                <MapPin className="w-4 h-4 shrink-0" />
                <span>Destino: {addressText || 'Endereço do cliente'}</span>
              </div>
              <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-300 font-mono">
                <Bike className="w-4 h-4 shrink-0" />
                <span>
                  GPS atual: {activeCourierLat.toFixed(5)}, {activeCourierLng.toFixed(5)}
                </span>
              </div>
            </div>
          )}

          <div className="grid grid-cols-2 gap-2.5">
            <a
              href={googleMapsUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center justify-center gap-2 px-4 py-3 min-h-[48px] rounded-xl bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 text-xs font-bold"
            >
              <ExternalLink className="w-4 h-4" />
              Google Maps
            </a>
            <a
              href={wazeUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center justify-center gap-2 px-4 py-3 min-h-[48px] rounded-xl border border-stone-300 dark:border-stone-700 hover:bg-stone-50 dark:hover:bg-stone-800 text-xs font-bold"
            >
              <Navigation className="w-4 h-4 text-sky-600" />
              Abrir no Waze
            </a>
          </div>

          <button
            type="button"
            disabled={simBusy}
            onClick={handleSimulateMove}
            className="w-full py-2.5 min-h-[44px] rounded-xl border border-dashed border-emerald-400 dark:border-emerald-700 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-200 text-xs font-semibold flex items-center justify-center gap-2"
          >
            <Bike className="w-4 h-4" />
            {simBusy
              ? 'Enviando posição...'
              : 'Simular movimento GPS (Desktop) · +1 passo na rota'}
          </button>
        </div>
      </div>
    </div>
  );
}
