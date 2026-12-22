/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { lazy, Suspense, useEffect, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AlertTriangle, X } from 'lucide-react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LayoutShell } from './components/LayoutShell';
import { ProtectedRoute } from './components/ProtectedRoute';
import { PageRouteSkeleton } from './components/ui/FeedbackStates';
import { AuthProvider } from './contexts/AuthContext';
import { CartProvider } from './contexts/CartContext';
import { CityProvider } from './contexts/CityContext';
import { useMobileInputScroll } from './hooks/useMobileInputScroll';

const MarketplacePage = lazy(() =>
  import('./pages/MarketplacePage').then((m) => ({ default: m.MarketplacePage }))
);
const StorePublicPage = lazy(() =>
  import('./pages/StorePublicPage').then((m) => ({ default: m.StorePublicPage }))
);
const CheckoutPage = lazy(() =>
  import('./pages/CheckoutPage').then((m) => ({ default: m.CheckoutPage }))
);
const OrderTrackingPage = lazy(() =>
  import('./pages/OrderTrackingPage').then((m) => ({ default: m.OrderTrackingPage }))
);
const AuthPage = lazy(() =>
  import('./pages/AuthPage').then((m) => ({ default: m.AuthPage }))
);
const CustomerWalletPage = lazy(() =>
  import('./pages/CustomerWalletPage').then((m) => ({ default: m.CustomerWalletPage }))
);
const PrivacyPage = lazy(() =>
  import('./pages/PrivacyPage').then((m) => ({ default: m.PrivacyPage }))
);
const HelpCenterPage = lazy(() =>
  import('./pages/HelpCenterPage').then((m) => ({ default: m.HelpCenterPage }))
);
const CourierPage = lazy(() =>
  import('./pages/CourierPage').then((m) => ({ default: m.CourierPage }))
);
const CourierRegisterPage = lazy(() =>
  import('./pages/CourierRegisterPage').then((m) => ({ default: m.CourierRegisterPage }))
);
const StorePanelPage = lazy(() =>
  import('./pages/StorePanelPage').then((m) => ({ default: m.StorePanelPage }))
);
const KitchenPage = lazy(() =>
  import('./pages/KitchenPage').then((m) => ({ default: m.KitchenPage }))
);
const MasterPanelPage = lazy(() =>
  import('./pages/MasterPanelPage').then((m) => ({ default: m.MasterPanelPage }))
);

export default function App() {
  useMobileInputScroll();
  const [mapsQuotaExceeded, setMapsQuotaExceeded] = useState(false);

  useEffect(() => {
    const onQuota = () => setMapsQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', onQuota);
    // Restore /r/:slug path cleanly if redirected from renderStoreMeta Hosting rewrite
    const params = new URLSearchParams(window.location.search);
    const redirectPath = params.get('redirect');
    if (redirectPath && redirectPath.startsWith('/r/') && !redirectPath.includes('://')) {
      window.history.replaceState(null, '', redirectPath);
    }
    return () => window.removeEventListener('gmp-quota-exceeded', onQuota);
  }, []);

  return (
    <ErrorBoundary>
      <AuthProvider>
        <CityProvider>
          <CartProvider>
            <BrowserRouter>
              {mapsQuotaExceeded && (
                <div
                  role="alert"
                  className="bg-amber-50 dark:bg-amber-950/80 border-b border-amber-300 dark:border-amber-800 px-4 py-2.5 text-xs text-amber-900 dark:text-amber-200 flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-2 max-w-7xl mx-auto">
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                    <span>
                      A cota gratuita de demonstração do Google Maps foi atingida neste momento. Para continuar usando mapas e busca de endereços sem interrupções,{' '}
                      <a
                        href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-bold underline"
                      >
                        configure sua própria chave do Google Cloud
                      </a>
                      .
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setMapsQuotaExceeded(false)}
                    aria-label="Fechar aviso"
                    className="p-1 rounded-lg hover:bg-amber-200/50 dark:hover:bg-amber-900/50 shrink-0"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              )}

              <LayoutShell>
                <Suspense fallback={<PageRouteSkeleton />}>
                  <Routes>
                    <Route path="/" element={<MarketplacePage />} />
                    <Route path="/r/:slug" element={<StorePublicPage />} />
                    <Route path="/checkout" element={<CheckoutPage />} />
                    <Route path="/pedido/:id" element={<OrderTrackingPage />} />
                    <Route path="/entrar" element={<AuthPage />} />
                    <Route path="/carteira" element={<CustomerWalletPage />} />
                    <Route path="/privacidade" element={<PrivacyPage />} />
                    <Route path="/ajuda" element={<HelpCenterPage />} />
                    <Route
                      path="/entregador"
                      element={
                        <ProtectedRoute requireAuth requireCourier>
                          <CourierPage />
                        </ProtectedRoute>
                      }
                    />
                    <Route path="/entregador/cadastro" element={<CourierRegisterPage />} />
                    <Route
                      path="/painel/*"
                      element={
                        <ProtectedRoute requireAuth requireStoreAccess>
                          <StorePanelPage />
                        </ProtectedRoute>
                      }
                    />
                    <Route
                      path="/cozinha"
                      element={
                        <ProtectedRoute requireAuth requireStorePermission="viewOrders">
                          <KitchenPage />
                        </ProtectedRoute>
                      }
                    />
                    <Route
                      path="/master"
                      element={
                        <ProtectedRoute requireAuth requireMaster>
                          <MasterPanelPage initialTab="overview" />
                        </ProtectedRoute>
                      }
                    />
                    <Route
                      path="/master/financeiro"
                      element={
                        <ProtectedRoute requireAuth requireMaster>
                          <MasterPanelPage initialTab="finance" />
                        </ProtectedRoute>
                      }
                    />
                    <Route
                      path="/master/cidades"
                      element={
                        <ProtectedRoute requireAuth requireMaster>
                          <MasterPanelPage initialTab="cities" />
                        </ProtectedRoute>
                      }
                    />
                    <Route path="*" element={<Navigate to="/" replace />} />
                  </Routes>
                </Suspense>
              </LayoutShell>
            </BrowserRouter>
          </CartProvider>
        </CityProvider>
      </AuthProvider>
    </ErrorBoundary>
  );
}
