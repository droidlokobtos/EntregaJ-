import { useMemo, useState } from 'react';
import { Clock, Minus, Plus, X } from 'lucide-react';
import { useCart } from '../contexts/CartContext';
import { formatCurrencyBRL } from '../lib/validators';
import { CartItemAddonSelection, Product, Store } from '../types/domain';

interface ProductModalProps {
  store: Store;
  product: Product;
  onClose: () => void;
}

export function ProductModal({ store, product, onClose }: ProductModalProps) {
  const { addItem } = useCart();

  const variations = product.variations || [];
  const addonGroups = product.addonGroups || [];

  const [selectedVariationId, setSelectedVariationId] = useState<string | undefined>(
    variations[0]?.id
  );
  const [selectedAddonsMap, setSelectedAddonsMap] = useState<Record<string, string[]>>({});
  const [quantity, setQuantity] = useState<number>(1);
  const [notes, setNotes] = useState<string>('');
  const [validationError, setValidationError] = useState<string>('');
  const [dragY, setDragY] = useState(0);
  const [dragStartY, setDragStartY] = useState<number | null>(null);

  const effectiveBasePrice = useMemo(() => {
    if (variations.length > 0) {
      const found = variations.find((v) => v.id === selectedVariationId);
      return found ? Number(found.price) : Number(variations[0].price);
    }
    if (
      typeof product.promoPrice === 'number' &&
      product.promoPrice > 0 &&
      product.promoPrice < product.price
    ) {
      return Number(product.promoPrice);
    }
    return Number(product.price);
  }, [variations, selectedVariationId, product.price, product.promoPrice]);

  const selectedAddonsList: CartItemAddonSelection[] = useMemo(() => {
    const result: CartItemAddonSelection[] = [];
    for (const group of addonGroups) {
      const optIds = selectedAddonsMap[group.id] || [];
      for (const optId of optIds) {
        const opt = group.options.find((o) => o.id === optId);
        if (opt) {
          result.push({
            groupId: group.id,
            groupName: group.name,
            optionId: opt.id,
            optionName: opt.name,
            price: Number(opt.price || 0),
          });
        }
      }
    }
    return result;
  }, [addonGroups, selectedAddonsMap]);

  const unitTotal = useMemo(() => {
    const addonsSum = selectedAddonsList.reduce((acc, a) => acc + a.price, 0);
    return Math.round((effectiveBasePrice + addonsSum) * 100) / 100;
  }, [effectiveBasePrice, selectedAddonsList]);

  const lineTotal = Math.round(unitTotal * quantity * 100) / 100;

  const isOutOfStock = product.stockEnabled && (product.stockCount ?? 0) <= 0;
  const maxQty = product.stockEnabled ? Math.max(1, product.stockCount ?? 1) : 99;

  const toggleAddonOption = (groupId: string, optionId: string, max: number) => {
    setValidationError('');
    setSelectedAddonsMap((prev) => {
      const current = prev[groupId] || [];
      const exists = current.includes(optionId);
      if (max === 1) {
        return { ...prev, [groupId]: exists ? [] : [optionId] };
      }
      if (exists) {
        return { ...prev, [groupId]: current.filter((id) => id !== optionId) };
      }
      if (current.length >= max) {
        return prev;
      }
      return { ...prev, [groupId]: [...current, optionId] };
    });
  };

  const handleAddToCart = () => {
    if (!product.available || isOutOfStock) {
      setValidationError('Este produto não está disponível no momento.');
      return;
    }

    if (variations.length > 0 && !selectedVariationId) {
      setValidationError('Escolha uma opção de tamanho ou variação.');
      return;
    }

    for (const group of addonGroups) {
      const count = (selectedAddonsMap[group.id] || []).length;
      const minRequired = group.required ? Math.max(1, group.min) : group.min;
      if (count < minRequired) {
        setValidationError(
          `Selecione pelo menos ${minRequired} opção(ões) em "${group.name}".`
        );
        return;
      }
      if (count > group.max) {
        setValidationError(
          `Você pode escolher no máximo ${group.max} opção(ões) em "${group.name}".`
        );
        return;
      }
    }

    const variationObj = variations.find((v) => v.id === selectedVariationId);
    addItem({
      store,
      productId: product.id,
      name: product.name,
      imageUrl: product.imageUrl,
      basePrice: effectiveBasePrice,
      variationId: variationObj?.id,
      variationName: variationObj?.name,
      addons: selectedAddonsList,
      quantity,
      notes,
    });
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        style={dragY > 0 ? { transform: `translateY(${dragY}px)` } : undefined}
        className="bg-white dark:bg-stone-900 w-full sm:max-w-xl max-h-[92dvh] sm:max-h-[92vh] flex flex-col rounded-t-3xl sm:rounded-3xl overflow-hidden border border-stone-200 dark:border-stone-800 shadow-2xl transition-transform duration-150"
      >
        {/* Mobile bottom-sheet swipe drag handle */}
        <div
          className="sm:hidden pt-2.5 pb-1.5 flex justify-center touch-none cursor-grab shrink-0"
          onTouchStart={(e) => {
            if (e.touches.length === 1) setDragStartY(e.touches[0].clientY);
          }}
          onTouchMove={(e) => {
            if (dragStartY !== null) {
              const delta = e.touches[0].clientY - dragStartY;
              if (delta > 0) setDragY(delta);
            }
          }}
          onTouchEnd={() => {
            if (dragY > 90) {
              setDragY(0);
              setDragStartY(null);
              onClose();
            } else {
              setDragY(0);
              setDragStartY(null);
            }
          }}
          aria-hidden="true"
        >
          <div className="w-11 h-1.5 rounded-full bg-stone-300 dark:bg-stone-700" />
        </div>

        {/* Top image / close */}
        <div className="relative shrink-0">
          {product.imageUrl ? (
            <img
              src={product.imageUrl}
              alt={product.name}
              referrerPolicy="no-referrer"
              className="w-full h-44 sm:h-56 object-cover bg-stone-100 dark:bg-stone-800"
            />
          ) : (
            <div className="h-14 bg-stone-50 dark:bg-stone-900" />
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="absolute top-3 right-3 w-11 h-11 sm:w-10 sm:h-10 rounded-full bg-white/95 dark:bg-stone-900/95 text-stone-900 dark:text-stone-100 flex items-center justify-center shadow"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable body */}
        <div className="flex-1 overflow-y-auto overscroll-contain p-4 sm:p-6 space-y-5">
          <div className="space-y-1.5">
            <h2 className="font-display text-xl font-extrabold">{product.name}</h2>
            {product.description && (
              <p className="text-sm text-stone-600 dark:text-stone-400">{product.description}</p>
            )}
            <div className="flex items-center gap-3 pt-1 text-sm font-bold tabular-nums">
              {variations.length === 0 && (
                <>
                  {product.promoPrice &&
                  product.promoPrice > 0 &&
                  product.promoPrice < product.price ? (
                    <>
                      <span className="text-[#EA1D2C]">
                        {formatCurrencyBRL(product.promoPrice)}
                      </span>
                      <span className="line-through text-stone-400 font-normal text-xs">
                        {formatCurrencyBRL(product.price)}
                      </span>
                    </>
                  ) : (
                    <span>{formatCurrencyBRL(product.price)}</span>
                  )}
                </>
              )}
              {product.prepTimeMinutes ? (
                <span className="inline-flex items-center gap-1 text-xs font-normal text-stone-500">
                  <Clock className="w-3.5 h-3.5" />
                  ~{product.prepTimeMinutes} min
                </span>
              ) : null}
            </div>
          </div>

          {/* Variations */}
          {variations.length > 0 && (
            <div className="space-y-2.5 border-t border-stone-200 dark:border-stone-800 pt-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold">Escolha uma opção</h3>
                <span className="text-[11px] font-semibold text-[#EA1D2C]">Obrigatório</span>
              </div>
              <div className="space-y-2">
                {variations.map((v) => {
                  const selected = selectedVariationId === v.id;
                  return (
                    <label
                      key={v.id}
                      className={`flex items-center justify-between p-3.5 min-h-[48px] rounded-2xl border cursor-pointer transition-colors ${
                        selected
                          ? 'border-[#EA1D2C] bg-red-50/50 dark:bg-red-950/20'
                          : 'border-stone-200 dark:border-stone-800'
                      }`}
                    >
                      <div className="flex items-center gap-3">
                        <input
                          type="radio"
                          name="product-variation"
                          checked={selected}
                          onChange={() => setSelectedVariationId(v.id)}
                          className="w-4 h-4 accent-[#EA1D2C]"
                        />
                        <span className="text-sm font-medium">{v.name}</span>
                      </div>
                      <span className="text-sm font-bold font-mono tabular-nums">
                        {formatCurrencyBRL(v.price)}
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          {/* Addon Groups */}
          {addonGroups.map((group) => {
            const currentIds = selectedAddonsMap[group.id] || [];
            const minReq = group.required ? Math.max(1, group.min) : group.min;
            return (
              <div
                key={group.id}
                className="space-y-2.5 border-t border-stone-200 dark:border-stone-800 pt-4"
              >
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold">{group.name}</h3>
                    <p className="text-[11px] text-stone-500">
                      {group.max === 1
                        ? 'Escolha até 1 opção'
                        : `Escolha ${minReq > 0 ? `de ${minReq} a ` : 'até '}${group.max} opções`}
                      {' · '}
                      {currentIds.length}/{group.max}
                    </p>
                  </div>
                  <span
                    className={`text-[11px] font-semibold ${
                      group.required ? 'text-[#EA1D2C]' : 'text-stone-400'
                    }`}
                  >
                    {group.required ? 'Obrigatório' : 'Opcional'}
                  </span>
                </div>

                <div className="space-y-2">
                  {group.options.map((opt) => {
                    const checked = currentIds.includes(opt.id);
                    const reachedMax = !checked && group.max > 1 && currentIds.length >= group.max;
                    return (
                      <label
                        key={opt.id}
                        className={`flex items-center justify-between p-3 min-h-[46px] rounded-2xl border cursor-pointer transition-colors ${
                          checked
                            ? 'border-[#EA1D2C] bg-red-50/50 dark:bg-red-950/20'
                            : reachedMax
                              ? 'border-stone-100 dark:border-stone-800 opacity-50 cursor-not-allowed'
                              : 'border-stone-200 dark:border-stone-800'
                        }`}
                      >
                        <div className="flex items-center gap-3">
                          <input
                            type={group.max === 1 ? 'radio' : 'checkbox'}
                            name={`addon-${group.id}`}
                            disabled={reachedMax}
                            checked={checked}
                            onChange={() => toggleAddonOption(group.id, opt.id, group.max)}
                            className="w-4 h-4 accent-[#EA1D2C]"
                          />
                          <span className="text-sm">{opt.name}</span>
                        </div>
                        <span className="text-xs font-bold font-mono tabular-nums text-stone-600 dark:text-stone-300">
                          {opt.price > 0 ? `+ ${formatCurrencyBRL(opt.price)}` : 'Grátis'}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>
            );
          })}

          {/* Notes */}
          <div className="space-y-1.5 border-t border-stone-200 dark:border-stone-800 pt-4">
            <label className="block text-xs font-bold">Alguma observação?</label>
            <textarea
              rows={2}
              maxLength={200}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Ex.: Tirar cebola, ponto bem passado, sachês extras..."
              className="w-full px-3.5 py-2.5 rounded-xl border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-800 text-sm"
            />
          </div>

          {validationError && (
            <p className="text-xs font-semibold text-red-600">{validationError}</p>
          )}
        </div>

        {/* Sticky Footer */}
        <div className="p-4 sm:p-5 max-md:pb-[calc(1rem+env(safe-area-inset-bottom,0px))] border-t border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900 flex items-center gap-3 shrink-0">
          <div className="flex items-center border border-stone-200 dark:border-stone-700 rounded-xl h-12 px-1">
            <button
              type="button"
              onClick={() => setQuantity((q) => Math.max(1, q - 1))}
              aria-label="Diminuir quantidade"
              className="w-11 h-11 sm:w-9 sm:h-9 flex items-center justify-center rounded-lg hover:bg-stone-100 dark:hover:bg-stone-800"
            >
              <Minus className="w-4 h-4" />
            </button>
            <span className="w-8 text-center text-sm font-bold font-mono tabular-nums">
              {quantity}
            </span>
            <button
              type="button"
              onClick={() => setQuantity((q) => Math.min(maxQty, q + 1))}
              aria-label="Aumentar quantidade"
              className="w-11 h-11 sm:w-9 sm:h-9 flex items-center justify-center rounded-lg hover:bg-stone-100 dark:hover:bg-stone-800"
            >
              <Plus className="w-4 h-4" />
            </button>
          </div>

          <button
            type="button"
            disabled={!product.available || isOutOfStock}
            onClick={handleAddToCart}
            className="flex-1 h-12 px-4 rounded-xl text-white text-sm font-bold flex items-center justify-between transition-opacity disabled:opacity-50 btn-tactile"
            style={{ backgroundColor: store.theme?.primaryColor || '#EA1D2C' }}
          >
            <span>{isOutOfStock ? 'Esgotado' : 'Adicionar'}</span>
            <span className="font-mono tabular-nums">{formatCurrencyBRL(lineTotal)}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
