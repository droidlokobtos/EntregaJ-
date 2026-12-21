import { initializeApp } from 'firebase/app';
import { getAuth, signInAnonymously, User } from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

export const app = initializeApp(firebaseConfig);

const appCheckEnv = import.meta.env as Record<string, string | undefined> | undefined;
const recaptchaSiteKey = (appCheckEnv?.['VITE_RECAPTCHA_V3_SITE_KEY'] || '').trim();

export function isAppCheckConfigured(): boolean {
  return recaptchaSiteKey.length > 8;
}

// Optional: App Check is only loaded and initialized if VITE_RECAPTCHA_V3_SITE_KEY is explicitly configured.
if (typeof window !== 'undefined' && isAppCheckConfigured()) {
  void import('firebase/app-check')
    .then(({ initializeAppCheck, ReCaptchaV3Provider }) => {
      initializeAppCheck(app, {
        provider: new ReCaptchaV3Provider(recaptchaSiteKey),
        isTokenAutoRefreshEnabled: true,
      });
    })
    .catch((err) => {
      console.warn('App Check não pôde ser inicializado neste ambiente:', err);
    });
}

export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);

let anonymousSignInPromise: Promise<User> | null = null;

/**
 * Guarantees a real Firebase Auth UID for guest customers using Firebase Anonymous Auth.
 * If a user (permanent or anonymous) is already signed in, returns that user immediately.
 */
export async function ensureAuthenticatedCustomer(): Promise<User> {
  if (auth.currentUser) {
    return auth.currentUser;
  }
  if (!anonymousSignInPromise) {
    anonymousSignInPromise = signInAnonymously(auth)
      .then((cred) => cred.user)
      .catch((err: unknown) => {
        const code = (err as { code?: string } | null)?.code || '';
        if (
          code === 'auth/operation-not-allowed' ||
          code === 'auth/admin-restricted-operation'
        ) {
          throw new Error(
            'O checkout como convidado requer o provedor "Anônimo" ativado no Firebase Console (Authentication → Sign-in method → Anônimo). Você também pode entrar com Google ou Telefone.'
          );
        }
        throw err;
      })
      .finally(() => {
        anonymousSignInPromise = null;
      });
  }
  return anonymousSignInPromise;
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

let connectionTested = false;

export async function testConnection(): Promise<void> {
  if (connectionTested) return;
  connectionTested = true;
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Verifique a configuração do Firebase: cliente offline.');
    }
  }
}
