import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { doc, getDoc } from 'firebase/firestore';
import { AlertCircle, Minus, Plus, ShoppingBag, Tag, Trash2, X } from 'lucide-react';
import { useCart } from '../contexts/CartContext';
import { listAvailableActiveCoupons } from '../lib/couponService';
import { isStoreCurrentlyOpen } from '../lib/deliveryCalc';
import { db } from '../lib/firebase';
import { formatCentsBRL } from '../lib/money';
import { formatCurrencyBRL } from '../lib/validators';
import { Coupon, Product, Store } from '../types/domain';

interface CartDrawerProps {
  open: boolean;
  onClose: () => void;
  currentStore?: Store | null;
}

export function CartDrawer({ open, onClose, currentStore }: CartDrawerProps) {
  const navigate = useNavigate();
  const { store, items, subtotal, updateQuantity, updateItemNote, removeItem, clearCart } =
    useCart();
  const [validating, setValidating] = useState(false);
  const [validationError, setValidationError] = useState('');
  const [suggestedCoupon, setSuggestedCoupon] = useState<Coupon | null>(null);

  useEffect(() => {
    let active = true;
    if (!open || !store?.storeId) {
      setSuggestedCoupon(null);
      return;
    }
    listAvailableActiveCoupons(store.storeId)
      .then((list) => {
        if (active) setSuggestedCoupon(list[0] || null);
      })
      .catch(() => {
        if (active) setSuggestedCoupon(null);
      });
    return () => {
      active = false;
    };
  }, [open, store?.storeId]);

  if (!open) return null;

  const minOrderValue = currentStore?.minOrderValue ?? store?.minOrderValue ?? 0;
  const missingForMin = Math.max(0, minOrderValue - subtotal);

  const handleProceedToCheckout = async () => {
    if (!store || items.length === 0) return;
    setValidationError('');

    if (missingForMin > 0) {
      setValidationError(
        `Faltam ${formatCurrencyBRL(missingForMin)} para atingir o pedido mínimo de ${formatCurrencyBRL(minOrderValue)}.`
      );
      return;
    }

    setValidating(true);
    try {
      // Check live store status & scheduling
      const storeSnap = await getDoc(doc(db, 'stores', store.storeId));
      if (!storeSnap.exists()) {
        setValidationError('Loja não encontrada.');
        return;
      }
      const liveStore = storeSnap.data() as Store;
      const openState = isStoreCurrentlyOpen(liveStore);
      if (!openState.open && !liveStore.allowScheduledOrders) {
        setValidationError(
          `Esta loja está fechada no momento (${openState.reason}) e não aceita agendamentos.`
        );
        return;
      }

      // Check each product availability & stock
      const uniqueIds = Array.from(new Set(items.map((i) => i.productId)));
      for (const pid of uniqueIds) {
        const pSnap = await getDoc(doc(db, 'stores', store.storeId, 'products', pid));
        if (!pSnap.exists()) {
          setValidationError('Um dos itens da sacola foi removido do cardápio.');
          return;
        }
        const prod = pSnap.data() as Product;
        if (!prod.available) {
          setValidationError(`O item "${prod.name}" foi pausado pela loja. Remova-o para continuar.`);
          return;
        }
        const qtyNeeded = items
          .filter((i) => i.productId === pid)
          .reduce((acc, i) => acc + i.quantity, 0);
        if (prod.stockEnabled && (prod.stockCount ?? 0) < qtyNeeded) {
          setValidationError(
            `Estoque insuficiente para "${prod.name}" (restam ${prod.stockCount ?? 0}).`
          );
          return;
        }
      }

      onClose();
      navigate('/checkout');
    } catch {
      setValidationError('Não foi possível validar o carrinho agora. Tente novamente.');
    } finally {
      setValidating(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex justify-end"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-white dark:bg-stone-900 w-full max-w-md h-[100dvh] md:h-full flex flex-col border-l border-stone-200 dark:border-stone-800 shadow-2xl">
        {/* Header */}
        <div className="p-5 max-md:pt-[calc(1rem+env(safe-area-inset-top,0px))] border-b border-stone-200 dark:border-stone-800 flex items-center justify-between">
          <div className="flex items-center gap-2.5 min-w-0">
            <ShoppingBag className="w-5 h-5 text-[#EA1D2C] shrink-0" />
            <div className="min-w-0">
              <h2 className="font-display text-base font-bold truncate">Sua sacola</h2>
              {store && (
                <p className="text-xs text-stone-500 truncate">{store.storeName}</p>
              )}
            </div>
          </div>
          <div className="flex items-center gap-2">
            {items.length > 0 && (
              <button
                type="button"
                onClick={clearCart}
                className="text-xs font-semibold text-stone-500 hover:text-red-600 px-2 py-1 max-md:min-h-[44px]"
              >
                Limpar
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar sacola"
              className="p-2 max-md:w-11 max-md:h-11 rounded-xl hover:bg-stone-100 dark:hover:bg-stone-800 inline-flex items-center justify-center"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Items */}
        <div className="flex-1 overflow-y-auto overscroll-contain p-4 md:p-5 space-y-4">
          {items.length === 0 ? (
            <div className="py-16 text-center space-y-3">
              <ShoppingBag className="w-10 h-10 text-stone-300 dark:text-stone-700 mx-auto" />
              <p className="text-sm font-semibold">Sua sacola está vazia</p>
              <p className="text-xs text-stone-500">
                Escolha itens do cardápio para montar seu pedido.
              </p>
            </div>
          ) : (
            items.map((item) => (
              <div
                key={item.cartItemId}
                className="p-3.5 rounded-2xl border border-stone-200 dark:border-stone-800 space-y-2.5"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-bold truncate">
                      {item.name}
                      {item.variationName ? ` (${item.variationName})` : ''}
                    </p>
                    {item.addons.length > 0 && (
                      <ul className="text-xs text-stone-500 dark:text-stone-400 space-y-0.5 mt-1">
                        {item.addons.map((a) => (
                          <li key={`${a.groupId}-${a.optionId}`}>
                            + {a.optionName}
                            {a.price > 0 ? ` (${formatCurrencyBRL(a.price)})` : ''}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                  <p className="text-sm font-bold font-mono tabular-nums shrink-0">
                    {formatCurrencyBRL(item.unitPrice * item.quantity)}
                  </p>
                </div>

                <input
                  type="text"
                  value={item.notes || ''}
                  onChange={(e) => updateItemNote(item.cartItemId, e.target.value)}
                  placeholder="Observação do item..."
                  className="w-full px-3 py-1.5 rounded-lg border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-800 text-xs"
                />

                <div className="flex items-center justify-between pt-1">
                  <button
                    type="button"
                    onClick={() => removeItem(item.cartItemId)}
                    className="inline-flex items-center gap-1 text-xs text-red-600 font-semibold max-md:min-h-[44px]"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Remover
                  </button>

                  <div className="flex items-center border border-stone-200 dark:border-stone-700 rounded-xl h-9 max-md:h-11 px-1">
                    <button
                      type="button"
                      aria-label="Diminuir quantidade"
                      onClick={() => updateQuantity(item.cartItemId, item.quantity - 1)}
                      className="w-7 h-7 max-md:w-10 max-md:h-10 flex items-center justify-center"
                    >
                      <Minus className="w-3.5 h-3.5" />
                    </button>
                    <span className="w-7 text-center text-xs font-bold font-mono tabular-nums">
                      {item.quantity}
                    </span>
                    <button
                      type="button"
                      aria-label="Aumentar quantidade"
                      onClick={() => updateQuantity(item.cartItemId, item.quantity + 1)}
                      className="w-7 h-7 max-md:w-10 max-md:h-10 flex items-center justify-center"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            ))
          )}
        </div>

        {/* Footer */}
        {items.length > 0 && (
          <div className="p-5 max-md:pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))] border-t border-stone-200 dark:border-stone-800 space-y-3 bg-stone-50/70 dark:bg-stone-900">
            {suggestedCoupon && (
              <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-800 dark:text-emerald-300 flex items-center gap-2">
                <Tag className="w-4 h-4 shrink-0" />
                <span>
                  Cupom disponível:{' '}
                  <strong className="font-mono">{suggestedCoupon.code}</strong> ({suggestedCoupon.title}
                  {suggestedCoupon.minOrderCents
                    ? ` · mín. ${formatCentsBRL(suggestedCoupon.minOrderCents)}`
                    : ''}
                  ) — aplique no checkout.
                </span>
              </div>
            )}

            {missingForMin > 0 && (
              <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 text-xs text-amber-800 dark:text-amber-300 flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>
                  Pedido mínimo: {formatCurrencyBRL(minOrderValue)}. Adicione mais{' '}
                  <strong>{formatCurrencyBRL(missingForMin)}</strong>.
                </span>
              </div>
            )}

            {validationError && (
              <p className="text-xs font-semibold text-red-600">{validationError}</p>
            )}

            <div className="flex items-center justify-between text-sm">
              <span className="text-stone-600 dark:text-stone-400">Subtotal</span>
              <span className="font-bold font-mono tabular-nums text-base">
                {formatCurrencyBRL(subtotal)}
              </span>
            </div>

            <button
              type="button"
              disabled={validating || missingForMin > 0}
              onClick={() => void handleProceedToCheckout()}
              className="w-full h-12 rounded-xl bg-[#EA1D2C] text-white text-sm font-bold hover:bg-red-700 disabled:opacity-50 transition-colors"
            >
              {validating ? 'Validando itens...' : 'Ir para o checkout'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
