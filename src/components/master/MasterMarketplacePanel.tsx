import React, { useState } from 'react';
import {
  CheckCircle2,
  Globe2,
  Image as ImageIcon,
  MapPin,
  Plus,
  Save,
  Star,
  Tag,
  Trash2,
} from 'lucide-react';
import { savePlatformGlobalConfig } from '../../lib/platformMasterService';
import {
  MarketplaceBanner,
  PlatformGlobalConfig,
  Store,
} from '../../types/domain';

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
  const [draft, setDraft] = useState<PlatformGlobalConfig>(config);
  const [newBannerTitle, setNewBannerTitle] = useState('');
  const [newBannerSubtitle, setNewBannerSubtitle] = useState('');
  const [newBannerImage, setNewBannerImage] = useState('');
  const [newBannerLink, setNewBannerLink] = useState('/');
  const [newCity, setNewCity] = useState('');
  const [newCategory, setNewCategory] = useState('');
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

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

  const handleAddCity = () => {
    const clean = newCity.trim();
    if (!clean || draft.servedCities.includes(clean)) return;
    setDraft((prev) => ({ ...prev, servedCities: [...prev.servedCities, clean] }));
    setNewCity('');
  };

  const handleRemoveCity = (city: string) => {
    setDraft((prev) => ({
      ...prev,
      servedCities: prev.servedCities.filter((c) => c !== city),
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
      setFeedback('Configurações do Marketplace publicadas com sucesso.');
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
            Curadoria do Marketplace
          </h2>
          <p className="text-xs text-stone-500">
            Gerencie banners promocionais, lojas em destaque, cidades atendidas, categorias e ordenação padrão da vitrine inicial.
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
          className="grid sm:grid-cols-2 lg:grid-cols-5 gap-3 p-4 rounded-2xl bg-stone-50 dark:bg-stone-950/50 border border-stone-200 dark:border-stone-800 text-xs"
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
          <button
            type="submit"
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 min-h-[40px] rounded-xl bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 font-bold"
          >
            <Plus className="w-4 h-4" />
            Adicionar banner
          </button>
        </form>

        {draft.marketplaceBanners.length === 0 ? (
          <p className="text-xs text-stone-500">Nenhum banner configurado.</p>
        ) : (
          <div className="grid sm:grid-cols-2 gap-3">
            {draft.marketplaceBanners.map((b) => (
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
                    {b.linkUrl || '/'}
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
            ))}
          </div>
        )}
      </section>

      {/* Featured Stores & Sorting */}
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
            Marque as lojas que aparecem com selo de destaque e prioridade no topo da vitrine.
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
                        {s.category} · /r/{s.slug} {blocked ? '· (Inativa/Bloqueada)' : ''}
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

        {/* Served Cities & Categories */}
        <section className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-6 space-y-5">
          <div className="space-y-3">
            <h3 className="font-display text-base font-bold flex items-center gap-2">
              <MapPin className="w-4 h-4 text-[#EA1D2C]" />
              Cidades Atendidas ({draft.servedCities.length})
            </h3>
            <div className="flex gap-2">
              <input
                type="text"
                value={newCity}
                onChange={(e) => setNewCity(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddCity();
                  }
                }}
                placeholder="Ex.: Belo Horizonte"
                className="flex-1 px-3 py-2 min-h-[40px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-xs"
              />
              <button
                type="button"
                onClick={handleAddCity}
                className="px-4 py-2 min-h-[40px] rounded-xl bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 text-xs font-bold"
              >
                Incluir
              </button>
            </div>
            <div className="flex flex-wrap gap-2">
              {draft.servedCities.map((city) => (
                <span
                  key={city}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-800 text-xs font-medium"
                >
                  {city}
                  <button
                    type="button"
                    aria-label={`Remover ${city}`}
                    onClick={() => handleRemoveCity(city)}
                    className="text-stone-400 hover:text-red-600 font-bold"
                  >
                    ×
                  </button>
                </span>
              ))}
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
    </div>
  );
}
