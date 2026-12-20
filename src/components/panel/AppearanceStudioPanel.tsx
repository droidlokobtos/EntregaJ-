import React, { useEffect, useMemo, useRef, useState } from 'react';
import { QRCodeCanvas } from 'qrcode.react';
import { collection, doc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Code2,
  Download,
  Eye,
  Monitor,
  Palette,
  Plus,
  Printer,
  RotateCcw,
  Save,
  Smartphone,
  Sparkles,
  Trash2,
  Upload,
  Wand2,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { db } from '../../lib/firebase';
import {
  auditThemeContrast,
  buildThemeCssVariables,
  DEFAULT_STORE_THEME,
  ensureGoogleFontLoaded,
  extractPaletteFromLogo,
  GOOGLE_FONT_OPTIONS,
  resolveSafeStoreTheme,
  sanitizeStoreCustomCss,
  STORE_THEME_PRESETS,
} from '../../lib/themeEngine';
import {
  Store,
  StoreSectionKey,
  StoreTheme,
  StoreThemeFont,
} from '../../types/domain';

interface AppearanceStudioPanelProps {
  store: Store;
  onStoreUpdated?: () => Promise<void>;
}

const SECTION_LABELS: Record<StoreSectionKey, string> = {
  banners: 'Banners / Carrossel',
  highlights: 'Destaques / Badges',
  bestsellers: 'Mais pedidos',
  promotions: 'Promoções automáticas',
  menu: 'Cardápio por categorias',
  reviews: 'Avaliações e sobre a loja',
};

export function AppearanceStudioPanel({ store, onStoreUpdated }: AppearanceStudioPanelProps) {
  const { firebaseUser, profile, isMaster } = useAuth();
  const qrCanvasWrapRef = useRef<HTMLDivElement | null>(null);

  const publishedTheme = useMemo(() => resolveSafeStoreTheme(store.theme).theme, [store.theme]);
  const hasSavedDraft = Boolean(store.themeDraft);

  const [draft, setDraft] = useState<StoreTheme>(() =>
    resolveSafeStoreTheme(store.themeDraft || store.theme).theme
  );
  const [editorTab, setEditorTab] = useState<
    'presets' | 'identity' | 'colors' | 'layout' | 'css' | 'qrcode'
  >('presets');
  const [previewDevice, setPreviewDevice] = useState<'mobile' | 'desktop'>('mobile');
  const [mobilePane, setMobilePane] = useState<'edit' | 'preview'>('edit');
  const [newBannerUrl, setNewBannerUrl] = useState('');
  const [newBadgeText, setNewBadgeText] = useState('');
  const [extractingPalette, setExtractingPalette] = useState(false);
  const [saving, setSaving] = useState<'draft' | 'publish' | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    ensureGoogleFontLoaded(draft.headingFont || draft.fontFamily || 'Plus Jakarta Sans');
    ensureGoogleFontLoaded(draft.bodyFont || draft.fontFamily || 'Inter');
  }, [draft.headingFont, draft.bodyFont, draft.fontFamily]);

  const canUseCustomCss = true;

  const contrastItems = useMemo(() => auditThemeContrast(draft), [draft]);
  const contrastWarnings = useMemo(
    () => contrastItems.filter((item) => !item.passesAA),
    [contrastItems]
  );
  const cssSanitizeResult = useMemo(
    () => sanitizeStoreCustomCss(draft.customCss || ''),
    [draft.customCss]
  );

  const previewVars = useMemo(() => buildThemeCssVariables(draft), [draft]);
  const publicStoreUrl = `${window.location.origin}/r/${store.slug}`;

  const updateField = <K extends keyof StoreTheme>(key: K, value: StoreTheme[K]) => {
    setDraft((prev) => ({ ...prev, [key]: value }));
  };

  const handleApplyPreset = (presetId: string) => {
    const found = STORE_THEME_PRESETS.find((p) => p.id === presetId);
    if (!found) return;
    setDraft((prev) =>
      resolveSafeStoreTheme({
        ...prev,
        ...found.theme,
        presetId: found.id,
        logoUrl: prev.logoUrl,
        bannerUrl: prev.bannerUrl,
        bannerCarouselUrls: prev.bannerCarouselUrls,
        displayName: prev.displayName,
        slogan: prev.slogan,
        welcomeMessage: prev.welcomeMessage,
        socialLinks: prev.socialLinks,
        aboutText: prev.aboutText,
      }).theme
    );
    setFeedback({ type: 'ok', text: `Preset "${found.name}" aplicado no rascunho!` });
  };

  const handleAutoPalette = async () => {
    if (!draft.logoUrl) {
      setFeedback({ type: 'err', text: 'Informe primeiro a URL do logo na aba Identidade.' });
      return;
    }
    setExtractingPalette(true);
    setFeedback(null);
    try {
      const palette = await extractPaletteFromLogo(draft.logoUrl);
      if (!palette) {
        setFeedback({
          type: 'err',
          text: 'Não foi possível ler os pixels desta URL de logo (restrição CORS). Escolha as cores manualmente.',
        });
        return;
      }
      setDraft((prev) => ({
        ...prev,
        primaryColor: palette.primaryColor,
        secondaryColor: palette.secondaryColor,
        accentColor: palette.accentColor,
      }));
      setFeedback({ type: 'ok', text: 'Paleta sugerida automaticamente a partir do logo!' });
    } catch {
      setFeedback({
        type: 'err',
        text: 'Não foi possível ler os pixels desta URL de logo (restrição CORS). Escolha as cores manualmente.',
      });
    } finally {
      setExtractingPalette(false);
    }
  };

  const moveSection = (idx: number, dir: -1 | 1) => {
    const order = [...(draft.sectionOrder || DEFAULT_STORE_THEME.sectionOrder!)];
    const target = idx + dir;
    if (target < 0 || target >= order.length) return;
    [order[idx], order[target]] = [order[target], order[idx]];
    updateField('sectionOrder', order);
  };

  const handleSaveDraft = async () => {
    if (!firebaseUser) return;
    setSaving('draft');
    setFeedback(null);
    try {
      const sanitizedTheme: StoreTheme = {
        ...resolveSafeStoreTheme(draft).theme,
        customCss: canUseCustomCss ? cssSanitizeResult.safeCss : '',
        updatedAt: Date.now(),
      };
      await updateDoc(doc(db, 'stores', store.id), {
        themeDraft: sanitizedTheme,
        updatedAt: serverTimestamp(),
      });
      await onStoreUpdated?.();
      setFeedback({
        type: 'ok',
        text: 'Rascunho salvo! A loja pública só mudará quando você clicar em "Publicar".',
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Erro ao salvar rascunho.',
      });
    } finally {
      setSaving(null);
    }
  };

  const handlePublish = async () => {
    if (!firebaseUser) return;
    setSaving('publish');
    setFeedback(null);
    try {
      const nextVersion = (publishedTheme.version || 1) + 1;
      const publishedPayload: StoreTheme = {
        ...resolveSafeStoreTheme(draft).theme,
        version: nextVersion,
        customCss: canUseCustomCss ? cssSanitizeResult.safeCss : '',
        updatedAt: Date.now(),
      };
      await updateDoc(doc(db, 'stores', store.id), {
        theme: publishedPayload,
        themeDraft: null,
        updatedAt: serverTimestamp(),
      });
      const logRef = doc(collection(db, 'auditLogs'));
      await setDoc(logRef, {
        id: logRef.id,
        actorUid: firebaseUser.uid,
        actorName: profile?.displayName || firebaseUser.email || 'Loja',
        storeId: store.id,
        action: 'STORE_THEME_PUBLISHED',
        targetPath: `stores/${store.id}`,
        details: `Tema da loja publicado (versão v${nextVersion}${publishedPayload.presetId ? ` · preset ${publishedPayload.presetId}` : ''})`,
        createdAt: serverTimestamp(),
      });
      await onStoreUpdated?.();
      setDraft(publishedPayload);
      setFeedback({
        type: 'ok',
        text: `Aparência publicada (v${nextVersion})! Já está ativa em /r/${store.slug}.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Erro ao publicar tema.',
      });
    } finally {
      setSaving(null);
    }
  };

  const handleDiscardDraft = async () => {
    setDraft(publishedTheme);
    if (hasSavedDraft && firebaseUser) {
      await updateDoc(doc(db, 'stores', store.id), {
        themeDraft: null,
        updatedAt: serverTimestamp(),
      }).catch(() => {});
      await onStoreUpdated?.();
    }
    setFeedback({ type: 'ok', text: 'Rascunho descartado. Editor voltou à versão publicada.' });
  };

  const handleResetDefault = () => {
    setDraft({
      ...DEFAULT_STORE_THEME,
      logoUrl: draft.logoUrl,
      bannerUrl: draft.bannerUrl,
      displayName: store.name,
    });
    setFeedback({ type: 'ok', text: 'Tema restaurado para o padrão no rascunho. Clique em Publicar para aplicar.' });
  };

  const handleDownloadQrPng = () => {
    const canvas = qrCanvasWrapRef.current?.querySelector('canvas');
    if (!canvas) return;
    const pngUrl = canvas.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = pngUrl;
    a.download = `qrcode-${store.slug}.png`;
    a.click();
  };

  const isDarkPreview = draft.colorMode === 'dark' || draft.darkMode;

  return (
    <div className="space-y-5">
      {/* Top Action Bar */}
      <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-xs font-semibold text-[#EA1D2C] flex items-center gap-1.5">
            <Palette className="w-4 h-4" />
            Estúdio Visual da Loja · v{publishedTheme.version || 1}
            {hasSavedDraft && (
              <span className="px-2 py-0.5 rounded-md bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-300 text-[10px] font-bold">
                Rascunho salvo
              </span>
            )}
          </p>
          <h2 className="font-display text-xl font-extrabold">
            Personalização visual de /r/{store.slug}
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleResetDefault}
            className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-xl border border-stone-200 dark:border-stone-700 text-xs font-semibold"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Padrão
          </button>
          <button
            type="button"
            onClick={() => void handleDiscardDraft()}
            className="px-3 py-2 min-h-[40px] rounded-xl border border-stone-200 dark:border-stone-700 text-xs font-semibold"
          >
            Descartar
          </button>
          <button
            type="button"
            disabled={saving !== null}
            onClick={() => void handleSaveDraft()}
            className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-xl bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 text-xs font-bold disabled:opacity-50"
          >
            <Save className="w-3.5 h-3.5" />
            {saving === 'draft' ? 'Salvando...' : 'Salvar rascunho'}
          </button>
          <button
            type="button"
            disabled={saving !== null}
            onClick={() => void handlePublish()}
            className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-xl bg-[#EA1D2C] text-white text-xs font-bold hover:bg-red-700 disabled:opacity-50"
          >
            <Upload className="w-3.5 h-3.5" />
            {saving === 'publish' ? 'Publicando...' : 'Publicar'}
          </button>
        </div>
      </div>

      {feedback && (
        <div
          className={`p-3.5 rounded-2xl border text-xs font-semibold ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
              : 'bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-800 text-red-700 dark:text-red-300'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* Mobile-only Editor / Live Preview Switcher */}
      <div className="md:hidden grid grid-cols-2 gap-1.5 bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 p-1.5 rounded-2xl">
        <button
          type="button"
          onClick={() => setMobilePane('edit')}
          className={`min-h-[44px] rounded-xl text-xs font-bold transition-colors ${
            mobilePane === 'edit'
              ? 'bg-[#EA1D2C] text-white'
              : 'text-stone-600 dark:text-stone-300'
          }`}
        >
          Editar tema
        </button>
        <button
          type="button"
          onClick={() => setMobilePane('preview')}
          className={`min-h-[44px] rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors ${
            mobilePane === 'preview'
              ? 'bg-[#EA1D2C] text-white'
              : 'text-stone-600 dark:text-stone-300'
          }`}
        >
          <Eye className="w-4 h-4" />
          Prévia ao vivo
        </button>
      </div>

      {/* Side-by-Side Editor & Live Preview */}
      <div className="grid xl:grid-cols-[1fr_400px] gap-6 items-start">
        {/* LEFT: EDITOR CONTROLS */}
        <div
          className={`bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-5 max-md:p-4 space-y-5 ${
            mobilePane !== 'edit' ? 'max-md:hidden' : ''
          }`}
        >
          {/* Sub-navigation */}
          <div className="flex flex-wrap max-md:flex-nowrap max-md:overflow-x-auto max-md:no-scrollbar gap-1.5 border-b border-stone-200 dark:border-stone-800 pb-3">
            {(
              [
                { id: 'presets', label: 'Presets' },
                { id: 'identity', label: 'Identidade & Banners' },
                { id: 'colors', label: 'Cores & Fontes' },
                { id: 'layout', label: 'Layout & Seções' },
                { id: 'css', label: 'CSS Avançado' },
                { id: 'qrcode', label: 'QR Code & Cartaz' },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setEditorTab(t.id)}
                className={`px-3 py-2 min-h-[38px] max-md:min-h-[44px] rounded-xl text-xs font-bold whitespace-nowrap shrink-0 transition-colors ${
                  editorTab === t.id
                    ? 'bg-[#EA1D2C] text-white'
                    : 'bg-stone-100 dark:bg-stone-800 text-stone-700 dark:text-stone-300'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          {/* TAB 1: PRESETS */}
          {editorTab === 'presets' && (
            <div className="space-y-3">
              <p className="text-xs text-stone-500">
                Aplique um tema completo com 1 clique e personalize depois como preferir:
              </p>
              <div className="grid sm:grid-cols-2 gap-3">
                {STORE_THEME_PRESETS.map((preset) => {
                  const selected = draft.presetId === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => handleApplyPreset(preset.id)}
                      className={`p-4 rounded-2xl border text-left space-y-2.5 transition-all ${
                        selected
                          ? 'border-[#EA1D2C] ring-2 ring-red-500/20'
                          : 'border-stone-200 dark:border-stone-700 hover:border-stone-400'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-display text-sm font-extrabold">{preset.name}</span>
                        <div className="flex items-center gap-1">
                          <span
                            className="w-4 h-4 rounded-full border border-black/10"
                            style={{ backgroundColor: preset.theme.primaryColor }}
                          />
                          <span
                            className="w-4 h-4 rounded-full border border-black/10"
                            style={{ backgroundColor: preset.theme.secondaryColor }}
                          />
                          <span
                            className="w-4 h-4 rounded-full border border-black/10"
                            style={{ backgroundColor: preset.theme.accentColor }}
                          />
                        </div>
                      </div>
                      <p className="text-[11px] text-stone-500">{preset.description}</p>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* TAB 2: IDENTITY & BANNERS */}
          {editorTab === 'identity' && (
            <div className="space-y-4 text-xs">
              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold mb-1">Nome de exibição</label>
                  <input
                    type="text"
                    value={draft.displayName || store.name}
                    onChange={(e) => updateField('displayName', e.target.value)}
                    className="w-full px-3 py-2.5 min-h-[42px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Slogan curto</label>
                  <input
                    type="text"
                    value={draft.slogan || ''}
                    onChange={(e) => updateField('slogan', e.target.value)}
                    placeholder="Ex.: Smash na brasa todo dia"
                    className="w-full px-3 py-2.5 min-h-[42px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950"
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold mb-1">Mensagem de boas-vindas</label>
                <input
                  type="text"
                  value={draft.welcomeMessage || ''}
                  onChange={(e) => updateField('welcomeMessage', e.target.value)}
                  placeholder="Ex.: Entrega rápida em até 35 min!"
                  className="w-full px-3 py-2.5 min-h-[42px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950"
                />
              </div>

              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold mb-1">URL do Logo</label>
                  <input
                    type="url"
                    value={draft.logoUrl || ''}
                    onChange={(e) => updateField('logoUrl', e.target.value)}
                    placeholder="https://..."
                    className="w-full px-3 py-2.5 min-h-[42px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">URL do Favicon</label>
                  <input
                    type="url"
                    value={draft.faviconUrl || ''}
                    onChange={(e) => updateField('faviconUrl', e.target.value)}
                    placeholder="https://..."
                    className="w-full px-3 py-2.5 min-h-[42px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold mb-1">URL da Capa principal</label>
                <input
                  type="url"
                  value={draft.bannerUrl || ''}
                  onChange={(e) => updateField('bannerUrl', e.target.value)}
                  placeholder="https://..."
                  className="w-full px-3 py-2.5 min-h-[42px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 font-mono"
                />
              </div>

              {/* Banner Carousel */}
              <div className="p-3.5 rounded-2xl bg-stone-50 dark:bg-stone-800/50 border border-stone-200 dark:border-stone-700 space-y-2.5">
                <p className="font-bold">Carrossel de banners promocionais</p>
                <div className="flex gap-2">
                  <input
                    type="url"
                    value={newBannerUrl}
                    onChange={(e) => setNewBannerUrl(e.target.value)}
                    placeholder="https://... (adicionar slide)"
                    className="flex-1 px-3 py-2 rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 font-mono"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (!newBannerUrl.trim()) return;
                      updateField('bannerCarouselUrls', [
                        ...(draft.bannerCarouselUrls || []),
                        newBannerUrl.trim(),
                      ]);
                      setNewBannerUrl('');
                    }}
                    className="px-3 py-2 rounded-xl bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 font-bold inline-flex items-center gap-1"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Adicionar
                  </button>
                </div>
                {(draft.bannerCarouselUrls || []).map((url, idx) => (
                  <div key={`${url}-${idx}`} className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="font-mono truncate">{url}</span>
                    <button
                      type="button"
                      onClick={() =>
                        updateField(
                          'bannerCarouselUrls',
                          (draft.bannerCarouselUrls || []).filter((_, i) => i !== idx)
                        )
                      }
                      className="text-red-600 p-1"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>

              {/* Badges */}
              <div className="space-y-2">
                <label className="block font-semibold">Selos / Diferenciais da loja</label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={newBadgeText}
                    onChange={(e) => setNewBadgeText(e.target.value)}
                    placeholder="Ex.: 100% Artesanal, Entrega Própria"
                    className="flex-1 px-3 py-2 rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (!newBadgeText.trim()) return;
                      updateField('badges', [...(draft.badges || []), newBadgeText.trim().slice(0, 40)]);
                      setNewBadgeText('');
                    }}
                    className="px-3 py-2 rounded-xl bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 font-bold"
                  >
                    Adicionar
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {(draft.badges || []).map((b, idx) => (
                    <span
                      key={`${b}-${idx}`}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-stone-100 dark:bg-stone-800 font-semibold"
                    >
                      {b}
                      <button
                        type="button"
                        onClick={() =>
                          updateField(
                            'badges',
                            (draft.badges || []).filter((_, i) => i !== idx)
                          )
                        }
                        className="text-stone-500 hover:text-red-600"
                      >
                        ×
                      </button>
                    </span>
                  ))}
                </div>
              </div>

              {/* Footer / About & Social Links */}
              <div>
                <label className="block font-semibold mb-1">Texto “Sobre a loja” (rodapé)</label>
                <textarea
                  rows={2}
                  value={draft.aboutText || ''}
                  onChange={(e) => updateField('aboutText', e.target.value)}
                  placeholder="Conte sua história, ingredientes ou diferenciais..."
                  className="w-full p-3 rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950"
                />
              </div>

              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold mb-1">Instagram (@ ou URL)</label>
                  <input
                    type="text"
                    value={draft.socialLinks?.instagram || ''}
                    onChange={(e) =>
                      updateField('socialLinks', {
                        ...draft.socialLinks,
                        instagram: e.target.value,
                      })
                    }
                    placeholder="https://instagram.com/sualoja"
                    className="w-full px-3 py-2 rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Site / TikTok</label>
                  <input
                    type="text"
                    value={draft.socialLinks?.website || ''}
                    onChange={(e) =>
                      updateField('socialLinks', {
                        ...draft.socialLinks,
                        website: e.target.value,
                      })
                    }
                    placeholder="https://..."
                    className="w-full px-3 py-2 rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950"
                  />
                </div>
              </div>
            </div>
          )}

          {/* TAB 3: COLORS & TYPOGRAPHY */}
          {editorTab === 'colors' && (
            <div className="space-y-5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-bold">Paleta de cores</p>
                <button
                  type="button"
                  disabled={extractingPalette}
                  onClick={() => void handleAutoPalette()}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-stone-200 dark:border-stone-700 font-bold hover:bg-stone-50 dark:hover:bg-stone-800"
                >
                  <Wand2 className="w-3.5 h-3.5 text-[#EA1D2C]" />
                  {extractingPalette ? 'Analisando logo...' : 'Sugerir cores pelo logo'}
                </button>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                {(
                  [
                    { key: 'primaryColor', label: 'Cor primária' },
                    { key: 'secondaryColor', label: 'Cor secundária' },
                    { key: 'accentColor', label: 'Cor de destaque' },
                    { key: 'backgroundColor', label: 'Fundo da página' },
                    { key: 'surfaceColor', label: 'Fundo dos cards' },
                    { key: 'textColor', label: 'Cor do texto' },
                  ] as { key: keyof StoreTheme; label: string }[]
                ).map((c) => (
                  <label
                    key={c.key}
                    className="p-2.5 rounded-xl border border-stone-200 dark:border-stone-700 flex items-center gap-2.5 cursor-pointer"
                  >
                    <input
                      type="color"
                      value={String(draft[c.key] || '#EA1D2C')}
                      onChange={(e) => updateField(c.key, e.target.value as never)}
                      className="w-8 h-8 rounded-lg border-0 bg-transparent cursor-pointer"
                    />
                    <div className="min-w-0">
                      <span className="block font-semibold truncate">{c.label}</span>
                      <span className="font-mono text-[10px] text-stone-500 uppercase">
                        {String(draft[c.key] || '')}
                      </span>
                    </div>
                  </label>
                ))}
              </div>

              {/* Live WCAG Contrast Audit */}
              <div
                className={`p-4 rounded-2xl border space-y-1.5 ${
                  contrastWarnings.length === 0
                    ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
                    : 'bg-amber-50 dark:bg-amber-950/30 border-amber-300 dark:border-amber-800 text-amber-900 dark:text-amber-200'
                }`}
              >
                <p className="font-bold flex items-center gap-1.5">
                  {contrastWarnings.length === 0 ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 text-amber-600" />
                  )}
                  Auditoria de acessibilidade (WCAG AA)
                </p>
                <div className="flex flex-wrap gap-3 font-mono text-[11px]">
                  {contrastItems.map((item) => (
                    <span key={item.label}>
                      {item.label}: {item.ratio}:1 {item.passesAA ? '✓' : '⚠'}
                    </span>
                  ))}
                </div>
                {contrastWarnings.map((w) => (
                  <p key={w.label} className="text-[11px] font-semibold">
                    • Contraste baixo em "{w.label}" ({w.ratio}:1 — recomendado ≥ 4.5:1)
                  </p>
                ))}
              </div>

              {/* Typography */}
              <div className="grid sm:grid-cols-3 gap-3 pt-2 border-t border-stone-200 dark:border-stone-800">
                <div>
                  <label className="block font-semibold mb-1">Fonte dos títulos</label>
                  <select
                    value={draft.headingFont || 'Plus Jakarta Sans'}
                    onChange={(e) => updateField('headingFont', e.target.value as StoreThemeFont)}
                    className="w-full px-3 py-2.5 min-h-[42px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950"
                  >
                    {GOOGLE_FONT_OPTIONS.map((font) => (
                      <option key={font} value={font}>
                        {font}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold mb-1">Fonte do corpo</label>
                  <select
                    value={draft.bodyFont || 'Inter'}
                    onChange={(e) => {
                      const f = e.target.value as StoreThemeFont;
                      updateField('bodyFont', f);
                      updateField('fontFamily', f);
                    }}
                    className="w-full px-3 py-2.5 min-h-[42px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950"
                  >
                    {GOOGLE_FONT_OPTIONS.map((font) => (
                      <option key={font} value={font}>
                        {font}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold mb-1">Tamanho base</label>
                  <select
                    value={draft.baseFontSize || 'md'}
                    onChange={(e) => updateField('baseFontSize', e.target.value as 'sm' | 'md' | 'lg')}
                    className="w-full px-3 py-2.5 min-h-[42px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950"
                  >
                    <option value="sm">Compacto (14px)</option>
                    <option value="md">Padrão (15px)</option>
                    <option value="lg">Ampliado (17px)</option>
                  </select>
                </div>
              </div>
            </div>
          )}

          {/* TAB 4: LAYOUT & SECTIONS */}
          {editorTab === 'layout' && (
            <div className="space-y-4 text-xs">
              <div className="grid sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold mb-1">Modo de cor</label>
                  <select
                    value={draft.colorMode || 'light'}
                    onChange={(e) => {
                      const val = e.target.value as 'light' | 'dark' | 'auto';
                      updateField('colorMode', val);
                      updateField('darkMode', val === 'dark');
                    }}
                    className="w-full px-3 py-2.5 min-h-[42px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950"
                  >
                    <option value="light">Claro</option>
                    <option value="dark">Escuro</option>
                    <option value="auto">Automático (sistema)</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold mb-1">Layout do cardápio</label>
                  <select
                    value={draft.menuLayout || 'grid'}
                    onChange={(e) =>
                      updateField('menuLayout', e.target.value as 'grid' | 'list' | 'large_cards')
                    }
                    className="w-full px-3 py-2.5 min-h-[42px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950"
                  >
                    <option value="grid">Grade (2 colunas)</option>
                    <option value="list">Lista compacta</option>
                    <option value="large_cards">Cards grandes com destaque</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold mb-1">Estilo dos cards</label>
                  <select
                    value={draft.cardStyle || 'bordered'}
                    onChange={(e) =>
                      updateField(
                        'cardStyle',
                        e.target.value as 'bordered' | 'elevated' | 'minimal'
                      )
                    }
                    className="w-full px-3 py-2.5 min-h-[42px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950"
                  >
                    <option value="bordered">Com borda</option>
                    <option value="elevated">Elevado (sombra)</option>
                    <option value="minimal">Minimalista (linhas)</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold mb-1">Arredondamento</label>
                  <select
                    value={draft.borderRadius || 'lg'}
                    onChange={(e) =>
                      updateField(
                        'borderRadius',
                        e.target.value as 'none' | 'sm' | 'md' | 'lg' | 'full'
                      )
                    }
                    className="w-full px-3 py-2.5 min-h-[42px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950"
                  >
                    <option value="none">Reto (0px)</option>
                    <option value="sm">Suave (8px)</option>
                    <option value="md">Médio (14px)</option>
                    <option value="lg">Arredondado (20px)</option>
                    <option value="full">Extra (28px)</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold mb-1">Estilo dos botões</label>
                  <select
                    value={draft.buttonStyle || 'rounded'}
                    onChange={(e) =>
                      updateField('buttonStyle', e.target.value as 'rounded' | 'pill' | 'sharp')
                    }
                    className="w-full px-3 py-2.5 min-h-[42px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950"
                  >
                    <option value="rounded">Arredondado</option>
                    <option value="pill">Cápsula (Pill)</option>
                    <option value="sharp">Reto (Editorial)</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold mb-1">Navegação de categorias</label>
                  <select
                    value={draft.categoryNavStyle || 'sticky_tabs'}
                    onChange={(e) =>
                      updateField(
                        'categoryNavStyle',
                        e.target.value as 'sticky_tabs' | 'sections'
                      )
                    }
                    className="w-full px-3 py-2.5 min-h-[42px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950"
                  >
                    <option value="sticky_tabs">Abas fixas no topo</option>
                    <option value="sections">Seções contínuas</option>
                  </select>
                </div>
              </div>

              <label className="inline-flex items-center gap-2 font-semibold cursor-pointer">
                <input
                  type="checkbox"
                  checked={draft.showProductPhotos !== false}
                  onChange={(e) => updateField('showProductPhotos', e.target.checked)}
                  className="w-4 h-4 accent-[#EA1D2C]"
                />
                Exibir fotos dos produtos no cardápio
              </label>

              {/* Reorder Home Sections */}
              <div className="space-y-2 pt-2 border-t border-stone-200 dark:border-stone-800">
                <p className="font-bold">Ordem das seções na loja pública</p>
                <div className="space-y-1.5">
                  {(draft.sectionOrder || DEFAULT_STORE_THEME.sectionOrder!).map((sec, idx, arr) => (
                    <div
                      key={sec}
                      className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-stone-50 dark:bg-stone-800/50 border border-stone-200 dark:border-stone-700"
                    >
                      <span className="font-semibold">
                        {idx + 1}. {SECTION_LABELS[sec] || sec}
                      </span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => moveSection(idx, -1)}
                          className="p-1.5 rounded-lg border border-stone-200 dark:border-stone-700 disabled:opacity-30"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === arr.length - 1}
                          onClick={() => moveSection(idx, 1)}
                          className="p-1.5 rounded-lg border border-stone-200 dark:border-stone-700 disabled:opacity-30"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* TAB 5: SANITIZED CUSTOM CSS */}
          {editorTab === 'css' && (
            <div className="space-y-3 text-xs">
              <p className="text-stone-500 flex items-center gap-1.5">
                <Code2 className="w-4 h-4 text-[#EA1D2C]" />
                Escopo restrito à vitrine da loja. Regras perigosas (@import, url(), script, seletores de checkout) são removidas automaticamente.
              </p>
              <textarea
                rows={7}
                value={draft.customCss || ''}
                onChange={(e) => updateField('customCss', e.target.value)}
                placeholder={`.store-hero-title { letter-spacing: -0.02em; }`}
                className="w-full p-3.5 rounded-xl border border-stone-200 dark:border-stone-700 bg-stone-950 text-emerald-300 font-mono text-xs"
              />
              {cssSanitizeResult.blockedPatterns.length > 0 && (
                <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-800 text-amber-900 dark:text-amber-200">
                  Padrões bloqueados pelo sanitizador:{' '}
                  <strong>{cssSanitizeResult.blockedPatterns.join(', ')}</strong>
                </div>
              )}
            </div>
          )}

          {/* TAB 6: QR CODE & PRINTABLE POSTER */}
          {editorTab === 'qrcode' && (
            <div className="space-y-4 text-xs">
              <p className="text-stone-500">
                Baixe o QR Code em alta resolução (PNG) ou imprima um cartaz A4/mesa personalizado com as cores da sua loja.
              </p>
              <div className="flex flex-col sm:flex-row items-center gap-6 p-5 rounded-2xl border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-800/40">
                <div
                  ref={qrCanvasWrapRef}
                  className="p-4 bg-white rounded-2xl border-4 shrink-0"
                  style={{ borderColor: draft.primaryColor }}
                >
                  <QRCodeCanvas
                    value={publicStoreUrl}
                    size={180}
                    level="H"
                    fgColor={draft.secondaryColor || '#1C1917'}
                  />
                </div>
                <div className="space-y-3 flex-1">
                  <h4 className="font-display text-lg font-extrabold">
                    {draft.displayName || store.name}
                  </h4>
                  <p className="text-stone-500">
                    {draft.slogan || 'Aponte a câmera e peça direto pelo nosso cardápio digital!'}
                  </p>
                  <p className="font-mono text-[11px] break-all">{publicStoreUrl}</p>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={handleDownloadQrPng}
                      className="inline-flex items-center gap-1.5 px-4 py-2.5 min-h-[42px] rounded-xl bg-[#EA1D2C] text-white font-bold"
                    >
                      <Download className="w-4 h-4" />
                      Baixar QR em PNG
                    </button>
                    <button
                      type="button"
                      onClick={() => window.print()}
                      className="inline-flex items-center gap-1.5 px-4 py-2.5 min-h-[42px] rounded-xl border border-stone-300 dark:border-stone-600 font-bold"
                    >
                      <Printer className="w-4 h-4" />
                      Imprimir cartaz (PDF)
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* RIGHT: LIVE INTERACTIVE PREVIEW */}
        <div
          className={`bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-4 space-y-3 xl:sticky xl:top-20 ${
            mobilePane !== 'preview' ? 'max-md:hidden' : ''
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold flex items-center gap-1.5">
              <Eye className="w-4 h-4 text-[#EA1D2C]" />
              Prévia ao vivo
            </span>
            <div className="flex gap-1">
              <button
                type="button"
                onClick={() => setPreviewDevice('mobile')}
                className={`p-1.5 rounded-lg ${
                  previewDevice === 'mobile' ? 'bg-stone-900 text-white dark:bg-stone-100 dark:text-stone-900' : 'text-stone-400'
                }`}
                title="Prévia mobile"
              >
                <Smartphone className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setPreviewDevice('desktop')}
                className={`p-1.5 rounded-lg ${
                  previewDevice === 'desktop' ? 'bg-stone-900 text-white dark:bg-stone-100 dark:text-stone-900' : 'text-stone-400'
                }`}
                title="Prévia desktop"
              >
                <Monitor className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div
            style={{
              ...previewVars,
              backgroundColor: draft.backgroundColor,
              color: draft.textColor,
              fontFamily: `'${draft.bodyFont || 'Inter'}', sans-serif`,
            }}
            className={`mx-auto rounded-2xl border border-stone-300 dark:border-stone-700 overflow-hidden transition-all ${
              previewDevice === 'mobile' ? 'max-w-[340px]' : 'w-full'
            } ${isDarkPreview ? 'dark' : ''}`}
          >
            {/* Mini Hero */}
            <div
              className="h-28 relative flex items-end p-3.5 text-white"
              style={{
                backgroundColor: draft.secondaryColor,
                backgroundImage: draft.bannerUrl ? `url(${draft.bannerUrl})` : undefined,
                backgroundSize: 'cover',
                backgroundPosition: 'center',
              }}
            >
              <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/30 to-transparent" />
              <div className="relative flex items-end gap-2.5">
                {draft.logoUrl && (
                  <img
                    src={draft.logoUrl}
                    alt="Logo"
                    className="w-10 h-10 rounded-xl object-cover bg-white border border-white/80"
                  />
                )}
                <div>
                  <p
                    className="font-extrabold text-sm leading-tight"
                    style={{ fontFamily: `'${draft.headingFont || 'Plus Jakarta Sans'}', sans-serif` }}
                  >
                    {draft.displayName || store.name}
                  </p>
                  <p className="text-[10px] opacity-90">
                    {draft.slogan || draft.welcomeMessage || 'Aberta agora · 25-40 min'}
                  </p>
                </div>
              </div>
            </div>

            {/* Mini Body */}
            <div className="p-3.5 space-y-3">
              {(draft.badges || []).length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {draft.badges!.slice(0, 3).map((b, i) => (
                    <span
                      key={i}
                      className="px-2 py-0.5 text-[10px] font-bold rounded-full"
                      style={{
                        backgroundColor: `${draft.accentColor}22`,
                        color: draft.accentColor,
                      }}
                    >
                      {b}
                    </span>
                  ))}
                </div>
              )}

              <div className="flex gap-1.5 overflow-hidden">
                {['Destaques', 'Burgers', 'Bebidas'].map((cat, idx) => (
                  <span
                    key={cat}
                    className="px-2.5 py-1 text-[10px] font-bold"
                    style={{
                      borderRadius: 'var(--store-radius)',
                      backgroundColor: idx === 0 ? draft.primaryColor : draft.surfaceColor,
                      color: idx === 0 ? '#FFFFFF' : draft.textColor,
                    }}
                  >
                    {cat}
                  </span>
                ))}
              </div>

              <div
                className={
                  draft.menuLayout === 'list' ? 'space-y-2' : 'grid grid-cols-2 gap-2'
                }
              >
                {[
                  { name: 'Combo Especial', price: 'R$ 34,90' },
                  { name: 'Clássico da Casa', price: 'R$ 26,50' },
                ].map((item) => (
                  <div
                    key={item.name}
                    className="p-2.5 border border-black/10 space-y-1"
                    style={{
                      backgroundColor: draft.surfaceColor,
                      borderRadius: 'var(--store-radius)',
                      boxShadow: 'var(--store-shadow)',
                    }}
                  >
                    {draft.showProductPhotos !== false && (
                      <div className="h-12 rounded-lg bg-black/10 flex items-center justify-center text-[10px] opacity-60">
                        Foto
                      </div>
                    )}
                    <p
                      className="text-xs font-bold truncate"
                      style={{ fontFamily: `'${draft.headingFont || 'Plus Jakarta Sans'}', sans-serif` }}
                    >
                      {item.name}
                    </p>
                    <p className="text-[11px] font-mono font-extrabold" style={{ color: draft.primaryColor }}>
                      {item.price}
                    </p>
                  </div>
                ))}
              </div>

              <div
                className="py-2 px-3 text-center text-[11px] font-extrabold text-white flex items-center justify-center gap-1.5"
                style={{
                  backgroundColor: draft.primaryColor,
                  color: draft.buttonTextColor || '#FFFFFF',
                  borderRadius: 'var(--store-btn-radius)',
                }}
              >
                <Sparkles className="w-3.5 h-3.5" />
                Ver sacola · R$ 34,90
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
