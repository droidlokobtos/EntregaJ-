import { useCallback, useRef, useState } from 'react';
import { collection, doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { auth, db } from './firebase';

export interface ClientErrorInput {
  source: 'react_boundary' | 'window_error' | 'unhandled_rejection' | 'action_error';
  message: string;
  stack?: string;
  route?: string;
  context?: string;
}

const recentErrorHashes = new Map<string, number>();

/**
 * Records structured web client errors in Firestore `clientErrors` (replacement for
 * Firebase Crashlytics, which does not have a Web SDK), throttled to avoid log storms.
 */
export async function logClientError(input: ClientErrorInput): Promise<void> {
  if (typeof window === 'undefined') return;
  const uid = auth.currentUser?.uid;
  const route = input.route || window.location.pathname;
  const key = `${input.source}:${route}:${input.message.slice(0, 80)}`;
  const now = Date.now();
  const prev = recentErrorHashes.get(key) || 0;
  if (now - prev < 30_000) return;
  recentErrorHashes.set(key, now);

  console.error('[EntregaJá Error]', input.source, input.message);

  // Only write to Firestore when authenticated (matches Security Rules anti-spam guard)
  if (!uid) return;

  try {
    const ref = doc(collection(db, 'clientErrors'));
    await setDoc(ref, {
      id: ref.id,
      uid,
      source: input.source,
      message: input.message.slice(0, 400),
      stack: input.stack ? input.stack.slice(0, 1200) : '',
      route: route.slice(0, 160),
      context: input.context ? input.context.slice(0, 200) : '',
      userAgent: navigator.userAgent.slice(0, 180),
      createdAt: serverTimestamp(),
    });
  } catch {
    // Never throw inside error logger
  }
}

let globalListenersInstalled = false;

export function installGlobalClientErrorListeners(): void {
  if (typeof window === 'undefined' || globalListenersInstalled) return;
  globalListenersInstalled = true;

  window.addEventListener('error', (event) => {
    const msg = event.message || 'Erro de execução não tratado';
    // Ignore benign ResizeObserver / extension noise
    if (msg.includes('ResizeObserver') || msg.includes('Script error')) return;
    void logClientError({
      source: 'window_error',
      message: msg,
      stack: event.error instanceof Error ? event.error.stack : undefined,
    });
  });

  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason;
    const msg =
      reason instanceof Error
        ? reason.message
        : typeof reason === 'string'
          ? reason
          : 'Promessa rejeitada sem tratamento';
    void logClientError({
      source: 'unhandled_rejection',
      message: msg,
      stack: reason instanceof Error ? reason.stack : undefined,
    });
  });
}

/**
 * Protects critical buttons (create order, accept offer, confirm Pix) against
 * accidental double-clicks and concurrent re-submissions.
 */
export function useSafeAction<TArgs extends unknown[], TResult>(
  fn: (...args: TArgs) => Promise<TResult>,
  cooldownMs = 450
) {
  const inFlightRef = useRef(false);
  const lastDoneRef = useRef(0);
  const [busy, setBusy] = useState(false);

  const run = useCallback(
    async (...args: TArgs): Promise<TResult | undefined> => {
      const now = Date.now();
      if (inFlightRef.current || now - lastDoneRef.current < cooldownMs) {
        return undefined;
      }
      inFlightRef.current = true;
      setBusy(true);
      try {
        return await fn(...args);
      } finally {
        inFlightRef.current = false;
        lastDoneRef.current = Date.now();
        setBusy(false);
      }
    },
    [fn, cooldownMs]
  );

  return { run, busy };
}
