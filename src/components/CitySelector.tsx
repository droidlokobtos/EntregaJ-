import React, { useEffect, useMemo, useState } from 'react';
import { AlertCircle, Check, LocateFixed, MapPin, Plus, Search, X } from 'lucide-react';
import {
  CityCatalogItem,
  findCityById,
  formatCityLabel,
  normalizeCityText,
  platformCityToCatalogItem,
  searchCities,
} from '../lib/cities';
import { isIbgeCatalogLoaded, loadIbgeCatalog } from '../lib/ibgeCatalog';
import { PlatformCity } from '../types/domain';

interface CitySelectorModalProps {
  open: boolean;
  onClose: () => void;
  selectedCity: CityCatalogItem;
  onSelectCity: (city: CityCatalogItem) => void;
  activeCityIds?: string[];
  platformCities?: PlatformCity[];
  onUseGeolocation?: () => Promise<CityCatalogItem | null>;
  geoBusy?: boolean;
  geoError?: string;
  onClearGeoError?: () => void;
}

export function CitySelectorModal({
  open,
  onClose,
  selectedCity,
  onSelectCity,
  activeCityIds,
  platformCities,
  onUseGeolocation,
  geoBusy,
  geoError,
  onClearGeoError,
}: CitySelectorModalProps) {
  const [queryText, setQueryText] = useState('');
  const [catalogLoaded, setCatalogLoaded] = useState<boolean>(() => isIbgeCatalogLoaded());

  useEffect(() => {
    if (!open) return;
    let active = true;
    void loadIbgeCatalog({ refreshFromApi: true }).then(() => {
      if (active) setCatalogLoaded(true);
    });
    return () => {
      active = false;
    };
  }, [open]);

  const platformCityMap = useMemo(() => {
    const map = new Map<string, PlatformCity>();
    (platformCities || []).forEach((c) => map.set(c.cityId, c));
    return map;
  }, [platformCities]);

  const activeCities = useMemo(() => {
    if (platformCities && platformCities.length > 0) {
      return platformCities
        .filter((c) => c.status === 'ATIVA')
        .map(platformCityToCatalogItem);
    }
    if (!activeCityIds || activeCityIds.length === 0) return [];
    return activeCityIds
      .map((id) => findCityById(id))
      .filter((c): c is CityCatalogItem => Boolean(c));
  }, [activeCityIds, platformCities, catalogLoaded]);

  const results = useMemo(() => {
    // Depend on catalogLoaded so results refresh immediately when full 5,571-city bundle loads
    void catalogLoaded;
    const ibge = searchCities(queryText, 40, {
      activeCityIds,
      platformCities,
    });
    const seen = new Set(ibge.map((c) => c.cityId));
    const q = normalizeCityText(queryText);
    const extras: CityCatalogItem[] = [];
    (platformCities || []).forEach((pc) => {
      if (seen.has(pc.cityId)) return;
      const hay = normalizeCityText(`${pc.name} ${pc.state} ${pc.cityId}`);
      if (!q || hay.includes(q)) {
        extras.push(platformCityToCatalogItem(pc));
      }
    });
    return [...extras, ...ibge];
  }, [queryText, activeCityIds, platformCities, catalogLoaded]);

  if (!open) return null;

  const handleClose = () => {
    onClearGeoError?.();
    onClose();
  };

  const handlePick = (city: CityCatalogItem) => {
    onClearGeoError?.();
    onSelectCity(city);
    setQueryText('');
    onClose();
  };

  const handleLocate = async () => {
    if (!onUseGeolocation) return;
    const found = await onUseGeolocation();
    if (found) {
      setQueryText('');
      onClose();
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-end md:items-center justify-center p-0 md:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Escolher cidade"
      data-testid="city-selector-modal"
    >
      <div className="bg-white dark:bg-stone-900 w-full md:max-w-lg rounded-t-3xl md:rounded-3xl border border-stone-200 dark:border-stone-800 shadow-2xl max-h-[88dvh] flex flex-col overflow-hidden pb-safe">
        {/* Subtle bottom-sheet handle on mobile */}
        <div className="md:hidden pt-2.5 pb-1 flex justify-center">
          <span className="w-10 h-1 rounded-full bg-stone-300 dark:bg-stone-700" />
        </div>

        <div className="px-5 py-3.5 md:py-4 border-b border-stone-200 dark:border-stone-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#EA1D2C]/10 text-[#EA1D2C] flex items-center justify-center shrink-0">
              <MapPin className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="font-display text-base font-extrabold truncate">
                Em qual cidade você está?
              </h2>
              <p className="text-xs text-stone-500 dark:text-stone-400 truncate">
                Busque qualquer um dos 5.570 municípios do Brasil (IBGE).
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Fechar seletor de cidade"
            className="w-10 h-10 min-h-[44px] min-w-[44px] rounded-xl hover:bg-stone-100 dark:hover:bg-stone-800 flex items-center justify-center shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3 border-b border-stone-100 dark:border-stone-800">
          {onUseGeolocation && (
            <button
              type="button"
              disabled={geoBusy}
              onClick={() => void handleLocate()}
              data-testid="city-modal-geolocate-btn"
              className="w-full min-h-[48px] px-4 py-2.5 rounded-xl bg-[#EA1D2C]/8 hover:bg-[#EA1D2C]/14 border border-[#EA1D2C]/30 text-left flex items-center gap-3 transition-colors disabled:opacity-60"
            >
              <div className="w-8 h-8 rounded-lg bg-[#EA1D2C] text-white flex items-center justify-center shrink-0">
                <LocateFixed className="w-4 h-4" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-xs sm:text-sm font-bold text-stone-900 dark:text-white">
                  {geoBusy ? 'Identificando seu município...' : 'Usar minha localização'}
                </p>
                <p className="text-[11px] text-stone-600 dark:text-stone-400 truncate">
                  Identifica o município exato onde você está agora
                </p>
              </div>
            </button>
          )}

          {geoError && (
            <div
              data-testid="city-geo-error"
              role="alert"
              className="text-xs text-amber-800 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 rounded-xl px-3.5 py-2.5 flex items-start gap-2"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
              <span className="leading-relaxed">{geoError}</span>
            </div>
          )}

          <div className="relative">
            <Search className="w-4 h-4 text-stone-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              autoFocus
              value={queryText}
              onChange={(e) => setQueryText(e.target.value)}
              placeholder="Buscar município, UF ou código IBGE (ex.: Barretos SP, 3505500)..."
              data-testid="city-search-input"
              className="w-full pl-10 pr-4 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-950 text-sm focus:outline-none focus:ring-2 focus:ring-[#EA1D2C]/30"
            />
          </div>
        </div>

        <div className="overflow-y-auto p-4 space-y-4 flex-1">
          {!queryText.trim() && activeCities.length > 0 && (
            <div className="space-y-2">
              <p className="text-[11px] font-bold uppercase tracking-wider text-stone-500">
                Cidades ativas no EntregaJá
              </p>
              <div className="flex flex-wrap gap-2">
                {activeCities.map((c) => {
                  const isCurrent = c.cityId === selectedCity.cityId;
                  return (
                    <button
                      key={c.cityId}
                      type="button"
                      onClick={() => handlePick(c)}
                      data-testid={`city-quick-${c.cityId}`}
                      className={`px-3 py-2 min-h-[40px] rounded-xl text-xs font-bold border transition-colors inline-flex items-center gap-1.5 ${
                        isCurrent
                          ? 'bg-[#EA1D2C] text-white border-[#EA1D2C]'
                          : 'bg-stone-50 dark:bg-stone-800 border-stone-200 dark:border-stone-700 hover:border-stone-400'
                      }`}
                    >
                      <MapPin className="w-3.5 h-3.5" />
                      {formatCityLabel(c)}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="space-y-1.5">
            <p className="text-[11px] font-bold uppercase tracking-wider text-stone-500">
              {queryText.trim()
                ? `Resultados (${results.length})`
                : 'Todos os municípios do Brasil (IBGE)'}
            </p>
            {results.length === 0 ? (
              <p className="text-xs text-stone-500 py-6 text-center">
                Nenhum município encontrado para "{queryText}". Tente buscar pelo nome e UF (ex.: Barretos SP) ou código IBGE de 7 dígitos.
              </p>
            ) : (
              <div className="divide-y divide-stone-100 dark:divide-stone-800 border border-stone-200 dark:border-stone-800 rounded-2xl overflow-hidden">
                {results.map((c) => {
                  const isCurrent = c.cityId === selectedCity.cityId;
                  const platformDoc = platformCityMap.get(c.cityId);
                  const isReleased = platformDoc
                    ? platformDoc.status === 'ATIVA'
                    : platformCityMap.size > 0
                      ? false
                      : !activeCityIds || activeCityIds.length === 0 || activeCityIds.includes(c.cityId);
                  const statusLabel = isReleased
                    ? 'Disponível agora'
                    : platformDoc?.status === 'INATIVA'
                      ? 'Indisponível no momento · Lista de espera'
                      : 'Em breve · Lista de espera';
                  return (
                    <button
                      key={c.cityId}
                      type="button"
                      onClick={() => handlePick(c)}
                      data-testid={`city-option-${c.cityId}`}
                      className={`w-full px-4 py-3 min-h-[48px] text-left flex items-center justify-between gap-3 transition-colors ${
                        isCurrent
                          ? 'bg-[#EA1D2C]/5 text-[#EA1D2C]'
                          : 'hover:bg-stone-50 dark:hover:bg-stone-800/70'
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-bold truncate">{formatCityLabel(c)}</p>
                        <p
                          className={`text-[11px] flex items-center gap-2 ${
                            isReleased
                              ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                              : 'text-stone-500'
                          }`}
                        >
                          <span>{statusLabel}</span>
                          <span className="font-mono text-[10px] opacity-70">IBGE {c.cityId}</span>
                        </p>
                      </div>
                      {isCurrent && <Check className="w-4 h-4 shrink-0" />}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

interface CityPickerFieldProps {
  label?: string;
  cityId?: string;
  valueCityId?: string;
  onChange?: (city: CityCatalogItem) => void;
  onSelect?: (city: CityCatalogItem) => void;
  required?: boolean;
  placeholder?: string;
  /** When supplied, strictly restricts selection to these Master-managed active cities (no free text). */
  onlyActiveCities?: PlatformCity[];
  disabled?: boolean;
}

export function CityPickerField({
  label = 'Cidade e Estado (IBGE)',
  cityId,
  valueCityId,
  onChange,
  onSelect,
  required,
  placeholder = 'Buscar município (ex.: Barretos SP, 3505500)...',
  onlyActiveCities,
  disabled,
}: CityPickerFieldProps) {
  const [catalogLoaded, setCatalogLoaded] = useState<boolean>(() => isIbgeCatalogLoaded());
  const effectiveCityId = cityId ?? valueCityId;

  useEffect(() => {
    if (onlyActiveCities) return;
    let active = true;
    void loadIbgeCatalog().then(() => {
      if (active) setCatalogLoaded(true);
    });
    return () => {
      active = false;
    };
  }, [onlyActiveCities]);

  const handleChoose = (c: CityCatalogItem) => {
    onChange?.(c);
    onSelect?.(c);
  };

  const restrictedCatalog = useMemo<CityCatalogItem[] | null>(() => {
    if (!onlyActiveCities) return null;
    return onlyActiveCities
      .filter((c) => c.status === 'ATIVA')
      .map(platformCityToCatalogItem);
  }, [onlyActiveCities]);

  const current = useMemo(() => {
    void catalogLoaded;
    if (restrictedCatalog) {
      return restrictedCatalog.find((c) => c.cityId === effectiveCityId) || findCityById(effectiveCityId);
    }
    return findCityById(effectiveCityId);
  }, [restrictedCatalog, effectiveCityId, catalogLoaded]);

  const [searchText, setSearchText] = useState('');
  const [openList, setOpenList] = useState(false);

  const matches = useMemo(() => {
    void catalogLoaded;
    if (restrictedCatalog) {
      const q = normalizeCityText(searchText);
      if (!q) return restrictedCatalog;
      return restrictedCatalog.filter((c) =>
        normalizeCityText(`${c.city} ${c.state} ${c.cityId}`).includes(q)
      );
    }
    return searchCities(searchText, 15);
  }, [restrictedCatalog, searchText, catalogLoaded]);

  return (
    <div className="space-y-1.5 relative">
      {label && (
        <label className="block text-xs font-semibold">
          {label} {required ? '*' : ''}
        </label>
      )}
      <div className="relative">
        <MapPin className="w-4 h-4 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="text"
          disabled={disabled}
          value={openList ? searchText : current ? formatCityLabel(current) : searchText}
          onFocus={() => {
            if (disabled) return;
            setSearchText('');
            setOpenList(true);
          }}
          onBlur={() => {
            window.setTimeout(() => setOpenList(false), 180);
          }}
          onChange={(e) => {
            setSearchText(e.target.value);
            setOpenList(true);
          }}
          placeholder={
            restrictedCatalog
              ? 'Selecione uma cidade ativa na plataforma...'
              : placeholder
          }
          className="w-full pl-9 pr-3.5 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-sm disabled:opacity-60"
        />
      </div>
      {restrictedCatalog && restrictedCatalog.length === 0 && (
        <p className="text-[11px] text-amber-700 dark:text-amber-300">
          Nenhuma cidade ativa cadastrada pelo Master no momento.
        </p>
      )}
      {openList && !disabled && (
        <div className="absolute left-0 right-0 top-full mt-1 z-30 bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-700 rounded-xl shadow-xl max-h-56 overflow-y-auto divide-y divide-stone-100 dark:divide-stone-800">
          {matches.length === 0 ? (
            <p className="p-3 text-xs text-stone-500">
              {restrictedCatalog
                ? 'Nenhuma cidade ativa corresponde à busca.'
                : 'Nenhum município encontrado.'}
            </p>
          ) : (
            matches.map((c) => (
              <button
                key={c.cityId}
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  handleChoose(c);
                  setSearchText('');
                  setOpenList(false);
                }}
                className="w-full px-3.5 py-2.5 text-left text-xs font-semibold hover:bg-stone-50 dark:hover:bg-stone-800 flex items-center justify-between gap-2"
              >
                <span>{formatCityLabel(c)}</span>
                <span className="font-mono text-[10px] text-stone-400">IBGE {c.cityId}</span>
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}

interface ServedCitiesEditorProps {
  primaryCityId?: string;
  servedCityIds: string[];
  onChange: (nextIds: string[]) => void;
  /** Restricts neighbor selection strictly to Master-managed active cities. */
  onlyActiveCities?: PlatformCity[];
  disabled?: boolean;
}

export function ServedCitiesEditor({
  primaryCityId,
  servedCityIds,
  onChange,
  onlyActiveCities,
  disabled,
}: ServedCitiesEditorProps) {
  const [searchText, setSearchText] = useState('');
  const [openList, setOpenList] = useState(false);
  const [catalogLoaded, setCatalogLoaded] = useState<boolean>(() => isIbgeCatalogLoaded());

  useEffect(() => {
    if (onlyActiveCities) return;
    let active = true;
    void loadIbgeCatalog().then(() => {
      if (active) setCatalogLoaded(true);
    });
    return () => {
      active = false;
    };
  }, [onlyActiveCities]);

  const normalizedIds = useMemo(() => {
    const set = new Set<string>(servedCityIds);
    if (primaryCityId) set.add(primaryCityId);
    return Array.from(set);
  }, [primaryCityId, servedCityIds]);

  const activeCatalog = useMemo<CityCatalogItem[] | null>(() => {
    if (!onlyActiveCities) return null;
    return onlyActiveCities
      .filter((c) => c.status === 'ATIVA')
      .map(platformCityToCatalogItem);
  }, [onlyActiveCities]);

  const matches = useMemo(() => {
    void catalogLoaded;
    if (activeCatalog) {
      const q = normalizeCityText(searchText);
      return activeCatalog
        .filter((c) => !normalizedIds.includes(c.cityId))
        .filter((c) => !q || normalizeCityText(`${c.city} ${c.state} ${c.cityId}`).includes(q));
    }
    return searchCities(searchText, 12).filter((c) => !normalizedIds.includes(c.cityId));
  }, [activeCatalog, searchText, normalizedIds, catalogLoaded]);

  const handleAdd = (city: CityCatalogItem) => {
    if (disabled) return;
    const next = Array.from(new Set([...normalizedIds, city.cityId]));
    onChange(next);
    setSearchText('');
    setOpenList(false);
  };

  const handleRemove = (id: string) => {
    if (disabled || id === primaryCityId) return;
    onChange(normalizedIds.filter((c) => c !== id));
  };

  return (
    <div className="space-y-2">
      <label className="block text-xs font-semibold">
        Cidades atendidas (opcional: inclua cidades ativas vizinhas)
      </label>
      <div className="flex flex-wrap gap-2">
        {normalizedIds.map((id) => {
          const item =
            activeCatalog?.find((c) => c.cityId === id) || findCityById(id);
          const isPrimary = id === primaryCityId;
          return (
            <span
              key={id}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-semibold border ${
                isPrimary
                  ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
                  : 'bg-stone-100 dark:bg-stone-800 border-stone-200 dark:border-stone-700'
              }`}
            >
              {item ? formatCityLabel(item) : id}
              {isPrimary ? (
                <span className="text-[10px] uppercase font-bold opacity-80">(sede)</span>
              ) : !disabled ? (
                <button
                  type="button"
                  onClick={() => handleRemove(id)}
                  aria-label={`Remover ${item?.city || id}`}
                  className="hover:text-red-600"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              ) : null}
            </span>
          );
        })}
      </div>

      {!disabled && (
        <div className="relative">
          <Plus className="w-4 h-4 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchText}
            onFocus={() => setOpenList(true)}
            onBlur={() => window.setTimeout(() => setOpenList(false), 180)}
            onChange={(e) => {
              setSearchText(e.target.value);
              setOpenList(true);
            }}
            placeholder={
              activeCatalog
                ? 'Adicionar outra cidade ativa atendida...'
                : 'Adicionar cidade vizinha atendida (ex.: Guarulhos, Osasco)...'
            }
            className="w-full pl-9 pr-3.5 py-2 min-h-[42px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-xs"
          />
          {openList && matches.length > 0 && (
            <div className="absolute left-0 right-0 top-full mt-1 z-30 bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-700 rounded-xl shadow-xl max-h-48 overflow-y-auto divide-y divide-stone-100 dark:divide-stone-800">
              {matches.map((c) => (
                <button
                  key={c.cityId}
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    handleAdd(c);
                  }}
                  className="w-full px-3.5 py-2.5 text-left text-xs font-semibold hover:bg-stone-50 dark:hover:bg-stone-800 flex items-center justify-between"
                >
                  <span>{formatCityLabel(c)}</span>
                  <span className="text-[10px] font-mono text-stone-400">+ Adicionar</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
