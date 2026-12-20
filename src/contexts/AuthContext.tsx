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
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType, testConnection } from '../lib/firebase';
import { unregisterCurrentDevicePushToken } from '../lib/pushService';
import { sanitizeText } from '../lib/validators';
import {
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

interface AuthContextValue {
  authReady: boolean;
  firebaseUser: User | null;
  profile: UserProfile | null;
  privateInfo: UserPrivateInfo | null;
  memberships: UserMembership[];
  pendingInvites: StaffInvite[];
  activeStore: Store | null;
  activePermissions: StorePermissions | null;
  isMaster: boolean;
  effectiveRole: UserRole;
  guestSession: GuestSession | null;
  darkMode: boolean;
  toggleDarkMode: () => void;
  hasPermission: (perm: StorePermissionKey) => boolean;
  signInWithGoogle: () => Promise<void>;
  sendPhoneOtp: (phoneE164: string, recaptchaContainerId: string) => Promise<ConfirmationResult>;
  loginAsGuest: (name: string, phone: string) => void;
  logoutGuest: () => void;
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
  const [isMasterDoc, setIsMasterDoc] = useState(false);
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

  const isMaster = useMemo(() => {
    if (!firebaseUser) return false;
    const isBootstrap =
      firebaseUser.email === BOOTSTRAP_MASTER_EMAIL && firebaseUser.emailVerified === true;
    return isBootstrap || isMasterDoc;
  }, [firebaseUser, isMasterDoc]);

  const loadUserWorkspace = useCallback(async (user: User) => {
    const uid = user.uid;
    const isBootstrapMaster =
      user.email === BOOTSTRAP_MASTER_EMAIL && user.emailVerified === true;

    // 1. Check /admins/{uid}
    let hasAdminDoc = false;
    try {
      const adminSnap = await getDoc(doc(db, 'admins', uid));
      hasAdminDoc = adminSnap.exists();
    } catch {
      hasAdminDoc = false;
    }
    setIsMasterDoc(hasAdminDoc);

    // 2. Load or initialize /users/{uid} and /users/{uid}/private/info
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

    // 3. Load user store memberships
    let loadedMemberships: UserMembership[] = [];
    try {
      const mQuery = query(collection(db, 'users', uid, 'memberships'), limit(30));
      const mSnap = await getDocs(mQuery);
      loadedMemberships = mSnap.docs.map((d) => d.data() as UserMembership).filter((m) => m.active);
      setMemberships(loadedMemberships);
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, `users/${uid}/memberships`);
    }

    // 4. Load pending staff invites matching verified email or phone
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

    // 5. Load active store + RBAC permissions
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
          setActiveStore(storeData);

          if (isBootstrapMaster || hasAdminDoc || storeData.ownerId === uid) {
            setActivePermissions(DEFAULT_ROLE_PERMISSIONS.DONO);
          } else {
            const staffSnap = await getDoc(doc(db, 'stores', targetStoreId, 'staff', uid));
            if (staffSnap.exists() && staffSnap.data().active === true) {
              setActivePermissions(staffSnap.data().permissions as StorePermissions);
            } else {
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
        setIsMasterDoc(false);
      }
      setAuthReady(true);
    });
    return unsub;
  }, [loadUserWorkspace]);

  const effectiveRole: UserRole = useMemo(() => {
    if (isMaster) return 'MASTER';
    if (activeStore && firebaseUser && activeStore.ownerId === firebaseUser.uid) return 'DONO';
    if (activeStore) {
      const m = memberships.find((item) => item.storeId === activeStore.id);
      if (m) return m.role;
    }
    if (profile?.role) return profile.role;
    return 'CLIENTE';
  }, [isMaster, activeStore, firebaseUser, memberships, profile]);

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

  const loginAsGuest = useCallback((name: string, phone: string) => {
    const session: GuestSession = {
      name: sanitizeText(name, VALIDATION_LIMITS.DISPLAY_NAME_MAX),
      phone: sanitizeText(phone, VALIDATION_LIMITS.PHONE_MAX),
      lgpdAccepted: true,
    };
    setGuestSession(session);
    try {
      localStorage.setItem(GUEST_STORAGE_KEY, JSON.stringify(session));
    } catch {
      // ignore
    }
  }, []);

  const logoutGuest = useCallback(() => {
    setGuestSession(null);
    try {
      localStorage.removeItem(GUEST_STORAGE_KEY);
    } catch {
      // ignore
    }
  }, []);

  const signOutUser = useCallback(async () => {
    const uid = auth.currentUser?.uid;
    if (uid) {
      await unregisterCurrentDevicePushToken(uid);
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
    if (!firebaseUser) return JSON.stringify({ guestSession }, null, 2);
    const payload = {
      exportedAt: new Date().toISOString(),
      profile,
      privateInfo,
      memberships,
    };
    return JSON.stringify(payload, null, 2);
  }, [firebaseUser, guestSession, profile, privateInfo, memberships]);

  const deleteMyAccountData = useCallback(async () => {
    if (!firebaseUser) {
      logoutGuest();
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
    if (firebaseUser) {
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
    isMaster,
    effectiveRole,
    guestSession,
    darkMode,
    toggleDarkMode,
    hasPermission,
    signInWithGoogle,
    sendPhoneOtp,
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
