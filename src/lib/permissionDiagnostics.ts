import { auth } from './firebase';

export type DiagnosticOperation =
  | 'get'
  | 'list'
  | 'create'
  | 'update'
  | 'delete'
  | 'transaction'
  | 'callable';

export interface DiagnosticWritePlanEntry {
  step: string;
  operation: DiagnosticOperation;
  path: string;
  fieldNames: string[];
}

export interface OrderDiagnosticReplayContext {
  storeId: string;
  orderSource: 'web' | 'manual';
  orderId: string;
  idempotencyKey: string;
  orderPayload: Record<string, unknown>;
  privatePayload: Record<string, unknown>;
  idempotencyPayload: Record<string, unknown>;
  storeCounterWrite: {
    operation: 'create' | 'update';
    payload: Record<string, unknown>;
  };
  rateLimitWrites?: {
    uid: {
      docId: string;
      operation: 'create' | 'update';
      payload: Record<string, unknown>;
      updateFields: Record<string, unknown>;
    };
    phone: {
      docId: string;
      operation: 'create' | 'update';
      payload: Record<string, unknown>;
      updateFields: Record<string, unknown>;
    };
  };
  couponUpdate?: {
    couponId: string;
    payload: Record<string, unknown>;
  };
  couponUsage?: {
    usageId: string;
    payload: Record<string, unknown>;
  };
  addressPayload?: Record<string, unknown>;
}

export interface PermissionErrorDiagnostic {
  step: string;
  operation: DiagnosticOperation;
  path: string;
  uid: string | null;
  isAnonymous: boolean;
  emailVerified: boolean;
  role: string;
  fieldNames: string[];
  writePlan?: DiagnosticWritePlanEntry[];
  /** In-memory DEV-only replay snapshot for Master order diagnostics (never logged or copied). */
  devReplayContext?: OrderDiagnosticReplayContext;
  /** Compact DEV-only per-document probe summary (zero PII) when tx_commit_order fails. */
  autoProbeSummary?: {
    stepId: string;
    path: string;
    operation: DiagnosticOperation;
    status: 'PERMITIDO' | 'NEGADO' | 'IGNORADO';
    errorCode: string;
  }[];
  errorCode: string;
  errorMessage: string;
  timestamp: string;
}

type ErrorWithDiagnostic = Error & {
  code?: string;
  permissionDiagnostic?: PermissionErrorDiagnostic;
};

export function isPermissionDeniedError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = 'code' in err ? String((err as { code?: unknown }).code || '') : '';
  const msg = 'message' in err ? String((err as { message?: unknown }).message || '') : '';
  return (
    code === 'permission-denied' ||
    code === 'firestore/permission-denied' ||
    msg.includes('Missing or insufficient permissions') ||
    msg.includes('PERMISSION_DENIED')
  );
}

export function extractErrorCode(err: unknown): string {
  if (err && typeof err === 'object' && 'code' in err && (err as { code?: unknown }).code) {
    return String((err as { code?: unknown }).code);
  }
  if (isPermissionDeniedError(err)) return 'permission-denied';
  return 'unknown';
}

export function extractErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (err && typeof err === 'object' && 'message' in err) {
    return String((err as { message?: unknown }).message);
  }
  return String(err);
}

/**
 * Extracts ONLY top-level key names (never values / PII) from an object payload.
 */
export function extractFieldNames(payload: Record<string, unknown> | null | undefined): string[] {
  if (!payload || typeof payload !== 'object') return [];
  return Object.keys(payload)
    .filter((k) => payload[k] !== undefined)
    .sort();
}

export function buildPermissionDiagnostic(params: {
  step: string;
  operation: DiagnosticOperation;
  path: string;
  role?: string;
  fieldNames?: string[];
  writePlan?: DiagnosticWritePlanEntry[];
  devReplayContext?: OrderDiagnosticReplayContext;
  error: unknown;
}): PermissionErrorDiagnostic {
  const user = auth.currentUser;
  return {
    step: params.step,
    operation: params.operation,
    path: params.path,
    uid: user?.uid || null,
    isAnonymous: Boolean(user?.isAnonymous),
    emailVerified: Boolean(user?.emailVerified),
    role: params.role || (user ? (user.isAnonymous ? 'CONVIDADO_ANONIMO' : 'CLIENTE') : 'VISITANTE'),
    fieldNames: params.fieldNames ? [...params.fieldNames] : [],
    ...(params.writePlan && params.writePlan.length > 0 ? { writePlan: params.writePlan } : {}),
    ...(import.meta.env.DEV && params.devReplayContext
      ? { devReplayContext: params.devReplayContext }
      : {}),
    errorCode: extractErrorCode(params.error),
    errorMessage: extractErrorMessage(params.error),
    timestamp: new Date().toISOString(),
  };
}

export function attachPermissionDiagnostic(
  err: unknown,
  diagnostic: PermissionErrorDiagnostic
): Error {
  const target: ErrorWithDiagnostic =
    err instanceof Error ? (err as ErrorWithDiagnostic) : new Error(extractErrorMessage(err));
  // Preserve the earliest (most specific) step diagnostic if already attached
  if (!target.permissionDiagnostic) {
    target.permissionDiagnostic = diagnostic;
  }
  return target;
}

export function extractPermissionDiagnostic(err: unknown): PermissionErrorDiagnostic | null {
  if (!err || typeof err !== 'object') return null;
  const diag = (err as ErrorWithDiagnostic).permissionDiagnostic;
  return diag && typeof diag === 'object' ? diag : null;
}
