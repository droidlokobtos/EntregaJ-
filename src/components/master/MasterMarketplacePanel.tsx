import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Globe2,
  Image as ImageIcon,
  Inbox,
  MapPin,
  Plus,
  Save,
  Star,
  Tag,
  Trash2,
} from 'lucide-react';
import {
  findCityById,
  formatCityLabel,
  resolveActiveCityIds,
} from '../../lib/cities';
import {
  listCityInterestLeads,
  savePlatformGlobalConfig,
} from '../../lib/platformMasterService';
import {
  CityInterestLead,
  MarketplaceBanner,
  PlatformGlobalConfig,
  Store,
} from '../../types/domain';
import { CityPickerField } from '../CitySelector';

interface MasterMarketplacePanelProps {
  config: PlatformGlobalConfig;
  stores: Store[];
  actorUid: string;
  actorName: string;
  onConfigSaved: (next: PlatformGlobalConfig) => void;
}

export function MasterMarketplacePanel({
  config,
  stores,
  actorUid,
  actorName,
  onConfigSaved,
}: MasterMarketplacePanelProps) {
  const [draft, setDraft] = useState<PlatformGlobalConfig>(() => ({
    ...config,
    activeCityIds: resolveActiveCityIds(config),
  }));
  const [newBannerTitle, setNewBannerTitle] = useState('');
  const [newBannerSubtitle, setNewBannerSubtitle] = useState('');
  const [newBannerImage, setNewBannerImage] = useState('');
  const [newBannerLink, setNewBannerLink] = useState('/');
  const [newBannerCityId, setNewBannerCityId] = useState('');
  const [newCategory, setNewCategory] = useState('');
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [interestLeads, setInterestLeads] = useState<CityInterestLead[]>([]);
  const [loadingLeads, setLoadingLeads] = useState(true);

  useEffect(() => {
    let active = true;
    listCityInterestLeads(200)
      .then((list) => {
        if (active) setInterestLeads(list);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingLeads(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const activeCityIds = draft.activeCityIds || [];

  const leadsSummaryByCity = useMemo(() => {
    const map = new Map<string, { city: string; state: string; count: number }>();
    for (const l of interestLeads) {
      const cur = map.get(l.cityId) || { city: l.city, state: l.state, count: 0 };
      cur.count += 1;
      map.set(l.cityId, cur);
    }
    return Array.from(map.entries()).sort((a, b) => b[1].count - a[1].count);
  }, [interestLeads]);

  const handleAddBanner = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newBannerTitle.trim()) return;
    const banner: MarketplaceBanner = {
      id: `banner_${Date.now()}`,
      title: newBannerTitle.trim(),
      subtitle: newBannerSubtitle.trim() || undefined,
      imageUrl:
        newBannerImage.trim() ||
        'https://images.unsplash.com/photo-1504674900247-0877df9cc836?w=1200&q=80',
      linkUrl: newBannerLink.trim() || '/',
      ...(newBannerCityId ? { cityId: newBannerCityId } : {}),
      active: true,
      sortOrder: draft.marketplaceBanners.length + 1,
    };
    setDraft((prev) => ({
      ...prev,
      marketplaceBanners: [...prev.marketplaceBanners, banner],
    }));
    setNewBannerTitle('');
    setNewBannerSubtitle('');
    setNewBannerImage('');
    setNewBannerLink('/');
    setNewBannerCityId('');
  };

  const handleToggleBanner = (id: string) => {
    setDraft((prev) => ({
      ...prev,
      marketplaceBanners: prev.marketplaceBanners.map((b) =>
        b.id === id ? { ...b, active: !b.active } : b
      ),
    }));
  };

  const handleRemoveBanner = (id: string) => {
    setDraft((prev) => ({
      ...prev,
      marketplaceBanners: prev.marketplaceBanners.filter((b) => b.id !== id),
    }));
  };

  const handleToggleFeaturedStore = (storeId: string) => {
    setDraft((prev) => {
      const exists = prev.featuredStoreIds.includes(storeId);
      return {
        ...prev,
        featuredStoreIds: exists
          ? prev.featuredStoreIds.filter((id) => id !== storeId)
          : [...prev.featuredStoreIds, storeId],
      };
    });
  };

  const handleAddActiveCity = (cityId: string) => {
    if (!cityId || activeCityIds.includes(cityId)) return;
    const nextIds = [...activeCityIds, cityId];
    const nextNames = nextIds
      .map((id) => findCityById(id)?.city)
      .filter((x): x is string => Boolean(x));
    setDraft((prev) => ({
      ...prev,
      activeCityIds: nextIds,
      servedCities: nextNames,
    }));
  };

  const handleRemoveActiveCity = (cityId: string) => {
    const nextIds = activeCityIds.filter((id) => id !== cityId);
    const nextNames = nextIds
      .map((id) => findCityById(id)?.city)
      .filter((x): x is string => Boolean(x));
    setDraft((prev) => ({
      ...prev,
      activeCityIds: nextIds,
      servedCities: nextNames,
    }));
  };

  const handleAddCategory = () => {
    const clean = newCategory.trim();
    if (!clean || draft.marketplaceCategories.includes(clean)) return;
    setDraft((prev) => ({
      ...prev,
      marketplaceCategories: [...prev.marketplaceCategories, clean],
    }));
    setNewCategory('');
  };

  const handleRemoveCategory = (cat: string) => {
    setDraft((prev) => ({
      ...prev,
      marketplaceCategories: prev.marketplaceCategories.filter((c) => c !== cat),
    }));
  };

  const handleSave = async () => {
    setSaving(true);
    setFeedback('');
    setErrorMsg('');
    try {
      await savePlatformGlobalConfig(draft, actorUid, actorName);
      onConfigSaved(draft);
      setFeedback('Configurações do Marketplace e cidades liberadas publicadas com sucesso.');
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Erro ao salvar configurações do Marketplace.'
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-bold flex items-center gap-2">
            <Globe2 className="w-5 h-5 text-[#EA1D2C]" />
            Curadoria do Marketplace & Cidades Liberadas
          </h2>
          <p className="text-xs text-stone-500">
            Controle cidades liberadas (IBGE), banners segmentados por cidade, destaques, categorias e lista de interesse.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void handleSave()}
          disabled={saving}
          className="inline-flex items-center gap-2 px-5 py-2.5 min-h-[44px] rounded-xl bg-[#EA1D2C] text-white text-xs font-bold hover:bg-red-700 disabled:opacity-60"
        >
          <Save className="w-4 h-4" />
          {saving ? 'Salvando...' : 'Publicar no Marketplace'}
        </button>
      </div>

      {feedback && (
        <div className="p-3.5 rounded-2xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/30 text-xs font-semibold text-emerald-800 dark:text-emerald-300 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          {feedback}
        </div>
      )}
      {errorMsg && (
        <div className="p-3.5 rounded-2xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/30 text-xs font-semibold text-red-700 dark:text-red-300">
          {errorMsg}
        </div>
      )}

      {/* Banners CRUD */}
      <section className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-6 space-y-4">
        <h3 className="font-display text-base font-bold flex items-center gap-2">
          <ImageIcon className="w-4 h-4 text-[#EA1D2C]" />
          Banners da Home ({draft.marketplaceBanners.length})
        </h3>

        <form
          onSubmit={handleAddBanner}
          className="grid sm:grid-cols-2 lg:grid-cols-6 gap-3 p-4 rounded-2xl bg-stone-50 dark:bg-stone-950/50 border border-stone-200 dark:border-stone-800 text-xs"
        >
          <input
            type="text"
            required
            value={newBannerTitle}
            onChange={(e) => setNewBannerTitle(e.target.value)}
            placeholder="Título do banner *"
            className="px-3 py-2 min-h-[40px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900"
          />
          <input
            type="text"
            value={newBannerSubtitle}
            onChange={(e) => setNewBannerSubtitle(e.target.value)}
            placeholder="Subtítulo opcional"
            className="px-3 py-2 min-h-[40px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900"
          />
          <input
            type="url"
            value={newBannerImage}
            onChange={(e) => setNewBannerImage(e.target.value)}
            placeholder="URL da imagem (HTTPS)"
            className="px-3 py-2 min-h-[40px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900"
          />
          <input
            type="text"
            value={newBannerLink}
            onChange={(e) => setNewBannerLink(e.target.value)}
            placeholder="Link (/r/slug ou /carteira)"
            className="px-3 py-2 min-h-[40px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 font-mono"
          />
          <select
            aria-label="Cidade do banner"
            value={newBannerCityId}
            onChange={(e) => setNewBannerCityId(e.target.value)}
            className="px-3 py-2 min-h-[40px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900"
          >
            <option value="">Todas as cidades liberadas</option>
            {activeCityIds.map((cid) => {
              const c = findCityById(cid);
              return (
                <option key={cid} value={cid}>
                  {c ? formatCityLabel(c) : cid}
                </option>
              );
            })}
          </select>
          <button
            type="submit"
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 min-h-[40px] rounded-xl bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 font-bold"
          >
            <Plus className="w-4 h-4" />
            Adicionar
          </button>
        </form>

        {draft.marketplaceBanners.length === 0 ? (
          <p className="text-xs text-stone-500">Nenhum banner configurado.</p>
        ) : (
          <div className="grid sm:grid-cols-2 gap-3">
            {draft.marketplaceBanners.map((b) => {
              const targetCity = b.cityId ? findCityById(b.cityId) : undefined;
              return (
                <div
                  key={b.id}
                  className="rounded-2xl border border-stone-200 dark:border-stone-800 overflow-hidden flex flex-col"
                >
                  <div className="relative h-28 bg-stone-200 dark:bg-stone-800">
                    <img
                      src={b.imageUrl}
                      alt={b.title}
                      referrerPolicy="no-referrer"
                      className={`w-full h-full object-cover ${b.active ? '' : 'grayscale opacity-50'}`}
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/20 to-transparent" />
                    <div className="absolute bottom-2.5 left-3 right-3 text-white">
                      <p className="text-sm font-bold truncate">{b.title}</p>
                      {b.subtitle && <p className="text-[11px] text-stone-200 truncate">{b.subtitle}</p>}
                    </div>
                  </div>
                  <div className="p-3 flex items-center justify-between gap-2 text-xs bg-white dark:bg-stone-900">
                    <span className="font-mono text-[11px] text-stone-500 truncate">
                      {b.linkUrl || '/'} {targetCity ? `· ${formatCityLabel(targetCity)}` : '· Global'}
                    </span>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleToggleBanner(b.id)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border ${
                          b.active
                            ? 'border-emerald-300 text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/30'
                            : 'border-stone-300 text-stone-500'
                        }`}
                      >
                        {b.active ? 'Ativo' : 'Pausado'}
                      </button>
                      <button
                        type="button"
                        aria-label="Remover banner"
                        onClick={() => handleRemoveBanner(b.id)}
                        className="p-1.5 rounded-lg text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Featured Stores & Active IBGE Cities */}
      <div className="grid lg:grid-cols-2 gap-6">
        <section className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-6 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-display text-base font-bold flex items-center gap-2">
              <Star className="w-4 h-4 text-amber-500" />
              Lojas em Destaque ({draft.featuredStoreIds.length})
            </h3>
            <select
              aria-label="Ordenação padrão do Marketplace"
              value={draft.marketplaceDefaultSort}
              onChange={(e) =>
                setDraft((prev) => ({
                  ...prev,
                  marketplaceDefaultSort: e.target
                    .value as PlatformGlobalConfig['marketplaceDefaultSort'],
                }))
              }
              className="px-3 py-1.5 rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-xs font-semibold"
            >
              <option value="featured">Padrão: Destaques primeiro</option>
              <option value="rating">Padrão: Melhor avaliação</option>
              <option value="deliveryTime">Padrão: Entrega mais rápida</option>
              <option value="newest">Padrão: Mais recentes</option>
            </select>
          </div>
          <p className="text-xs text-stone-500">
            Marque as lojas em destaque. Elas só aparecem para clientes da mesma cidade atendida.
          </p>
          <div className="space-y-2 max-h-64 overflow-y-auto">
            {stores.map((s) => {
              const checked = draft.featuredStoreIds.includes(s.id);
              const blocked = s.status !== 'active' || s.subscriptionStatus === 'blocked';
              return (
                <label
                  key={s.id}
                  className={`flex items-center justify-between gap-3 p-3 rounded-2xl border cursor-pointer text-xs ${
                    checked
                      ? 'border-amber-400 bg-amber-50/50 dark:bg-amber-950/20'
                      : 'border-stone-200 dark:border-stone-800'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => handleToggleFeaturedStore(s.id)}
                      className="w-4 h-4 accent-[#EA1D2C]"
                    />
                    <div className="min-w-0">
                      <p className="font-bold truncate">{s.name}</p>
                      <p className="text-[11px] text-stone-500">
                        {s.city ? `${s.city}/${s.state || ''}` : 'Sem cidade'} · {s.category} {blocked ? '· (Inativa)' : ''}
                      </p>
                    </div>
                  </div>
                  <span className="font-mono text-[11px] text-amber-600 font-bold shrink-0">
                    ★ {(s.rating ?? 4.8).toFixed(1)}
                  </span>
                </label>
              );
            })}
          </div>
        </section>

        {/* Active IBGE Cities & Categories */}
        <section className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-6 space-y-5">
          <div className="space-y-3">
            <h3 className="font-display text-base font-bold flex items-center gap-2">
              <MapPin className="w-4 h-4 text-[#EA1D2C]" />
              Cidades Ativas / Liberadas ({activeCityIds.length})
            </h3>
            <p className="text-xs text-stone-500">
              Cidades fora desta lista exibem a tela "Ainda não chegamos na sua cidade" com formulário de interesse.
            </p>
            <CityPickerField
              label="Liberar nova cidade (IBGE)"
              placeholder="Buscar cidade para liberar..."
              onSelect={(c) => handleAddActiveCity(c.cityId)}
            />
            <div className="flex flex-wrap gap-2">
              {activeCityIds.map((cityId) => {
                const c = findCityById(cityId);
                return (
                  <span
                    key={cityId}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-800 text-xs font-medium"
                  >
                    {c ? formatCityLabel(c) : cityId}
                    <button
                      type="button"
                      aria-label={`Remover ${c?.city || cityId}`}
                      onClick={() => handleRemoveActiveCity(cityId)}
                      className="text-stone-400 hover:text-red-600 font-bold"
                    >
                      ×
                    </button>
                  </span>
                );
              })}
            </div>
          </div>

          <div className="pt-4 border-t border-stone-200 dark:border-stone-800 space-y-3">
            <h3 className="font-display text-base font-bold flex items-center gap-2">
              <Tag className="w-4 h-4 text-[#EA1D2C]" />
              Categorias do Marketplace ({draft.marketplaceCategories.length})
            </h3>
            <div className="flex gap-2">
              <input
                type="text"
                value={newCategory}
                onChange={(e) => setNewCategory(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddCategory();
                  }
                }}
                placeholder="Ex.: Padaria & Café"
                className="flex-1 px-3 py-2 min-h-[40px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-xs"
              />
              <button
                type="button"
                onClick={handleAddCategory}
                className="px-4 py-2 min-h-[40px] rounded-xl bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 text-xs font-bold"
              >
                Incluir
              </button>
            </div>
            <div className="flex flex-wrap gap-2">
              {draft.marketplaceCategories.map((cat) => (
                <span
                  key={cat}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-800 text-xs font-medium"
                >
                  {cat}
                  <button
                    type="button"
                    aria-label={`Remover ${cat}`}
                    onClick={() => handleRemoveCategory(cat)}
                    className="text-stone-400 hover:text-red-600 font-bold"
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
          </div>
        </section>
      </div>

      {/* City Interest Waitlist Leads */}
      <section className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-display text-base font-bold flex items-center gap-2">
              <Inbox className="w-4 h-4 text-[#EA1D2C]" />
              Lista de Interesse por Cidade ({interestLeads.length})
            </h3>
            <p className="text-xs text-stone-500">
              Clientes que solicitaram a chegada do EntregaJá em cidades ainda sem lojas ativas.
            </p>
          </div>
          {leadsSummaryByCity.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {leadsSummaryByCity.slice(0, 6).map(([cid, info]) => (
                <span
                  key={cid}
                  className="px-2.5 py-1 rounded-lg bg-stone-100 dark:bg-stone-800 text-[11px] font-bold"
                >
                  {info.city} - {info.state}: {info.count}
                </span>
              ))}
            </div>
          )}
        </div>

        {loadingLeads ? (
          <div className="h-20 rounded-2xl bg-stone-100 dark:bg-stone-800 animate-pulse" />
        ) : interestLeads.length === 0 ? (
          <p className="text-xs text-stone-500">
            Nenhum pedido de expansão de cidade registrado até o momento.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-stone-200 dark:border-stone-800 text-stone-500">
                  <th className="py-2 pr-3 font-semibold">Cidade / UF</th>
                  <th className="py-2 pr-3 font-semibold">Nome</th>
                  <th className="py-2 pr-3 font-semibold">Contato</th>
                  <th className="py-2 font-semibold text-right">Ação</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100 dark:divide-stone-800">
                {interestLeads.slice(0, 40).map((lead) => (
                  <tr key={lead.id}>
                    <td className="py-2.5 pr-3 font-bold">
                      {lead.city} - {lead.state}
                    </td>
                    <td className="py-2.5 pr-3">{lead.name}</td>
                    <td className="py-2.5 pr-3 font-mono">{lead.contact}</td>
                    <td className="py-2.5 text-right">
                      {!activeCityIds.includes(lead.cityId) ? (
                        <button
                          type="button"
                          onClick={() => handleAddActiveCity(lead.cityId)}
                          className="text-[11px] font-bold text-[#EA1D2C] hover:underline"
                        >
                          + Liberar cidade
                        </button>
                      ) : (
                        <span className="text-[11px] text-emerald-600 font-semibold">
                          Liberada
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
