import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ConfirmationResult } from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import {
  ArrowLeft,
  Bike,
  Camera,
  CheckCircle2,
  Phone,
  ShieldCheck,
  Store as StoreIcon,
  UserCheck,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { db } from '../lib/firebase';
import { uploadCourierImage } from '../lib/imageUpload';
import {
  formatPhoneBR,
  isValidPhoneBR,
  sanitizeText,
  toE164Brazil,
} from '../lib/validators';
import {
  Courier,
  CourierPrivateInfo,
  Store,
  VALIDATION_LIMITS,
} from '../types/domain';

export function CourierRegisterPage() {
  const navigate = useNavigate();
  const {
    authReady,
    firebaseUser,
    profile,
    signInWithGoogle,
    sendPhoneOtp,
  } = useAuth();

  // Auth step state
  const [authTab, setAuthTab] = useState<'phone' | 'google'>('phone');
  const [phoneAuthInput, setPhoneAuthInput] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [otpConfirm, setOtpConfirm] = useState<ConfirmationResult | null>(null);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState('');

  // Form state
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [stores, setStores] = useState<Store[]>([]);
  const [existingCourier, setExistingCourier] = useState<Courier | null>(null);

  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [photoUrl, setPhotoUrl] = useState('');
  const [vehicleType, setVehicleType] = useState<'moto' | 'bicicleta' | 'carro'>('moto');
  const [vehiclePlate, setVehiclePlate] = useState('');
  const [affiliationType, setAffiliationType] = useState<'platform' | 'store'>('platform');
  const [selectedStoreId, setSelectedStoreId] = useState('');
  const [pixKey, setPixKey] = useState('');
  const [documentNumber, setDocumentNumber] = useState('');
  const [lgpdAccepted, setLgpdAccepted] = useState(false);
  const [formError, setFormError] = useState('');
  const [savedSuccess, setSavedSuccess] = useState(false);

  useEffect(() => {
    async function loadInitial() {
      setLoading(true);
      try {
        const storesSnap = await getDocs(
          query(collection(db, 'stores'), where('status', '==', 'active'), limit(40))
        );
        const activeStores = storesSnap.docs.map((d) => d.data() as Store);
        setStores(activeStores);
        if (activeStores.length > 0 && !selectedStoreId) {
          setSelectedStoreId(activeStores[0].id);
        }

        if (firebaseUser) {
          const [courierSnap, privateSnap] = await Promise.all([
            getDoc(doc(db, 'couriers', firebaseUser.uid)),
            getDoc(doc(db, 'couriers', firebaseUser.uid, 'private', 'info')).catch(() => null),
          ]);

          if (courierSnap.exists()) {
            const c = courierSnap.data() as Courier;
            setExistingCourier(c);
            setName(c.name || '');
            setPhone(formatPhoneBR(c.phone || ''));
            setPhotoUrl(c.photoUrl || '');
            setVehicleType(c.vehicleType || 'moto');
            setVehiclePlate(c.vehiclePlate || '');
            setAffiliationType(c.affiliationType || 'platform');
            if (c.storeId) setSelectedStoreId(c.storeId);
            setLgpdAccepted(Boolean(c.lgpdAccepted));
          } else {
            setName(profile?.displayName || '');
            setPhone(firebaseUser.phoneNumber ? formatPhoneBR(firebaseUser.phoneNumber) : '');
            setPhotoUrl(profile?.photoURL || '');
          }

          if (privateSnap && privateSnap.exists()) {
            const priv = privateSnap.data() as CourierPrivateInfo;
            setPixKey(priv.pixKey || '');
            setDocumentNumber(priv.documentNumber || '');
          }
        }
      } finally {
        setLoading(false);
      }
    }

    if (authReady) {
      void loadInitial();
    }
  }, [authReady, firebaseUser, profile, selectedStoreId]);

  const handleSendOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError('');
    if (!isValidPhoneBR(phoneAuthInput)) {
      setAuthError('Informe um celular brasileiro válido com DDD.');
      return;
    }
    setAuthBusy(true);
    try {
      const confirmation = await sendPhoneOtp(
        toE164Brazil(phoneAuthInput),
        'courier-recaptcha-container'
      );
      setOtpConfirm(confirmation);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('operation-not-allowed') || msg.includes('auth/')) {
        setAuthError(
          'O login por SMS depende da ativação no Firebase Authentication. Caso necessário, entre com sua conta Google na aba ao lado.'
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

  const handleGoogleAuth = async () => {
    setAuthError('');
    setAuthBusy(true);
    try {
      await signInWithGoogle();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Erro ao entrar com Google.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handlePhotoSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !firebaseUser) return;
    setFormError('');
    setUploadingPhoto(true);
    try {
      const url = await uploadCourierImage(file, firebaseUser.uid, 'avatar');
      setPhotoUrl(url);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Erro ao processar foto.');
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser) return;
    setFormError('');

    const cleanName = sanitizeText(name, VALIDATION_LIMITS.DISPLAY_NAME_MAX);
    if (cleanName.length < 3) {
      setFormError('Informe seu nome completo (mínimo 3 caracteres).');
      return;
    }
    if (!isValidPhoneBR(phone)) {
      setFormError('Informe um telefone/WhatsApp válido com DDD.');
      return;
    }
    if (vehicleType !== 'bicicleta' && vehiclePlate.trim().length < 6) {
      setFormError('Informe a placa do veículo (ex.: ABC1D23).');
      return;
    }
    if (affiliationType === 'store' && !selectedStoreId) {
      setFormError('Selecione a loja para vínculo próprio.');
      return;
    }
    if (!lgpdAccepted) {
      setFormError('Você precisa aceitar os termos de uso e política LGPD para continuar.');
      return;
    }

    setSaving(true);
    try {
      const uid = firebaseUser.uid;
      const now = Date.now();
      const targetStore =
        affiliationType === 'store' ? stores.find((s) => s.id === selectedStoreId) : undefined;
      const regStatus = existingCourier?.registrationStatus || (existingCourier?.approved ? 'APROVADO' : 'PENDENTE');
      const approved = existingCourier ? existingCourier.approved : false;

      const courierPayload: Record<string, unknown> = {
        uid,
        name: cleanName,
        phone: toE164Brazil(phone).slice(0, VALIDATION_LIMITS.PHONE_MAX),
        vehicleType,
        ...(vehiclePlate.trim() ? { vehiclePlate: vehiclePlate.trim().toUpperCase().slice(0, 12) } : {}),
        ...(photoUrl.trim() ? { photoUrl: photoUrl.trim() } : {}),
        affiliationType,
        ...(affiliationType === 'store' && targetStore
          ? { storeId: targetStore.id, storeName: targetStore.name }
          : {}),
        registrationStatus: regStatus,
        approved,
        status: existingCourier?.status || 'OFFLINE',
        onlineSince: existingCourier?.onlineSince || 0,
        queueSince: existingCourier?.queueSince || 0,
        lgpdAccepted: true,
        lgpdAcceptedAt: now,
        completedDeliveries: existingCourier?.completedDeliveries || 0,
        totalRefusals: existingCourier?.totalRefusals || 0,
        totalExpirations: existingCourier?.totalExpirations || 0,
        updatedAt: serverTimestamp(),
        ...(existingCourier ? {} : { createdAt: serverTimestamp() }),
      };

      await setDoc(doc(db, 'couriers', uid), courierPayload, { merge: true });

      await setDoc(
        doc(db, 'courierQueue', uid),
        {
          uid,
          affiliationType,
          ...(affiliationType === 'store' && targetStore ? { storeId: targetStore.id } : {}),
          registrationStatus: regStatus,
          status: existingCourier?.status || 'OFFLINE',
          queueSince: existingCourier?.queueSince || 0,
          lastHeartbeatAt: existingCourier?.lastHeartbeatAt || 0,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );

      await setDoc(
        doc(db, 'couriers', uid, 'private', 'info'),
        {
          uid,
          ...(pixKey.trim() ? { pixKey: sanitizeText(pixKey, 120) } : {}),
          ...(documentNumber.trim() ? { documentNumber: sanitizeText(documentNumber, 40) } : {}),
          lgpdAccepted: true,
          lgpdAcceptedAt: now,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );

      setSavedSuccess(true);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Erro ao salvar cadastro.');
    } finally {
      setSaving(false);
    }
  };

  if (!authReady || loading) {
    return (
      <div className="max-w-xl mx-auto px-4 py-10">
        <div className="h-72 rounded-3xl bg-stone-200 dark:bg-stone-800 animate-pulse" />
      </div>
    );
  }

  return (
    <div className="max-w-2xl mx-auto px-4 sm:px-6 py-6 sm:py-8 max-md:px-3 space-y-6">
      <div className="flex max-md:flex-wrap items-center justify-between gap-4 max-md:gap-2">
        <Link
          to="/entregador"
          className="inline-flex items-center gap-2 text-xs font-semibold text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-white min-h-[44px]"
        >
          <ArrowLeft className="w-4 h-4" />
          Voltar ao app do entregador
        </Link>
        <span className="text-[11px] font-semibold uppercase tracking-wider px-2.5 py-1 rounded-lg bg-stone-100 dark:bg-stone-800 text-stone-600 dark:text-stone-300">
          Cadastro de Entregador
        </span>
      </div>

      <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-5 sm:p-7 max-md:p-4 space-y-6">
        <div className="flex items-start gap-3.5">
          <div className="w-11 h-11 rounded-2xl bg-[#EA1D2C]/10 text-[#EA1D2C] flex items-center justify-center shrink-0">
            <Bike className="w-6 h-6" />
          </div>
          <div>
            <h1 className="font-display text-xl sm:text-2xl font-extrabold">
              Trabalhe entregando no EntregaJá
            </h1>
            <p className="text-xs sm:text-sm text-stone-600 dark:text-stone-400 mt-1">
              Cadastre-se como entregador da plataforma ou vinculado a um restaurante parceiro.
            </p>
          </div>
        </div>

        {!firebaseUser ? (
          <div className="space-y-4 pt-2 border-t border-stone-200 dark:border-stone-800">
            <div className="flex gap-2 p-1 rounded-xl bg-stone-100 dark:bg-stone-800">
              <button
                type="button"
                onClick={() => setAuthTab('phone')}
                className={`flex-1 py-2.5 min-h-[44px] rounded-lg text-xs font-semibold transition-colors ${
                  authTab === 'phone'
                    ? 'bg-white dark:bg-stone-900 text-stone-900 dark:text-white shadow-xs'
                    : 'text-stone-600 dark:text-stone-400'
                }`}
              >
                Entrar por Celular (SMS)
              </button>
              <button
                type="button"
                onClick={() => setAuthTab('google')}
                className={`flex-1 py-2.5 min-h-[44px] rounded-lg text-xs font-semibold transition-colors ${
                  authTab === 'google'
                    ? 'bg-white dark:bg-stone-900 text-stone-900 dark:text-white shadow-xs'
                    : 'text-stone-600 dark:text-stone-400'
                }`}
              >
                Entrar com Google
              </button>
            </div>

            {authTab === 'phone' ? (
              !otpConfirm ? (
                <form onSubmit={handleSendOtp} className="space-y-3">
                  <div>
                    <label className="block text-xs font-semibold mb-1">
                      Seu número de celular (com DDD)
                    </label>
                    <input
                      type="tel"
                      inputMode="tel"
                      autoComplete="tel"
                      required
                      value={phoneAuthInput}
                      onChange={(e) => setPhoneAuthInput(formatPhoneBR(e.target.value))}
                      placeholder="(11) 99999-9999"
                      className="w-full px-3.5 py-3 min-h-[48px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-sm"
                    />
                  </div>
                  <div id="courier-recaptcha-container" />
                  <button
                    type="submit"
                    disabled={authBusy}
                    className="w-full py-3 min-h-[48px] rounded-xl bg-[#EA1D2C] hover:bg-[#d01725] text-white text-sm font-bold flex items-center justify-center gap-2"
                  >
                    <Phone className="w-4 h-4" />
                    {authBusy ? 'Enviando SMS...' : 'Receber código por SMS'}
                  </button>
                </form>
              ) : (
                <form onSubmit={handleVerifyOtp} className="space-y-3">
                  <div>
                    <label className="block text-xs font-semibold mb-1">
                      Código SMS de 6 dígitos enviado para {phoneAuthInput}
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      required
                      value={otpCode}
                      onChange={(e) => setOtpCode(e.target.value)}
                      placeholder="000000"
                      className="w-full px-3.5 py-3 min-h-[48px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-base font-mono tracking-widest text-center"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={authBusy}
                    className="w-full py-3 min-h-[48px] rounded-xl bg-emerald-600 text-white text-sm font-bold"
                  >
                    {authBusy ? 'Confirmando...' : 'Confirmar código'}
                  </button>
                </form>
              )
            ) : (
              <button
                type="button"
                disabled={authBusy}
                onClick={handleGoogleAuth}
                className="w-full py-3 min-h-[48px] rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-950 hover:bg-stone-50 dark:hover:bg-stone-800 text-sm font-semibold flex items-center justify-center gap-2"
              >
                <UserCheck className="w-4 h-4 text-[#EA1D2C]" />
                {authBusy ? 'Conectando...' : 'Continuar com Google'}
              </button>
            )}

            {authError && (
              <p className="text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 p-3 rounded-xl border border-red-200 dark:border-red-900">
                {authError}
              </p>
            )}
          </div>
        ) : savedSuccess ? (
          <div className="py-6 text-center space-y-4">
            <CheckCircle2 className="w-12 h-12 text-emerald-600 mx-auto" />
            <div className="space-y-1">
              <h2 className="font-display text-lg font-bold">Cadastro salvo com sucesso!</h2>
              <p className="text-xs sm:text-sm text-stone-600 dark:text-stone-400 max-w-md mx-auto">
                {existingCourier?.approved
                  ? 'Seus dados de entregador foram atualizados.'
                  : affiliationType === 'store'
                    ? 'Seu cadastro está PENDENTE de aprovação pelo restaurante selecionado ou pelo Master.'
                    : 'Seu cadastro está PENDENTE de aprovação pelo Master da plataforma.'}
              </p>
            </div>
            <div className="flex flex-wrap justify-center gap-3 pt-2">
              <button
                type="button"
                onClick={() => navigate('/entregador')}
                className="px-6 py-3 min-h-[48px] rounded-xl bg-[#EA1D2C] text-white text-sm font-bold"
              >
                Ir para o Painel do Entregador
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-5">
            {existingCourier && (
              <div className="p-3.5 rounded-2xl bg-stone-50 dark:bg-stone-800/70 border border-stone-200 dark:border-stone-700 text-xs flex items-center justify-between gap-2">
                <span>
                  Status atual do cadastro:{' '}
                  <strong className="font-mono">
                    {existingCourier.registrationStatus || (existingCourier.approved ? 'APROVADO' : 'PENDENTE')}
                  </strong>
                </span>
                <Link to="/entregador" className="text-[#EA1D2C] font-semibold underline">
                  Abrir app
                </Link>
              </div>
            )}

            {/* Foto */}
            <div className="flex items-center gap-4">
              <div className="w-16 h-16 rounded-2xl bg-stone-100 dark:bg-stone-800 border border-stone-200 dark:border-stone-700 overflow-hidden flex items-center justify-center shrink-0">
                {photoUrl ? (
                  <img src={photoUrl} alt="Foto do entregador" className="w-full h-full object-cover" />
                ) : (
                  <Camera className="w-6 h-6 text-stone-400" />
                )}
              </div>
              <div className="space-y-1">
                <label className="inline-flex items-center gap-2 px-4 py-2 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 hover:bg-stone-50 dark:hover:bg-stone-800 text-xs font-semibold cursor-pointer">
                  <Camera className="w-4 h-4 text-[#EA1D2C]" />
                  {uploadingPhoto ? 'Comprimindo foto...' : 'Enviar foto de perfil'}
                  <input
                    type="file"
                    accept="image/*"
                    onChange={handlePhotoSelect}
                    className="hidden"
                  />
                </label>
                <p className="text-[11px] text-stone-500">
                  Exibida para a loja e para o cliente durante a entrega.
                </p>
              </div>
            </div>

            <div className="grid sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold mb-1">Nome completo *</label>
                <input
                  type="text"
                  autoComplete="name"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full px-3.5 py-2.5 min-h-[48px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Celular / WhatsApp *</label>
                <input
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  required
                  value={phone}
                  onChange={(e) => setPhone(formatPhoneBR(e.target.value))}
                  placeholder="(11) 99999-9999"
                  className="w-full px-3.5 py-2.5 min-h-[48px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Veículo *</label>
                <select
                  value={vehicleType}
                  onChange={(e) => setVehicleType(e.target.value as 'moto' | 'bicicleta' | 'carro')}
                  className="w-full px-3.5 py-2.5 min-h-[48px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-sm"
                >
                  <option value="moto">Moto</option>
                  <option value="bicicleta">Bicicleta</option>
                  <option value="carro">Carro</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">
                  Placa {vehicleType === 'bicicleta' ? '(opcional)' : '*'}
                </label>
                <input
                  type="text"
                  required={vehicleType !== 'bicicleta'}
                  value={vehiclePlate}
                  onChange={(e) => setVehiclePlate(e.target.value.toUpperCase())}
                  placeholder="ABC1D23"
                  className="w-full px-3.5 py-2.5 min-h-[48px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-sm font-mono uppercase"
                />
              </div>
            </div>

            {/* Vínculo */}
            <div className="space-y-2.5 pt-2 border-t border-stone-200 dark:border-stone-800">
              <label className="block text-xs font-semibold">Modo de vínculo *</label>
              <div className="grid sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => setAffiliationType('platform')}
                  className={`p-3.5 rounded-2xl border text-left transition-colors min-h-[48px] ${
                    affiliationType === 'platform'
                      ? 'border-[#EA1D2C] bg-[#EA1D2C]/5'
                      : 'border-stone-200 dark:border-stone-700'
                  }`}
                >
                  <p className="text-xs font-bold flex items-center gap-1.5">
                    <Bike className="w-4 h-4 text-[#EA1D2C]" />
                    Plataforma (Freelancer)
                  </p>
                  <p className="text-[11px] text-stone-500 mt-0.5">
                    Atende várias lojas habilitadas. Aprovado pelo Master.
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() => setAffiliationType('store')}
                  className={`p-3.5 rounded-2xl border text-left transition-colors min-h-[48px] ${
                    affiliationType === 'store'
                      ? 'border-[#EA1D2C] bg-[#EA1D2C]/5'
                      : 'border-stone-200 dark:border-stone-700'
                  }`}
                >
                  <p className="text-xs font-bold flex items-center gap-1.5">
                    <StoreIcon className="w-4 h-4 text-[#EA1D2C]" />
                    Próprio de uma Loja
                  </p>
                  <p className="text-[11px] text-stone-500 mt-0.5">
                    Atende exclusivamente a loja parceira escolhida.
                  </p>
                </button>
              </div>

              {affiliationType === 'store' && (
                <div>
                  <label className="block text-xs font-semibold mb-1">Selecione a loja *</label>
                  <select
                    value={selectedStoreId}
                    onChange={(e) => setSelectedStoreId(e.target.value)}
                    className="w-full px-3.5 py-2.5 min-h-[48px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-sm"
                  >
                    {stores.length === 0 && <option value="">Nenhuma loja ativa disponível</option>}
                    {stores.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} ({s.city})
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            {/* Dados privados (LGPD) */}
            <div className="space-y-3 pt-2 border-t border-stone-200 dark:border-stone-800">
              <div className="flex items-center gap-2 text-xs font-semibold text-stone-700 dark:text-stone-300">
                <ShieldCheck className="w-4 h-4 text-emerald-600" />
                Dados privados para repasse (protegidos por controle de acesso)
              </div>
              <div className="grid sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold mb-1">Chave Pix (opcional)</label>
                  <input
                    type="text"
                    value={pixKey}
                    onChange={(e) => setPixKey(e.target.value)}
                    placeholder="CPF, e-mail, celular ou chave aleatória"
                    className="w-full px-3.5 py-2.5 min-h-[48px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">CPF / CNH (opcional)</label>
                  <input
                    type="text"
                    value={documentNumber}
                    onChange={(e) => setDocumentNumber(e.target.value)}
                    placeholder="Somente para conferência"
                    className="w-full px-3.5 py-2.5 min-h-[48px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-sm"
                  />
                </div>
              </div>
            </div>

            <label className="flex items-start gap-3 p-3.5 rounded-2xl bg-stone-50 dark:bg-stone-800/60 border border-stone-200 dark:border-stone-700 cursor-pointer">
              <input
                type="checkbox"
                checked={lgpdAccepted}
                onChange={(e) => setLgpdAccepted(e.target.checked)}
                className="mt-0.5 w-5 h-5 accent-[#EA1D2C]"
              />
              <span className="text-xs text-stone-600 dark:text-stone-300 leading-relaxed">
                Li e aceito os termos de parceria e a{' '}
                <Link to="/privacidade" className="text-[#EA1D2C] font-semibold underline">
                  Política de Privacidade (LGPD)
                </Link>
                , autorizando o compartilhamento temporário da localização GPS somente enquanto estiver em entrega ativa.
              </span>
            </label>

            {formError && (
              <p className="text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 p-3 rounded-xl border border-red-200 dark:border-red-900">
                {formError}
              </p>
            )}

            <button
              type="submit"
              disabled={saving || uploadingPhoto}
              className="w-full py-3.5 min-h-[52px] rounded-2xl bg-[#EA1D2C] hover:bg-[#d01725] text-white text-sm font-bold disabled:opacity-60"
            >
              {saving
                ? 'Salvando cadastro...'
                : existingCourier
                  ? 'Atualizar cadastro de entregador'
                  : 'Concluir cadastro de entregador'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
