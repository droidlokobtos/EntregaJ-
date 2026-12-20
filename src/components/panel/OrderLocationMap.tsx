import { useEffect, useState } from 'react';
import { AdvancedMarker, APIProvider, Map, Pin } from '@vis.gl/react-google-maps';
import { ExternalLink, MapPin, Maximize2, X } from 'lucide-react';
import { OrderAddressSnapshot } from '../../types/domain';

interface OrderLocationMapProps {
  address?: OrderAddressSnapshot;
  deliverySummary?: string;
}

export function OrderLocationMap({ address, deliverySummary }: OrderLocationMapProps) {
  const apiKey = import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined;
  const [quotaError, setQuotaError] = useState(false);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    const onQuota = () => setQuotaError(true);
    window.addEventListener('gmp-quota-exceeded', onQuota);
    return () => window.removeEventListener('gmp-quota-exceeded', onQuota);
  }, []);

  const hasCoords = typeof address?.lat === 'number' && typeof address?.lng === 'number';
  const queryString = hasCoords
    ? `${address!.lat},${address!.lng}`
    : address
      ? `${address.street}, ${address.number}, ${address.neighborhood}, ${address.city} - ${address.state}`
      : deliverySummary || '';

  const mapsUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(queryString)}`;

  return (
    <div className="space-y-2">
      {hasCoords && apiKey && !quotaError ? (
        <>
          <div className="relative w-full h-44 max-md:h-[38dvh] rounded-2xl overflow-hidden border border-stone-200 dark:border-stone-700">
            <APIProvider apiKey={apiKey} libraries={['marker']}>
              <Map
                mapId="DEMO_MAP_ID"
                defaultCenter={{ lat: address!.lat!, lng: address!.lng! }}
                defaultZoom={16}
                gestureHandling="cooperative"
                disableDefaultUI
                internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
              >
                <AdvancedMarker position={{ lat: address!.lat!, lng: address!.lng! }}>
                  <Pin background="#EA1D2C" borderColor="#991B1B" glyphColor="#FFFFFF" />
                </AdvancedMarker>
              </Map>
            </APIProvider>
            <button
              type="button"
              onClick={() => setExpanded(true)}
              aria-label="Expandir mapa em tela cheia"
              className="md:hidden absolute top-2.5 right-2.5 z-10 inline-flex items-center gap-1.5 px-3 min-h-[44px] rounded-xl bg-white/95 dark:bg-stone-900/95 border border-stone-200 dark:border-stone-700 shadow text-xs font-bold text-stone-800 dark:text-stone-100"
            >
              <Maximize2 className="w-3.5 h-3.5" />
              Expandir
            </button>
          </div>

          {expanded && (
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Mapa expandido do endereço"
              className="fixed inset-0 z-[70] bg-stone-950 flex flex-col h-[100dvh]"
            >
              <div className="flex items-center justify-between gap-2 px-4 pt-[calc(0.75rem+env(safe-area-inset-top,0px))] pb-3 bg-stone-900 text-white border-b border-stone-800">
                <span className="text-xs font-bold truncate">
                  {address
                    ? `${address.street}, ${address.number} · ${address.neighborhood}`
                    : deliverySummary || 'Localização do pedido'}
                </span>
                <button
                  type="button"
                  onClick={() => setExpanded(false)}
                  aria-label="Fechar mapa"
                  className="min-h-[44px] min-w-[44px] rounded-xl bg-stone-800 text-white inline-flex items-center justify-center shrink-0"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <div className="flex-1">
                <APIProvider apiKey={apiKey} libraries={['marker']}>
                  <Map
                    mapId="DEMO_MAP_ID"
                    defaultCenter={{ lat: address!.lat!, lng: address!.lng! }}
                    defaultZoom={17}
                    gestureHandling="greedy"
                    disableDefaultUI={false}
                    internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
                  >
                    <AdvancedMarker position={{ lat: address!.lat!, lng: address!.lng! }}>
                      <Pin background="#EA1D2C" borderColor="#991B1B" glyphColor="#FFFFFF" />
                    </AdvancedMarker>
                  </Map>
                </APIProvider>
              </div>
            </div>
          )}
        </>
      ) : (
        <div className="p-3 rounded-2xl bg-stone-50 dark:bg-stone-800/60 border border-stone-200 dark:border-stone-700 flex items-center gap-2.5 text-xs text-stone-600 dark:text-stone-300">
          <MapPin className="w-4 h-4 text-[#EA1D2C] shrink-0" />
          <span className="truncate">
            {address
              ? `${address.street}, ${address.number} · ${address.neighborhood}`
              : deliverySummary || 'Localização sem coordenadas exatas'}
          </span>
        </div>
      )}

      {queryString && (
        <a
          href={mapsUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center justify-center gap-2 w-full px-4 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 hover:bg-stone-50 dark:hover:bg-stone-800 text-xs font-semibold transition-colors"
        >
          <ExternalLink className="w-3.5 h-3.5 text-[#EA1D2C]" />
          Abrir no Google Maps
        </a>
      )}
    </div>
  );
}
