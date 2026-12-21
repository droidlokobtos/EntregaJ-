import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  ConfirmationResult,
  GoogleAuthProvider,
  RecaptchaVerifier,
  User,
  onAuthStateChanged,
  signInWithPhoneNumber,
  signInWithPopup,
  signOut,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { getCourierRegistrationStatus } from '../lib/dispatchService';
import { getDevE2ESession } from '../lib/e2eHarness';
import {
  auth,
  db,
  ensureAuthenticatedCustomer,
  handleFirestoreError,
  OperationType,
  testConnection,
} from '../lib/firebase';
import { unregisterCurrentDevicePushToken } from '../lib/pushService';
import { sanitizeText } from '../lib/validators';
import {
  Courier,
  CourierRegistrationStatus,
  DEFAULT_ROLE_PERMISSIONS,
  GuestSession,
  StaffInvite,
  Store,
  StorePermissionKey,
  StorePermissions,
  UserMembership,
  UserPrivateInfo,
  UserProfile,
  UserRole,
  VALIDATION_LIMITS,
} from '../types/domain';

const BOOTSTRAP_MASTER_EMAIL = 'wesleiwilliamemprego@gmail.com';
const GUEST_STORAGE_KEY = 'entregaja_guest_session';
const THEME_STORAGE_KEY = 'entregaja_dark_mode';
const VIEW_MODE_STORAGE_KEY = 'entregaja_view_mode_v1';

export type WorkspaceViewMode = 'customer' | 'staff';

interface AuthContextValue {
  authReady: boolean;
  firebaseUser: User | null;
  profile: UserProfile | null;
  privateInfo: UserPrivateInfo | null;
  memberships: UserMembership[];
  pendingInvites: StaffInvite[];
  activeStore: Store | null;
  activePermissions: StorePermissions | null;
  courierProfile: Courier | null;
  courierStatus: 'none' | CourierRegistrationStatus;
  isApprovedCourier: boolean;
  isPendingCourier: boolean;
  isBlockedCourier: boolean;
  isMaster: boolean;
  hasStoreAccess: boolean;
  hasAnyManagementRole: boolean;
  viewMode: WorkspaceViewMode;
  setViewMode: (mode: WorkspaceViewMode) => void;
  effectiveRole: UserRole;
  guestSession: GuestSession | null;
  isAnonymousGuest: boolean;
  darkMode: boolean;
  toggleDarkMode: () => void;
  hasPermission: (perm: StorePermissionKey) => boolean;
  signInWithGoogle: () => Promise<void>;
  sendPhoneOtp: (phoneE164: string, recaptchaContainerId: string) => Promise<ConfirmationResult>;
  ensureAnonymousSession: () => Promise<User>;
  loginAsGuest: (name: string, phone: string) => Promise<User>;
  logoutGuest: () => Promise<void>;
  signOutUser: () => Promise<void>;
  switchActiveStore: (storeId: string) => Promise<void>;
  claimStaffInvite: (invite: StaffInvite) => Promise<void>;
  acceptLgpdConsent: () => Promise<void>;
  exportMyData: () => Promise<string>;
  deleteMyAccountData: () => Promise<void>;
  refreshSessionData: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [privateInfo, setPrivateInfo] = useState<UserPrivateInfo | null>(null);
  const [memberships, setMemberships] = useState<UserMembership[]>([]);
  const [pendingInvites, setPendingInvites] = useState<StaffInvite[]>([]);
  const [activeStore, setActiveStore] = useState<Store | null>(null);
  const [activePermissions, setActivePermissions] = useState<StorePermissions | null>(null);
  const [courierProfile, setCourierProfile] = useState<Courier | null>(null);
  const [isMasterDoc, setIsMasterDoc] = useState(false);
  const [rawViewMode, setRawViewMode] = useState<WorkspaceViewMode>(() => {
    try {
      return localStorage.getItem(VIEW_MODE_STORAGE_KEY) === 'customer' ? 'customer' : 'staff';
    } catch {
      return 'staff';
    }
  });
  const [guestSession, setGuestSession] = useState<GuestSession | null>(() => {
    try {
      const raw = localStorage.getItem(GUEST_STORAGE_KEY);
      return raw ? (JSON.parse(raw) as GuestSession) : null;
    } catch {
      return null;
    }
  });
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem(THEME_STORAGE_KEY) === 'true';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, String(darkMode));
    } catch {
      // ignore
    }
  }, [darkMode]);

  useEffect(() => {
    testConnection();
  }, []);

  const isAnonymousGuest = Boolean(firebaseUser?.isAnonymous);

  const isMaster = useMemo(() => {
    if (!firebaseUser || firebaseUser.isAnonymous) return false;
    const isBootstrap =
      firebaseUser.email === BOOTSTRAP_MASTER_EMAIL && firebaseUser.emailVerified === true;
    return isBootstrap || isMasterDoc;
  }, [firebaseUser, isMasterDoc]);

  const courierStatus: 'none' | CourierRegistrationStatus = useMemo(() => {
    if (!courierProfile) return 'none';
    return getCourierRegistrationStatus(courierProfile);
  }, [courierProfile]);

  const isApprovedCourier = useMemo(
    () => Boolean(courierProfile && courierProfile.approved === true && courierStatus === 'APROVADO'),
    [courierProfile, courierStatus]
  );

  const isPendingCourier = useMemo(
    () => Boolean(courierProfile && courierStatus === 'PENDENTE'),
    [courierProfile, courierStatus]
  );

  const isBlockedCourier = useMemo(
    () =>
      Boolean(
        courierProfile && (courierStatus === 'BLOQUEADO' || courierStatus === 'REPROVADO')
      ),
    [courierProfile, courierStatus]
  );

  const hasStoreAccess = useMemo(() => {
    if (!firebaseUser) return false;
    if (isMaster) return Boolean(activeStore || memberships.length > 0);
    if (!activeStore) return false;
    if (activeStore.ownerId === firebaseUser.uid) return true;
    return Boolean(activePermissions);
  }, [firebaseUser, isMaster, activeStore, memberships.length, activePermissions]);

  const hasAnyManagementRole = useMemo(
    () => isMaster || hasStoreAccess || isApprovedCourier,
    [isMaster, hasStoreAccess, isApprovedCourier]
  );

  // Pure customers are ALWAYS locked to 'customer' viewMode
  const viewMode: WorkspaceViewMode = hasAnyManagementRole ? rawViewMode : 'customer';

  const setViewMode = useCallback(
    (mode: WorkspaceViewMode) => {
      const next: WorkspaceViewMode = hasAnyManagementRole ? mode : 'customer';
      setRawViewMode(next);
      try {
        localStorage.setItem(VIEW_MODE_STORAGE_KEY, next);
      } catch {
        // ignore
      }
    },
    [hasAnyManagementRole]
  );

  const loadUserWorkspace = useCallback(async (user: User) => {
    const uid = user.uid;

    // Anonymous guest auth: keep strictly as customer session without writing verified-only /users/{uid} profile
    if (user.isAnonymous) {
      setIsMasterDoc(false);
      setCourierProfile(null);
      setProfile(null);
      setPrivateInfo(null);
      setMemberships([]);
      setPendingInvites([]);
      setActiveStore(null);
      setActivePermissions(null);
      return;
    }

    const isBootstrapMaster =
      user.email === BOOTSTRAP_MASTER_EMAIL && user.emailVerified === true;

    // 1. Check /admins/{uid} (strictly server-verified active admin doc)
    let hasAdminDoc = false;
    try {
      const adminSnap = await getDoc(doc(db, 'admins', uid));
      hasAdminDoc = adminSnap.exists() && adminSnap.data().active !== false;
    } catch {
      hasAdminDoc = false;
    }
    setIsMasterDoc(hasAdminDoc);

    // 2. Check /couriers/{uid}
    try {
      const courierSnap = await getDoc(doc(db, 'couriers', uid));
      setCourierProfile(courierSnap.exists() ? (courierSnap.data() as Courier) : null);
    } catch {
      setCourierProfile(null);
    }

    // 3. Load or initialize /users/{uid} and /users/{uid}/private/info
    const userRef = doc(db, 'users', uid);
    let userSnap;
    try {
      userSnap = await getDoc(userRef);
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, `users/${uid}`);
    }

    let loadedProfile: UserProfile;
    if (!userSnap.exists()) {
      const initialRole: UserRole = isBootstrapMaster || hasAdminDoc ? 'MASTER' : 'CLIENTE';
      const displayName = sanitizeText(
        user.displayName || user.phoneNumber || user.email?.split('@')[0] || 'Usuário EntregaJá',
        VALIDATION_LIMITS.DISPLAY_NAME_MAX
      );
      const newProfilePayload = {
        uid,
        displayName,
        ...(user.photoURL ? { photoURL: user.photoURL.slice(0, 500) } : {}),
        role: initialRole,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      const privatePayload = {
        uid,
        ...(user.email ? { email: user.email.slice(0, VALIDATION_LIMITS.EMAIL_MAX) } : {}),
        ...(user.phoneNumber ? { phone: user.phoneNumber.slice(0, VALIDATION_LIMITS.PHONE_MAX) } : {}),
        lgpdAccepted: false,
        updatedAt: serverTimestamp(),
      };
      const batch = writeBatch(db);
      batch.set(userRef, newProfilePayload);
      batch.set(doc(db, 'users', uid, 'private', 'info'), privatePayload);
      try {
        await batch.commit();
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, `users/${uid}`);
      }
      loadedProfile = {
        uid,
        displayName,
        photoURL: user.photoURL || undefined,
        role: initialRole,
      };
      setPrivateInfo({
        uid,
        email: user.email || undefined,
        phone: user.phoneNumber || undefined,
        lgpdAccepted: false,
      });
    } else {
      loadedProfile = userSnap.data() as UserProfile;
      try {
        const privSnap = await getDoc(doc(db, 'users', uid, 'private', 'info'));
        if (privSnap.exists()) {
          setPrivateInfo(privSnap.data() as UserPrivateInfo);
        } else {
          setPrivateInfo(null);
        }
      } catch (error) {
        handleFirestoreError(error, OperationType.GET, `users/${uid}/private/info`);
      }
    }
    setProfile(loadedProfile);

    // 4. Load user store memberships
    let loadedMemberships: UserMembership[] = [];
    try {
      const mQuery = query(collection(db, 'users', uid, 'memberships'), limit(30));
      const mSnap = await getDocs(mQuery);
      loadedMemberships = mSnap.docs.map((d) => d.data() as UserMembership).filter((m) => m.active);
      setMemberships(loadedMemberships);
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, `users/${uid}/memberships`);
    }

    // 5. Load pending staff invites matching verified email or phone
    const invitesFound: StaffInvite[] = [];
    if (user.emailVerified && user.email) {
      try {
        const invQ = query(
          collection(db, 'staffInvites'),
          where('email', '==', user.email),
          where('status', '==', 'pending'),
          limit(10)
        );
        const invSnap = await getDocs(invQ);
        invSnap.forEach((d) => invitesFound.push(d.data() as StaffInvite));
      } catch {
        // Skip if no matching invite permissions
      }
    }
    if (user.phoneNumber) {
      try {
        const invQ = query(
          collection(db, 'staffInvites'),
          where('phone', '==', user.phoneNumber),
          where('status', '==', 'pending'),
          limit(10)
        );
        const invSnap = await getDocs(invQ);
        invSnap.forEach((d) => {
          if (!invitesFound.some((i) => i.id === d.id)) {
            invitesFound.push(d.data() as StaffInvite);
          }
        });
      } catch {
        // Skip if no matching invite
      }
    }
    setPendingInvites(invitesFound);

    // 6. Load active store + server-verified RBAC permissions
    const targetStoreId =
      loadedProfile.activeStoreId ||
      (loadedMemberships.length > 0 ? loadedMemberships[0].storeId : undefined);

    if (targetStoreId) {
      if (!loadedProfile.activeStoreId) {
        updateDoc(userRef, {
          activeStoreId: targetStoreId,
          updatedAt: serverTimestamp(),
        }).catch(() => {});
        loadedProfile = { ...loadedProfile, activeStoreId: targetStoreId };
        setProfile(loadedProfile);
      }
      try {
        const storeSnap = await getDoc(doc(db, 'stores', targetStoreId));
        if (storeSnap.exists()) {
          const storeData = storeSnap.data() as Store;
          if (isBootstrapMaster || hasAdminDoc || storeData.ownerId === uid) {
            setActiveStore(storeData);
            setActivePermissions(DEFAULT_ROLE_PERMISSIONS.DONO);
          } else {
            const staffSnap = await getDoc(doc(db, 'stores', targetStoreId, 'staff', uid));
            if (staffSnap.exists() && staffSnap.data().active === true) {
              setActiveStore(storeData);
              setActivePermissions(staffSnap.data().permissions as StorePermissions);
            } else {
              // Revoked or non-existent staff doc: strip access immediately
              setActiveStore(null);
              setActivePermissions(null);
            }
          }
        } else {
          setActiveStore(null);
          setActivePermissions(null);
        }
      } catch {
        setActiveStore(null);
        setActivePermissions(null);
      }
    } else {
      setActiveStore(null);
      setActivePermissions(null);
    }
  }, []);

  useEffect(() => {
    // DEV-only E2E session override (tree-shaken completely in production builds)
    const devSession = getDevE2ESession();
    if (devSession) {
      const mockUser = {
        uid: devSession.uid,
        email: devSession.email || null,
        emailVerified: Boolean(devSession.email),
        displayName: devSession.displayName,
        phoneNumber: null,
        photoURL: null,
      } as unknown as User;
      setFirebaseUser(mockUser);
      setIsMasterDoc(Boolean(devSession.isMaster));
      setProfile({
        uid: devSession.uid,
        displayName: devSession.displayName,
        role: devSession.isMaster ? 'MASTER' : 'CLIENTE',
        ...devSession.profile,
      });
      setPrivateInfo({ uid: devSession.uid, email: devSession.email, lgpdAccepted: true });
      setMemberships(devSession.memberships || []);
      setActiveStore(devSession.activeStore ?? null);
      setActivePermissions(devSession.activePermissions ?? null);
      setCourierProfile(devSession.courierProfile ?? null);
      if (devSession.viewMode) setRawViewMode(devSession.viewMode);
      setAuthReady(true);
      return;
    }

    const unsub = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      if (user) {
        await loadUserWorkspace(user);
      } else {
        setProfile(null);
        setPrivateInfo(null);
        setMemberships([]);
        setPendingInvites([]);
        setActiveStore(null);
        setActivePermissions(null);
        setCourierProfile(null);
        setIsMasterDoc(false);
      }
      setAuthReady(true);
    });
    return unsub;
  }, [loadUserWorkspace]);

  // Real-time listeners for IMMEDIATE role/permission revocation (admins, memberships, courier)
  // Skipped for Firebase Anonymous Auth guests (pure customers without privileged roles)
  useEffect(() => {
    if (!firebaseUser || firebaseUser.isAnonymous || getDevE2ESession()) return;
    const uid = firebaseUser.uid;

    const unsubAdmin = onSnapshot(
      doc(db, 'admins', uid),
      (snap) => {
        setIsMasterDoc(snap.exists() && snap.data().active !== false);
      },
      () => {
        setIsMasterDoc(false);
      }
    );

    const unsubCourier = onSnapshot(
      doc(db, 'couriers', uid),
      (snap) => {
        setCourierProfile(snap.exists() ? (snap.data() as Courier) : null);
      },
      () => {
        setCourierProfile(null);
      }
    );

    const unsubMemberships = onSnapshot(
      query(collection(db, 'users', uid, 'memberships'), limit(30)),
      (snap) => {
        const list = snap.docs
          .map((d) => d.data() as UserMembership)
          .filter((m) => m.active);
        setMemberships(list);
      },
      () => {}
    );

    const onWindowFocus = () => {
      void loadUserWorkspace(firebaseUser);
    };
    window.addEventListener('focus', onWindowFocus);
    const interval = window.setInterval(() => {
      void loadUserWorkspace(firebaseUser);
    }, 60_000);

    return () => {
      unsubAdmin();
      unsubCourier();
      unsubMemberships();
      window.removeEventListener('focus', onWindowFocus);
      window.clearInterval(interval);
    };
  }, [firebaseUser, loadUserWorkspace]);

  // Real-time listener on active store staff record -> immediate revocation if removed/deactivated
  useEffect(() => {
    if (!firebaseUser || firebaseUser.isAnonymous || !activeStore || getDevE2ESession()) return;
    if (isMaster || activeStore.ownerId === firebaseUser.uid) return;

    const staffRef = doc(db, 'stores', activeStore.id, 'staff', firebaseUser.uid);
    const unsub = onSnapshot(
      staffRef,
      (snap) => {
        if (!snap.exists() || snap.data().active !== true) {
          setActivePermissions(null);
          setActiveStore(null);
        } else {
          setActivePermissions(snap.data().permissions as StorePermissions);
        }
      },
      () => {
        setActivePermissions(null);
        setActiveStore(null);
      }
    );
    return unsub;
  }, [firebaseUser, activeStore, isMaster]);

  // Strictly derived from verified server documents — NEVER trusts self-writable profile.role
  const effectiveRole: UserRole = useMemo(() => {
    if (isMaster) return 'MASTER';
    if (activeStore && firebaseUser && activeStore.ownerId === firebaseUser.uid) return 'DONO';
    if (activeStore && activePermissions) {
      const m = memberships.find((item) => item.storeId === activeStore.id);
      if (m) return m.role;
      return 'ATENDENTE';
    }
    if (isApprovedCourier) return 'ENTREGADOR';
    return 'CLIENTE';
  }, [isMaster, activeStore, firebaseUser, activePermissions, memberships, isApprovedCourier]);

  const hasPermission = useCallback(
    (perm: StorePermissionKey): boolean => {
      if (isMaster) return true;
      if (activeStore && firebaseUser && activeStore.ownerId === firebaseUser.uid) return true;
      if (!activePermissions) return false;
      if (typeof activePermissions[perm] === 'boolean') {
        return activePermissions[perm];
      }
      const finGranular: StorePermissionKey[] = [
        'viewRevenue',
        'viewCosts',
        'manageExpenses',
        'closeCashRegister',
        'managePayouts',
        'exportFinancial',
      ];
      if (finGranular.includes(perm)) {
        return Boolean(activePermissions.viewFinancial);
      }
      return false;
    },
    [isMaster, activeStore, firebaseUser, activePermissions]
  );

  const signInWithGoogle = useCallback(async () => {
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    await signInWithPopup(auth, provider);
  }, []);

  const sendPhoneOtp = useCallback(
    async (phoneE164: string, recaptchaContainerId: string): Promise<ConfirmationResult> => {
      const verifier = new RecaptchaVerifier(auth, recaptchaContainerId, {
        size: 'invisible',
      });
      return signInWithPhoneNumber(auth, phoneE164, verifier);
    },
    []
  );

  const ensureAnonymousSession = useCallback(async (): Promise<User> => {
    const user = await ensureAuthenticatedCustomer();
    setFirebaseUser(user);
    return user;
  }, []);

  const loginAsGuest = useCallback(async (name: string, phone: string): Promise<User> => {
    const session: GuestSession = {
      name: sanitizeText(name, VALIDATION_LIMITS.DISPLAY_NAME_MAX),
      phone: sanitizeText(phone, VALIDATION_LIMITS.PHONE_MAX),
      lgpdAccepted: true,
    };
    const user = await ensureAuthenticatedCustomer();
    setFirebaseUser(user);
    setGuestSession(session);
    try {
      localStorage.setItem(GUEST_STORAGE_KEY, JSON.stringify(session));
    } catch {
      // ignore
    }
    return user;
  }, []);

  const logoutGuest = useCallback(async () => {
    setGuestSession(null);
    try {
      localStorage.removeItem(GUEST_STORAGE_KEY);
    } catch {
      // ignore
    }
    if (auth.currentUser?.isAnonymous) {
      await signOut(auth).catch(() => {});
    }
  }, []);

  const signOutUser = useCallback(async () => {
    const uid = auth.currentUser?.uid;
    if (uid && !auth.currentUser?.isAnonymous) {
      await unregisterCurrentDevicePushToken(uid);
    }
    setGuestSession(null);
    try {
      localStorage.removeItem(GUEST_STORAGE_KEY);
    } catch {
      // ignore
    }
    await signOut(auth);
  }, []);

  const switchActiveStore = useCallback(
    async (storeId: string) => {
      if (!firebaseUser) return;
      try {
        await updateDoc(doc(db, 'users', firebaseUser.uid), {
          activeStoreId: storeId,
          updatedAt: serverTimestamp(),
        });
        await loadUserWorkspace(firebaseUser);
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, `users/${firebaseUser.uid}`);
      }
    },
    [firebaseUser, loadUserWorkspace]
  );

  const claimStaffInvite = useCallback(
    async (invite: StaffInvite) => {
      if (!firebaseUser) return;
      const uid = firebaseUser.uid;
      const batch = writeBatch(db);

      batch.set(doc(db, 'stores', invite.storeId, 'staff', uid), {
        uid,
        storeId: invite.storeId,
        name: invite.name,
        phone: invite.phone,
        ...(invite.email ? { email: invite.email } : {}),
        role: invite.role,
        permissions: invite.permissions,
        inviteId: invite.id,
        active: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      batch.set(doc(db, 'users', uid, 'memberships', invite.storeId), {
        storeId: invite.storeId,
        storeName: invite.storeName,
        storeSlug: invite.storeSlug,
        role: invite.role,
        active: true,
        updatedAt: serverTimestamp(),
      });

      batch.update(doc(db, 'staffInvites', invite.id), {
        status: 'claimed',
        claimedByUid: uid,
        updatedAt: serverTimestamp(),
      });

      batch.update(doc(db, 'users', uid), {
        activeStoreId: invite.storeId,
        updatedAt: serverTimestamp(),
      });

      try {
        await batch.commit();
        setRawViewMode('staff');
        await loadUserWorkspace(firebaseUser);
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, `staffInvites/${invite.id}`);
      }
    },
    [firebaseUser, loadUserWorkspace]
  );

  const acceptLgpdConsent = useCallback(async () => {
    if (!firebaseUser) return;
    const uid = firebaseUser.uid;
    const batch = writeBatch(db);
    batch.update(doc(db, 'users', uid), {
      lgpdConsentAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.set(
      doc(db, 'users', uid, 'private', 'info'),
      {
        uid,
        ...(firebaseUser.email ? { email: firebaseUser.email } : {}),
        ...(firebaseUser.phoneNumber ? { phone: firebaseUser.phoneNumber } : {}),
        lgpdAccepted: true,
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
    try {
      await batch.commit();
      await loadUserWorkspace(firebaseUser);
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `users/${uid}/private/info`);
    }
  }, [firebaseUser, loadUserWorkspace]);

  const exportMyData = useCallback(async (): Promise<string> => {
    if (!firebaseUser || firebaseUser.isAnonymous) {
      return JSON.stringify({ uid: firebaseUser?.uid || null, guestSession }, null, 2);
    }
    const payload = {
      exportedAt: new Date().toISOString(),
      profile,
      privateInfo,
      memberships,
    };
    return JSON.stringify(payload, null, 2);
  }, [firebaseUser, guestSession, profile, privateInfo, memberships]);

  const deleteMyAccountData = useCallback(async () => {
    if (!firebaseUser || firebaseUser.isAnonymous) {
      await logoutGuest();
      return;
    }
    const uid = firebaseUser.uid;
    try {
      await unregisterCurrentDevicePushToken(uid);
      await deleteDoc(doc(db, 'users', uid, 'private', 'info'));
      await deleteDoc(doc(db, 'users', uid));
      await signOut(auth);
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `users/${uid}`);
    }
  }, [firebaseUser, logoutGuest]);

  const refreshSessionData = useCallback(async () => {
    if (firebaseUser && !getDevE2ESession()) {
      await loadUserWorkspace(firebaseUser);
    }
  }, [firebaseUser, loadUserWorkspace]);

  const toggleDarkMode = useCallback(() => {
    setDarkMode((prev) => !prev);
  }, []);

  const value: AuthContextValue = {
    authReady,
    firebaseUser,
    profile,
    privateInfo,
    memberships,
    pendingInvites,
    activeStore,
    activePermissions,
    courierProfile,
    courierStatus,
    isApprovedCourier,
    isPendingCourier,
    isBlockedCourier,
    isMaster,
    hasStoreAccess,
    hasAnyManagementRole,
    viewMode,
    setViewMode,
    effectiveRole,
    guestSession,
    isAnonymousGuest,
    darkMode,
    toggleDarkMode,
    hasPermission,
    signInWithGoogle,
    sendPhoneOtp,
    ensureAnonymousSession,
    loginAsGuest,
    logoutGuest,
    signOutUser,
    switchActiveStore,
    claimStaffInvite,
    acceptLgpdConsent,
    exportMyData,
    deleteMyAccountData,
    refreshSessionData,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth deve ser usado dentro de AuthProvider');
  return ctx;
}
