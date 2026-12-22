import React, { useCallback, useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { QRCodeSVG } from 'qrcode.react';
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  AlertTriangle,
  Bike,
  Check,
  ChefHat,
  ClipboardList,
  Copy,
  CreditCard,
  ExternalLink,
  Palette,
  Percent,
  QrCode,
  Settings,
  ShieldCheck,
  Trash2,
  Truck,
  UserPlus,
  Users,
  UtensilsCrossed,
  Wallet,
} from 'lucide-react';
import { AppearanceStudioPanel } from '../components/panel/AppearanceStudioPanel';
import { CouponsManagerPanel } from '../components/panel/CouponsManagerPanel';
import { DeliveryAndHoursSettings } from '../components/panel/DeliveryAndHoursSettings';
import { FinancialDashboardPanel } from '../components/panel/FinancialDashboardPanel';
import { KitchenConfigSettings } from '../components/panel/KitchenConfigSettings';
import { MenuManager } from '../components/panel/MenuManager';
import { OrdersKanbanPanel } from '../components/panel/OrdersKanbanPanel';
import { PaymentsConfigPanel } from '../components/panel/PaymentsConfigPanel';
import { StoreCouriersPanel } from '../components/panel/StoreCouriersPanel';
import { StoreCoverageAreaPanel } from '../components/panel/StoreCoverageAreaPanel';
import { StoreSubscriptionPanel } from '../components/panel/StoreSubscriptionPanel';
import { NotificationSettingsPanel } from '../components/NotificationSettingsPanel';
import { StoreOnboardingChecklist } from '../components/OnboardingChecklist';
import { MobileBottomNav, MobileNavItem } from '../components/mobile/MobileBottomNav';
import { useAuth } from '../contexts/AuthContext';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { isStoreBlockedByDelinquency } from '../lib/subscriptionEngine';
import { formatPhoneBR, isValidPhoneBR, sanitizeText, toE164Brazil } from '../lib/validators';
import {
  DEFAULT_ROLE_PERMISSIONS,
  PERMISSION_LABELS,
  StaffInvite,
  StaffRole,
  StorePermissionKey,
  StorePermissions,
  StoreStaff,
  VALIDATION_LIMITS,
} from '../types/domain';

type PanelSection =
  | 'orders'
  | 'payments'
  | 'kitchen_config'
  | 'team'
  | 'menu'
  | 'delivery'
  | 'coupons'
  | 'financial'
  | 'couriers'
  | 'theme'
  | 'subscription'
  | 'settings';

export function StorePanelPage() {
  const { activeStore, firebaseUser, isMaster, hasPermission, refreshSessionData } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();

  const isDelinquentLocked = Boolean(
    activeStore && isStoreBlockedByDelinquency(activeStore) && !isMaster
  );

  const canSeeFinancial =
    hasPermission('viewFinancial') ||
    hasPermission('viewRevenue') ||
    hasPermission('viewCosts') ||
    hasPermission('manageExpenses') ||
    hasPermission('closeCashRegister') ||
    hasPermission('managePayouts') ||
    hasPermission('exportFinancial');

  const canSeePayments =
    hasPermission('confirmPayments') ||
    hasPermission('viewFinancial') ||
    hasPermission('editStoreTheme') ||
    isMaster;

  const canSeeDeliveryConfig =
    hasPermission('editDeliveryArea') ||
    hasPermission('editStoreTheme') ||
    hasPermission('manageCouriers') ||
    hasPermission('editMenu') ||
    isMaster;

  const deriveSectionFromPath = useCallback((): PanelSection => {
    if (isDelinquentLocked) return 'subscription';
    if (location.pathname.startsWith('/painel/configuracoes') && canSeeDeliveryConfig) {
      return 'delivery';
    }
    if (location.pathname.startsWith('/painel/pedidos') && hasPermission('viewOrders')) {
      return 'orders';
    }
    if (location.pathname.startsWith('/painel/pagamentos') && canSeePayments) {
      return 'payments';
    }
    if (location.pathname.startsWith('/painel/aparencia') && hasPermission('editStoreTheme')) {
      return 'theme';
    }
    if (
      location.pathname.startsWith('/painel/assinatura') ||
      location.pathname.startsWith('/painel/plano')
    ) {
      return 'subscription';
    }
    if (
      location.pathname.startsWith('/painel/cozinha') &&
      (hasPermission('editStoreTheme') || hasPermission('editMenu') || isMaster)
    ) {
      return 'kitchen_config';
    }
    if (location.pathname.startsWith('/painel/cupons') && hasPermission('manageCoupons')) {
      return 'coupons';
    }
    if (location.pathname.startsWith('/painel/financeiro') && canSeeFinancial) {
      return 'financial';
    }
    if (hasPermission('viewOrders')) return 'orders';
    if (hasPermission('editMenu')) return 'menu';
    return 'team';
  }, [
    canSeeDeliveryConfig,
    canSeeFinancial,
    canSeePayments,
    hasPermission,
    isDelinquentLocked,
    isMaster,
    location.pathname,
  ]);

  const [section, setSection] = useState<PanelSection>(deriveSectionFromPath);
  const [configSubTab, setConfigSubTab] = useState<'coverage' | 'fees_hours'>('coverage');

  useEffect(() => {
    if (location.pathname.startsWith('/painel/plano')) {
      navigate('/painel/assinatura', { replace: true });
      return;
    }
    if (isDelinquentLocked) {
      setSection('subscription');
      if (!location.pathname.startsWith('/painel/assinatura')) {
        navigate('/painel/assinatura', { replace: true });
      }
      return;
    }
    if (location.pathname.startsWith('/painel/configuracoes') && canSeeDeliveryConfig) {
      setSection('delivery');
    } else if (location.pathname.startsWith('/painel/pedidos') && hasPermission('viewOrders')) {
      setSection('orders');
    } else if (location.pathname.startsWith('/painel/pagamentos') && canSeePayments) {
      setSection('payments');
    } else if (location.pathname.startsWith('/painel/aparencia') && hasPermission('editStoreTheme')) {
      setSection('theme');
    } else if (location.pathname.startsWith('/painel/assinatura')) {
      setSection('subscription');
    } else if (location.pathname.startsWith('/painel/cozinha')) {
      setSection('kitchen_config');
    } else if (location.pathname.startsWith('/painel/cupons') && hasPermission('manageCoupons')) {
      setSection('coupons');
    } else if (location.pathname.startsWith('/painel/financeiro') && canSeeFinancial) {
      setSection('financial');
    }
  }, [
    canSeeDeliveryConfig,
    canSeeFinancial,
    canSeePayments,
    isDelinquentLocked,
    location.pathname,
    hasPermission,
    navigate,
  ]);

  const handleSelectSection = (next: PanelSection) => {
    if (isDelinquentLocked && next !== 'subscription') {
      setSection('subscription');
      navigate('/painel/assinatura');
      return;
    }
    setSection(next);
    if (next === 'delivery') {
      navigate('/painel/configuracoes');
    } else if (next === 'orders') {
      navigate('/painel/pedidos');
    } else if (next === 'payments') {
      navigate('/painel/pagamentos');
    } else if (next === 'theme') {
      navigate('/painel/aparencia');
    } else if (next === 'subscription') {
      navigate('/painel/assinatura');
    } else if (next === 'kitchen_config') {
      navigate('/painel/cozinha');
    } else if (next === 'coupons') {
      navigate('/painel/cupons');
    } else if (next === 'financial') {
      navigate('/painel/financeiro');
    } else if (location.pathname !== '/painel') {
      navigate('/painel');
    }
  };

  const [copiedLink, setCopiedLink] = useState(false);

  // Staff & Invites state
  const [staffList, setStaffList] = useState<StoreStaff[]>([]);
  const [invitesList, setInvitesList] = useState<StaffInvite[]>([]);
  const [productCount, setProductCount] = useState<number>(1);
  const [loadingTeam, setLoadingTeam] = useState(false);

  // Add staff form
  const [newName, setNewName] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newRole, setNewRole] = useState<StaffRole>('ATENDENTE');
  const [newPermissions, setNewPermissions] = useState<StorePermissions>(
    DEFAULT_ROLE_PERMISSIONS.ATENDENTE
  );
  const [savingStaff, setSavingStaff] = useState(false);
  const [teamFeedback, setTeamFeedback] = useState('');

  const isOwnerOrMaster =
    isMaster || (Boolean(activeStore) && activeStore?.ownerId === firebaseUser?.uid);

  const loadTeam = useCallback(async () => {
    if (!activeStore || !firebaseUser) return;
    setLoadingTeam(true);
    try {
      if (isOwnerOrMaster) {
        const [staffSnap, inviteSnap] = await Promise.all([
          getDocs(query(collection(db, 'stores', activeStore.id, 'staff'), limit(50))),
          getDocs(
            query(
              collection(db, 'staffInvites'),
              where('storeId', '==', activeStore.id),
              limit(50)
            )
          ),
        ]);
        setStaffList(staffSnap.docs.map((d) => d.data() as StoreStaff));
        setInvitesList(inviteSnap.docs.map((d) => d.data() as StaffInvite));
      } else {
        const staffSnap = await getDocs(
          query(
            collection(db, 'stores', activeStore.id, 'staff'),
            where('uid', '==', firebaseUser.uid),
            limit(5)
          )
        );
        setStaffList(staffSnap.docs.map((d) => d.data() as StoreStaff));
        setInvitesList([]);
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, `stores/${activeStore.id}/staff`);
    } finally {
      setLoadingTeam(false);
    }
  }, [activeStore, firebaseUser, isOwnerOrMaster]);

  useEffect(() => {
    loadTeam();
  }, [loadTeam]);

  useEffect(() => {
    if (!activeStore) return;
    getDocs(query(collection(db, 'stores', activeStore.id, 'products'), limit(5)))
      .then((snap) => setProductCount(snap.size))
      .catch(() => {});
  }, [activeStore]);

  if (!activeStore) return null;

  const publicStoreUrl = `${window.location.origin}/r/${activeStore.slug}`;

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(publicStoreUrl);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      // ignore
    }
  };

  const handleRolePresetChange = (role: StaffRole) => {
    setNewRole(role);
    setNewPermissions({ ...DEFAULT_ROLE_PERMISSIONS[role] });
  };

  const handleToggleNewPerm = (key: StorePermissionKey) => {
    setNewPermissions((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleCreateInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser || !isOwnerOrMaster) return;
    setTeamFeedback('');

    if (newName.trim().length < 2) {
      setTeamFeedback('Informe o nome do funcionário.');
      return;
    }
    if (!isValidPhoneBR(newPhone)) {
      setTeamFeedback('Informe um telefone válido com DDD.');
      return;
    }

    setSavingStaff(true);
    try {
      const inviteRef = doc(collection(db, 'staffInvites'));
      const cleanEmail = newEmail.trim().toLowerCase().slice(0, VALIDATION_LIMITS.EMAIL_MAX);
      const invitePayload = {
        id: inviteRef.id,
        storeId: activeStore.id,
        storeName: activeStore.name,
        storeSlug: activeStore.slug,
        name: sanitizeText(newName, VALIDATION_LIMITS.DISPLAY_NAME_MAX),
        phone: toE164Brazil(newPhone).slice(0, VALIDATION_LIMITS.PHONE_MAX),
        ...(cleanEmail ? { email: cleanEmail } : {}),
        role: newRole,
        permissions: newPermissions,
        status: 'pending' as const,
        createdByUid: firebaseUser.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      await setDoc(inviteRef, invitePayload);

      const logRef = doc(collection(db, 'auditLogs'));
      await setDoc(logRef, {
        id: logRef.id,
        actorUid: firebaseUser.uid,
        action: 'CREATE_STAFF_INVITE',
        targetCollection: 'staffInvites',
        targetId: inviteRef.id,
        storeId: activeStore.id,
        details: `Convite RBAC para ${invitePayload.name} (${newRole}).`,
        createdAt: serverTimestamp(),
      });

      setNewName('');
      setNewPhone('');
      setNewEmail('');
      setTeamFeedback(
        'Convite RBAC registrado. Quando o funcionário entrar com o e-mail Google ou telefone informado, poderá ativar o acesso imediatamente.'
      );
      await loadTeam();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'staffInvites');
    } finally {
      setSavingStaff(false);
    }
  };

  const handleToggleStaffPermission = async (
    staff: StoreStaff,
    permKey: StorePermissionKey
  ) => {
    if (!isOwnerOrMaster || !firebaseUser) return;
    const updatedPerms: StorePermissions = {
      ...staff.permissions,
      [permKey]: !staff.permissions[permKey],
    };
    try {
      await updateDoc(doc(db, 'stores', activeStore.id, 'staff', staff.uid), {
        permissions: updatedPerms,
        updatedAt: serverTimestamp(),
      });
      setStaffList((prev) =>
        prev.map((item) =>
          item.uid === staff.uid ? { ...item, permissions: updatedPerms } : item
        )
      );
      await refreshSessionData();
    } catch (error) {
      handleFirestoreError(
        error,
        OperationType.UPDATE,
        `stores/${activeStore.id}/staff/${staff.uid}`
      );
    }
  };

  const handleRemoveStaff = async (uid: string) => {
    if (!isOwnerOrMaster) return;
    try {
      await deleteDoc(doc(db, 'stores', activeStore.id, 'staff', uid));
      setStaffList((prev) => prev.filter((item) => item.uid !== uid));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `stores/${activeStore.id}/staff/${uid}`);
    }
  };

  const handleRevokeInvite = async (inviteId: string) => {
    if (!isOwnerOrMaster) return;
    try {
      await deleteDoc(doc(db, 'staffInvites', inviteId));
      setInvitesList((prev) => prev.filter((i) => i.id !== inviteId));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `staffInvites/${inviteId}`);
    }
  };

  const canConfigureKitchen =
    hasPermission('editStoreTheme') || hasPermission('editMenu') || isOwnerOrMaster;

  const sidebarItems: {
    id: PanelSection;
    label: string;
    shortLabel: string;
    icon: React.ReactNode;
    iconComponent: React.ComponentType<{ className?: string }>;
    allowed: boolean;
  }[] = [
    {
      id: 'orders',
      label: 'Pedidos',
      shortLabel: 'Pedidos',
      icon: <ClipboardList className="w-4 h-4" />,
      iconComponent: ClipboardList,
      allowed: hasPermission('viewOrders'),
    },
    {
      id: 'payments',
      label: 'Pagamentos (Pix)',
      shortLabel: 'Pix',
      icon: <QrCode className="w-4 h-4" />,
      iconComponent: QrCode,
      allowed: canSeePayments,
    },
    {
      id: 'menu',
      label: 'Cardápio',
      shortLabel: 'Cardápio',
      icon: <UtensilsCrossed className="w-4 h-4" />,
      iconComponent: UtensilsCrossed,
      allowed: hasPermission('editMenu'),
    },
    {
      id: 'kitchen_config',
      label: 'Cozinha (KDS)',
      shortLabel: 'Cozinha',
      icon: <ChefHat className="w-4 h-4" />,
      iconComponent: ChefHat,
      allowed: canConfigureKitchen,
    },
    {
      id: 'delivery',
      label: 'Configurações & Entrega',
      shortLabel: 'Entrega',
      icon: <Truck className="w-4 h-4" />,
      iconComponent: Truck,
      allowed: canSeeDeliveryConfig || isOwnerOrMaster,
    },
    {
      id: 'team',
      label: 'Equipe & RBAC',
      shortLabel: 'Equipe',
      icon: <Users className="w-4 h-4" />,
      iconComponent: Users,
      allowed: true,
    },
    {
      id: 'coupons',
      label: 'Cupons',
      shortLabel: 'Cupons',
      icon: <Percent className="w-4 h-4" />,
      iconComponent: Percent,
      allowed: hasPermission('manageCoupons'),
    },
    {
      id: 'financial',
      label: 'Financeiro',
      shortLabel: 'Finanças',
      icon: <Wallet className="w-4 h-4" />,
      iconComponent: Wallet,
      allowed: canSeeFinancial,
    },
    {
      id: 'couriers',
      label: 'Entregadores',
      shortLabel: 'Entregas',
      icon: <Bike className="w-4 h-4" />,
      iconComponent: Bike,
      allowed: hasPermission('manageCouriers'),
    },
    {
      id: 'theme',
      label: 'Aparência',
      shortLabel: 'Aparência',
      icon: <Palette className="w-4 h-4" />,
      iconComponent: Palette,
      allowed: hasPermission('editStoreTheme'),
    },
    {
      id: 'subscription',
      label: 'Assinatura',
      shortLabel: 'Assinatura',
      icon: <CreditCard className="w-4 h-4" />,
      iconComponent: CreditCard,
      allowed: true,
    },
    {
      id: 'settings',
      label: 'Link & Suporte',
      shortLabel: 'Link',
      icon: <Settings className="w-4 h-4" />,
      iconComponent: Settings,
      allowed: true,
    },
  ];

  const visibleSidebarItems = isDelinquentLocked
    ? sidebarItems.filter((item) => item.id === 'subscription')
    : sidebarItems.filter((item) => item.allowed);

  const preferredPrimaryIds: PanelSection[] = ['orders', 'menu', 'financial', 'payments'];
  const mobilePrimarySections: MobileNavItem[] = [];
  const usedMobileIds = new Set<string>();

  for (const id of preferredPrimaryIds) {
    const found = visibleSidebarItems.find((i) => i.id === id);
    if (found && mobilePrimarySections.length < 4) {
      usedMobileIds.add(found.id);
      mobilePrimarySections.push({
        id: found.id,
        label: found.shortLabel,
        icon: found.iconComponent,
        onSelect: () => handleSelectSection(found.id),
      });
    }
  }
  for (const item of visibleSidebarItems) {
    if (!usedMobileIds.has(item.id) && mobilePrimarySections.length < 4) {
      usedMobileIds.add(item.id);
      mobilePrimarySections.push({
        id: item.id,
        label: item.shortLabel,
        icon: item.iconComponent,
        onSelect: () => handleSelectSection(item.id),
      });
    }
  }

  const mobileMoreSections: MobileNavItem[] = [
    ...(!isDelinquentLocked
      ? [
          {
            id: 'kds_screen',
            label: 'Tela Cozinha (KDS)',
            icon: ChefHat,
            onSelect: () => navigate('/cozinha'),
          },
        ]
      : []),
    ...visibleSidebarItems
      .filter((i) => !usedMobileIds.has(i.id))
      .map((item) => ({
        id: item.id,
        label: item.label,
        icon: item.iconComponent,
        onSelect: () => handleSelectSection(item.id),
      })),
  ];

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 max-md:px-3 max-md:py-4 max-md:pb-24 flex flex-col lg:flex-row gap-6 max-md:gap-4">
      {/* Desktop / Tablet Sidebar (Mobile uses MobileBottomNav + Mais Sheet) */}
      <aside className="no-print lg:w-60 shrink-0 space-y-4">
        <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-2xl p-4 max-md:p-3 max-md:flex max-md:items-center max-md:justify-between max-md:gap-3 space-y-1 max-md:space-y-0">
          <div className="min-w-0">
            <p className="text-xs text-stone-500 dark:text-stone-400">Estabelecimento ativo</p>
            <h1 className="font-display text-base font-bold truncate">{activeStore.name}</h1>
            <p className="text-xs font-mono text-stone-500 truncate">/r/{activeStore.slug}</p>
          </div>
          {!isDelinquentLocked && (
            <Link
              to="/cozinha"
              className="md:hidden inline-flex items-center gap-1.5 px-3 min-h-[44px] rounded-xl bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 text-xs font-bold shrink-0"
            >
              <ChefHat className="w-4 h-4" />
              KDS
            </Link>
          )}
        </div>

        <nav className="hidden md:flex bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-2xl p-2 lg:flex-col gap-1 overflow-x-auto no-scrollbar">
          {visibleSidebarItems.map((item) => {
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleSelectSection(item.id)}
                className={`flex items-center gap-3 px-3.5 py-2.5 min-h-[44px] rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                  active
                    ? 'bg-[#EA1D2C] text-white'
                    : 'text-stone-700 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800'
                }`}
              >
                {item.icon}
                {item.label}
              </button>
            );
          })}
        </nav>

        {!isDelinquentLocked && (
          <Link
            to="/cozinha"
            className="hidden md:flex items-center justify-center gap-2 w-full px-4 py-2.5 min-h-[44px] rounded-2xl bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 text-xs font-bold hover:opacity-90"
          >
            <ChefHat className="w-4 h-4" />
            Abrir tela da Cozinha (/cozinha)
          </Link>
        )}
      </aside>

      {/* Main Content */}
      <div className="flex-1 min-w-0 space-y-6">
        {!isDelinquentLocked && activeStore.subscriptionStatus === 'grace_period' && section !== 'subscription' && (
          <div className="p-4 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-900 dark:text-amber-200">
            <div className="flex items-center gap-2.5">
              <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600" />
              <span>
                <strong>Fatura em atraso:</strong> sua loja está em período de carência. Regularize na aba Assinatura para evitar bloqueio temporário.
              </span>
            </div>
            <button
              type="button"
              onClick={() => handleSelectSection('subscription')}
              className="px-3.5 py-1.5 rounded-xl bg-amber-600 text-white font-bold whitespace-nowrap"
            >
              Ver fatura
            </button>
          </div>
        )}

        {!isDelinquentLocked && (section === 'orders' || section === 'settings') && (
          <StoreOnboardingChecklist
            store={activeStore}
            productCount={productCount}
            staffCount={staffList.length}
            onJumpToTab={(tab) => handleSelectSection(tab as PanelSection)}
          />
        )}

        {!isDelinquentLocked && section === 'orders' && hasPermission('viewOrders') && (
          <OrdersKanbanPanel store={activeStore} onStoreUpdated={refreshSessionData} />
        )}

        {!isDelinquentLocked && section === 'payments' && canSeePayments && (
          <PaymentsConfigPanel store={activeStore} onStoreUpdated={refreshSessionData} />
        )}

        {!isDelinquentLocked && section === 'kitchen_config' && canConfigureKitchen && (
          <KitchenConfigSettings store={activeStore} onUpdated={refreshSessionData} />
        )}

        {!isDelinquentLocked && section === 'menu' && hasPermission('editMenu') && (
          <MenuManager store={activeStore} />
        )}

        {!isDelinquentLocked && section === 'delivery' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2 p-1.5 bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-2xl w-fit">
              <button
                type="button"
                data-testid="config-tab-coverage"
                onClick={() => setConfigSubTab('coverage')}
                className={`px-4 py-2 min-h-[40px] rounded-xl text-xs font-bold transition-colors ${
                  configSubTab === 'coverage'
                    ? 'bg-[#EA1D2C] text-white'
                    : 'text-stone-600 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800'
                }`}
              >
                Área de atendimento
              </button>
              <button
                type="button"
                data-testid="config-tab-fees-hours"
                onClick={() => setConfigSubTab('fees_hours')}
                className={`px-4 py-2 min-h-[40px] rounded-xl text-xs font-bold transition-colors ${
                  configSubTab === 'fees_hours'
                    ? 'bg-[#EA1D2C] text-white'
                    : 'text-stone-600 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800'
                }`}
              >
                Taxas, horários & WhatsApp
              </button>
            </div>

            {configSubTab === 'coverage' ? (
              <StoreCoverageAreaPanel
                store={activeStore}
                canEdit={isOwnerOrMaster || hasPermission('editDeliveryArea')}
                onUpdated={refreshSessionData}
              />
            ) : (
              <DeliveryAndHoursSettings
                store={activeStore}
                onUpdated={refreshSessionData}
              />
            )}
          </div>
        )}

        {!isDelinquentLocked && section === 'coupons' && hasPermission('manageCoupons') && (
          <CouponsManagerPanel store={activeStore} />
        )}

        {!isDelinquentLocked && section === 'financial' && canSeeFinancial && (
          <FinancialDashboardPanel store={activeStore} onStoreUpdated={refreshSessionData} />
        )}

        {!isDelinquentLocked && section === 'couriers' && hasPermission('manageCouriers') && (
          <StoreCouriersPanel store={activeStore} onStoreUpdated={refreshSessionData} />
        )}

        {!isDelinquentLocked && section === 'team' && (
          <div className="space-y-6">
            <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-6 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h2 className="font-display text-xl font-bold">
                    Funcionários e Permissões (RBAC)
                  </h2>
                  <p className="text-xs sm:text-sm text-stone-600 dark:text-stone-400">
                    Defina exatamente quais módulos cada funcionário pode acessar. As permissões são validadas no banco de dados via Security Rules.
                  </p>
                </div>
              </div>

              {isOwnerOrMaster ? (
                <form
                  onSubmit={handleCreateInvite}
                  className="p-5 rounded-2xl bg-stone-50 dark:bg-stone-800/50 border border-stone-200 dark:border-stone-700 space-y-5"
                >
                  <div className="flex items-center gap-2 text-sm font-bold">
                    <UserPlus className="w-4 h-4 text-[#EA1D2C]" />
                    Convidar funcionário
                  </div>

                  <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
                    <div>
                      <label className="block text-xs font-semibold mb-1">Nome</label>
                      <input
                        type="text"
                        required
                        autoComplete="name"
                        value={newName}
                        onChange={(e) => setNewName(e.target.value)}
                        placeholder="Nome completo"
                        className="w-full px-3 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold mb-1">Telefone</label>
                      <input
                        type="tel"
                        inputMode="tel"
                        autoComplete="tel"
                        required
                        value={newPhone}
                        onChange={(e) => setNewPhone(formatPhoneBR(e.target.value))}
                        placeholder="(11) 99999-9999"
                        className="w-full px-3 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold mb-1">E-mail Google (opcional)</label>
                      <input
                        type="email"
                        inputMode="email"
                        autoComplete="email"
                        value={newEmail}
                        onChange={(e) => setNewEmail(e.target.value)}
                        placeholder="colaborador@gmail.com"
                        className="w-full px-3 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold mb-1">Perfil base</label>
                      <select
                        value={newRole}
                        onChange={(e) => handleRolePresetChange(e.target.value as StaffRole)}
                        className="w-full px-3 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 text-sm"
                      >
                        <option value="GERENTE">GERENTE</option>
                        <option value="ATENDENTE">ATENDENTE / CAIXA</option>
                        <option value="COZINHA">COZINHA</option>
                        <option value="DONO">SÓCIO / DONO</option>
                      </select>
                    </div>
                  </div>

                  {/* 9 Checkboxes */}
                  <div className="space-y-2">
                    <p className="text-xs font-semibold text-stone-700 dark:text-stone-300">
                      Permissões granulares (personalize por checkbox):
                    </p>
                    <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                      {PERMISSION_LABELS.map((perm) => (
                        <label
                          key={perm.key}
                          className="flex items-start gap-2.5 p-3 rounded-xl bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-700 cursor-pointer min-h-[44px]"
                        >
                          <input
                            type="checkbox"
                            checked={newPermissions[perm.key]}
                            onChange={() => handleToggleNewPerm(perm.key)}
                            className="mt-0.5 w-4 h-4 accent-[#EA1D2C] rounded"
                          />
                          <div className="min-w-0">
                            <span className="block text-xs font-semibold">{perm.label}</span>
                            <span className="block text-[11px] text-stone-500 dark:text-stone-400">
                              {perm.description}
                            </span>
                          </div>
                        </label>
                      ))}
                    </div>
                  </div>

                  {teamFeedback && (
                    <p className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
                      {teamFeedback}
                    </p>
                  )}

                  <button
                    type="submit"
                    disabled={savingStaff}
                    className="px-5 py-2.5 min-h-[44px] max-md:w-full rounded-xl bg-[#EA1D2C] text-white text-xs font-semibold hover:bg-red-700 disabled:opacity-60"
                  >
                    {savingStaff ? 'Salvando...' : 'Gerar convite de equipe'}
                  </button>
                </form>
              ) : (
                <p className="text-xs text-stone-500 dark:text-stone-400">
                  Apenas o proprietário do estabelecimento ou Master pode adicionar ou alterar permissões da equipe.
                </p>
              )}
            </div>

            {/* Active Staff List */}
            <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-6 space-y-4">
              <h3 className="font-display text-lg font-bold">
                Equipe cadastrada ({staffList.length})
              </h3>
              {loadingTeam ? (
                <div className="h-24 rounded-2xl bg-stone-100 dark:bg-stone-800 animate-pulse" />
              ) : staffList.length === 0 ? (
                <p className="text-sm text-stone-500 dark:text-stone-400">
                  Nenhum funcionário ativo vinculado além do proprietário.
                </p>
              ) : (
                <div className="space-y-4">
                  {staffList.map((member) => (
                    <div
                      key={member.uid}
                      className="p-4 rounded-2xl border border-stone-200 dark:border-stone-800 space-y-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div>
                          <p className="text-sm font-bold">{member.name}</p>
                          <p className="text-xs text-stone-500 dark:text-stone-400">
                            {member.role} · {member.phone} {member.email ? `· ${member.email}` : ''}
                          </p>
                        </div>
                        {isOwnerOrMaster && (
                          <button
                            type="button"
                            onClick={() => handleRemoveStaff(member.uid)}
                            className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] max-md:min-h-[44px] rounded-xl text-xs font-semibold text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            Remover
                          </button>
                        )}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        {PERMISSION_LABELS.map((perm) => (
                          <label
                            key={perm.key}
                            className={`flex items-center gap-2 text-xs p-2 max-md:min-h-[44px] rounded-lg border ${
                              member.permissions[perm.key]
                                ? 'border-stone-300 dark:border-stone-700 bg-stone-50 dark:bg-stone-800/60 font-medium'
                                : 'border-stone-100 dark:border-stone-800 text-stone-400'
                            }`}
                          >
                            <input
                              type="checkbox"
                              disabled={!isOwnerOrMaster}
                              checked={Boolean(member.permissions[perm.key])}
                              onChange={() => handleToggleStaffPermission(member, perm.key)}
                              className="w-3.5 h-3.5 accent-[#EA1D2C]"
                            />
                            <span className="truncate">{perm.label}</span>
                          </label>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {invitesList.filter((i) => i.status === 'pending').length > 0 && (
                <div className="pt-4 border-t border-stone-200 dark:border-stone-800 space-y-3">
                  <h4 className="text-sm font-bold">Convites pendentes</h4>
                  {invitesList
                    .filter((i) => i.status === 'pending')
                    .map((inv) => (
                      <div
                        key={inv.id}
                        className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-xl bg-stone-50 dark:bg-stone-800/50 text-xs"
                      >
                        <div>
                          <span className="font-bold">{inv.name}</span> · {inv.role} ·{' '}
                          {inv.email || inv.phone}
                        </div>
                        {isOwnerOrMaster && (
                          <button
                            type="button"
                            onClick={() => handleRevokeInvite(inv.id)}
                            className="text-red-600 font-semibold hover:underline"
                          >
                            Revogar
                          </button>
                        )}
                      </div>
                    ))}
                </div>
              )}
            </div>
          </div>
        )}

        {!isDelinquentLocked && section === 'settings' && (
          <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-6 space-y-6">
            <div>
              <h2 className="font-display text-xl font-bold">Link próprio e QR Code da loja</h2>
              <p className="text-sm text-stone-600 dark:text-stone-400">
                Compartilhe este link na bio do Instagram, WhatsApp ou imprima o QR Code para mesas e embalagens.
              </p>
            </div>

            <div className="flex flex-col sm:flex-row items-start sm:items-center gap-6">
              <div className="p-4 bg-white rounded-2xl border border-stone-200 shrink-0">
                <QRCodeSVG value={publicStoreUrl} size={156} />
              </div>
              <div className="space-y-3 min-w-0 flex-1">
                <p className="text-xs font-semibold text-stone-500">URL exclusiva</p>
                <p className="font-mono text-sm break-all bg-stone-50 dark:bg-stone-800 p-3 rounded-xl border border-stone-200 dark:border-stone-700">
                  {publicStoreUrl}
                </p>
                <div className="flex flex-wrap gap-3">
                  <button
                    type="button"
                    onClick={handleCopyLink}
                    className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[44px] rounded-xl bg-[#EA1D2C] text-white text-xs font-semibold"
                  >
                    {copiedLink ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                    {copiedLink ? 'Link copiado' : 'Copiar link'}
                  </button>
                  <Link
                    to={`/r/${activeStore.slug}`}
                    className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 text-xs font-semibold"
                  >
                    <ExternalLink className="w-4 h-4" />
                    Abrir loja pública
                  </Link>
                </div>
              </div>
            </div>
            {isOwnerOrMaster && (
              <div className="pt-5 border-t border-stone-200 dark:border-stone-800 flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-start gap-2.5 max-w-xl">
                  <ShieldCheck className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
                  <div className="text-xs">
                    <p className="font-bold">Autorizar acesso de suporte Master (LGPD)</p>
                    <p className="text-stone-500">
                      Permite que o suporte da plataforma abra o painel da sua loja temporariamente para ajudar em configurações. Todo acesso é gravado em log auditável.
                    </p>
                  </div>
                </div>
                <label className="inline-flex items-center gap-2 text-xs font-bold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(activeStore.supportAccessConsent)}
                    onChange={async (e) => {
                      await updateDoc(doc(db, 'stores', activeStore.id), {
                        supportAccessConsent: e.target.checked,
                        updatedAt: serverTimestamp(),
                      });
                      await refreshSessionData();
                    }}
                    className="w-4 h-4 accent-[#EA1D2C]"
                  />
                  {activeStore.supportAccessConsent ? 'Autorizado' : 'Desativado'}
                </label>
              </div>
            )}
          </div>
        )}

        {!isDelinquentLocked && section === 'settings' && (
          <NotificationSettingsPanel scope="loja" />
        )}

        {!isDelinquentLocked && section === 'theme' && hasPermission('editStoreTheme') && (
          <AppearanceStudioPanel store={activeStore} onStoreUpdated={refreshSessionData} />
        )}

        {(section === 'subscription' || isDelinquentLocked) && (
          <StoreSubscriptionPanel store={activeStore} onStoreUpdated={refreshSessionData} />
        )}
      </div>

      <MobileBottomNav
        primaryItems={mobilePrimarySections}
        moreItems={mobileMoreSections}
        activeId={section}
        moreTitle="Módulos da Loja"
      />
    </div>
  );
}
