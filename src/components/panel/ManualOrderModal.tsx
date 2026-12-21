import React, { useEffect, useState } from 'react';
import { collection, getDocs, limit, query, where } from 'firebase/firestore';
import { Plus, Trash2, X } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { db } from '../../lib/firebase';
import { createOrder, CreateOrderItemInput, generateIdempotencyKey } from '../../lib/orderService';
import {
  buildPermissionDiagnostic,
  extractPermissionDiagnostic,
  isPermissionDeniedError,
  PermissionErrorDiagnostic,
} from '../../lib/permissionDiagnostics';
import { formatCurrencyBRL, formatPhoneBR, isValidPhoneBR } from '../../lib/validators';
import { DeliveryType, PaymentMethod, Product, Store } from '../../types/domain';
import { TechnicalErrorDetails } from '../TechnicalErrorDetails';

interface ManualOrderModalProps {
  store: Store;
  onClose: () => void;
  onCreated: (orderId: string) => void;
}

interface DraftLine {
  key: string;
  product: Product;
  variationId?: string;
  quantity: number;
  notes: string;
}

export function ManualOrderModal({ store, onClose, onCreated }: ManualOrderModalProps) {
  const { effectiveRole, isMaster } = useAuth();
  const [products, setProducts] = useState<Product[]>([]);
  const [loadingMenu, setLoadingMenu] = useState(true);

  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [deliveryType, setDeliveryType] = useState<DeliveryType>('pickup');
  const [street, setStreet] = useState('');
  const [number, setNumber] = useState('');
  const [neighborhood, setNeighborhood] = useState('');
  const [complement, setComplement] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('DINHEIRO');
  const [changeFor, setChangeFor] = useState('');
  const [orderNotes, setOrderNotes] = useState('');

  const [selectedProdId, setSelectedProdId] = useState('');
  const [lines, setLines] = useState<DraftLine[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [errorDiagnostic, setErrorDiagnostic] = useState<PermissionErrorDiagnostic | null>(null);

  useEffect(() => {
    getDocs(
      query(
        collection(db, 'stores', store.id, 'products'),
        where('available', '==', true),
        limit(100)
      )
    )
      .then((snap) => {
        const list = snap.docs.map((d) => d.data() as Product);
        setProducts(list);
        if (list.length > 0) setSelectedProdId(list[0].id);
      })
      .finally(() => setLoadingMenu(false));
  }, [store.id]);

  const handleAddLine = () => {
    const prod = products.find((p) => p.id === selectedProdId);
    if (!prod) return;
    const defaultVar = prod.variations && prod.variations.length > 0 ? prod.variations[0].id : undefined;
    setLines((prev) => [
      ...prev,
      {
        key: `${prod.id}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        product: prod,
        variationId: defaultVar,
        quantity: 1,
        notes: '',
      },
    ]);
  };

  const getLineUnitPrice = (line: DraftLine): number => {
    let base =
      typeof line.product.promoPrice === 'number' &&
      line.product.promoPrice > 0 &&
      line.product.promoPrice < line.product.price
        ? line.product.promoPrice
        : line.product.price;
    if (line.variationId && line.product.variations) {
      const v = line.product.variations.find((item) => item.id === line.variationId);
      if (v) base = v.price;
    }
    return base;
  };

  const subtotal = lines.reduce((acc, l) => acc + getLineUnitPrice(l) * l.quantity, 0);
  const fee = deliveryType === 'delivery' ? Number(store.deliveryFeeBase ?? 0) : 0;
  const total = subtotal + fee;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setErrorDiagnostic(null);

    if (customerName.trim().length < 2) {
      setErrorMsg('Informe o nome do cliente.');
      return;
    }
    if (!isValidPhoneBR(customerPhone)) {
      setErrorMsg('Informe um telefone válido com DDD.');
      return;
    }
    if (lines.length === 0) {
      setErrorMsg('Adicione pelo menos 1 item ao pedido.');
      return;
    }
    if (deliveryType === 'delivery' && (!street.trim() || !number.trim() || !neighborhood.trim())) {
      setErrorMsg('Preencha rua, número e bairro para entrega.');
      return;
    }

    setSubmitting(true);
    try {
      const itemInputs: CreateOrderItemInput[] = lines.map((l) => {
        const requiredAddons =
          l.product.addonGroups
            ?.filter((g) => g.required && g.options.length > 0)
            .map((g) => ({ groupId: g.id, optionIds: [g.options[0].id] })) || [];
        return {
          productId: l.product.id,
          quantity: l.quantity,
          ...(l.variationId ? { variationId: l.variationId } : {}),
          ...(requiredAddons.length > 0 ? { selectedAddons: requiredAddons } : {}),
          ...(l.notes.trim() ? { notes: l.notes.trim() } : {}),
        };
      });

      const res = await createOrder({
        storeId: store.id,
        idempotencyKey: generateIdempotencyKey(),
        customerName: customerName.trim(),
        customerPhone: customerPhone.trim(),
        deliveryType,
        ...(deliveryType === 'delivery'
          ? {
              address: {
                cep: '00000-000',
                street: street.trim(),
                number: number.trim(),
                ...(complement.trim() ? { complement: complement.trim() } : {}),
                neighborhood: neighborhood.trim(),
                city: store.city || 'São Paulo',
                state: store.state || 'SP',
                ...(store.cityId ? { cityId: store.cityId } : {}),
              },
            }
          : {}),
        paymentMethod,
        ...(paymentMethod === 'DINHEIRO' && changeFor ? { changeFor: Number(changeFor) } : {}),
        ...(orderNotes.trim() ? { notes: orderNotes.trim() } : {}),
        source: 'manual',
        actorRole: effectiveRole,
        items: itemInputs,
      });

      onCreated(res.orderId);
      onClose();
    } catch (err) {
      const diag =
        extractPermissionDiagnostic(err) ||
        (isPermissionDeniedError(err)
          ? buildPermissionDiagnostic({
              step: 'manual_order_submit',
              operation: 'transaction',
              path: `orders/*`,
              role: effectiveRole,
              error: err,
            })
          : null);
      setErrorDiagnostic(diag);
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao registrar pedido manual.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Novo pedido manual"
      className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center max-md:items-end justify-center p-4 max-md:p-0"
    >
      <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl max-md:rounded-b-none w-full max-w-2xl max-h-[90vh] max-md:max-h-[92dvh] flex flex-col overflow-hidden">
        <div className="md:hidden pt-2.5 pb-1 flex justify-center shrink-0">
          <div className="w-11 h-1.5 rounded-full bg-stone-300 dark:bg-stone-700" />
        </div>
        <div className="px-6 max-md:px-4 py-4 max-md:py-3 border-b border-stone-200 dark:border-stone-800 flex items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-lg font-bold">Novo pedido manual (Balcão / Telefone)</h2>
            <p className="text-xs text-stone-500">
              Entra diretamente na fila de novos pedidos e dispara a cozinha.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="p-2 min-h-[44px] min-w-[44px] rounded-xl hover:bg-stone-100 dark:hover:bg-stone-800 flex items-center justify-center"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto overscroll-contain p-6 max-md:p-4 max-md:pb-[calc(1.5rem+env(safe-area-inset-bottom,0px))] space-y-5">
          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold mb-1">Nome do cliente</label>
              <input
                type="text"
                autoComplete="name"
                required
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                placeholder="Ex.: João Silva"
                className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Telefone / WhatsApp</label>
              <input
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                required
                value={customerPhone}
                onChange={(e) => setCustomerPhone(formatPhoneBR(e.target.value))}
                placeholder="(11) 99999-9999"
                className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-sm"
              />
            </div>
          </div>

          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold mb-1">Tipo</label>
              <div className="grid grid-cols-2 gap-2">
                {(['pickup', 'delivery'] as DeliveryType[]).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setDeliveryType(t)}
                    className={`min-h-[44px] rounded-xl border text-xs font-semibold ${
                      deliveryType === t
                        ? 'bg-[#EA1D2C] border-[#EA1D2C] text-white'
                        : 'border-stone-200 dark:border-stone-700'
                    }`}
                  >
                    {t === 'pickup' ? 'Balcão / Retirada' : 'Entrega'}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">Pagamento</label>
              <select
                value={paymentMethod}
                onChange={(e) => setPaymentMethod(e.target.value as PaymentMethod)}
                className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-sm"
              >
                <option value="DINHEIRO">Dinheiro</option>
                <option value="CARTAO_NA_ENTREGA">Cartão na entrega / maquininha</option>
                <option value="PIX_MANUAL">Pix (comprovante manual)</option>
              </select>
            </div>
          </div>

          {deliveryType === 'delivery' && (
            <div className="grid sm:grid-cols-4 gap-3 p-4 rounded-2xl bg-stone-50 dark:bg-stone-800/40 border border-stone-200 dark:border-stone-800">
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold mb-1">Rua / Avenida</label>
                <input
                  type="text"
                  required
                  value={street}
                  onChange={(e) => setStreet(e.target.value)}
                  className="w-full px-3 py-2 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Número</label>
                <input
                  type="text"
                  required
                  value={number}
                  onChange={(e) => setNumber(e.target.value)}
                  className="w-full px-3 py-2 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Bairro</label>
                <input
                  type="text"
                  required
                  value={neighborhood}
                  onChange={(e) => setNeighborhood(e.target.value)}
                  className="w-full px-3 py-2 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 text-sm"
                />
              </div>
              <div className="sm:col-span-4">
                <label className="block text-xs font-semibold mb-1">Complemento (opcional)</label>
                <input
                  type="text"
                  value={complement}
                  onChange={(e) => setComplement(e.target.value)}
                  className="w-full px-3 py-2 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 text-sm"
                />
              </div>
            </div>
          )}

          {paymentMethod === 'DINHEIRO' && (
            <div>
              <label className="block text-xs font-semibold mb-1">Troco para (opcional)</label>
              <input
                type="number"
                step="0.01"
                value={changeFor}
                onChange={(e) => setChangeFor(e.target.value)}
                placeholder="Ex.: 100.00"
                className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-sm font-mono"
              />
            </div>
          )}

          {/* Add items */}
          <div className="space-y-3">
            <label className="block text-xs font-semibold">Itens do pedido</label>
            {loadingMenu ? (
              <div className="h-11 rounded-xl bg-stone-100 dark:bg-stone-800 animate-pulse" />
            ) : (
              <div className="flex gap-2">
                <select
                  value={selectedProdId}
                  onChange={(e) => setSelectedProdId(e.target.value)}
                  className="flex-1 px-3.5 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-sm"
                >
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} — {formatCurrencyBRL(p.promoPrice && p.promoPrice > 0 ? p.promoPrice : p.price)}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={handleAddLine}
                  className="inline-flex items-center gap-1.5 px-4 min-h-[44px] rounded-xl bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 text-xs font-semibold shrink-0"
                >
                  <Plus className="w-4 h-4" />
                  Adicionar
                </button>
              </div>
            )}

            {lines.length > 0 && (
              <div className="space-y-2">
                {lines.map((line) => (
                  <div
                    key={line.key}
                    className="p-3 rounded-2xl border border-stone-200 dark:border-stone-800 space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-sm font-semibold">{line.product.name}</span>
                      <div className="flex items-center gap-2">
                        <input
                          type="number"
                          min={1}
                          max={99}
                          value={line.quantity}
                          onChange={(e) =>
                            setLines((prev) =>
                              prev.map((item) =>
                                item.key === line.key
                                  ? { ...item, quantity: Math.max(1, Number(e.target.value) || 1) }
                                  : item
                              )
                            )
                          }
                          className="w-16 px-2 py-1.5 min-h-[40px] rounded-lg border border-stone-200 dark:border-stone-700 text-center font-mono text-xs"
                        />
                        <span className="font-mono text-xs font-bold tabular-nums w-20 text-right">
                          {formatCurrencyBRL(getLineUnitPrice(line) * line.quantity)}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setLines((prev) => prev.filter((item) => item.key !== line.key))
                          }
                          aria-label="Remover item"
                          className="p-2 text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 rounded-lg"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    {line.product.variations && line.product.variations.length > 0 && (
                      <select
                        value={line.variationId || ''}
                        onChange={(e) =>
                          setLines((prev) =>
                            prev.map((item) =>
                              item.key === line.key ? { ...item, variationId: e.target.value } : item
                            )
                          )
                        }
                        className="w-full px-3 py-1.5 min-h-[38px] rounded-lg border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-800 text-xs"
                      >
                        {line.product.variations.map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.name} ({formatCurrencyBRL(v.price)})
                          </option>
                        ))}
                      </select>
                    )}

                    <input
                      type="text"
                      value={line.notes}
                      onChange={(e) =>
                        setLines((prev) =>
                          prev.map((item) =>
                            item.key === line.key ? { ...item, notes: e.target.value } : item
                          )
                        )
                      }
                      placeholder="Observação do item (opcional)"
                      className="w-full px-3 py-1.5 min-h-[38px] rounded-lg border border-stone-200 dark:border-stone-700 text-xs"
                    />
                  </div>
                ))}
              </div>
            )}
          </div>

          <div>
            <label className="block text-xs font-semibold mb-1">Observações gerais (opcional)</label>
            <input
              type="text"
              value={orderNotes}
              onChange={(e) => setOrderNotes(e.target.value)}
              placeholder="Ex.: Cliente aguardando no balcão"
              className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-sm"
            />
          </div>

          {errorMsg && (
            <div className="space-y-1">
              <p className="text-xs font-semibold text-red-600 dark:text-red-400">{errorMsg}</p>
              <TechnicalErrorDetails
                diagnostic={errorDiagnostic}
                role={effectiveRole}
                isMaster={isMaster}
              />
            </div>
          )}

          <div className="pt-3 border-t border-stone-200 dark:border-stone-800 flex items-center justify-between gap-4">
            <div className="text-sm tabular-nums">
              <span className="text-stone-500">Total: </span>
              <strong className="font-mono text-base text-[#EA1D2C]">
                {formatCurrencyBRL(total)}
              </strong>
              {deliveryType === 'delivery' && fee > 0 && (
                <span className="text-xs text-stone-500 ml-1.5">(taxa {formatCurrencyBRL(fee)})</span>
              )}
            </div>
            <button
              type="submit"
              disabled={submitting}
              className="px-5 py-2.5 min-h-[44px] rounded-xl bg-[#EA1D2C] text-white text-xs font-bold hover:bg-red-700 disabled:opacity-60"
            >
              {submitting ? 'Registrando...' : 'Confirmar pedido manual'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
