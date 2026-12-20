import React from 'react';
import { Link } from 'react-router-dom';
import { Lock, LogIn } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { StorePermissionKey } from '../types/domain';

interface ProtectedRouteProps {
  children: React.ReactNode;
  requireAuth?: boolean;
  requireMaster?: boolean;
  requireStoreAccess?: boolean;
  requireStorePermission?: StorePermissionKey;
}

export function ProtectedRoute({
  children,
  requireAuth = true,
  requireMaster = false,
  requireStoreAccess = false,
  requireStorePermission,
}: ProtectedRouteProps) {
  const { authReady, firebaseUser, isMaster, activeStore, activePermissions, hasPermission } =
    useAuth();

  if (!authReady) {
    return (
      <div className="max-w-4xl mx-auto p-6 space-y-4">
        <div className="h-10 w-56 rounded-xl bg-stone-200 dark:bg-stone-800 animate-pulse" />
        <div className="h-44 w-full rounded-2xl bg-stone-200 dark:bg-stone-800 animate-pulse" />
      </div>
    );
  }

  if (requireAuth && !firebaseUser) {
    return (
      <div className="max-w-lg mx-auto px-4 py-16">
        <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-8 text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-red-50 dark:bg-red-950/50 text-[#EA1D2C] mx-auto flex items-center justify-center">
            <LogIn className="w-6 h-6" />
          </div>
          <h1 className="text-xl font-bold">Autenticação necessária</h1>
          <p className="text-sm text-stone-600 dark:text-stone-400">
            Entre com sua conta Google ou telefone verificado para acessar esta área protegida.
          </p>
          <Link
            to="/entrar"
            className="inline-flex items-center justify-center px-6 py-3 min-h-[44px] rounded-xl bg-[#EA1D2C] text-white text-sm font-semibold hover:bg-red-700 transition-colors"
          >
            Ir para login
          </Link>
        </div>
      </div>
    );
  }

  if (requireMaster && !isMaster) {
    return (
      <div className="max-w-lg mx-auto px-4 py-16">
        <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-8 text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-stone-100 dark:bg-stone-800 text-stone-700 dark:text-stone-300 mx-auto flex items-center justify-center">
            <Lock className="w-6 h-6" />
          </div>
          <h1 className="text-xl font-bold">Acesso restrito ao Master</h1>
          <p className="text-sm text-stone-600 dark:text-stone-400">
            Seu perfil atual não possui privilégios de administrador geral da plataforma.
          </p>
          <Link
            to="/"
            className="inline-flex items-center justify-center px-5 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 text-sm font-semibold hover:bg-stone-100 dark:hover:bg-stone-800 transition-colors"
          >
            Voltar ao marketplace
          </Link>
        </div>
      </div>
    );
  }

  const hasAnyStoreAccess =
    Boolean(activeStore) &&
    (isMaster || activeStore?.ownerId === firebaseUser?.uid || Boolean(activePermissions));

  if ((requireStoreAccess && !hasAnyStoreAccess) || (requireStorePermission && (!activeStore || !hasPermission(requireStorePermission)))) {
    return (
      <div className="max-w-lg mx-auto px-4 py-16">
        <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-8 text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-stone-100 dark:bg-stone-800 text-stone-700 dark:text-stone-300 mx-auto flex items-center justify-center">
            <Lock className="w-6 h-6" />
          </div>
          <h1 className="text-xl font-bold">
            {activeStore ? 'Permissão insuficiente nesta loja' : 'Nenhum estabelecimento selecionado'}
          </h1>
          <p className="text-sm text-stone-600 dark:text-stone-400">
            {activeStore
              ? 'Solicite ao proprietário do estabelecimento a liberação desta permissão no painel de equipe.'
              : 'Crie seu estabelecimento, aceite um convite pendente ou carregue os dados de demonstração na área de conta.'}
          </p>
          <Link
            to="/entrar"
            className="inline-flex items-center justify-center px-6 py-3 min-h-[44px] rounded-xl bg-[#EA1D2C] text-white text-sm font-semibold hover:bg-red-700 transition-colors"
          >
            Configurar acesso
          </Link>
        </div>
      </div>
    );
  }

  return <>{children}</>;
}
