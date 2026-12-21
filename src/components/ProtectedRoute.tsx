import React from 'react';
import { Link, Navigate } from 'react-router-dom';
import { Clock, Lock } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { StorePermissionKey } from '../types/domain';

interface ProtectedRouteProps {
  children: React.ReactNode;
  requireAuth?: boolean;
  requireMaster?: boolean;
  requireStoreAccess?: boolean;
  requireStorePermission?: StorePermissionKey;
  requireCourier?: boolean;
}

/**
 * Verifies server-sourced roles BEFORE mounting/rendering any lazy child chunk.
 * - Unauthenticated or pure customers accessing restricted URLs are redirected silently
 *   to "/" with `replace` (never flashing management UI or revealing panel names).
 * - Pending couriers see only a neutral "Cadastro em análise" screen.
 * - Authenticated staff lacking a specific module permission see a neutral 403 message.
 */
export function ProtectedRoute({
  children,
  requireAuth = true,
  requireMaster = false,
  requireStoreAccess = false,
  requireStorePermission,
  requireCourier = false,
}: ProtectedRouteProps) {
  const {
    authReady,
    firebaseUser,
    isMaster,
    hasStoreAccess,
    activeStore,
    hasPermission,
    isApprovedCourier,
    isPendingCourier,
    isBlockedCourier,
  } = useAuth();

  if (!authReady) {
    return (
      <div className="max-w-4xl mx-auto p-6 space-y-4">
        <div className="h-10 w-56 rounded-xl bg-stone-200 dark:bg-stone-800 animate-pulse" />
        <div className="h-44 w-full rounded-2xl bg-stone-200 dark:bg-stone-800 animate-pulse" />
      </div>
    );
  }

  // Unauthenticated visitor hitting any restricted URL -> silent redirect to Home
  if (requireAuth && !firebaseUser) {
    return <Navigate to="/" replace />;
  }

  // Master-only route
  if (requireMaster && !isMaster) {
    return <Navigate to="/" replace />;
  }

  // Courier-only operational route
  if (requireCourier) {
    if (isMaster || isApprovedCourier) {
      return <>{children}</>;
    }
    if (isPendingCourier) {
      return (
        <div className="max-w-lg mx-auto px-4 py-16">
          <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-8 text-center space-y-4">
            <div className="w-12 h-12 rounded-2xl bg-amber-50 dark:bg-amber-950/40 text-amber-600 mx-auto flex items-center justify-center">
              <Clock className="w-6 h-6" />
            </div>
            <h1 className="text-xl font-bold">Cadastro em análise</h1>
            <p className="text-sm text-stone-600 dark:text-stone-400">
              Seu cadastro está em revisão. Assim que for aprovado, seu acesso será liberado automaticamente.
            </p>
            <Link
              to="/"
              className="inline-flex items-center justify-center px-5 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 text-sm font-semibold hover:bg-stone-100 dark:hover:bg-stone-800 transition-colors"
            >
              Voltar ao início
            </Link>
          </div>
        </div>
      );
    }
    if (isBlockedCourier) {
      return (
        <div className="max-w-lg mx-auto px-4 py-16">
          <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-8 text-center space-y-4">
            <div className="w-12 h-12 rounded-2xl bg-stone-100 dark:bg-stone-800 text-stone-700 dark:text-stone-300 mx-auto flex items-center justify-center">
              <Lock className="w-6 h-6" />
            </div>
            <h1 className="text-xl font-bold">Você não tem acesso a esta página</h1>
            <p className="text-sm text-stone-600 dark:text-stone-400">
              Este acesso encontra-se indisponível no momento.
            </p>
            <Link
              to="/"
              className="inline-flex items-center justify-center px-5 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 text-sm font-semibold hover:bg-stone-100 dark:hover:bg-stone-800 transition-colors"
            >
              Voltar ao início
            </Link>
          </div>
        </div>
      );
    }
    // Pure customer hitting /entregador -> silent redirect to Home
    return <Navigate to="/" replace />;
  }

  // Store-scoped route
  if (requireStoreAccess && !hasStoreAccess) {
    return <Navigate to="/" replace />;
  }

  if (requireStorePermission) {
    if (!hasStoreAccess) {
      return <Navigate to="/" replace />;
    }
    if (!activeStore || !hasPermission(requireStorePermission)) {
      return (
        <div className="max-w-lg mx-auto px-4 py-16">
          <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-8 text-center space-y-4">
            <div className="w-12 h-12 rounded-2xl bg-stone-100 dark:bg-stone-800 text-stone-700 dark:text-stone-300 mx-auto flex items-center justify-center">
              <Lock className="w-6 h-6" />
            </div>
            <h1 className="text-xl font-bold">Você não tem acesso a esta página</h1>
            <p className="text-sm text-stone-600 dark:text-stone-400">
              Seu perfil atual não possui autorização para abrir este recurso.
            </p>
            <Link
              to="/"
              className="inline-flex items-center justify-center px-5 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 text-sm font-semibold hover:bg-stone-100 dark:hover:bg-stone-800 transition-colors"
            >
              Voltar ao início
            </Link>
          </div>
        </div>
      );
    }
  }

  return <>{children}</>;
}
