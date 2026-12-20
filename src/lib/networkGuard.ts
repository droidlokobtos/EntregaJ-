/**
 * Pure online connectivity guard for Firestore/API mutations.
 * Kept separate from Vite virtual PWA hooks so unit tests run cleanly in Node.
 */
export function assertOnline(actionLabel = 'realizar esta ação'): void {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error(
      `Você está sem conexão com a internet. Reconecte-se para ${actionLabel}.`
    );
  }
}
