import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ConfirmationResult } from 'firebase/auth';
import { collection, doc, getDoc, serverTimestamp, writeBatch } from 'firebase/firestore';
import {
  Bike,
  Briefcase,
  CheckCircle2,
  Compass,
  LogOut,
  MapPin,
  Moon,
  Phone,
  Plus,
  Shield,
  ShoppingBag,
  Sparkles,
  Store as StoreIcon,
  Sun,
  Ticket,
  UserCheck,
} from 'lucide-react';
import { CityPickerField } from '../components/CitySelector';
import { NotificationSettingsPanel } from '../components/NotificationSettingsPanel';
import { AppVersionFooter } from '../components/PWAManager';
import { useAuth } from '../contexts/AuthContext';
import { useCity } from '../contexts/CityContext';
import { buildServedCityIds } from '../lib/cities';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { formatCentsBRL } from '../lib/money';
import { isDemoToolsEnabled, seedDemoPlatformData } from '../lib/seedData';
import { DAY_MS, DEFAULT_MENSALIDADE_CENTAVOS, DEFAULT_TRIAL_DAYS } from '../lib/subscriptionEngine';
import {
  formatPhoneBR,
  isValidPhoneBR,
  isValidSlug,
  sanitizeText,
  slugifyStoreName,
  toE164Brazil,
} from '../lib/validators';
import { VALIDATION_LIMITS } from '../types/domain';

type AuthTab = 'google' | 'phone' | 'guest';

export function AuthPage() {
  const navigate = useNavigate();
  const {
    authReady,
    firebaseUser,
    profile,
    privateInfo,
    memberships,
    pendingInvites,
    activeStore,
    isMaster,
    hasStoreAccess,
    isApprovedCourier,
    hasAnyManagementRole,
    viewMode,
    setViewMode,
    effectiveRole,
    guestSession,
    isAnonymousGuest,
    darkMode,
    toggleDarkMode,
    signInWithGoogle,
    sendPhoneOtp,
    loginAsGuest,
    logoutGuest,
    signOutUser,
    switchActiveStore,
    claimStaffInvite,
    acceptLgpdConsent,
    refreshSessionData,
  } = useAuth();
  const { selectedCity, setSelectorOpen, activeCities } = useCity();

  const [tab, setTab] = useState<AuthTab>('google');
  const [authError, setAuthError] = useState('');
  const [authBusy, setAuthBusy] = useState(false);

  // Phone SMS state
  const [phoneInput, setPhoneInput] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [otpConfirm, setOtpConfirm] = useState<ConfirmationResult | null>(null);

  // Guest state
  const [guestName, setGuestName] = useState('');
  const [guestPhone, setGuestPhone] = useState('');

  // New Store creation state (only available to authorized owners/masters in staff mode)
  const initialActiveStoreCity =
    activeCities.find((c) => c.cityId === selectedCity.cityId) || activeCities[0];
  const [showCreateStore, setShowCreateStore] = useState(false);
  const [storeName, setStoreName] = useState('');
  const [storeSlug, setStoreSlug] = useState('');
  const [storeCategory, setStoreCategory] = useState('Hambúrgueres');
  const [storeWhatsapp, setStoreWhatsapp] = useState('');
  const [storeCityId, setStoreCityId] = useState(
    initialActiveStoreCity?.cityId || ''
  );
  const [storeCityName, setStoreCityName] = useState(
    initialActiveStoreCity?.name || ''
  );
  const [storeStateUf, setStoreStateUf] = useState(
    initialActiveStoreCity?.state || ''
  );
  const [createMessage, setCreateMessage] = useState('');
  const [seeding, setSeeding] = useState(false);
  const [seedFeedback, setSeedFeedback] = useState('');

  const isPermanentUser = Boolean(firebaseUser && !isAnonymousGuest);
  // STRICT RULE 2: Pure customers and staff in "Modo cliente" NEVER see store/management/master sections
  const showManagementSections = hasAnyManagementRole && viewMode === 'staff';
  const canCreateNewStore =
    showManagementSections &&
    (isMaster || memberships.some((m) => m.role === 'DONO'));

  const handleGoogleLogin = async () => {
    setAuthError('');
    setAuthBusy(true);
    try {
      await signInWithGoogle();
    } catch (error) {
      setAuthError(
        error instanceof Error
          ? error.message
          : 'Não foi possível entrar com sua conta Google.'
      );
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSendOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError('');
    if (!isValidPhoneBR(phoneInput)) {
      setAuthError('Informe um telefone brasileiro válido com DDD.');
      return;
    }
    setAuthBusy(true);
    try {
      const confirmation = await sendPhoneOtp(
        toE164Brazil(phoneInput),
        'recaptcha-container'
      );
      setOtpConfirm(confirmation);
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      if (msg.includes('operation-not-allowed') || msg.includes('auth/')) {
        setAuthError(
          'Login por SMS requer ativação do provedor Telefone no Console do Firebase. Enquanto isso, use o login Google ou Convidado.'
        );
      } else {
        setAuthError(msg);
      }
    } finally {
      setAuthBusy(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!otpConfirm) return;
    setAuthError('');
    setAuthBusy(true);
    try {
      await otpConfirm.confirm(otpCode.trim());
      setOtpConfirm(null);
      setOtpCode('');
    } catch {
      setAuthError('Código SMS inválido ou expirado. Tente novamente.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleGuestSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError('');
    if (guestName.trim().length < 2) {
      setAuthError('Digite seu nome completo.');
      return;
    }
    if (!isValidPhoneBR(guestPhone)) {
      setAuthError('Informe um telefone válido com DDD.');
      return;
    }
    setAuthBusy(true);
    try {
      await loginAsGuest(guestName.trim(), formatPhoneBR(guestPhone));
      navigate('/');
    } catch (error) {
      setAuthError(
        error instanceof Error
          ? error.message
          : 'Não foi possível iniciar a sessão de convidado.'
      );
    } finally {
      setAuthBusy(false);
    }
  };

  const handleCreateStore = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser || !canCreateNewStore) return;
    setCreateMessage('');
    const normalizedSlug = slugifyStoreName(storeSlug || storeName);
    if (!isValidSlug(normalizedSlug)) {
      setCreateMessage('Slug inválido. Use apenas letras minúsculas, números e hífens.');
      return;
    }
    const activeCityDoc = activeCities.find((c) => c.cityId === storeCityId);
    if (!storeCityId || !storeCityName || !storeStateUf || !activeCityDoc) {
      setCreateMessage('Selecione uma cidade ATIVA na plataforma para cadastrar sua loja.');
      return;
    }
    const cleanWhatsapp = storeWhatsapp.replace(/\D/g, '');
    if (cleanWhatsapp.length < 10) {
      setCreateMessage('Informe o WhatsApp do estabelecimento com DDD.');
      return;
    }

    setAuthBusy(true);
    try {
      const slugRef = doc(db, 'storeSlugs', normalizedSlug);
      const slugSnap = await getDoc(slugRef);
      if (slugSnap.exists()) {
        setCreateMessage('Este link /r/' + normalizedSlug + ' já está em uso. Escolha outro.');
        return;
      }

      const storeRef = doc(collection(db, 'stores'));
      const storeId = storeRef.id;
      const cleanName = sanitizeText(storeName, VALIDATION_LIMITS.STORE_NAME_MAX);
      const initialRadiusKm = Math.min(5, Math.max(0.5, activeCityDoc.maxRadiusKm || 15));

      const nowMs = Date.now();
      const trialEndsAt = nowMs + DEFAULT_TRIAL_DAYS * DAY_MS;

      const batch = writeBatch(db);
      batch.set(storeRef, {
        id: storeId,
        slug: normalizedSlug,
        name: cleanName,
        description: 'Estabelecimento parceiro EntregaJá.',
        category: storeCategory,
        city: activeCityDoc.name,
        state: activeCityDoc.state,
        cityId: activeCityDoc.cityId,
        servedCityIds: buildServedCityIds(activeCityDoc.cityId),
        lat: activeCityDoc.lat,
        lng: activeCityDoc.lng,
        radiusKm: initialRadiusKm,
        maxAllowedRadiusKm: activeCityDoc.maxRadiusKm || 15,
        distanceMode: 'straight_line',
        status: 'active',
        isOpen: true,
        commissionRate: 0,
        orderFixedFeeCents: 0,
        subscriptionStatus: 'trial',
        trialEndsAt,
        subscription: {
          trialDays: DEFAULT_TRIAL_DAYS,
          trialEndsAt,
          billingDay: 10,
          isExempt: false,
        },
        ownerId: firebaseUser.uid,
        whatsapp: cleanWhatsapp.slice(0, VALIDATION_LIMITS.WHATSAPP_MAX),
        dispatchMode: 'manual',
        dispatchTriggerStatus: 'ready',
        deliveryFeeBase: 6,
        minOrderValue: 20,
        estimatedTimeMin: 30,
        estimatedTimeMax: 45,
        rating: 5,
        reviewCount: 0,
        kitchenConfig: {
          hidePrices: true,
          hideCustomerInfo: false,
          stationFilter: 'todas',
        },
        theme: {
          primaryColor: '#EA1D2C',
          secondaryColor: '#1C1917',
          fontFamily: 'Plus Jakarta Sans',
          buttonStyle: 'rounded',
          cardStyle: 'elevated',
          menuLayout: 'grid',
          darkMode: false,
          welcomeMessage: `Bem-vindo à ${cleanName}!`,
          logoUrl: '',
          bannerUrl: '',
        },
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      batch.set(slugRef, {
        slug: normalizedSlug,
        storeId,
        ownerId: firebaseUser.uid,
        createdAt: serverTimestamp(),
      });

      batch.set(doc(db, 'users', firebaseUser.uid, 'memberships', storeId), {
        storeId,
        storeName: cleanName,
        storeSlug: normalizedSlug,
        role: 'DONO',
        active: true,
        updatedAt: serverTimestamp(),
      });

      batch.update(doc(db, 'users', firebaseUser.uid), {
        activeStoreId: storeId,
        updatedAt: serverTimestamp(),
      });

      await batch.commit();
      await refreshSessionData();
      setShowCreateStore(false);
      setStoreName('');
      setStoreSlug('');
      setStoreWhatsapp('');
      navigate('/painel');
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'stores/create');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSeedDemo = async () => {
    if (!firebaseUser || !isMaster) return;
    setSeeding(true);
    setSeedFeedback('');
    try {
      const res = await seedDemoPlatformData(firebaseUser.uid, isMaster);
      await refreshSessionData();
      if (res.storesCreated === 0) {
        setSeedFeedback('Dados de demonstração já estão carregados no Firestore.');
      } else {
        setSeedFeedback(
          `Criadas ${res.storesCreated} lojas, ${res.staffCreated} funcionários e ${res.couriersCreated} entregadores de demonstração.`
        );
      }
    } finally {
      setSeeding(false);
    }
  };

  if (!authReady) {
    return (
      <div className="max-w-2xl mx-auto p-6">
        <div className="h-64 rounded-3xl bg-stone-200 dark:bg-stone-800 animate-pulse" />
      </div>
    );
  }

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-extrabold">
            {isPermanentUser ? 'Sua conta' : 'Entrar no EntregaJá'}
          </h1>
          <p className="text-sm text-stone-600 dark:text-stone-400">
            {showManagementSections
              ? 'Autenticação segura, troca de estabelecimentos e controle de privacidade LGPD.'
              : 'Gerencie sua conta, sua cidade de entrega, notificações e privacidade LGPD.'}
          </p>
        </div>
        <button
          type="button"
          onClick={toggleDarkMode}
          className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900 text-xs font-semibold"
        >
          {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          {darkMode ? 'Modo claro' : 'Modo escuro'}
        </button>
      </div>

      {!isPermanentUser ? (
        <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-6 sm:p-8 space-y-6">
          <div className="grid grid-cols-3 gap-2 max-md:gap-1 p-1 bg-stone-100 dark:bg-stone-800 rounded-2xl">
            <button
              type="button"
              onClick={() => {
                setTab('google');
                setAuthError('');
              }}
              className={`min-h-[44px] max-md:px-1 rounded-xl text-xs max-md:text-[11px] sm:text-sm font-semibold transition-colors ${
                tab === 'google'
                  ? 'bg-white dark:bg-stone-900 text-stone-900 dark:text-white shadow-sm'
                  : 'text-stone-600 dark:text-stone-400'
              }`}
            >
              Conta Google
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('phone');
                setAuthError('');
              }}
              className={`min-h-[44px] max-md:px-1 rounded-xl text-xs max-md:text-[11px] sm:text-sm font-semibold transition-colors ${
                tab === 'phone'
                  ? 'bg-white dark:bg-stone-900 text-stone-900 dark:text-white shadow-sm'
                  : 'text-stone-600 dark:text-stone-400'
              }`}
            >
              Telefone (SMS)
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('guest');
                setAuthError('');
              }}
              className={`min-h-[44px] max-md:px-1 rounded-xl text-xs max-md:text-[11px] sm:text-sm font-semibold transition-colors ${
                tab === 'guest'
                  ? 'bg-white dark:bg-stone-900 text-stone-900 dark:text-white shadow-sm'
                  : 'text-stone-600 dark:text-stone-400'
              }`}
            >
              Convidado
            </button>
          </div>

          {authError && (
            <div className="p-4 rounded-2xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs sm:text-sm text-red-700 dark:text-red-300">
              {authError}
            </div>
          )}

          {tab === 'google' && (
            <div className="space-y-4">
              <p className="text-sm text-stone-600 dark:text-stone-400">
                Entre rapidamente com sua conta Google para salvar endereços, acompanhar pedidos e usar cupons na sua cidade.
              </p>
              <button
                type="button"
                onClick={handleGoogleLogin}
                disabled={authBusy}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-3 px-6 py-3.5 min-h-[48px] rounded-2xl bg-[#EA1D2C] text-white text-sm font-semibold hover:bg-red-700 disabled:opacity-60 transition-colors"
              >
                <UserCheck className="w-4 h-4" />
                {authBusy ? 'Conectando...' : 'Entrar com Google'}
              </button>
            </div>
          )}

          {tab === 'phone' && (
            <div className="space-y-4">
              <p className="text-xs text-stone-500 dark:text-stone-400">
                Entre usando seu número de celular com verificação por SMS.
              </p>
              <div id="recaptcha-container" />
              {!otpConfirm ? (
                <form onSubmit={handleSendOtp} className="space-y-4 max-w-md">
                  <div>
                    <label className="block text-xs font-semibold text-stone-700 dark:text-stone-300 mb-1.5">
                      Celular com DDD
                    </label>
                    <input
                      type="tel"
                      inputMode="tel"
                      autoComplete="tel"
                      value={phoneInput}
                      onChange={(e) => setPhoneInput(formatPhoneBR(e.target.value))}
                      placeholder="(11) 99999-9999"
                      className="w-full px-4 py-3 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-sm"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={authBusy}
                    className="max-md:w-full inline-flex items-center justify-center gap-2 px-6 py-3 min-h-[44px] rounded-xl bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 text-sm font-semibold"
                  >
                    <Phone className="w-4 h-4" />
                    {authBusy ? 'Enviando SMS...' : 'Enviar código SMS'}
                  </button>
                </form>
              ) : (
                <form onSubmit={handleVerifyOtp} className="space-y-4 max-w-md">
                  <div>
                    <label className="block text-xs font-semibold text-stone-700 dark:text-stone-300 mb-1.5">
                      Código de 6 dígitos
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      value={otpCode}
                      onChange={(e) => setOtpCode(e.target.value)}
                      placeholder="123456"
                      className="w-full px-4 py-3 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-sm font-mono tabular-nums"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={authBusy}
                    className="max-md:w-full px-6 py-3 min-h-[44px] rounded-xl bg-[#EA1D2C] text-white text-sm font-semibold"
                  >
                    {authBusy ? 'Validando...' : 'Confirmar código'}
                  </button>
                </form>
              )}
            </div>
          )}

          {tab === 'guest' && (
            <form onSubmit={handleGuestSubmit} className="space-y-4 max-w-md">
              <p className="text-sm text-stone-600 dark:text-stone-400">
                Peça sem criar conta informando apenas seu nome e WhatsApp para acompanhamento.
              </p>
              <div>
                <label className="block text-xs font-semibold mb-1.5">Nome</label>
                <input
                  type="text"
                  autoComplete="name"
                  value={guestName}
                  onChange={(e) => setGuestName(e.target.value)}
                  placeholder="Seu nome completo"
                  className="w-full px-4 py-3 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1.5">WhatsApp</label>
                <input
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  value={guestPhone}
                  onChange={(e) => setGuestPhone(formatPhoneBR(e.target.value))}
                  placeholder="(11) 99999-9999"
                  className="w-full px-4 py-3 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-sm"
                />
              </div>
              <button
                type="submit"
                disabled={authBusy}
                className="max-md:w-full px-6 py-3 min-h-[44px] rounded-xl bg-[#EA1D2C] text-white text-sm font-semibold disabled:opacity-60"
              >
                {authBusy ? 'Iniciando...' : 'Continuar como convidado'}
              </button>
              {guestSession && (
                <div className="pt-2 flex items-center justify-between text-xs text-stone-500">
                  <span>Sessão ativa: {guestSession.name}</span>
                  <button
                    type="button"
                    onClick={() => void logoutGuest()}
                    className="underline"
                  >
                    Encerrar convidado
                  </button>
                </div>
              )}
            </form>
          )}
        </div>
      ) : (
        <div className="space-y-6">
          {/* Identity Summary */}
          <section className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-6 flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-xs text-stone-500 dark:text-stone-400">
                <span>
                  {showManagementSections ? `Perfil ativo: ${effectiveRole}` : 'Conta de cliente'}
                </span>
                <span aria-hidden="true">·</span>
                <span>{firebaseUser?.email || firebaseUser?.phoneNumber || firebaseUser?.uid}</span>
              </div>
              <h2 className="font-display text-xl font-bold">
                {profile?.displayName || 'Usuário autenticado'}
              </h2>
              {showManagementSections && activeStore && (
                <p className="text-xs text-stone-600 dark:text-stone-400">
                  Loja selecionada: <strong>{activeStore.name}</strong> (/r/{activeStore.slug})
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              {showManagementSections && isMaster && (
                <Link
                  to="/master"
                  className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[44px] rounded-xl bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 text-xs font-semibold"
                >
                  <Shield className="w-4 h-4" />
                  Painel Master
                </Link>
              )}
              <button
                type="button"
                onClick={signOutUser}
                className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 text-xs font-semibold hover:bg-stone-100 dark:hover:bg-stone-800"
              >
                <LogOut className="w-4 h-4" />
                Sair
              </button>
            </div>
          </section>

          {/* Mode Switcher — ONLY visible to users who have verified management/courier roles */}
          {hasAnyManagementRole && (
            <section className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-5 flex flex-wrap items-center justify-between gap-4">
              <div className="space-y-1">
                <p className="text-sm font-bold flex items-center gap-2">
                  {viewMode === 'customer' ? (
                    <>
                      <ShoppingBag className="w-4 h-4 text-[#EA1D2C]" />
                      Você está navegando no Modo cliente
                    </>
                  ) : (
                    <>
                      <Briefcase className="w-4 h-4 text-[#EA1D2C]" />
                      Modo de gestão ativo
                    </>
                  )}
                </p>
                <p className="text-xs text-stone-500">
                  {viewMode === 'customer'
                    ? 'Todas as ferramentas de loja, cozinha e administração estão ocultas enquanto você faz pedidos.'
                    : 'Você pode alternar para Modo cliente a qualquer momento para comprar como um cliente comum.'}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  data-testid="auth-mode-customer-btn"
                  onClick={() => setViewMode('customer')}
                  className={`px-4 py-2.5 min-h-[44px] rounded-xl text-xs font-bold border transition-colors ${
                    viewMode === 'customer'
                      ? 'bg-[#EA1D2C] text-white border-[#EA1D2C]'
                      : 'border-stone-200 dark:border-stone-700 hover:bg-stone-100 dark:hover:bg-stone-800'
                  }`}
                >
                  Modo cliente
                </button>
                <button
                  type="button"
                  data-testid="auth-mode-staff-btn"
                  onClick={() => setViewMode('staff')}
                  className={`px-4 py-2.5 min-h-[44px] rounded-xl text-xs font-bold border transition-colors ${
                    viewMode === 'staff'
                      ? 'bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 border-stone-900 dark:border-stone-100'
                      : 'border-stone-200 dark:border-stone-700 hover:bg-stone-100 dark:hover:bg-stone-800'
                  }`}
                >
                  {activeStore ? `Painel da ${activeStore.name}` : isMaster ? 'Painel Master' : 'Área operacional'}
                </button>
                {showManagementSections && isApprovedCourier && (
                  <Link
                    to="/entregador"
                    className="inline-flex items-center gap-1.5 px-4 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 text-xs font-semibold"
                  >
                    <Bike className="w-4 h-4 text-[#EA1D2C]" />
                    Entregador
                  </Link>
                )}
              </div>
            </section>
          )}

          {/* Customer City & Quick Links */}
          <section className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-5 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-red-50 dark:bg-red-950/40 text-[#EA1D2C] flex items-center justify-center shrink-0">
                <MapPin className="w-5 h-5" />
              </div>
              <div>
                <p className="text-xs text-stone-500">Cidade selecionada</p>
                <p className="text-sm font-bold">
                  {selectedCity.city} - {selectedCity.state}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setSelectorOpen(true)}
                className="px-4 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 text-xs font-semibold hover:border-[#EA1D2C]"
              >
                Trocar cidade
              </button>
              <Link
                to="/"
                className="inline-flex items-center gap-1.5 px-4 py-2.5 min-h-[44px] rounded-xl bg-[#EA1D2C] text-white text-xs font-bold"
              >
                <Compass className="w-4 h-4" />
                Explorar lojas
              </Link>
              <Link
                to="/carteira"
                className="inline-flex items-center gap-1.5 px-4 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 text-xs font-semibold"
              >
                <Ticket className="w-4 h-4 text-[#EA1D2C]" />
                Meus cupons
              </Link>
            </div>
          </section>

          {/* LGPD Banner if not accepted */}
          {!privateInfo?.lgpdAccepted && (
            <section className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
              <div className="space-y-1 max-w-xl">
                <h3 className="text-sm font-bold">Consentimento LGPD</h3>
                <p className="text-xs text-stone-600 dark:text-stone-400">
                  Seus dados pessoais são armazenados com isolamento de privacidade. Você pode exportar ou excluir sua conta a qualquer momento em{' '}
                  <Link to="/privacidade" className="underline text-[#EA1D2C]">
                    Privacidade e LGPD
                  </Link>
                  .
                </p>
              </div>
              <button
                type="button"
                onClick={acceptLgpdConsent}
                className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[44px] rounded-xl bg-[#EA1D2C] text-white text-xs font-semibold"
              >
                <CheckCircle2 className="w-4 h-4" />
                Aceitar termos LGPD
              </button>
            </section>
          )}

          {/* Pending Staff Invites — appears ONLY when an actual pending invite matches the user's verified email/phone */}
          {pendingInvites.length > 0 && (
            <section className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-6 space-y-4">
              <h3 className="font-display text-lg font-bold">
                Convites de equipe pendentes ({pendingInvites.length})
              </h3>
              <div className="space-y-3">
                {pendingInvites.map((invite) => (
                  <div
                    key={invite.id}
                    className="flex flex-wrap items-center justify-between gap-4 p-4 rounded-2xl bg-stone-50 dark:bg-stone-800/60 border border-stone-200 dark:border-stone-700"
                  >
                    <div>
                      <p className="text-sm font-bold">{invite.storeName}</p>
                      <p className="text-xs text-stone-500 dark:text-stone-400">
                        Perfil: {invite.role} · /r/{invite.storeSlug}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => claimStaffInvite(invite)}
                      className="px-4 py-2.5 min-h-[44px] rounded-xl bg-[#EA1D2C] text-white text-xs font-semibold"
                    >
                      Aceitar convite e ativar acesso
                    </button>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Store Memberships + Create Store — strictly hidden from pure customers & Modo cliente */}
          {showManagementSections && (hasStoreAccess || isMaster || memberships.length > 0) && (
            <section className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-6 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="font-display text-lg font-bold">Seus estabelecimentos</h3>
                  <p className="text-xs text-stone-500 dark:text-stone-400">
                    Alterne entre lojas onde você é proprietário ou funcionário autorizado.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {isMaster && isDemoToolsEnabled() && (
                    <button
                      type="button"
                      onClick={handleSeedDemo}
                      disabled={seeding}
                      className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 text-xs font-semibold hover:bg-stone-100 dark:hover:bg-stone-800"
                    >
                      <Sparkles className="w-4 h-4 text-[#EA1D2C]" />
                      {seeding ? 'Gerando...' : 'Carregar dados de demonstração'}
                    </button>
                  )}
                  {canCreateNewStore && (
                    <button
                      type="button"
                      onClick={() => setShowCreateStore((prev) => !prev)}
                      className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[44px] rounded-xl bg-[#EA1D2C] text-white text-xs font-semibold"
                    >
                      <Plus className="w-4 h-4" />
                      Nova loja
                    </button>
                  )}
                </div>
              </div>

              {seedFeedback && (
                <p className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
                  {seedFeedback}
                </p>
              )}

              {showCreateStore && canCreateNewStore && (
                <form
                  onSubmit={handleCreateStore}
                  className="p-5 rounded-2xl bg-stone-50 dark:bg-stone-800/50 border border-stone-200 dark:border-stone-700 space-y-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-sm font-bold">Cadastrar novo estabelecimento</h4>
                    <span className="text-[11px] font-bold text-emerald-700 dark:text-emerald-400">
                      Uma única mensalidade ({formatCentsBRL(DEFAULT_MENSALIDADE_CENTAVOS)}/mês), sem comissão por pedido · {DEFAULT_TRIAL_DAYS} dias grátis
                    </span>
                  </div>
                  <div className="grid sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-semibold mb-1">Nome da loja</label>
                      <input
                        type="text"
                        required
                        value={storeName}
                        onChange={(e) => {
                          setStoreName(e.target.value);
                          if (!storeSlug) setStoreSlug(slugifyStoreName(e.target.value));
                        }}
                        placeholder="Ex: Cantina do Chef"
                        className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold mb-1">Slug do link (/r/slug)</label>
                      <input
                        type="text"
                        required
                        value={storeSlug}
                        onChange={(e) => setStoreSlug(slugifyStoreName(e.target.value))}
                        placeholder="cantina-do-chef"
                        className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 text-sm font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold mb-1">Categoria</label>
                      <select
                        value={storeCategory}
                        onChange={(e) => setStoreCategory(e.target.value)}
                        className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 text-sm"
                      >
                        <option value="Hambúrgueres">Hambúrgueres</option>
                        <option value="Pizzas">Pizzas</option>
                        <option value="Japonesa">Japonesa</option>
                        <option value="Brasileira">Brasileira</option>
                        <option value="Sobremesas">Sobremesas</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold mb-1">WhatsApp da loja</label>
                      <input
                        type="tel"
                        required
                        value={storeWhatsapp}
                        onChange={(e) => setStoreWhatsapp(formatPhoneBR(e.target.value))}
                        placeholder="(11) 99999-9999"
                        className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 text-sm"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <CityPickerField
                        label="Cidade sede da loja (apenas cidades ativas)"
                        valueCityId={storeCityId}
                        onlyActiveCities={activeCities}
                        required
                        onSelect={(c) => {
                          setStoreCityId(c.cityId);
                          setStoreCityName(c.city);
                          setStoreStateUf(c.state);
                        }}
                      />
                    </div>
                  </div>
                  {createMessage && (
                    <p className="text-xs text-red-600 dark:text-red-400">{createMessage}</p>
                  )}
                  <div className="flex items-center gap-3">
                    <button
                      type="submit"
                      disabled={authBusy}
                      className="px-5 py-2.5 min-h-[44px] rounded-xl bg-[#EA1D2C] text-white text-xs font-semibold"
                    >
                      {authBusy ? 'Criando...' : 'Criar loja e abrir painel'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowCreateStore(false)}
                      className="px-4 py-2.5 min-h-[44px] rounded-xl text-xs font-semibold text-stone-600 dark:text-stone-400"
                    >
                      Cancelar
                    </button>
                  </div>
                </form>
              )}

              {memberships.length > 0 && (
                <div className="grid sm:grid-cols-2 gap-3">
                  {memberships.map((m) => {
                    const selected = activeStore?.id === m.storeId;
                    return (
                      <div
                        key={m.storeId}
                        className={`p-4 rounded-2xl border flex items-center justify-between gap-3 ${
                          selected
                            ? 'border-[#EA1D2C] bg-red-50/40 dark:bg-red-950/20'
                            : 'border-stone-200 dark:border-stone-800'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <StoreIcon className="w-4 h-4 text-[#EA1D2C] shrink-0" />
                            <p className="text-sm font-bold truncate">{m.storeName}</p>
                          </div>
                          <p className="text-xs text-stone-500 dark:text-stone-400 mt-0.5">
                            {m.role} · /r/{m.storeSlug}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => switchActiveStore(m.storeId)}
                          className={`px-3.5 py-2 min-h-[40px] max-md:min-h-[44px] rounded-xl text-xs font-semibold shrink-0 ${
                            selected
                              ? 'bg-[#EA1D2C] text-white'
                              : 'border border-stone-200 dark:border-stone-700 hover:bg-stone-100 dark:hover:bg-stone-800'
                          }`}
                        >
                          {selected ? 'Ativa' : 'Selecionar'}
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          {/* Customer Push & Sound Preferences */}
          <NotificationSettingsPanel scope="cliente" />
        </div>
      )}

      <AppVersionFooter />
    </div>
  );
}
