import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { CartItem, CartItemAddonSelection, Store } from '../types/domain';

const CART_STORAGE_KEY = 'entregaja_cart_v2';

export interface CartStoreSnapshot {
  storeId: string;
  storeSlug: string;
  storeName: string;
  minOrderValue: number;
  deliveryFeeBase: number;
  allowScheduledOrders: boolean;
  cityId?: string;
  servedCityIds?: string[];
  radiusKm?: number;
}

interface StoredCartState {
  store: CartStoreSnapshot | null;
  items: CartItem[];
}

export interface AddToCartPayload {
  store: Store | CartStoreSnapshot;
  productId: string;
  name: string;
  imageUrl?: string;
  basePrice: number;
  variationId?: string;
  variationName?: string;
  addons: CartItemAddonSelection[];
  quantity: number;
  notes?: string;
}

interface PendingSwitchState {
  targetStore: CartStoreSnapshot;
  pendingItem: CartItem;
}

interface CartContextValue {
  store: CartStoreSnapshot | null;
  items: CartItem[];
  itemCount: number;
  subtotal: number;
  pendingSwitch: PendingSwitchState | null;
  addItem: (payload: AddToCartPayload) => void;
  confirmStoreSwitch: () => void;
  cancelStoreSwitch: () => void;
  updateQuantity: (cartItemId: string, quantity: number) => void;
  updateItemNote: (cartItemId: string, notes: string) => void;
  removeItem: (cartItemId: string) => void;
  clearCart: () => void;
  syncStoreSnapshot: (store: Store) => void;
}

const CartContext = createContext<CartContextValue | null>(null);

function toStoreSnapshot(store: Store | CartStoreSnapshot): CartStoreSnapshot {
  if ('storeId' in store) return store;
  return {
    storeId: store.id,
    storeSlug: store.slug,
    storeName: store.name,
    minOrderValue: Number(store.minOrderValue ?? 0),
    deliveryFeeBase: Number(store.deliveryFeeBase ?? 0),
    allowScheduledOrders: Boolean(store.allowScheduledOrders),
    cityId: store.cityId,
    servedCityIds: store.servedCityIds,
    radiusKm: store.radiusKm ?? store.deliveryConfig?.maxRadiusKm,
  };
}

function buildCartItemKey(payload: AddToCartPayload): string {
  const addonIds = payload.addons
    .map((a) => `${a.groupId}:${a.optionId}`)
    .sort()
    .join(',');
  const noteKey = (payload.notes || '').trim();
  return `${payload.productId}::${payload.variationId || 'base'}::${addonIds}::${noteKey}`;
}

function readStoredCart(): StoredCartState {
  try {
    const raw = localStorage.getItem(CART_STORAGE_KEY);
    if (!raw) return { store: null, items: [] };
    const parsed = JSON.parse(raw) as StoredCartState;
    if (!parsed || !Array.isArray(parsed.items)) return { store: null, items: [] };
    return {
      store: parsed.store || null,
      items: parsed.items,
    };
  } catch {
    return { store: null, items: [] };
  }
}

export function CartProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<StoredCartState>(() => readStoredCart());
  const [pendingSwitch, setPendingSwitch] = useState<PendingSwitchState | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(state));
    } catch {
      // ignore quota error
    }
  }, [state]);

  const insertOrMergeItem = useCallback(
    (snapshot: CartStoreSnapshot, newItem: CartItem) => {
      setState((prev) => {
        const existingIndex = prev.items.findIndex((i) => i.cartItemId === newItem.cartItemId);
        if (existingIndex >= 0) {
          const updated = [...prev.items];
          updated[existingIndex] = {
            ...updated[existingIndex],
            quantity: Math.min(99, updated[existingIndex].quantity + newItem.quantity),
          };
          return { store: snapshot, items: updated };
        }
        return { store: snapshot, items: [...prev.items, newItem] };
      });
    },
    []
  );

  const addItem = useCallback(
    (payload: AddToCartPayload) => {
      const snapshot = toStoreSnapshot(payload.store);
      const addonsSum = payload.addons.reduce((acc, a) => acc + Number(a.price || 0), 0);
      const unitPrice = Math.round((Number(payload.basePrice) + addonsSum) * 100) / 100;
      const cartItemId = buildCartItemKey(payload);

      const newItem: CartItem = {
        cartItemId,
        productId: payload.productId,
        name: payload.name,
        imageUrl: payload.imageUrl,
        basePrice: Number(payload.basePrice),
        variationId: payload.variationId,
        variationName: payload.variationName,
        addons: payload.addons,
        quantity: Math.max(1, Math.min(99, payload.quantity)),
        unitPrice,
        notes: payload.notes?.trim() || undefined,
      };

      if (state.store && state.items.length > 0 && state.store.storeId !== snapshot.storeId) {
        setPendingSwitch({ targetStore: snapshot, pendingItem: newItem });
        return;
      }

      insertOrMergeItem(snapshot, newItem);
    },
    [state.store, state.items.length, insertOrMergeItem]
  );

  const confirmStoreSwitch = useCallback(() => {
    if (!pendingSwitch) return;
    setState({
      store: pendingSwitch.targetStore,
      items: [pendingSwitch.pendingItem],
    });
    setPendingSwitch(null);
  }, [pendingSwitch]);

  const cancelStoreSwitch = useCallback(() => {
    setPendingSwitch(null);
  }, []);

  const updateQuantity = useCallback((cartItemId: string, quantity: number) => {
    setState((prev) => {
      if (quantity <= 0) {
        const remaining = prev.items.filter((i) => i.cartItemId !== cartItemId);
        return {
          store: remaining.length > 0 ? prev.store : null,
          items: remaining,
        };
      }
      return {
        ...prev,
        items: prev.items.map((i) =>
          i.cartItemId === cartItemId ? { ...i, quantity: Math.min(99, quantity) } : i
        ),
      };
    });
  }, []);

  const updateItemNote = useCallback((cartItemId: string, notes: string) => {
    setState((prev) => ({
      ...prev,
      items: prev.items.map((i) =>
        i.cartItemId === cartItemId ? { ...i, notes: notes.slice(0, 200) } : i
      ),
    }));
  }, []);

  const removeItem = useCallback((cartItemId: string) => {
    setState((prev) => {
      const remaining = prev.items.filter((i) => i.cartItemId !== cartItemId);
      return {
        store: remaining.length > 0 ? prev.store : null,
        items: remaining,
      };
    });
  }, []);

  const clearCart = useCallback(() => {
    setState({ store: null, items: [] });
  }, []);

  const syncStoreSnapshot = useCallback((store: Store) => {
    setState((prev) => {
      if (!prev.store || prev.store.storeId !== store.id) return prev;
      return {
        ...prev,
        store: toStoreSnapshot(store),
      };
    });
  }, []);

  const itemCount = useMemo(
    () => state.items.reduce((sum, item) => sum + item.quantity, 0),
    [state.items]
  );

  const subtotal = useMemo(
    () =>
      Math.round(
        state.items.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0) * 100
      ) / 100,
    [state.items]
  );

  const value: CartContextValue = {
    store: state.store,
    items: state.items,
    itemCount,
    subtotal,
    pendingSwitch,
    addItem,
    confirmStoreSwitch,
    cancelStoreSwitch,
    updateQuantity,
    updateItemNote,
    removeItem,
    clearCart,
    syncStoreSnapshot,
  };

  return (
    <CartContext.Provider value={value}>
      {children}

      {/* Store switch confirmation modal */}
      {pendingSwitch && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-4"
        >
          <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-6 max-w-md w-full space-y-4 shadow-xl">
            <h3 className="font-display text-lg font-bold">Trocar de estabelecimento?</h3>
            <p className="text-sm text-stone-600 dark:text-stone-400">
              Você já possui itens de <strong>{state.store?.storeName}</strong> no carrinho. Deseja limpar a sacola atual e adicionar itens de{' '}
              <strong>{pendingSwitch.targetStore.storeName}</strong>?
            </p>
            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={cancelStoreSwitch}
                className="px-4 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 text-xs font-semibold"
              >
                Manter atual
              </button>
              <button
                type="button"
                onClick={confirmStoreSwitch}
                className="px-4 py-2.5 min-h-[44px] rounded-xl bg-[#EA1D2C] text-white text-xs font-semibold hover:bg-red-700"
              >
                Esvaziar e trocar
              </button>
            </div>
          </div>
        </div>
      )}
    </CartContext.Provider>
  );
}

export function useCart(): CartContextValue {
  const ctx = useContext(CartContext);
  if (!ctx) throw new Error('useCart deve ser usado dentro de CartProvider');
  return ctx;
}
